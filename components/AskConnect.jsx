'use client';
import { useEffect, useState } from 'react';
import { CalendarClock, Loader2, Mail } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import s from './TripAsk.module.css';

const APPS = {
  gmail: { Icon: Mail, name: 'Gmail' },
  calendar: { Icon: CalendarClock, name: 'Google Calendar' },
};

/**
 * An answer, or a change it proposed, needs their Gmail or Google Calendar
 * and it is not connected: a button to connect it here, rather than a trip to
 * Settings. The chat is held while the page goes to Google, and back here the
 * question is asked again (TripAsk). `again` false is a change already worked
 * out whose saving needs it: they come back to it, to apply.
 *
 * `live` is whether it can still be acted on: an older answer just says what
 * it needed.
 */
export default function AskConnect({
  service, live, again = true, onConnect,
}) {
  const { calendar } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const going = busy || calendar.saving;
  const { Icon, name } = APPS[service] || APPS.calendar;

  // Back from Google's consent screen can bring this page back as it was left.
  useEffect(() => {
    const back = (e) => { if (e.persisted) setBusy(false); };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);

  async function connect() {
    setErr(''); setBusy(true);
    try {
      // Leaves for Google, so the spinner stays until the page goes.
      await onConnect(service, { again });
    } catch (e) {
      setErr((e && e.message) || 'Could not start the connection.');
      setBusy(false);
    }
  }

  return (
    <div className={`cmdq ${s.changesAsk}`}>
      <p className="cmdq-ask"><Icon size={14} aria-hidden="true" />{`This needs your ${name}.`}</p>
      {live ? (
        <div className="cmdq-foot">
          <span className="tiny dim">You&rsquo;ll come back to this chat.</span>
          <button className="btn sm primary" type="button" disabled={going} onClick={connect}>
            {going ? <Loader2 size={14} className="spin" /> : <Icon size={14} />}
            {` Connect ${name}`}
          </button>
        </div>
      ) : null}
      {err ? <p className="err" role="alert">{err}</p> : null}
    </div>
  );
}
