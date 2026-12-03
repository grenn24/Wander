import { fetchPlacePhoto, placeOfPhoto, placesKey } from '@/lib/places';

export const runtime = 'nodejs';

/**
 * Streams a place photo through the server so the Places key never reaches the
 * browser. `ref` is a Google photo resource name, stored on the activity.
 *
 * Photo bytes are immutable for a given reference, so they cache hard; only the
 * signed URL behind them is short-lived, which is why the reference is what
 * gets stored rather than a URL.
 */
export async function GET(req) {
  const key = placesKey();
  if (!key) return new Response('Place photos are not configured.', { status: 503 });

  const { searchParams } = new URL(req.url);
  const ref = searchParams.get('ref') || '';
  // Google serves up to 4800 pixels; the viewer asks for as much as the
  // screen can show, and a cap at 1600 made full-screen photographs soft.
  const width = Math.min(4800, Math.max(80, Number(searchParams.get('w')) || 400));

  // Only ever a Google photo resource name — never an arbitrary URL.
  if (!placeOfPhoto(ref)) return new Response('Bad photo reference.', { status: 400 });

  let upstream;
  try {
    // A stale reference comes back as the place's current lead photo (lib/places).
    upstream = await fetchPlacePhoto(ref, width);
  } catch (e) {
    return new Response('Could not fetch the photo.', { status: 502 });
  }
  if (!upstream.ok) return new Response('Photo unavailable.', { status: upstream.status });

  return new Response(upstream.body, {
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
      /*
       * A week in the browser, and a week beyond it in which a photo already
       * held is drawn at once and refreshed behind the reader, so a list of
       * trips comes back with its pictures rather than a row of placeholders.
       * A month at the edge, which is as long as Google's terms allow its
       * content to be held; a fortnight in the browser stays well inside that.
       * The bytes behind a reference do not change, so every reader after the
       * first is served without touching Google at all — most of the saving in
       * this app, since a trip with twenty stops paints twenty thumbnails.
       */
      'Cache-Control': 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800, immutable',
    },
  });
}
