'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { TriangleAlert, UserCog } from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import Switch from '@/components/Switch';
import { SettingsGroup, SettingRow } from '@/components/SettingRow';
import Waiting, { Skel } from '@/components/Waiting';
import { BRIEFING_DAYS, NOTIFY_CHANNEL, notifyApi } from '@/lib/notify/client';
import { fmtTime } from '@/lib/util';

/*
 * Trip settings → Notifications: whether this trip's daily briefing comes to
 * you (trip_members.notify, each person's own), and nothing of the account's.
 * When it comes and what is in it are the same for every trip and are set in
 * Settings → Notifications: shown here, changed there. The two places share a
 * channel, so this trip's switch turned in one is turned in the other.
 */
const SETTINGS = '/account?section=notifications';
const two = (n) => String(n).padStart(2, '0');

export default function TripNotifications({ trip }) {
  const { supabase, user } = useApp();
  const uid = user && user.id;
  const tripId = trip && trip.id;
  const [s, setS] = useState(null);
  const [mine, setMine] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!uid) return undefined;
    let live = true;
    notifyApi('GET')
      .then(({ ok, json }) => { if (live) { if (ok) setS(json); else setError(json.error || 'Could not load.'); } })
      .catch(() => live && setError('Could not reach Wander.'));
    return () => { live = false; };
  }, [uid]);

  useEffect(() => {
    if (!supabase || !uid || !tripId) return undefined;
    let live = true;
    (async () => {
      const { data, error: err } = await supabase.from('trip_members')
        .select('notify').eq('trip_id', tripId).eq('user_id', uid).maybeSingle();
      if (!live) return;
      if (err || !data) setError('Could not load. Reopen Trip settings.');
      else setMine(data.notify !== false);
    })();
    return () => { live = false; };
  }, [supabase, uid, tripId]);

  const channel = useRef(null);
  useEffect(() => {
    if (!uid || typeof BroadcastChannel === 'undefined') return undefined;
    const ch = new BroadcastChannel(NOTIFY_CHANNEL);
    channel.current = ch;
    ch.onmessage = ({ data }) => {
      if (!data || data.uid !== uid) return;
      if (data.kind === 'settings' && data.settings) setS(data.settings);
      if (data.kind === 'trip' && data.tripId === tripId) setMine(data.notify);
    };
    return () => { ch.close(); channel.current = null; };
  }, [uid, tripId]);

  async function turn(notify) {
    setError('');
    setMine(notify);
    const { error: err } = await supabase.from('trip_members').update({ notify })
      .eq('trip_id', tripId).eq('user_id', uid);
    if (err) { setMine(!notify); setError('Could not save. Try again.'); return; }
    try { if (channel.current) channel.current.postMessage({ kind: 'trip', tripId, notify, uid }); } catch { /* Settings loads it afresh anyway */ }
  }

  // Named for where it goes: inside Trip settings, a bare "Settings" reads as
  // this same window. The icon is the account menu's Settings icon.
  const open = (
    <Link className="btn sm" href={SETTINGS}>
      <UserCog size={14} aria-hidden="true" /> Account settings
    </Link>
  );
  const problem = error ? <p className="err" role="alert"><TriangleAlert size={14} /> {error}</p> : null;
  const loading = !error && (!s || (s.available && s.enabled && mine === null));
  // The switch's label is its accessible name, so it says what and to whom.
  const NAME = 'Email me for this trip';

  let row;
  if (loading) {
    row = (
      <>
        <SettingRow name={NAME}><Skel className="skel-switch" /></SettingRow>
        <SettingRow name="Delivery"
          sub={<Waiting label="Checking your notifications"><Skel className="skel-line" w="min(200px, 70%)" /></Waiting>} />
      </>
    );
  } else if (!s) {
    row = <SettingRow name={NAME} more={problem} />;
  } else if (!s.available) {
    row = <SettingRow name={NAME} sub="Not available yet." />;
  } else if (!s.enabled || s.briefing === 'off') {
    row = <SettingRow name={NAME} sub="Off for all trips.">{open}</SettingRow>;
  } else if (s.pending) {
    row = <SettingRow name={NAME} sub="Confirm your email first.">{open}</SettingRow>;
  } else {
    // The account's day and time, on their own row: Settings' word for them,
    // shown here and changed there.
    const day = (BRIEFING_DAYS.find((d) => d.value === s.briefing) || BRIEFING_DAYS[0]).label;
    const at = fmtTime(`${two(s.briefing_hour)}:${two(s.briefing_minute || 0)}`);
    row = (
      <>
        <SettingRow name={NAME} nameId="notify-this-trip" more={problem}>
          {mine === null ? null : <Switch checked={mine} labelledBy="notify-this-trip" onChange={turn} />}
        </SettingRow>
        <SettingRow name="Delivery" sub={`${day}, ${at}, for all trips.`}>{open}</SettingRow>
      </>
    );
  }

  return (
    <SettingsGroup id="trip-notify" title="Daily briefing" hint="Only affects you.">
      {row}
    </SettingsGroup>
  );
}
