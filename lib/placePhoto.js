/*
 * The widths a place photograph is fetched at.
 *
 * /api/places/photo is open to anyone, since an <img> cannot sign in, and
 * every width it is asked for is a separate fetch from Google, billed, and a
 * separate entry at the edge. Left free from 80 to 4800 pixels, one photograph
 * could be fetched 4,721 times by counting through the widths. So a picture
 * comes in one of these sizes, the ones the app draws at, and the route sends
 * any other width to the size above it.
 */
export const PHOTO_WIDTHS = [160, 240, 360, 420, 560, 640, 720, 800, 900, 1200, 1600, 2400, 3200, 4800];

/** The smallest of PHOTO_WIDTHS at least `w` wide, so a picture is never drawn soft. */
export function photoWidth(w) {
  const want = Number(w) || 420;
  return PHOTO_WIDTHS.find((size) => size >= want) || PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
}

/** The address of a Google place photograph, at the size that will be served. */
export function placePhotoURL(ref, w) {
  return `/api/places/photo?ref=${encodeURIComponent(ref || '')}&w=${photoWidth(w)}`;
}
