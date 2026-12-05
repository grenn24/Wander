'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock, Loader2, Check, Link2Off, TriangleAlert, CalendarX2,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { SettingRow } from '@/components/SettingRow';
import Waiting, { Skel } from '@/components/Waiting';
import {
  googleStatus, dropGoogle, pushTrip, unpushTrip,
} from '@/lib/gcal';

/**
 * The Google Calendar connection, in two halves that belong in two places.
 *
 * Connecting is about your account: one permission, granted once, that has
 * nothing to do with any particular trip and should not be asked for again on
 * the next one. Sending a trip to the calendar is about that trip. They used
 * to sit in one box on the trip's settings tab, which made the permission look
 * like a property of the trip.
 *
 * `mode` picks which half. Both share the status lookup, so neither has to
 * guess what the other has done.
 */
export default function CalendarLink({ mode = 'account', trip = null, synced = false }) {
  const {
    supabase, connectGoogle, calendar, googleRev, googleChanged, pushToast, fail, askConfirm,
  } = useApp();
  const [state, setState] = useState(null); // null while unknown
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  // Removing events from somebody's real calendar is not an undo away, so it
  // asks first.
  const [sure, setSure] = useState(false);

  const look = useCallback(async () => {
    if (!supabase) return;
    try {
      setState(await googleStatus(supabase));
    } catch (e) {
      setState({ available: false, connected: false });
    }
  }, [supabase]);

  /*
   * Asked again the moment the hand-off finishes.
   *
   * On the way back from Google both of these start at once: this panel asks
   * whether a calendar is connected, and the app posts the token that makes it
   * so. `calendar.at` changes when the second one lands, which is the cue to
   * stop believing the answer to the first.
   */
  // And when the Gmail row has disconnected, which can end the shared grant.
  useEffect(() => { look(); }, [look, calendar.at, googleRev]);

  async function connect() {
    setErr(''); setBusy('connect');
    try {
      // Leaves for Google and comes back, so nothing after this runs on the
      // way out.
      await connectGoogle('calendar');
    } catch (e) {
      setErr(e.message || 'Could not start the connection.');
      setBusy('');
    }
  }

  async function disconnect() {
    // Only the calendar. Gmail shares the Google grant, so while it stays
    // connected the grant does too, and Wander just stops using the calendar
    // (app/api/google/connect). Getting it back means going through Google
    // again either way.
    const keeps = !!(state && state.gmail);
    if (!(await askConfirm({
      title: 'Disconnect Google Calendar?',
      confirmLabel: 'Disconnect',
      body: keeps
        ? 'Wander stops using your calendar. Gmail stays connected. Events already added stay '
          + 'there. Google lists one permission for both, so it still shows there until Gmail is '
          + 'disconnected too.'
        : 'Wander loses access to your calendar. Events already added stay there.',
    }))) return;
    setErr(''); setBusy('drop');
    try {
      await dropGoogle(supabase, 'calendar');
      await look();
      googleChanged(); // the other row
      pushToast('Google Calendar disconnected.');
    } catch (e) {
      setErr(e.message || 'Could not disconnect.');
    } finally { setBusy(''); }
  }

  async function push() {
    setErr(''); setBusy('push');
    try {
      const out = await pushTrip(supabase, trip.id);
      const total = out.written + out.updated;
      if (!total) pushToast('Nothing to add — this trip has no activities yet.');
      else {
        pushToast(`${total} event${total === 1 ? '' : 's'} in your calendar`
          + `${out.updated ? ` (${out.updated} updated)` : ''}.`);
      }
      if (out.failed && out.failed.length) {
        /* One reason, not five: they are nearly always the same reason, and a
           list of five identical sentences reads as five problems. */
        const why = out.failed[0].why || '';
        const names = out.failed.map((f) => f.title || f).join(', ');
        setErr(`Could not write: ${names}${why ? ` — ${why}` : ''}`);
      }
    } catch (e) {
      if (e.code === 'reconnect') { setErr(e.message); await look(); } else {
        setErr(e.message || 'Could not write to your calendar.');
        fail(e);
      }
    } finally { setBusy(''); }
  }

  async function unpush() {
    setErr(''); setBusy('unpush');
    try {
      const out = await unpushTrip(supabase, trip.id);
      setSure(false);
      pushToast(out.removed
        ? `${out.removed} event${out.removed === 1 ? '' : 's'} removed from your calendar.`
        : 'Nothing of this trip was in your calendar.');
    } catch (e) {
      if (e.code === 'reconnect') { setErr(e.message); await look(); } else {
        setErr(e.message || 'Could not remove those events.');
      }
    } finally { setBusy(''); }
  }

  /* The panel's own failure, or the one that happened on the way back from
     Google before this panel existed to see it. */
  // The Google hand-off is shared with Gmail (components/GmailLink.jsx): only
  // this row's own connection shows here.
  const mine = calendar.service !== 'gmail';
  const saving = mine && calendar.saving;
  const said = err || (mode === 'account' && mine ? calendar.error : '');
  const problem = said ? (
    <p className="err" style={{ marginTop: 12 }}><TriangleAlert size={14} /> {said}</p>
  ) : null;

  /* ------------------------------------------------------------- a trip --- */
  if (mode === 'trip') {
    // Nothing to offer until the account has a calendar on it, and no reason
    // to advertise the feature from inside a trip.
    if (!state || !state.connected) return (
      <section className="card tset">
        <h3 className="tset-h"><CalendarClock size={15} aria-hidden="true" /> Google Calendar</h3>
        {!state ? (
          <Waiting className="tset-hint" label="Checking your calendar connection">
            <Skel className="skel-line" w="min(340px, 85%)" />
          </Waiting>
        ) : (
          <p className="tset-hint">{!state.available ? 'Google Calendar is not available on this deployment.'
            : 'Connect Google Calendar from your account page, then return here to add this trip.'}</p>
        )}
        {state?.available ? <a className="btn" href="/account">Open account</a> : null}
        {problem}
      </section>
    );
    const zone = trip?.timezone;
    return (
      <section className="card tset">
        <h3 className="tset-h"><CalendarClock size={15} aria-hidden="true" /> Calendar</h3>
        {/*
          * Asking replaces the row rather than joining it.
          *
          * Both actions plus a question and two answers made four controls in
          * a line, with the loudest of them the one nobody was being asked
          * about. A confirmation is a moment where there is one question, so
          * for that moment there is one question — the same shape the rest of
          * the app uses to ask before it deletes something.
          */}
        {sure ? (
          <div className="chiprow">
            <button className="btn" type="button" disabled={!!busy}
              onClick={() => setSure(false)}>Keep them</button>
            <button className="btn danger-solid" type="button" disabled={!!busy} onClick={unpush}>
              {busy === 'unpush' ? <Loader2 size={15} className="spin" /> : <CalendarX2 size={15} />}
              {' '}Yes, remove this trip&rsquo;s events
            </button>
          </div>
        ) : (
          <div className="chiprow">
            <button className="btn primary" type="button" disabled={!!busy || !zone} onClick={push}>
              {busy === 'push' ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
              {' '}Add this trip to my calendar
            </button>
            {/* Only once there is something there to take out. */}
            {synced ? (
              <button className="btn danger" type="button" disabled={!!busy}
                onClick={() => { setErr(''); setSure(true); }}>
                <CalendarX2 size={15} /> Remove from calendar
              </button>
            ) : null}
          </div>
        )}

        <p className="tiny dim" style={{ margin: '10px 0 0' }}>
          {zone ? `Times in ${zone}; flights use their departure and arrival zones.` : 'Choose a destination time zone in trip settings to sync.'} Syncing again updates the same events rather than adding more,
          and removing takes out everything this trip put there.
        </p>
        {problem}
      </section>
    );
  }

  /* ---------------------------------------------------------- an account -- */
  // One row on the Settings page (components/SettingRow.jsx). The line under
  // the name is the one thing worth knowing before agreeing: the scope is a
  // trip's dates, not your diary.
  return (
    <SettingRow
      name="Google Calendar"
      sub={saving ? 'Finishing the connection'
        : state === null ? (
          <Waiting label="Checking your calendar connection">
            <Skel className="skel-line" w="min(300px, 80%)" />
          </Waiting>
        )
          : !state.available ? 'Not set up on this deployment.'
            : state.connected
              ? (state.gmail ? 'Connected. Only a trip’s own dates are read.'
                : 'Connected. Only a trip’s own dates are read, and disconnecting revokes it at Google.')
              : 'Plan around what you already have on. Only a trip’s own dates are read.'}
      more={said ? <p className="err"><TriangleAlert size={14} /> {said}</p> : null}
    >
      {saving ? <Loader2 size={15} className="spin" aria-hidden="true" />
        : state === null ? <Skel w={96} h={30} style={{ display: 'block', borderRadius: 7 }} />
        : !state.available ? null
          : state.connected ? (
            <button className="btn sm" type="button" disabled={!!busy} onClick={disconnect}>
              {busy === 'drop' ? <Loader2 size={15} className="spin" /> : <Link2Off size={15} />}
              {' '}Disconnect
            </button>
          ) : (
            <button className="btn sm primary" type="button" disabled={!!busy} onClick={connect}>
              {busy === 'connect' ? <Loader2 size={15} className="spin" />
                : <CalendarClock size={15} />}
              {' '}Connect
            </button>
          )}
    </SettingRow>
  );
}
