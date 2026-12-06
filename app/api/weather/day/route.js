import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { dayDetail, isDay, parsePlaceKey } from '@/lib/weather';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * One day's weather in full, for the panel a day header's weather opens
 * (lib/weather.js dayDetail): `at` is one rounded place, `day` the date.
 * `{ day: null }` when Open-Meteo has nothing for it.
 */
export async function GET(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  const q = new URL(req.url).searchParams;
  const at = q.get('at');
  const day = q.get('day');
  if (!parsePlaceKey(at) || !isDay(day)) {
    return Response.json({ error: 'Which place and day?' }, { status: 400 });
  }
  const detail = await dayDetail(at, day);
  return Response.json({ day: detail }, { headers: { 'Cache-Control': 'private, max-age=600' } });
}
