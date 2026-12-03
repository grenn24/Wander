/*
 * The pictures in a briefing: the trip's cover at its head, and a small
 * photograph beside each stop that has one, as the itinerary shows them.
 *
 * A mail app cannot crop a picture to a box (object-fit is ignored by most of
 * them, and a picture given both a width and a height is squashed), so each
 * is cut to its exact size on our side, by /api/notify/picture, at one of a
 * few fixed sizes. Fixed sizes also mean every email asking for the same
 * picture asks for the same URL, which the CDN then answers without going
 * back to Google.
 *
 * Pure, and shared by the email (lib/notify/email.js), which runs in the
 * browser for the Settings preview too, and by the route, which only serves
 * what passes these same checks.
 */

/** Each size the route cuts: what the email shows it at, twice that for sharp screens, and how wide to ask Google for. */
export const PICTURE_SIZES = {
  cover: { show: [720, 288], px: [1440, 576], fetch: 1600 },
  stop: { show: [64, 64], px: [128, 128], fetch: 400 },
  kid: { show: [44, 44], px: [88, 88], fetch: 400 },
};

/** At most this many stop photographs in one email: past it the rest go without. */
export const STOP_PICTURES = 8;

const PLACE_REF = /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/;
const COVER_PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9._-]{1,120}$/i;

/** A Google photograph reference as a picture, or null. */
export function placePicture(ref) {
  return typeof ref === 'string' && PLACE_REF.test(ref) ? { ref } : null;
}

/** A trip's cover as a picture: its own file, else the Google photograph it was given, else null. */
export function coverPicture(trip) {
  if (!trip) return null;
  if (typeof trip.cover_path === 'string' && COVER_PATH.test(trip.cover_path)) return { path: trip.cover_path };
  return placePicture(trip.cover_ref);
}

/** Where the email asks for a picture: `base` is the route's absolute URL (links.picture). */
export function pictureUrl(base, pic, size) {
  if (!base || !pic || !PICTURE_SIZES[size]) return '';
  if (pic.path) return `${base}?s=${size}&cover=${encodeURIComponent(pic.path)}`;
  if (pic.ref) return `${base}?s=${size}&ref=${encodeURIComponent(pic.ref)}`;
  return '';
}
