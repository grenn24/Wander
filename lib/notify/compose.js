import { buildBriefing } from './briefing.js';
import { briefingEmail } from './email.js';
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
  + 'booking_ref, notes, sort_order, details, parent_id';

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
 * { subject, html, text, headers, model } for one person's briefing of one
 * trip day. `weather` is a Map shared across a run so a trip's forecast is
 * fetched once, not once per traveller.
 */
export async function composeBriefing({ trip, data, day, settings, origin, weather = new Map() }) {
  const sections = settings.sections || [];
  let forecast = null;
  if (sections.includes('weather')) {
    const point = weatherPoint(itineraryEntries(data.activities), day);
    if (point) {
      const key = `${point.lat.toFixed(2)},${point.lng.toFixed(2)},${day}`;
      if (!weather.has(key)) weather.set(key, fetchWeather({ ...point, day }));
      forecast = await weather.get(key);
    }
  }
  const model = buildBriefing({
    trip, activities: data.activities, packing: data.packing, day, sections, weather: forecast,
  });
  const links = mailLinks(origin, trip.id, settings.token);
  const mail = briefingEmail(model, { links, mode: settings.briefing === 'evening' ? 'evening' : 'morning' });
  return {
    ...mail,
    model,
    headers: {
      'List-Unsubscribe': `<${links.oneClick}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}
