/**
 * Which pictures a place's card draws, and in what state (components/PlacePanel).
 *
 * The card used to draw nothing it could not get from Place Details, which is
 * a round trip before a single picture is named and another before any is
 * drawn. A stop's lead photo, known from the start, was shown and then thrown
 * away when Details came: Details names the same photographs under new
 * references (they carry a per-response token), so the card fetched them all
 * again. That second wait was the one people saw.
 *
 * Now what came with the place is drawn from the first frame and kept:
 *
 *   - a search's photographs, with who took them, are the place's photographs;
 *     Details would name the same ones, and switching would fetch every one
 *     of them twice.
 *   - a stop has only its lead. The rest come from Details, and the lead stays
 *     under Details' first until that copy is in. It is the same picture, so
 *     nothing is seen to change; and if Google's lead has moved on since, the
 *     new one simply lands over the old.
 *
 * While Details is out, the places its pictures will take are held, so the
 * card does not reflow when they land.
 */

export const GALLERY = 5;

const listed = (list) => Array.isArray(list) ? list.filter((p) => p && p.ref) : [];

/**
 *   place    { photo_ref, photos }
 *   details  Place Details, or null while it is out (or failed)
 *   loading  whether Details is still to come
 *   broken   refs that would not load, which leave rather than show as holes
 *
 * Gives the photos to draw (all of them, for the viewer), the lead to keep
 * under the first while its copy comes, and how many places to hold.
 */
export function galleryOf({ place, details = null, loading = false, broken = {} }) {
  const ok = (p) => !broken[p.ref];
  const came = listed(place && place.photos);
  const lead = (place && place.photo_ref) || '';
  const fromDetails = listed(details && details.photos);

  const photos = (came.length ? came
    : fromDetails.length ? fromDetails
      : lead ? [{ ref: lead, author: '', authorUri: '' }] : []).filter(ok);

  const under = !came.length && lead && !broken[lead] && photos.length && photos[0].ref !== lead ? lead : '';
  const waiting = loading && !came.length ? Math.max(0, GALLERY - photos.length) : 0;
  return { photos, under, waiting };
}
