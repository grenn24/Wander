'use client';

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useRouter } from 'next/navigation';
import { getClient, readConfig, missingEnv, configWarning, holdSession } from '@/lib/supabase';
import { humanError } from '@/lib/util';
import { clockOf, setClock, storeClock } from '@/lib/clock';
import Toasts from '@/components/Toasts';
import ConfirmModal from '@/components/ConfirmModal';
import useKept from '@/components/useKept';
import ConfigError from '@/components/ConfigError';
import { keepGoogle, googleStatus, GOOGLE_SCOPES } from '@/lib/gcal';
import { clearDownloads, setDownloadOwner } from '@/public/offline-store';
import Loading from '@/components/Loading';
import AuthScreen from '@/components/AuthScreen';
import { observeSession, sameSession } from '@/lib/sessionRecovery';
import { markSigningOut } from '@/lib/accountHint';
import { returnPath } from '@/lib/authReturn';
import { RESET_PATH, readAuthArrival } from '@/lib/passwordReset';

const Ctx = createContext(null);

/** Where Google, or a confirmation email, should send this person back to. */
const comeBackTo = () => `${window.location.origin}${returnPath(window.location.pathname, window.location.search)}`;

/*
 * The scopes a Google connection asked for, kept across the trip to Google
 * and back. Only a fallback: the server asks Google what was really granted.
 */
const ASKED_KEY = 'wander:google-scopes';

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

/**
 * What to call someone. Their own answer first, then whatever the provider
 * told us, then the part of their address before the @ — which is a better
 * guess than "Guest" and is what the database falls back to as well.
 */
function nameOf(session) {
  const u = session && session.user;
  if (!u) return '';
  const meta = u.user_metadata || {};
  return meta.display_name
    || meta.full_name
    || meta.name
    || (u.email || '').split('@')[0]
    || 'Traveller';
}

/**
 * Owns everything that outlives a single trip: the Supabase client, the
 * session, the display name and the toast stack. Trip data lives in
 * TripProvider instead, so switching trips does not tear this down.
 *
 * Nothing inside renders without a signed-in user. Gating here rather than
 * per-route means a shared link works the same way as anything else: the
 * address is kept, the sign-in appears over it, and afterwards the page they
 * asked for is already the page they are on.
 */
