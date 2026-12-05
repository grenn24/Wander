'use client';
import { useCallback, useEffect, useState } from 'react';
import { Mail, Loader2, Link2Off, TriangleAlert } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { SettingRow } from '@/components/SettingRow';
import Waiting, { Skel } from '@/components/Waiting';
import { googleStatus, dropGoogle } from '@/lib/gcal';

/**
 * Gmail, on Settings → Connected apps: read only, so the trip Assistant can
 * find a booking in somebody's inbox when they ask it to (lib/gmail.js).
 *
 * The same Google connection as the calendar (components/CalendarLink.jsx):
 * one grant with both scopes on it. Connecting one keeps the other, and so
 * does disconnecting: Wander stops using Gmail and the calendar stays. Google
 * can only revoke the grant whole, so that happens when the last one goes —
 * which the question before it says.
 */
export default function GmailLink() {
  const {
    supabase, connectGoogle, calendar, googleRev, googleChanged, pushToast, askConfirm,
  } = useApp();
  const [state, setState] = useState(null); // null while unknown
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const look = useCallback(async () => {
    if (!supabase) return;
    try {
      setState(await googleStatus(supabase));
    } catch {
      setState({ available: false, gmail: false });
    }
  }, [supabase]);

  // Asked again once the hand-off from Google has saved (AppProvider), and
  // when the calendar row has disconnected.
  useEffect(() => { look(); }, [look, calendar.at, googleRev]);

  async function connect() {
    setErr(''); setBusy('connect');
    try {
      await connectGoogle('gmail'); // leaves for Google
    } catch (e) {
      setErr(e.message || 'Could not start the connection.');
      setBusy('');
    }
  }

  async function disconnect() {
    const keeps = !!(state && state.calendar);
    if (!(await askConfirm({
      title: 'Disconnect Gmail?',
      confirmLabel: 'Disconnect',
      body: keeps
        ? 'The Assistant can no longer read your email. Google Calendar stays connected. '
          + 'Google lists one permission for both, so it still shows there until Calendar is '
          + 'disconnected too.'
        : 'The Assistant can no longer read your email, and the permission is revoked at Google.',
    }))) return;
    setErr(''); setBusy('drop');
    try {
      await dropGoogle(supabase, 'gmail');
      await look();
      googleChanged(); // the other row
      pushToast('Gmail disconnected.');
    } catch (e) {
      setErr(e.message || 'Could not disconnect.');
    } finally { setBusy(''); }
  }

  const mine = calendar.service === 'gmail';
  const saving = mine && calendar.saving;
  /* Back from Google, saved, and still no Gmail: the box was unticked. */
  const unticked = mine && calendar.at && state && state.available && !state.gmail
    ? 'Gmail was not allowed on Google’s screen. Connect again and tick it.' : '';
  const said = err || (mine ? calendar.error : '') || unticked;

  return (
    <SettingRow
      name="Gmail"
      sub={saving ? 'Finishing the connection'
        : state === null ? (
          <Waiting label="Checking your Gmail connection">
            <Skel className="skel-line" w="min(300px, 80%)" />
          </Waiting>
        )
          : !state.available ? 'Not set up on this deployment.'
            : state.gmail ? 'Connected. Read only, when you ask the Assistant.'
              : 'Let the Assistant find bookings in your email.'}
      more={said ? <p className="err"><TriangleAlert size={14} /> {said}</p> : null}
    >
      {saving ? <Loader2 size={15} className="spin" aria-hidden="true" />
        : state === null ? <Skel w={96} h={30} style={{ display: 'block', borderRadius: 7 }} />
          : !state.available ? null
            : state.gmail ? (
              <button className="btn sm" type="button" disabled={!!busy} onClick={disconnect}>
                {busy === 'drop' ? <Loader2 size={15} className="spin" /> : <Link2Off size={15} />}
                {' '}Disconnect
              </button>
            ) : (
              <button className="btn sm primary" type="button" disabled={!!busy} onClick={connect}>
                {busy === 'connect' ? <Loader2 size={15} className="spin" /> : <Mail size={15} />}
                {' '}Connect
              </button>
            )}
    </SettingRow>
  );
}
