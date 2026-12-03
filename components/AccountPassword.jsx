'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { SettingRow } from '@/components/SettingRow';
import {
  MIN_PASSWORD, isResetReturn, passwordProblem, passwordFault, hasPassword,
} from '@/lib/passwordReset';

/**
 * The account's password: changed here, set here for an account that only
 * ever used Google, and chosen here at the end of a reset link.
 *
 * There was nowhere to do any of that. "Forgot password?" sent a link that
 * signed the person in and stopped, so the password they had forgotten was
 * still the only one, and the next sign-in failed the same way. A reset link
 * now comes back to this page (lib/passwordReset.js RESET_PATH) and this card
 * opens ready for the new password.
 */
export default function AccountPassword() {
  const { user, resetting, changePassword, endReset, pushToast } = useApp();
  // The address says a reset link brought them here; read after mount, since
  // the server has no address bar to read.
  const [fromLink, setFromLink] = useState(false);
  useEffect(() => { setFromLink(isResetReturn(window.location.search)); }, []);
  const reset = resetting || fromLink;

  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const card = useRef(null);
  const first = useRef(null);
  const open = editing || reset;
  const had = hasPassword(user);

  // Arrived from a reset link: the card is the reason they are here.
  useEffect(() => {
    if (!reset) return;
    if (card.current) card.current.scrollIntoView({ block: 'center' });
    if (first.current) first.current.focus({ preventScroll: true });
  }, [reset]);

  function close() {
    setEditing(false); setPassword(''); setAgain(''); setError('');
    if (!reset) return;
    setFromLink(false);
    endReset();
    // So a reload does not open it again.
    if (isResetReturn(window.location.search)) window.history.replaceState(null, '', '/account');
  }

  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const problem = passwordProblem(password, again);
    if (problem) { setError(problem); return; }
    setBusy(true); setError('');
    try {
      await changePassword(password);
      pushToast(reset ? 'Password changed. Use it the next time you sign in.'
        : had ? 'Password changed.' : 'Password set. You can sign in with your email as well now.');
      close();
    } catch (err) {
      setError(passwordFault(err));
    } finally {
      setBusy(false);
    }
  }

  const form = open ? (
    <form onSubmit={save} aria-labelledby="account-password">
      {/* For password managers: the account this password belongs to. */}
      <input type="email" autoComplete="username" value={(user && user.email) || ''} readOnly hidden />
      <div className="field">
        <label className="label" htmlFor="pw-new">New password</label>
        <input id="pw-new" ref={first} className="input" type="password" value={password}
          autoComplete="new-password" placeholder={`At least ${MIN_PASSWORD} characters`}
          onChange={(e) => { setPassword(e.target.value); setError(''); }} />
      </div>
      <div className="field">
        <label className="label" htmlFor="pw-again">Type it again</label>
        <input id="pw-again" className="input" type="password" value={again}
          autoComplete="new-password"
          onChange={(e) => { setAgain(e.target.value); setError(''); }} />
      </div>
      <div className="chiprow">
        <button className="btn primary" type="submit" disabled={busy || !password || !again}>
          {busy ? <Loader2 size={15} className="spin" /> : <Check size={15} />} Save password
        </button>
        <button className="btn ghost" type="button" disabled={busy} onClick={close}>
          {reset ? 'Not now' : 'Cancel'}
        </button>
      </div>
    </form>
  ) : null;

  return (
    <SettingRow
      rowRef={card} nameId="account-password" name="Password"
      sub={reset ? 'Choose a new password to finish resetting it. You are already signed in.'
        : had ? 'Sign in with your email and this password on any device.'
          : 'You sign in with Google. A password lets you sign in with your email as well.'}
      more={form || error ? (
        <>
          {form}
          {error ? <p className="err" role="alert" style={form ? { marginTop: 12 } : null}><TriangleAlert size={14} /> {error}</p> : null}
        </>
      ) : null}
    >
      {!open ? (
        <button className="btn sm" type="button" aria-label={had ? 'Change password' : undefined}
          onClick={() => { setEditing(true); setError(''); }}>
          {had ? 'Change' : 'Set a password'}
        </button>
      ) : null}
    </SettingRow>
  );
}
