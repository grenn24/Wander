'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, TriangleAlert, Eye, Send } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import Select from '@/components/Select';
import TimeField from '@/components/TimeField';
import Switch from '@/components/Switch';
import { SettingsGroup, SettingRow } from '@/components/SettingRow';
import Waiting, { Skel } from '@/components/Waiting';
import { authHeader } from '@/lib/supabase';
import { SECTIONS } from '@/lib/notify/settings';
import { THEMES } from '@/lib/notify/themes';
import { renderBriefing } from '@/lib/notify/render';
import { dayRange, fmtDay, fmtRange, todayISO } from '@/lib/util';

/*
 * Settings → Notifications: email, off until the person turns it on.
 *
 * Laid out as settings pages lay out notifications: a switch for email as a
 * whole, with which trips send it, then a group per kind of email (the daily
 * briefing, so far) with its own switch, when it comes, what is in it, and a
 * preview. Whatever is off hides what hangs from it.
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

// Which day the briefing comes on, beside the time it comes at. Off is the
// briefing's own switch. (Stored as 'morning' and 'evening', or 'off':
// lib/notify/schedule.js says why.)
const MODES = [
  { value: 'morning', label: 'On the day' },
  { value: 'evening', label: 'The day before' },
];

const two = (n) => String(n).padStart(2, '0');

/*
 * The preview's links open in a new tab, as a mail app opens them, rather
 * than loading the page inside the preview. The frame runs no script; it may
 * only open those tabs, which are ordinary pages once open.
 */
const opensOut = (html) => html.replace('<head>', '<head><base target="_blank">');

/*
 * The preview as a mail app in light or dark mode shows it: the email's own
 * dark-mode sheet (lib/notify/email.js) switched on or off here, rather than
 * left to whichever mode the browser happens to be in.
 */
const APPEARANCES = [
  { value: 'light', label: 'Light mode' },
  { value: 'dark', label: 'Dark mode' },
];
const inMode = (html, mode) => html.replace('@media (prefers-color-scheme: dark)',
  mode === 'dark' ? '@media all' : '@media not all');

