import { placesKey, notConfigured, placesFailure, placeDetails } from '@/lib/places';
import { notSignedIn, userFromRequest } from '@/lib/supabaseServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** What Google knows about a place: its photographs, its rating, its reviews. */
export async function GET(req) {
  // Signed-in readers only: every call here is billed by Google, and the app
  // only asks from pages behind sign-in (a published guide has its own route).
  if (!(await userFromRequest(req))) return notSignedIn();
  if (!placesKey()) return notConfigured();
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('place_id') || '';
  // Google place ids are opaque tokens; anything else is not one, and this
  // value goes into a URL path.
  if (!/^[A-Za-z0-9_-]{6,255}$/.test(id)) {
    return Response.json({ error: 'Need a place.' }, { status: 400 });
  }
  try {
    /*
     * Kept for six hours, keyed by the place, so it is "once per place" rather
     * than "once per person per open": Place Details bills per request and
     * used to fire every time anyone opened an activity with a pin. Not at the
     * edge any more, which keeps nothing for a signed-in request, but Google's
     * answer in Next's data cache (lib/places placeDetails), shared by every
     * reader. The browser keeps its own copy for an hour.
     */
    return Response.json(await placeDetails(id), {
      headers: { 'Cache-Control': 'private, max-age=3600' },
    });
  } catch (e) {
    return placesFailure(e, 'details');
  }
}