export default function AppProvider({ children }) {
  const router = useRouter();
  const [phase, setPhase] = useState('boot'); // boot | error | signedout | ready
  const [supabase, setSupabase] = useState(null);
  const [session, setSession] = useState(null);
  const [sessionRevision, setSessionRevision] = useState(0);
  const sessionRecovery = useRef(null);
  const retrySession = useCallback(() => sessionRecovery.current?.recover(), []);
  const [displayName, setDisplayName] = useState('');
  const [fatal, setFatal] = useState('');
  const [fatalKind, setFatalKind] = useState('session'); // config | session
  const [toasts, setToasts] = useState([]);
  /*
   * The Google hand-off, which takes a moment and which the calendar panel
   * needs to know about.
   *
   * Coming back from consent is a full page load: the panel mounts and asks
   * whether a calendar is connected at the same instant the token is being
   * posted to the server. The panel used to win that race and report no —
   * correctly, at that instant, and wrongly by the time anyone read it.
   */
  /*
   * Gmail comes back through the same hand-off (connectGoogle); `service`
   * says which row asked, so the spinner and any error show on that one.
   */
  const [calendar, setCalendar] = useState({
    at: 0, saving: false, error: '', service: 'calendar',
  });
  /*
   * Bumped when one row disconnects Google: that ends Calendar and Gmail
   * both, and the other row has to look again to know it.
   */
  const [googleRev, setGoogleRev] = useState(0);
  const googleChanged = useCallback(() => setGoogleRev((n) => n + 1), []);
  /*
   * A password reset link, followed. It signs the person in and nothing more,
   * so the Account page's Password card opens for the new one while this is
   * set (components/AccountPassword.jsx). `linkError` is a link that did not
   * work, said on the sign-in screen rather than dropped.
   */
  const [resetting, setResetting] = useState(false);
  const [linkError, setLinkError] = useState('');
  const routerRef = useRef(router);
  routerRef.current = router;

  /* ----------------------------------------------------------- toasts --- */
  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((message, opts) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, ...(opts || {}) }].slice(-3));
  }, []);

  const fail = useCallback((err) => {
    pushToast(humanError(err), { kind: 'error' });
  }, [pushToast]);

  /* ------------------------------------------------- asking to be sure --- */
  /*
   * Deleting anything asks first: askConfirm({ title, body, confirmLabel })
   * resolves true for yes and false for no. It is drawn here, at the root,
   * so it outlives what asked: a menu or popover that closes on the way.
   */
  const [asking, setAsking] = useState(null);
  const askingRef = useRef(null);
  const askShown = useKept(asking);
  const askConfirm = useCallback((question) => new Promise((resolve) => {
    // A second question answers the first with no.
    if (askingRef.current) askingRef.current.resolve(false);
    askingRef.current = { ...question, resolve };
    setAsking(askingRef.current);
  }), []);
  const answer = useCallback((yes) => {
    const open = askingRef.current;
    askingRef.current = null;
    setAsking(null);
    if (open) open.resolve(yes);
  }, []);
  const asked = askShown.value ? (
    <ConfirmModal title={askShown.value.title} confirmLabel={askShown.value.confirmLabel || 'Delete'}
      tone={askShown.value.tone}
      leaving={askShown.leaving} onClose={() => answer(false)} onConfirm={() => answer(true)}>
      {askShown.value.body ? <p>{askShown.value.body}</p> : null}
    </ConfirmModal>
  ) : null;

  /* -------------------------------------------------------- the session -- */
  useEffect(() => {
    if (!readConfig()) { setFatalKind('config'); setPhase('error'); return undefined; }
    // Read before the client exists: it takes the fragment out of the address.
    const arrival = readAuthArrival(window.location.hash);
    if (arrival.recovery) setResetting(true);
    if (arrival.error) setLinkError(arrival.error);
    const client = getClient();
    setSupabase(client);

    let alive = true;
    /*
     * The SDK names a reset link's sign-in PASSWORD_RECOVERY. Wherever it
     * landed (links sent before this went to the trips page), it goes on to
     * the Account page to choose the password. After the callback, as below:
     * auth callbacks run inside the SDK's lock.
     */
    const { data: recoveryWatch } = client.auth.onAuthStateChange((event) => {
      if (event !== 'PASSWORD_RECOVERY') return;
      setTimeout(() => {
        if (!alive) return;
        setResetting(true);
        if (window.location.pathname !== '/account') routerRef.current.replace(RESET_PATH);
      }, 0);
    });
    // Once per arrival, not once per token refresh.
    const kept = { current: false };

    const settle = (s) => {
      if (!alive) return;
      // Before anything under this draws and looks a place up (lib/geo).
      holdSession(s);
      if (s?.user?.id) setDownloadOwner(s.user.id).catch(() => {});
      else clearDownloads().catch(() => {});
      // Every return to the tab reads the session again; the same one is not news.
      setSession((previous) => (sameSession(previous, s) ? previous : s));
      setDisplayName(nameOf(s));
      setPhase(s ? 'ready' : 'signedout');

      /*
       * Google's tokens exist in this tab for exactly one moment.
       *
       * Supabase puts `provider_token` and `provider_refresh_token` on the
       * session as the OAuth redirect lands and does not keep them — a
       * refresh a few minutes later has neither. So the instant one appears
       * it goes to the server, which is the only place it can usefully live.
       * Failures are quiet on purpose: this fires on every ordinary sign-in
       * too, and someone who only wanted to log in has nothing to fix.
       */
      if (s && s.provider_refresh_token && !kept.current) {
        kept.current = true;
        // What was asked for, and which row asked: its spinner and its error.
        let asked = {};
        try {
          asked = JSON.parse(window.sessionStorage.getItem(ASKED_KEY) || '{}') || {};
          window.sessionStorage.removeItem(ASKED_KEY);
        } catch { /* storage blocked, or not ours */ }
        const service = asked.service === 'gmail' ? 'gmail' : 'calendar';
        setCalendar({
          at: 0, saving: true, error: '', service,
        });
        keepGoogle(client, {
          refresh_token: s.provider_refresh_token,
          access_token: s.provider_token || '',
          expires_in: 3600,
          scope: String(asked.scopes || '') || GOOGLE_SCOPES.calendar,
        })
          .then(() => setCalendar({
            at: Date.now(), saving: false, error: '', service,
          }))
          .catch((e) => {
            kept.current = false;
            /*
             * Not silent any more. This also runs on an ordinary Google
             * sign-in, where nobody asked for a calendar and the failure is
             * none of their business — but the panel is the only thing that
             * reads this, and it is only on screen when somebody did ask.
             */
            setCalendar({
              at: 0, saving: false, error: (e && e.message) || 'That did not save.', service,
            });
          });
      }
    };

    const recovery = observeSession(client, {
      onSession: settle,
      // Only explicit restoration attempts retry failed views. Token refresh
      // events from a rejected read must not create an endless retry loop.
      onRecovered: () => setSessionRevision((value) => value + 1),
      onError: (e) => {
        if (!alive) return;
        setFatal(humanError(e));
        setFatalKind('session');
        // A temporary reconnect failure must not discard open editors or downloads.
        setPhase((previous) => previous === 'ready' ? previous : 'error');
      },
      windowTarget: window,
      documentTarget: document,
    });
    sessionRecovery.current = recovery;
    return () => {
      alive = false; recovery.dispose(); sessionRecovery.current = null;
      recoveryWatch.subscription.unsubscribe();
    };
  }, []);

  /*
   * The person, kept as the same object for as long as nothing about them
   * changes. A renewed token is a new session with an equal user in it, and
   * the trip's realtime channel, the globe's load and every callback that
   * closes over `user` would otherwise start again with it, once an hour.
   */
  const incoming = session ? session.user : null;
  const userKey = incoming ? JSON.stringify(incoming) : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const user = useMemo(() => incoming, [userKey]);

  /*
   * 12- or 24-hour time (lib/clock.js), set for the page here as it is drawn,
   * before anything under it is: every time on the page reads it. A change
   * in Settings arrives as a new `user`, and `clock` in the value below
   * draws again what reads the app. Kept on the device too, for the pages
   * with no account behind them.
   */
  const clock = clockOf(user);
  if (user) setClock(clock);
  useEffect(() => { if (user) storeClock(clock); }, [user, clock]);

  // The account holds the name; each trip keeps a copy on its member row so
  // the people on it can see it (Settings → Name). Throws, so the field that
  // asked can say it did not stick.
  const saveDisplayName = useCallback(async (name) => {
    const clean = (name || '').trim().slice(0, 40);
    if (!clean || !supabase || !user) return displayName;
    const { error } = await supabase.auth.updateUser({ data: { display_name: clean } });
    if (error) throw error;
    setDisplayName(clean);
    const { error: copies } = await supabase.from('trip_members')
      .update({ display_name: clean }).eq('user_id', user.id);
    if (copies) throw copies;
    return clean;
  }, [supabase, user, displayName]);

  /* ------------------------------------------------------- ways in and out -- */

  const signIn = useCallback(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }, [supabase]);

  const signUp = useCallback(async (email, password, name) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        // Carried through sign-up so the first trip is already filed under a
        // person rather than an address.
        data: { display_name: (name || '').trim().slice(0, 40) },
        // Where the confirmation link lands. Left out, it goes to the Site URL,
        // which is the landing page, and a person who has just confirmed their
        // address is looking at a hero and not at their trips.
        emailRedirectTo: comeBackTo(),
      },
    });
    if (error) throw error;
    // With confirmations on, there is no session yet and the inbox is the next
    // step; the caller says so rather than appearing to have done nothing.
    return !!(data && data.session);
  }, [supabase]);

  const signInWithGoogle = useCallback(async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      // Comes back to the page they were trying to reach, which for a shared
      // link is the trip itself.
      options: { redirectTo: comeBackTo() },
    });
    if (error) throw error;
  }, [supabase]);

  /**
   * Asking for the calendar, which is a separate question from signing in.
   *
   * Kept apart deliberately: reading somebody's diary is not the price of
   * entry to a trip planner, and a consent screen listing it at the door would
   * make it look like one. This runs when they ask for it and not before.
   *
   * `access_type=offline` is what makes Google issue a refresh token at all,
   * and `prompt=consent` is what makes it issue one again for somebody who has
   * agreed before — without it a reconnection comes back with an hour's access
   * and no way to renew it.
   */
  /*
   * Gmail is asked for the same way, and lands on the same grant: `service`
   * is 'calendar' or 'gmail'. The new consent replaces the stored token, so
   * it asks again for whatever is already connected as well —
   * `include_granted_scopes` says the same thing to Google — or connecting
   * Gmail would quietly disconnect the calendar.
   */
  const connectGoogle = useCallback(async (service = 'calendar') => {
    const want = new Set([service]);
    try {
      const held = await googleStatus(supabase);
      if (held.calendar) want.add('calendar');
      if (held.gmail) want.add('gmail');
    } catch { /* nothing held, or not known: ask for this one */ }
    const scopes = [...want].map((w) => GOOGLE_SCOPES[w] || '').filter(Boolean).join(' ');
    try {
      window.sessionStorage.setItem(ASKED_KEY, JSON.stringify({ service, scopes }));
    } catch { /* storage blocked */ }
    const options = {
      redirectTo: comeBackTo(),
      scopes,
      queryParams: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
    };

    /*
     * Linking, not signing in — when there is anyone to link to.
     *
     * signInWithOAuth means "sign in as whoever this Google account is". For
     * somebody who signed up with an email and a password, that is a different
     * account from the one they are sitting in: they would come back from
     * Google to an empty trip list, with everything they had written still
     * there and no longer theirs. Adding a provider to the account already
     * signed in is a different call.
     *
     * If Google is already on the account, there is nothing to link and the
     * ordinary sign-in is right: it lands on the same user and comes back with
     * the fresh consent we asked for.
     */
    const linked = !!user && (user.identities || []).some((i) => i.provider === 'google');
    const auth = supabase.auth;

    if (!linked && typeof auth.linkIdentity === 'function') {
      const { error } = await auth.linkIdentity({ provider: 'google', options });
      if (!error) return;
      /*
       * Manual linking is off in the project settings, which is the default.
       * Falling through to a plain sign-in would quietly move them to another
       * account, so this stops and says what to turn on instead.
       */
      if (/manual linking|not enabled|disabled/i.test(error.message || '')) {
        throw new Error('Turn on "Allow manual linking" in Supabase → Authentication → '
          + 'Sign In / Providers before connecting Google to this account.');
      }
      throw error;
    }

    const { error } = await auth.signInWithOAuth({ provider: 'google', options });
    if (error) throw error;
  }, [supabase, user]);

  const connectCalendar = useCallback(() => connectGoogle('calendar'), [connectGoogle]);

  const sendReset = useCallback(async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      // Back to where the new password is chosen. This used to be /trips,
      // which signed the person in and never asked for one.
      redirectTo: `${window.location.origin}${RESET_PATH}`,
    });
    if (error) throw error;
  }, [supabase]);

  /** A new password for the account signed in: after a reset link, or just a change. */
  const changePassword = useCallback(async (password) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    setResetting(false);
  }, [supabase]);

  const endReset = useCallback(() => setResetting(false), []);
  const clearLinkError = useCallback(() => setLinkError(''), []);

  // `to` is where to land: the front page, or after deleting the account the
  // page that says so. A click handler passes its event here, hence the check.
  const signOut = useCallback(async (to) => {
    /*
     * Leave for the landing page first, then drop the session. Signing out is
     * leaving, not a request to sign back in — clearing the session while
     * still on a gated route just replaces the app with the sign-in form,
     * which reads as being bounced rather than as having left.
     */
    try { await clearDownloads(); }
    catch { pushToast('Could not clear offline storage. Clear this site’s browser data to remove any downloads.'); }
    // The session stays in storage until the server has answered, and the
    // landing page reads storage: tell it this one is already gone.
    markSigningOut();
    router.replace(typeof to === 'string' ? to : '/');
    await supabase.auth.signOut();
  }, [supabase, router, pushToast]);

  const value = useMemo(() => ({
    supabase, user, session, sessionRevision, phase, displayName, saveDisplayName, clock,
    signIn, signUp, signInWithGoogle, connectGoogle, connectCalendar, calendar, googleRev, googleChanged,
    sendReset, signOut,
    resetting, linkError, changePassword, endReset, clearLinkError,
    pushToast, dismissToast, fail, askConfirm,
  }), [
    supabase, user, session, sessionRevision, phase, displayName, saveDisplayName, clock,
    signIn, signUp, signInWithGoogle, connectGoogle, connectCalendar, calendar, googleRev, googleChanged,
    sendReset, signOut,
    resetting, linkError, changePassword, endReset, clearLinkError,
    pushToast, dismissToast, fail, askConfirm,
  ]);

  if (phase === 'boot') {
    return <div className="gate"><Loading label="Getting your trips ready" /></div>;
  }

  if (phase === 'error') {
    return (
      <ConfigError kind={fatalKind} fatal={fatal} missing={missingEnv()} onRetry={retrySession}
        warning={configWarning()} apiUrl={(readConfig() || {}).url || ''} />
    );
  }

  if (phase === 'signedout') {
    return (
      <Ctx.Provider value={value}>
        <AuthScreen />
        <Toasts items={toasts} onDismiss={dismissToast} />
      </Ctx.Provider>
    );
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      <Toasts items={toasts} onDismiss={dismissToast} />
      {asked}
    </Ctx.Provider>
  );
}

