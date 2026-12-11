import { leadPhoto, photoMedia, photoStale, placeOfPhoto, placesKey } from '@/lib/places';
import { photoWidth, placePhotoURL } from '@/lib/placePhoto';

export const runtime = 'nodejs';

/**
 * Streams a place photo through the server so the Places key never reaches the
 * browser. `ref` is a Google photo resource name, stored on the activity.
 *
 * Photo bytes are immutable for a given reference, so they cache hard; only the
 * signed URL behind them is short-lived, which is why the reference is what
 * gets stored rather than a URL.
 *
 * Open to anyone: an <img> cannot sign in, and a published guide's photographs
 * are for readers who have no account. So every address this answers with a
 * photograph is one the edge can keep for a month, and there are only so many
 * of them per place: any other address is sent on to one of those, and a
 * redirect costs Google nothing.
 */
const KEEP = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800, immutable';

function sendTo(req, path, cache) {
  return new Response(null, {
    status: 308,
    headers: { Location: new URL(path, req.url).toString(), 'Cache-Control': cache },
  });
}

export async function GET(req) {
  if (!placesKey()) return new Response('Place photos are not configured.', { status: 503 });

  const url = new URL(req.url);
  const ref = url.searchParams.get('ref') || '';
  // Only ever a Google photo resource name — never an arbitrary URL.
  if (!placeOfPhoto(ref)) return new Response('Bad photo reference.', { status: 400 });

  /*
   * One address per photograph and size. The edge keeps a photograph by its
   * exact address, so the same one asked for at another width, with its
   * parameters the other way round, spelt with other escapes or with one more
   * parameter would each be fetched from Google again. The app asks for the
   * one address itself (lib/placePhoto); anything else is sent on to it.
   */
  const width = photoWidth(url.searchParams.get('w'));
  const canonical = placePhotoURL(ref, width);
  if (url.pathname + url.search !== canonical) return sendTo(req, canonical, KEEP);

  let upstream;
  try {
    upstream = await photoMedia(ref, width);
    /*
     * A stale reference goes to the place's current lead photograph
     * (lib/places), by its own address. Kept there, it is fetched once for
     * every stale reference to the place, and a made-up one costs only the
     * lookup, which is cached for hours, not another photograph from Google.
     * A day, since the lead photograph can change.
     */
    if (photoStale(upstream)) {
      const fresh = await leadPhoto(placeOfPhoto(ref)).catch(() => '');
      if (fresh && fresh !== ref) {
        return sendTo(req, placePhotoURL(fresh, width), 'public, max-age=86400, s-maxage=86400');
      }
    }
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
      'Cache-Control': KEEP,
    },
  });
}
