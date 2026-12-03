'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, TriangleAlert, Eye, Send } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import Select from '@/components/Select';
import { SettingRow } from '@/components/SettingRow';
import { authHeader } from '@/lib/supabase';
import { SECTIONS } from '@/lib/notify/settings';
import { HOURS } from '@/lib/notify/schedule';
import { fmtTime, todayISO } from '@/lib/util';

/*
 * Settings → Notifications: email, off until the person turns it on.
 *
 * The settings live on the server (public.notification_settings, which no
 * browser can read or write; app/api/notify does it for them), because the
 * schedule has to find who is due across every account and because whether an
 * address is confirmed must not be the browser's to say. Turning them on for
 * an address Google has not vouched for sends a confirmation email first, and
 * nothing else is sent until it is answered.
 *
 * Which trips send them is each person's own row on the trip
 * (trip_members.notify), changed here directly, as archiving is.
 */

const MODES = [
  { value: 'morning', label: 'Morning of the day' },
  { value: 'evening', label: 'Evening before' },
  { value: 'off', label: 'Off' },
];

const hourOptions = (mode) => (HOURS[mode] || []).map((h) => ({
  value: h, label: fmtTime(`${String(h).padStart(2, '0')}:00`),
}));

function browserZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

async function api(method, body) {
  const res = await fetch('/api/notify', {
    method,
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, json };
}

function Problem({ said }) {
  return said ? <p className="err" role="alert"><TriangleAlert size={14} /> {said}</p> : null;
}

export default function NotificationSettings() {
  const { supabase, user } = useApp();
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState('');
  // What the last action had to say, and which action it was, so it shows
  // under the row that was used rather than somewhere else on the page.
  const [msg, setMsg] = useState({ at: '', error: '', note: '' });
  const [preview, setPreview] = useState(null);
  const [trips, setTrips] = useState(null);
  const uid = user && user.id;

  useEffect(() => {
    if (!uid) return undefined;
    let live = true;
    api('GET').then(({ ok, json }) => {
      if (!live) return;
      if (ok) setS(json);
      else setMsg({ at: 'load', error: json.error || 'Could not load your email settings.', note: '' });
    }).catch(() => live && setMsg({ at: 'load', error: 'Could not reach Wander. Check the connection and reload.', note: '' }));
    return () => { live = false; };
  }, [uid]);

  // Your trips that have not ended, and whether each one sends you email.
  const loadTrips = useCallback(async () => {
    if (!supabase || !uid) return;
    const { data, error: err } = await supabase.from('trip_members')
      .select('trip_id, notify, trips(id, name, start_date, end_date)')
      .eq('user_id', uid).is('archived_at', null);
    if (err) { setTrips([]); return; }
    const today = todayISO();
    setTrips((data || []).filter((m) => m.trips && m.trips.start_date
      && (m.trips.end_date || m.trips.start_date) >= today)
      .sort((a, b) => (a.trips.start_date < b.trips.start_date ? -1 : 1)));
  }, [supabase, uid]);

  const on = !!(s && s.available && s.enabled);
  useEffect(() => { if (on) loadTrips(); }, [on, loadTrips]);

  async function change(patch, what) {
    setBusy(what);
    setMsg({ at: '', error: '', note: '' });
    const before = s;
    setS({ ...s, ...patch });
    const { ok, json } = await api('PATCH', patch);
    setBusy('');
    if (!ok) { setS(before); setMsg({ at: what, error: json.error || 'Could not save that. Try again.', note: '' }); return; }
    setS(json);
    setMsg({ at: what, error: json.error || '',
      note: json.sent ? `Sent to ${json.email}. Open it and press Yes, send them.` : '' });
    if (preview) setPreview(null);
  }

  async function act(action, what) {
    setBusy(what);
    setMsg({ at: '', error: '', note: '' });
    const { ok, json } = await api('POST', { action, timezone: browserZone() });
    setBusy('');
    if (!ok) { setMsg({ at: what, error: json.error || 'Something went wrong. Try again.', note: '' }); return; }
    if (action === 'preview') setPreview(json);
    else if (action === 'test') setMsg({ at: what, error: '', note: `Sent to ${json.to}: ${json.trip}, ${json.day}.` });
    else if (action === 'resend') { setS(json); setMsg({ at: what, error: '', note: `Sent again to ${json.email}.` }); }
  }

  async function muteTrip(tripId, notify) {
    setMsg({ at: '', error: '', note: '' });
    setTrips((list) => list.map((m) => (m.trip_id === tripId ? { ...m, notify } : m)));
    const { error: err } = await supabase.from('trip_members').update({ notify })
      .eq('trip_id', tripId).eq('user_id', uid);
    if (err) {
      setTrips((list) => list.map((m) => (m.trip_id === tripId ? { ...m, notify: !notify } : m)));
      setMsg({ at: 'trip', error: 'Could not change that trip. Try again.', note: '' });
    }
  }

  // The message for the row whose action it was, or nothing.
  const said = (...at) => (at.includes(msg.at) && (msg.error || msg.note) ? (
    <><Problem said={msg.error} />{msg.note ? <p className="small muted">{msg.note}</p> : null}</>
  ) : null);

  if (!s) {
    return (
      <SettingRow name="Email notifications" sub={msg.error ? '' : 'Loading…'} more={said('load')} />
    );
  }

  if (!s.available) {
    return (
      <SettingRow name="Email notifications"
        sub="Not available yet. Wander cannot send email from here until it is set up." />
    );
  }

  const spin = (what) => (busy === what ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null);
  const status = !s.enabled
    ? 'Off. Wander emails you only once you turn this on.'
    : s.pending
      ? `Waiting for you to confirm ${s.email}: Wander sent it a link. Nothing else is sent until then.`
      : `On, to ${s.email}.`;

  return (
    <>
      <SettingRow name="Email notifications" nameId="notify-on" sub={status} more={said('enabled', 'resend')}>
        {s.pending ? (
          <button className="btn sm" type="button" disabled={!!busy} onClick={() => act('resend', 'resend')}>
            {spin('resend')} Send again
          </button>
        ) : null}
        {s.enabled ? (
          <button className="btn sm" type="button" disabled={!!busy}
            onClick={() => change({ enabled: false }, 'enabled')}>
            {spin('enabled')} Turn off
          </button>
        ) : (
          <button className="btn sm primary" type="button" disabled={!!busy}
            onClick={() => change({ enabled: true, timezone: browserZone() }, 'enabled')}>
            {spin('enabled')} Turn on
          </button>
        )}
      </SettingRow>

      {s.enabled ? (
        <>
          <SettingRow name="Daily briefing" nameId="notify-briefing"
            sub="The day ahead, on every day of each trip you are on." more={said('briefing')}>
            <Select id="notify-briefing-pick" label="When the daily briefing comes" value={s.briefing}
              options={MODES} align="end" disabled={!!busy}
              onChange={(v) => change({ briefing: v }, 'briefing')} />
          </SettingRow>

          {s.briefing !== 'off' ? (
            <>
              <SettingRow name="Time" nameId="notify-hour"
                sub="On the clock where the day is: the trip’s time zone, or where that day’s flight leaves from."
                more={said('hour')}>
                <Select id="notify-hour-pick" label="Time of the daily briefing" value={s.briefing_hour}
                  options={hourOptions(s.briefing)} align="end" disabled={!!busy}
                  onChange={(v) => change({ briefing_hour: v }, 'hour')} />
              </SettingRow>

              <SettingRow name="In the briefing" sub="The day’s stops and times are always in it."
                more={(
                  <>
                  <div className="split-members" role="group" aria-label="What the briefing includes">
                    {SECTIONS.map((sec) => (
                      <label className="split-member" key={sec.id} title={sec.sub}>
                        <input type="checkbox" checked={s.sections.includes(sec.id)} disabled={!!busy}
                          onChange={(e) => change({
                            sections: e.target.checked
                              ? [...s.sections, sec.id]
                              : s.sections.filter((x) => x !== sec.id),
                          }, 'sections')} />
                        {sec.label}
                      </label>
                    ))}
                  </div>
                  {said('sections')}
                  </>
                )} />

              <SettingRow name="Trips"
                sub={trips && !trips.length ? 'No trips coming up. Each one you add sends briefings unless you untick it here.'
                  : 'Untick a trip to stop its briefings. Other travellers on it are not affected.'}
                more={trips && trips.length ? (
                  <>
                  <div className="split-members" role="group" aria-label="Trips that send you briefings">
                    {trips.map((m) => (
                      <label className="split-member" key={m.trip_id}>
                        <input type="checkbox" checked={m.notify !== false}
                          onChange={(e) => muteTrip(m.trip_id, e.target.checked)} />
                        {m.trips.name}
                      </label>
                    ))}
                  </div>
                  {said('trip')}
                  </>
                ) : null} />

              <SettingRow name="See one" sub="Your next trip day, as the email shows it."
                more={(
                  <>
                    {said('preview', 'test')}
                    {preview ? (
                      <>
                        <p className="small muted">{preview.subject}</p>
                        <iframe className="notify-preview card" title="Briefing preview" srcDoc={preview.html}
                          sandbox="" />
                      </>
                    ) : null}
                  </>
                )}>
                <button className="btn sm" type="button" disabled={!!busy}
                  onClick={() => (preview ? setPreview(null) : act('preview', 'preview'))}>
                  {busy === 'preview' ? spin('preview') : <Eye size={15} aria-hidden="true" />}
                  {preview ? ' Hide' : ' Preview'}
                </button>
                <button className="btn sm" type="button" disabled={!!busy || !s.confirmed}
                  title={s.confirmed ? undefined : 'Confirm your address first'}
                  onClick={() => act('test', 'test')}>
                  {busy === 'test' ? spin('test') : <Send size={15} aria-hidden="true" />} Send me one
                </button>
              </SettingRow>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}