const THEME_CHANGE = 'wander-theme-change';

/**
 * Theme is independent of auth, so it is exported separately.
 *
 * More than one control holds it at once (the menu's switch, the choice on
 * Settings), each with its own copy, so a change is announced and every copy
 * takes it; another tab hears it through storage.
 */
export function useTheme() {
  const [theme, setTheme] = useState('system');
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const read = () => {
      try {
        const saved = localStorage.getItem('tp.theme') || 'system';
        setTheme(saved);
        return saved;
      } catch (e) { return null; }
    };
    read();
    const told = (e) => setTheme(e.detail);
    // Another tab chose: this one changes to match, not just its controls.
    const stored = (e) => {
      if (e.key && e.key !== 'tp.theme') return;
      const saved = read();
      if (!saved) return;
      if (saved === 'system') document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', saved);
    };
    window.addEventListener(THEME_CHANGE, told);
    window.addEventListener('storage', stored);
    return () => {
      window.removeEventListener(THEME_CHANGE, told);
      window.removeEventListener('storage', stored);
    };
  }, []);

  const apply = useCallback((next) => {
    setTheme(next);
    try {
      if (next === 'system') {
        localStorage.removeItem('tp.theme');
      } else {
        localStorage.setItem('tp.theme', next);
      }
    } catch (e) { /* ignore */ }
    // Applying the theme must still work when persistence is blocked.
    if (next === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', next);
    window.dispatchEvent(new CustomEvent(THEME_CHANGE, { detail: next }));
  }, []);

  // What the page is showing, not what was chosen: with no choice saved it is
  // the device's own setting, and that can change while the page is open.
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setSystemDark(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  const dark = theme === 'system' ? systemDark : theme === 'dark';

  const toggle = useCallback(() => {
    const attr = document.documentElement.getAttribute('data-theme');
    const now = attr
      ? attr === 'dark'
      : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    apply(now ? 'light' : 'dark');
  }, [apply]);

  return { theme, dark, apply, toggle };
}
