import { unstable_cache } from 'next/cache';
import { guideDoc } from '@/lib/guideStore';
import { placesKey, notConfigured, placesFailure, placeDetails, searchPlaces } from '@/lib/places';

export const runtime = 'nodejs';

/*
 * Kept on the server by the guide and the place, not only at the edge. The
 * edge keeps an answer by its exact address, and the same place asked for
 * with a query string on the end, or spelt with other escapes, is another
 * address: without this each of those would search Google again.
 */
const lookUp = unstable_cache(async (slug, id, placeId, q) => {
  let found = placeId;
  if (!found && q) {
    const [hit] = await searchPlaces(q, 1);
    found = hit && hit.place_id;
  }
  const details = found ? await placeDetails(found) : null;
  return { photos: (details && details.photos) || [], mapsUri: (details && details.mapsUri) || '' };
}, ['guide-place'], { revalidate: 21600 });

/**
 * One of a published guide's places, for its card on the guide's page
 * (components/GuideJournal): its photographs and its Google Maps link.
 *
 * Open to readers with no account, unlike /api/places/details, which needs a
 * signed-in reader because it will look up any place on Earth. This one looks
 * up only the places the guide names, so what it can cost is bounded by the
 * guides there are, and each answer is kept for six hours for everyone. Only
 * cached, never written down: a guide keeps a place's ID and no more.
 */
export async function GET(req, { params }) {
  const { slug, id } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(slug || '') || !/^[A-Za-z0-9_-]{1,40}$/.test(id || '')) {
    return Response.json({ error: 'No such place.' }, { status: 404 });
  }
  const doc = await guideDoc(slug);
  const place = doc && (doc.places || []).find((p) => p.id === id);
  if (!place) return Response.json({ error: 'No such place.' }, { status: 404 });
  if (!placesKey()) return notConfigured();

  try {
    return Response.json(await lookUp(slug, id, place.place_id || '', place.q || ''), {
      headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=21600, stale-while-revalidate=86400' },
    });
  } catch (e) {
    return placesFailure(e, 'guide place');
  }
}
