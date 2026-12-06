import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { MAX_PLACES, addDay, isDay, outlookFor, parsePlaceKey } from '@/lib/weather';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * The weather for the itinerary's day headers (lib/weather.js): `at` is a list
 * of rounded places, "35.68,139.76;34.99,135.75", and `from`/`to` the days
 * asked about, past ones included. Signed in only: it is the app's, not a
 * public weather service.
 */
export async function GET(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  const q = new URL(req.url).searchParams;
  const keys = [...new Set(String(q.get('at') || '').split(';').filter(Boolean))];
  if (!keys.length || keys.length > MAX_PLACES || !keys.every(parsePlaceKey)) {
    return Response.json({ error: 'Which places?' }, { status: 400 });
  }
  const from = q.get('from');
  const to = q.get('to');
  // A trip, not a century: a range longer than a year is not one.
  if ((from || to) && (!isDay(from) || !isDay(to) || from > to || addDay(from, 400) < to)) {
    return Response.json({ error: 'Which days?' }, { status: 400 });
  }
  const places = await outlookFor(keys, { from, to });
  return Response.json({ places }, { headers: { 'Cache-Control': 'private, max-age=600' } });
}
