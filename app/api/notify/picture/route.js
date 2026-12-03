import sharp from 'sharp';
import { fetchPlacePhoto, placeOfPhoto, placesKey } from '@/lib/places';
import { coverFileURL } from '@/lib/tripCover';
import { PICTURE_SIZES, coverPicture, placePicture } from '@/lib/notify/pictures';

export const runtime = 'nodejs';

/*
 * A picture for an email, cut to the exact box the email shows it in
 * (lib/notify/pictures.js): a mail app will not crop one itself. Either a
 * Google photograph of a place (?ref=, as a stop or a trip keeps it) or a
 * trip's own cover (?cover=, a path in the public trip-covers bucket), at one
 * of the fixed sizes (?s=). Never an arbitrary URL, and never any other size,
 * so it can only ever cut what an email asks for.
 *
 * Opened by mail apps, which sign in to nothing, so like the app's own photo
 * route it is open. A picture that cannot be had is an empty, transparent
 * one, kept for no time at all: the email keeps its shape, with no broken
 * image in it, and the next open tries again.
 */

const BLANK = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const blank = () => new Response(BLANK, {
  headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store' },
});

async function source(q, fetchWidth) {
  const cover = coverPicture({ cover_path: q.get('cover') || '' });
  if (cover) {
    const url = coverFileURL(cover.path);
    return url ? fetch(url) : null;
  }
  const place = placePicture(q.get('ref') || '');
  if (place && placeOfPhoto(place.ref) && placesKey()) return fetchPlacePhoto(place.ref, fetchWidth);
  return null;
}

export async function GET(req) {
  const q = new URL(req.url).searchParams;
  const size = PICTURE_SIZES[q.get('s')];
  if (!size || (!q.get('cover') && !q.get('ref'))) return new Response('Bad picture.', { status: 400 });
  if (q.get('cover') ? !coverPicture({ cover_path: q.get('cover') }) : !placePicture(q.get('ref'))) {
    return new Response('Bad picture.', { status: 400 });
  }

  try {
    const upstream = await source(q, size.fetch);
    if (!upstream || !upstream.ok) return blank();
    const [width, height] = size.px;
    const bytes = await sharp(Buffer.from(await upstream.arrayBuffer()))
      .rotate() // as the camera held it
      .resize(width, height, { fit: 'cover', position: sharp.strategy.attention })
      .jpeg({ quality: 80, progressive: true, mozjpeg: true })
      .toBuffer();
    return new Response(bytes, {
      headers: {
        'Content-Type': 'image/jpeg',
        // As the app's own photo route keeps them: the bytes behind a reference
        // or a cover's path never change, and a month at the edge is as long as
        // Google's terms allow its content to be held.
        'Cache-Control': 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800, immutable',
      },
    });
  } catch (e) {
    console.error('[notify/picture]', (e && e.message) || e);
    return blank();
  }
}
