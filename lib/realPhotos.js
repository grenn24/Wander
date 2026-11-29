/**
 * Real photographs for what the Assistant writes: the fourth shared check,
 * beside real flights (lib/realFlights.js), exact places (lib/places.js) and
 * real hotels (lib/realStays.js).
 *
 * A model can name a place to picture; it cannot see it. Google Places can:
 * the place's own lead photograph, with the photographer to credit. Server
 * only.
 *
 * What comes back is a reference to the photograph, never its bytes. Google
 * lets the app keep a place's photo name and show it through our own route
 * (/api/places/photo, which also replaces a reference that has gone stale),
 * not keep copies of its photographs.
 *
 *   findPhotos   place descriptions in, a Map of description -> photo (or
 *                null when none was found). At most MAX searches, each paid
 *                for, so repeats are asked once. Never throws.
 */
import { placesKey, searchPlaces } from './places.js';

// As many as a proposal has notes (lib/deskAsk.js, MAX_DESK_NOTES).
export const MAX_PHOTO_SEARCHES = 12;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
/** How a description is written as a key of what findPhotos returns. */
export const photoKey = (q) => clip(q, 160);

/** The photograph a place search found, as a desk note keeps it. */
export function photoOf(hit) {
  if (!hit || !hit.photo_ref) return null;
  const shot = (hit.photos || []).find((p) => p.ref === hit.photo_ref) || (hit.photos || [])[0] || {};
  return {
    ref: hit.photo_ref,
    author: clip(shot.author, 120),
    authorUri: /^https:\/\//.test(shot.authorUri || '') ? clip(shot.authorUri, 300) : '',
    place: clip(hit.name, 120),
  };
}

const words = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().match(/[a-z0-9]{3,}/g) || [];

/*
 * The search result to picture, never another branch of the same chain. A
 * search for "MoMA Design Store Ginza Loft" can rank the Ikebukuro store
 * first, whose name matches better than Ginza Loft's own. So the words of the
 * description that name a place in some result's address ("ginza") decide:
 * the result whose address has the most of them, Google's order otherwise.
 */
export function pickHit(query, hits) {
  const usable = (hits || []).filter((h) => h && h.photo_ref);
  if (!usable.length) return null;
  const addresses = usable.map((h) => new Set(words(h.label)));
  const local = [...new Set(words(query))].filter((w) => addresses.some((a) => a.has(w)));
  const score = (i) => local.filter((w) => addresses[i].has(w)).length;
  let best = 0;
  usable.forEach((h, i) => { if (score(i) > score(best)) best = i; });
  return usable[best];
}

export async function findPhotos(queries, near = null, { search = searchPlaces, configured = placesKey } = {}) {
  const out = new Map();
  const wanted = [...new Set((queries || []).map((q) => clip(q, 160)).filter(Boolean))];
  wanted.forEach((q) => out.set(q, null));
  if (!wanted.length || !configured()) return out;
  await Promise.all(wanted.slice(0, MAX_PHOTO_SEARCHES).map(async (q) => {
    try {
      out.set(q, photoOf(pickHit(q, await search(q, 5, near))));
    } catch (e) {
      console.error(`[photos] "${q}" failed:`, (e && e.message) || e);
    }
  }));
  return out;
}
