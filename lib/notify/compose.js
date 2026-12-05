import { renderBriefing } from './render.js';
import { fetchWeather, weatherPoint } from './weather.js';
import { itineraryEntries } from '../lodging.js';

/*
 * A briefing from the database to an email: the server's half of
 * lib/notify/briefing.js, shared by the schedule (app/api/notify/tick) and by
 * Preview and Send me one on the Settings page (app/api/notify).
 *
 * Runs with the service role, which row level security does not stop, so the
 * callers decide whose trips these are; this only ever reads the one trip it
 * is given.
 */

const ACTIVITY_COLUMNS = 'id, day, start_time, end_time, title, category, subtype, location, lat, lng, '
  + 'booking_ref, notes, sort_order, details, parent_id, photo_ref';

/** Where links in an email point: SITE_URL if set, else wherever this request came in. */
export function siteOrigin(req) {
  const env = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//.test(env)) return env;
  return new URL(req.url).origin;
}

export function mailLinks(origin, tripId, token) {
  const t = encodeURIComponent(token || '');
  return {
    trip: `${origin}/trips/${tripId}/itinerary`,
    map: `${origin}/trips/${tripId}/map`,
    packing: `${origin}/trips/${tripId}/packing`,
    notes: `${origin}/trips/${tripId}/notes`,
    // Pictures, cut to size for an email (lib/notify/pictures.js).
    picture: `${origin}/api/notify/picture`,
    settings: `${origin}/account?section=notifications`,
    unsubscribe: `${origin}/notifications?unsubscribe=${t}`,
    // RFC 8058 one-click: mail clients POST here themselves, with no page.
    oneClick: `${origin}/api/notify/link?do=unsubscribe&t=${t}`,
  };
}

/** A trip's activities and packing list, read once however many people it briefs. */
export async function loadTripData(db, tripId) {
  const [acts, pack] = await Promise.all([
    db.from('activities').select(ACTIVITY_COLUMNS).eq('trip_id', tripId),
    db.from('packing_items').select('label, packed').eq('trip_id', tripId),
  ]);
  if (acts.error) throw new Error(acts.error.message);
  return { activities: acts.data || [], packing: pack.error ? [] : (pack.data || []) };
}

/**
 * The same for several trips in two reads, as a Map of trip id to
 * { activities, packing }: what the preview looks through for its day.
 */
export async function loadTripsData(db, tripIds) {
  const out = new Map(tripIds.map((id) => [id, { activities: [], packing: [] }]));
  if (!tripIds.length) return out;
  const [acts, pack] = await Promise.all([
    db.from('activities').select(`${ACTIVITY_COLUMNS}, trip_id`).in('trip_id', tripIds),
    db.from('packing_items').select('label, packed, trip_id').in('trip_id', tripIds),
  ]);
  if (acts.error) throw new Error(acts.error.message);
  for (const { trip_id: id, ...a } of acts.data || []) out.get(id).activities.push(a);
  for (const { trip_id: id, ...p } of (pack.error ? [] : pack.data) || []) out.get(id).packing.push(p);
  return out;
}

/**
 * The forecast for where a day's stops are, or null. `cache` is shared across
 * a run so a trip's forecast is fetched once, not once per traveller.
 */
export async function dayForecast(data, day, cache = new Map()) {
  const point = weatherPoint(itineraryEntries(data.activities), day);
  if (!point) return null;
  const key = `${point.lat.toFixed(2)},${point.lng.toFixed(2)},${day}`;
  if (!cache.has(key)) cache.set(key, fetchWeather({ ...point, day }));
  return cache.get(key);
}

/**
 * { subject, html, text, headers, model } for one person's briefing of one
 * trip day. `weather` is a Map shared across a run so a trip's forecast is
 * fetched once, not once per traveller.
 */
export async function composeBriefing({ trip, data, day, settings, origin, clock, weather = new Map() }) {
  const forecast = (settings.sections || []).includes('weather') ? await dayForecast(data, day, weather) : null;
  const links = mailLinks(origin, trip.id, settings.token);
  return {
    ...renderBriefing({ trip, data, day, settings, forecast, links, clock }),
    headers: {
      'List-Unsubscribe': `<${links.oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
