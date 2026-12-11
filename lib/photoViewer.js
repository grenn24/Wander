import { imageURL, QUALITY } from '@/lib/guideFormat';
import { placePhotoURL } from '@/lib/placePhoto';

/**
 * Where the photo viewer (components/Lightbox) gets its pictures, and a way to
 * start fetching one before it is opened.
 *
 * Kept out of the component so a plain-DOM opener — the map's popup card —
 * can warm a photo too. Whatever is warmed here must be the exact URL the
 * viewer will ask for, byte for byte, or the warm is a cache miss.
 */

/*
 * The width the strips already ask for. Reusing the exact number means the
 * small copy of a photo is in the browser's cache before the viewer opens —
 * it was fetched to draw the thumbnail.
 */
export const THUMB = 420;

/**
 * A library photograph at a width, in whichever way its library asks for one.
 * The strip's small copies stay at the page's quality; anything bigger is what
 * the viewer is for, so it is the best there is.
 */
export const sized = (photo, w) => imageURL(photo, w, w > THUMB ? QUALITY.best : QUALITY.page);

/**
 * How big the full copy needs to be, snapped to a few sizes.
 *
 * A phone was being sent a 1600-pixel image to show in 375 points, which is
 * most of the wait for no visible gain. A large screen, though, was being sent
 * the same 1600 pixels to fill 2500 — which is what made photographs look soft
 * at full screen. Snapped rather than exact so that two devices a few pixels
 * apart share one cached image instead of each warming their own.
 */
export function fullWidth() {
  if (typeof window === 'undefined') return 1200;
  const want = window.innerWidth * Math.min(2, window.devicePixelRatio || 1);
  return want <= 800 ? 800 : want <= 1200 ? 1200 : want <= 1600 ? 1600 : want <= 2400 ? 2400 : 3200;
}

/*
 * Three kinds of picture end up in the viewer. A place photograph is a Google
 * reference and has to be fetched at a size; a library photograph is a link
 * its library sizes; a picture someone attached is already a URL with no size
 * to ask for. All three are just a src by the time they reach an <img>.
 */
export function photoSrc(p, w) {
  if (p && p.url) return p.url;
  if (p && p.raw) return sized(p, w);
  return placePhotoURL(p && p.ref, w);
}

/*
 * The last few pictures warmed, held so the browser keeps them in memory: a
 * picture still held is complete the moment the viewer's <img> asks for it,
 * which is what lets the viewer draw it in the same frame as the click.
 */
const held = new Map();
const HOLD = 8;

/**
 * Start fetching the full-size copy of a photo the viewer is about to show.
 *
 * Only ever the one photo something is pointing at: a place photograph costs a
 * Google call the first time any reader asks for it, so warming every picture
 * on screen would pay for many that are never opened.
 */
export function warmPhoto(p) {
  if (typeof window === 'undefined' || !p || p.url || !(p.raw || p.ref)) return;
  const src = photoSrc(p, fullWidth());
  if (held.has(src)) {
    // Most recent last, so the oldest is the one let go.
    const img = held.get(src);
    held.delete(src); held.set(src, img);
    return;
  }
  const img = new Image();
  img.src = src;
  held.set(src, img);
  if (held.size > HOLD) held.delete(held.keys().next().value);
}

/*
 * A pointer resting on a photo, rather than passing over it on the way to
 * something else. Pressing warms at once; resting warms after a beat, so a
 * sweep across a grid of pictures does not fetch every one of them.
 *
 * Not a finger: one lands on a photo to start every scroll through a list of
 * them, and a tap buys only a tenth of a second anyway.
 */
const DWELL = 90;
let soon = 0;

/** Whether a pointer event is one to warm on. */
export const mayWarm = (e) => !e || e.pointerType !== 'touch';

export function warmSoon(p) {
  clearTimeout(soon);
  soon = setTimeout(() => warmPhoto(p), DWELL);
}

export function warmCancel() {
  clearTimeout(soon);
}

/** Props for a button that opens the viewer on `p`. */
export function warmOn(p) {
  return {
    onPointerEnter: (e) => { if (mayWarm(e)) warmSoon(p); },
    onPointerLeave: warmCancel,
    onFocus: () => warmSoon(p),
    onPointerDown: (e) => { if (mayWarm(e)) warmPhoto(p); },
  };
}