// Each theme as its card with its button's colour on it, so the list shows
// the colours rather than only naming them.
const THEME_OPTIONS = THEMES.map((t) => ({
  value: t.id,
  label: t.label,
  icon: (
    <span className="notify-swatch" style={{ background: t.card }} aria-hidden="true">
      <span style={{ background: t.accent }} />
    </span>
  ),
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

/*
 * Settings → Notifications and a trip's own Notifications (Trip settings) are
 * one set of settings shown in two places. A change saved in either is told
 * to the other, in this tab or another one, so neither shows what it was.
 */
const CHANNEL = 'wander-notify';

function Problem({ said }) {
  return said ? <p className="err" role="alert"><TriangleAlert size={14} /> {said}</p> : null;
}

/**
 * The person's email notifications. With `trip`, as Trip settings shows them:
 * the same shared settings, with a switch for that trip alone where Settings
 * has the list of trips, and its preview on that trip.
 */
export default function NotificationSettings({ trip = null }) {
  const { supabase, user } = useApp();
  const tripId = trip && trip.id ? trip.id : null;
  // This trip's own switch (trip_members.notify), when the settings are a trip's.
  const [mine, setMine] = useState(null);
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState('');
  // What the last action had to say, and which action it was, so it shows
  // under the row that was used rather than somewhere else on the page.
  const [msg, setMsg] = useState({ at: '', error: '', note: '' });
  // What the next trip day's email is made from (POST preview), kept while it
  // is open; the email itself is rendered from it and from `s` on every
  // change, with the same code the server sends with.
  const [preview, setPreview] = useState(null);
  const [trips, setTrips] = useState(null);
  const [frameHeight, setFrameHeight] = useState(620);
  // The mail app's mode the preview shows; the system's to begin with.
  const [appearance, setAppearance] = useState('light');
  useEffect(() => {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) setAppearance('dark');
  }, []);
  const frame = useRef(null);
  const uid = user && user.id;
  // The day the briefing came on before its switch was turned off (the
  // setting is 'off' meanwhile), to come back on with; on the day, after a
  // reload, and the time it was left at.
  const lastMode = useRef('morning');
  useEffect(() => {
    if (s && MODES.some((m) => m.value === s.briefing)) lastMode.current = s.briefing;
  }, [s]);

  const mail = useMemo(
    () => (preview && s ? renderBriefing({ ...preview, settings: s }) : null),
    [preview, s],
  );

  // The preview is as tall as the email, so the page scrolls instead of a box
  // inside it, and a change does not leave you looking at the top again.
  // (The frame is same-origin so this can measure it; it still runs no script.)
  const fit = useCallback(() => {
    const el = frame.current;
    const doc = el && el.contentDocument;
    if (!doc || !doc.body) return;
    // Its height counts its own border, and the email is a fraction of a pixel
    // tall: both, rounded up, or a sliver of scrollbar is left.
    const box = getComputedStyle(el);
    const edges = parseFloat(box.borderTopWidth) + parseFloat(box.borderBottomWidth);
    setFrameHeight(Math.ceil(doc.body.getBoundingClientRect().height + edges));
  }, []);
  const showing = !!mail;
  useEffect(() => {
    const el = frame.current;
    if (!showing || !el || typeof ResizeObserver === 'undefined') return undefined;
    let width = el.clientWidth;
    const watch = new ResizeObserver(() => {
      if (el.clientWidth !== width) { width = el.clientWidth; fit(); }
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [showing, fit]);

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

  // Whether this trip emails you, when these are a trip's settings.
  const loadMine = useCallback(async () => {
    if (!supabase || !uid || !tripId) return;
    const { data, error: err } = await supabase.from('trip_members')
      .select('notify').eq('trip_id', tripId).eq('user_id', uid).maybeSingle();
    if (err || !data) {
      setMsg({ at: 'trip', error: 'Could not load this trip’s switch. Close and open Trip settings again.', note: '' });
      return;
    }
    setMine(data.notify !== false);
  }, [supabase, uid, tripId]);

  const on = !!(s && s.available && s.enabled);
  useEffect(() => {
    if (!on) return;
    if (tripId) loadMine(); else loadTrips();
  }, [on, tripId, loadMine, loadTrips]);

  // A trip turned on or off, here or in the other place these settings are.
  const tripIdRef = useRef(tripId);
  tripIdRef.current = tripId;
  const showTrip = useCallback((id, notify) => {
    setTrips((list) => (list ? list.map((m) => (m.trip_id === id ? { ...m, notify } : m)) : list));
    if (id === tripIdRef.current) setMine(notify);
  }, []);

  const channel = useRef(null);
  useEffect(() => {
    if (!uid || typeof BroadcastChannel === 'undefined') return undefined;
    const ch = new BroadcastChannel(CHANNEL);
    channel.current = ch;
    ch.onmessage = ({ data }) => {
      if (!data || data.uid !== uid) return;
      if (data.kind === 'settings' && data.settings) setS(data.settings);
      if (data.kind === 'trip') showTrip(data.tripId, data.notify);
    };
    return () => { ch.close(); channel.current = null; };
  }, [uid, showTrip]);
  const tell = (message) => {
    try { if (channel.current) channel.current.postMessage({ ...message, uid }); } catch { /* the other place loads them afresh anyway */ }
  };

  // The settings' own controls stay enabled while a change saves: disabling
  // one drops the keyboard's focus off the page. A second change before the
  // first is answered is sent too, and only the last answer is shown, which is
  // the whole row as the server has it after both.
  const saving = useRef(0);
  async function change(patch, what) {
    const n = ++saving.current;
    setBusy(what);
    setMsg({ at: '', error: '', note: '' });
    const before = s;
    setS({ ...s, ...patch });
    const { ok, json } = await api('PATCH', patch);
    if (n !== saving.current) return;
    setBusy('');
    if (!ok) { setS(before); setMsg({ at: what, error: json.error || 'Could not save that. Try again.', note: '' }); return; }
    setS(json);
    tell({ kind: 'settings', settings: json });
    setMsg({ at: what, error: json.error || '',
      note: json.sent ? `Sent to ${json.email}. Open it and press Yes, send them.` : '' });
  }

  // Previews asked for in a row (a trip, then a day of it, quickly) show the
  // last one asked for, whichever answer comes back first; hiding the
  // preview while one is on its way keeps it hidden.
  const previewing = useRef(0);
  const hidePreview = () => { previewing.current += 1; setPreview(null); };

  async function act(action, what, pick = {}) {
    const n = action === 'preview' ? ++previewing.current : 0;
    setBusy(what);
    setMsg({ at: '', error: '', note: '' });
    const { ok, json } = await api('POST', { action, timezone: browserZone(), ...pick });
    if (n && n !== previewing.current) return;
    setBusy('');
    if (!ok) { setMsg({ at: what, error: json.error || 'Something went wrong. Try again.', note: '' }); return; }
    if (action === 'preview') setPreview(json);
    else if (action === 'test') setMsg({ at: what, error: '', note: `Sent to ${json.to}: ${json.trip}, ${json.day}.` });
    else if (action === 'resend') {
      setS(json);
      tell({ kind: 'settings', settings: json });
      setMsg({ at: what, error: '', note: `Sent again to ${json.email}.` });
    }
  }

  async function muteTrip(id, notify) {
    setMsg({ at: '', error: '', note: '' });
    showTrip(id, notify);
    const { error: err } = await supabase.from('trip_members').update({ notify })
      .eq('trip_id', id).eq('user_id', uid);
    if (err) {
      showTrip(id, !notify);
      setMsg({ at: 'trip', error: 'Could not change that trip. Try again.', note: '' });
      return;
    }
    tell({ kind: 'trip', tripId: id, notify });
  }

  // The message for the row whose action it was, or nothing.
  const said = (...at) => (at.includes(msg.at) && (msg.error || msg.note) ? (
    <><Problem said={msg.error} />{msg.note ? <p className="small muted">{msg.note}</p> : null}</>
  ) : null);


  const head = tripId
    ? { id: 'notifications', title: 'Email',
      hint: 'The same settings as Settings → Notifications: a change here is a change there, for all your trips. Only the switch for this trip is this trip’s alone.' }
    : { id: 'notifications', title: 'Notifications', hint: 'Emails about your upcoming trips.' };

  if (!s) {
    return (
      <SettingsGroup {...head}>
        <SettingRow name="Email notifications" more={said('load')}
          sub={msg.error ? '' : (
            <Waiting label="Loading your notification settings">
              <Skel className="skel-line" w="min(260px, 80%)" />
            </Waiting>
          )}>
          {msg.error ? null : <Skel className="skel-switch" />}
        </SettingRow>
      </SettingsGroup>
    );
  }

  if (!s.available) {
    return (
      <SettingsGroup {...head}>
        <SettingRow name="Email notifications"
          sub="Not available yet. Wander cannot send email from here until it is set up." />
      </SettingsGroup>
    );
  }

  const spin = (what) => (busy === what ? <Loader2 size={15} className="spin" aria-hidden="true" /> : null);
  const status = !s.enabled
    ? `Off. Turn on to get them at ${s.email}.`
    : s.pending
      ? `Confirm ${s.email} first: open the link Wander sent it. Nothing else is sent until then.`
      : `Sent to ${s.email}.`;
  const briefingOn = s.briefing !== 'off';
  // The preview's pickers: your trips with dates, and the days of the one shown.
  const tripOptions = preview && preview.trips
    ? preview.trips.map((t) => ({ value: String(t.id), label: t.name || 'Untitled trip', hint: fmtRange(t.start_date, t.end_date) }))
    : [];
  const dayOptions = preview
    ? dayRange(preview.trip.start_date, preview.trip.end_date || preview.trip.start_date)
      .map((d, i) => ({ value: d, label: `Day ${i + 1} · ${fmtDay(d)}` }))
    : [];

  return (
    <>
      <SettingsGroup {...head}>
        <SettingRow name="Email notifications" nameId="notify-on" sub={status} more={said('enabled', 'resend')}>
          {s.pending ? (
            <button className="btn sm" type="button" disabled={!!busy} onClick={() => act('resend', 'resend')}>
              {spin('resend')} Resend link
            </button>
          ) : null}
          {spin('enabled')}
          <Switch checked={s.enabled} labelledBy="notify-on"
            onChange={(next) => change(next ? { enabled: true, timezone: browserZone() } : { enabled: false }, 'enabled')} />
        </SettingRow>

        {s.enabled && tripId ? (
          <SettingRow name="This trip" nameId="notify-this-trip" more={said('trip')}
            sub={mine === false
              ? 'Off: nothing about this trip comes to you. Other travellers choose for themselves.'
              : 'Its daily briefings come to you. Other travellers choose for themselves.'}>
            {mine === null ? (msg.at === 'trip' ? null : <Skel className="skel-switch" />) : (
              <Switch checked={mine} labelledBy="notify-this-trip"
                onChange={(next) => muteTrip(tripId, next)} />
            )}
          </SettingRow>
        ) : null}

        {s.enabled && !tripId ? (
          <SettingRow name="Trips" nameId="notify-trips"
            sub={trips && !trips.length
              ? 'No upcoming trips. New ones send email unless you turn them off here.'
              : 'Which trips email you. Other people on a trip are not affected.'}
            more={trips && trips.length ? (
              <>
                <ul className="set-checks" aria-labelledby="notify-trips">
                  {trips.map((m) => (
                    <li key={m.trip_id}>
                      <label className="set-check">
                        <input type="checkbox" checked={m.notify !== false}
                          aria-describedby={`notify-trip-${m.trip_id}`}
                          onChange={(e) => muteTrip(m.trip_id, e.target.checked)} />
                        <span>
                          {m.trips.name}
                          <span className="small muted" id={`notify-trip-${m.trip_id}`}>
                            {fmtRange(m.trips.start_date, m.trips.end_date)}
                          </span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {said('trip')}
              </>
            ) : null} />
        ) : null}
      </SettingsGroup>

      {s.enabled ? (
        <SettingsGroup id="notify-briefing" title="Daily briefing"
          hint={tripId
            ? 'One email for each day of a trip, with the day’s plan in it. The same for all your trips.'
            : 'One email for each day of a trip, with the day’s plan in it.'}>
          <SettingRow name="Send a daily briefing" nameId="notify-briefing-on" more={said('briefing')}>
            {spin('briefing')}
            <Switch checked={briefingOn} labelledBy="notify-briefing-on"
              onChange={(next) => change({ briefing: next ? lastMode.current : 'off' }, 'briefing')} />
          </SettingRow>

          {briefingOn ? (
            <>
              <SettingRow name="Delivery" nameId="notify-when"
                sub="In the trip’s local time, within 15 minutes."
                more={said('when')}>
                <Select id="notify-day-pick" label="Which day the daily briefing comes" value={s.briefing}
                  options={MODES} align="end"
                  onChange={(v) => change({ briefing: v }, 'when')} />
                <TimeField id="notify-time-pick" label="Time of the daily briefing" clearable={false}
                  value={`${two(s.briefing_hour)}:${two(s.briefing_minute || 0)}`}
                  onChange={(t) => {
                    const [h, m] = t.split(':').map(Number);
                    if (h !== s.briefing_hour || m !== (s.briefing_minute || 0)) {
                      change({ briefing_hour: h, briefing_minute: m }, 'when');
                    }
                  }} />
              </SettingRow>

              <SettingRow name="Include" nameId="notify-include"
                sub="The day’s stops and times are always included."
                more={(
                  <>
                    <ul className="set-checks" aria-labelledby="notify-include">
                      {SECTIONS.map((sec) => (
                        <li key={sec.id}>
                          <label className="set-check">
                            <input type="checkbox" checked={s.sections.includes(sec.id)}
                              aria-describedby={`notify-sec-${sec.id}`}
                              onChange={(e) => change({
                                sections: e.target.checked
                                  ? [...s.sections, sec.id]
                                  : s.sections.filter((x) => x !== sec.id),
                              }, 'sections')} />
                            <span>
                              {sec.label}
                              <span className="small muted" id={`notify-sec-${sec.id}`}>
                                {sec.sub}
                              </span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {said('sections')}
                  </>
                )} />

              <SettingRow name="Email theme" nameId="notify-theme"
                sub="Paper and Night are Wander’s own light and dark. In a mail app’s dark mode, a light theme turns dark too."
                more={said('theme')}>
                <Select id="notify-theme-pick" label="Email theme" value={s.email_theme}
                  options={THEME_OPTIONS} align="end"
                  onChange={(v) => change({ email_theme: v }, 'theme')} />
              </SettingRow>

              <SettingRow name="Preview"
                sub={tripId
                  ? 'Any day of this trip, as the email shows it, starting on the fullest one. It follows the settings above as you change them.'
                  : 'Any day of your trips, as the email shows it, starting on the fullest one. It follows the settings above as you change them.'}
                more={(
                  <>
                    {said('preview', 'pick', 'test')}
                    {mail ? (
                      <>
                        <div className="notify-pick">
                          {tripId ? null : (
                            <div className="notify-pick-field">
                              <label className="label" htmlFor="notify-preview-trip">Trip</label>
                              <Select id="notify-preview-trip" label="Trip to preview" value={String(preview.trip.id)}
                                options={tripOptions} searchable={tripOptions.length > 8}
                                onChange={(v) => act('preview', 'pick', { trip: v })} />
                            </div>
                          )}
                          <div className="notify-pick-field">
                            <label className="label" htmlFor="notify-preview-day">Day</label>
                            <Select id="notify-preview-day" label="Day to preview" value={preview.day}
                              options={dayOptions}
                              onChange={(v) => act('preview', 'pick', { trip: preview.trip.id, day: v })} />
                          </div>
                          <div className="notify-pick-field notify-pick-mode">
                            <label className="label" htmlFor="notify-preview-mode">Mail app</label>
                            <Select id="notify-preview-mode" label="Mail app in" value={appearance}
                              options={APPEARANCES} onChange={setAppearance} />
                          </div>
                          {spin('pick')}
                        </div>
                        <p className="small muted">{mail.subject}</p>
                        <iframe ref={frame} className="notify-preview card" title="Briefing preview"
                          srcDoc={opensOut(inMode(mail.html, appearance))} onLoad={fit} style={{ height: frameHeight }}
                          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
                      </>
                    ) : null}
                  </>
                )}>
                <button className="btn sm" type="button" disabled={!!busy} aria-expanded={!!preview}
                  onClick={() => (preview ? hidePreview() : act('preview', 'preview', tripId ? { trip: tripId } : {}))}>
                  {busy === 'preview' ? spin('preview') : <Eye size={15} aria-hidden="true" />}
                  {preview ? ' Hide preview' : ' Preview'}
                </button>
                {/* The day the preview shows, if it is open; else the fullest. */}
                <button className="btn sm" type="button" disabled={!!busy || !s.confirmed}
                  title={s.confirmed ? undefined : 'Confirm your address first'}
                  onClick={() => act('test', 'test', preview ? { trip: preview.trip.id, day: preview.day } : tripId ? { trip: tripId } : {})}>
                  {busy === 'test' ? spin('test') : <Send size={15} aria-hidden="true" />} Send test email
                </button>
              </SettingRow>
            </>
          ) : null}
        </SettingsGroup>
      ) : null}
    </>
  );
}
