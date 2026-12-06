import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { MAX_PLACES, outlookFor, parsePlaceKey } from '@/lib/weather';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/*
 * The forecast for the itinerary's day headers (lib/weather.js): `at` is a
 * list of rounded places, "35.68,139.76;34.99,135.75". Signed in only: it is
 * the app's, not a public weather service.
 */
export async function GET(req) {
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();
  const at = String(new URL(req.url).searchParams.get('at') || '');
  const keys = [...new Set(at.split(';').filter(Boolean))];
  if (!keys.length || keys.length > MAX_PLACES || !keys.every(parsePlaceKey)) {
    return Response.json({ error: 'Which places?' }, { status: 400 });
  }
  const places = await outlookFor(keys);
  return Response.json({ places }, { headers: { 'Cache-Control': 'private, max-age=600' } });
}
