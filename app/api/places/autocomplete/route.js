import { placesKey, notConfigured, placesFailure, suggestPlaces } from '@/lib/places';
import { notSignedIn, userFromRequest } from '@/lib/supabaseServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** What a search box's words so far could be, for the list under it. */
export async function POST(req) {
  // Signed-in readers only: every call here is billed by Google, and the app
  // only asks from pages behind sign-in (a published guide has its own route).
  if (!(await userFromRequest(req))) return notSignedIn();
  if (!placesKey()) return notConfigured();
  let body;
  try { body = (await req.json()) || {}; } catch (e) {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }
  const input = String(body.input || '').trim().slice(0, 120);
  if (input.length < 3) return Response.json({ suggestions: [] });
  // Where the reader is looking, so "station" means a station here.
  const near = Number.isFinite(Number(body.lat)) && Number.isFinite(Number(body.lng))
    ? { lat: Number(body.lat), lng: Number(body.lng), radius: Number(body.radius) || 3000 }
    : null;
  try {
    return Response.json({ suggestions: await suggestPlaces(input, near) });
  } catch (e) {
    return placesFailure(e, 'autocomplete');
  }
}
