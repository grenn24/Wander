/*
 * A request handed from the command bar to the trip Assistant.
 *
 * The bar edits the plan, the desk, the packing list and the notes. A
 * question, money spent, files on stops, or a request that mixes these is
 * the Assistant's (lib/tripEdits.js, `route`), so the bar offers to ask it
 * there: what was typed, and any pictures, are kept in the tab for a moment
 * and the Assistant asks them in a new chat (components/TripAsk.jsx).
 *
 * Not under "wander:ask", which signing out clears with the chats: this is
 * gone a moment later anyway.
 */
export const HANDOFF_EVENT = 'wander:handoff';
const key = (tripId) => `wander:handoff:${tripId}`;
// Long enough for the page to load, short enough that a stale one never asks.
const FRESH_MS = 60000;

/**
 * Keep it for the Assistant. Pictures are `{ url, name }`, as the bar holds
 * them; `brief` is what was typed with the pictures read into words, for
 * when they are too big for the tab to keep.
 */
export function handOff(tripId, { text = '', pictures = [], brief = '' } = {}) {
  const at = Date.now();
  const keep = (words, pics) => sessionStorage.setItem(key(tripId), JSON.stringify({ text: words, pictures: pics, at }));
  try {
    keep(text, pictures);
  } catch {
    try { keep(pictures.length && brief ? brief : text, []); } catch { return false; }
  }
  window.dispatchEvent(new CustomEvent(HANDOFF_EVENT, { detail: tripId }));
  return true;
}

/** What was handed over for this trip, once, if it is fresh. */
export function takeHandoff(tripId) {
  let got = null;
  try {
    got = JSON.parse(sessionStorage.getItem(key(tripId)) || 'null');
    sessionStorage.removeItem(key(tripId));
  } catch { return null; }
  if (!got || !(Date.now() - Number(got.at) < FRESH_MS)) return null;
  const text = String(got.text || '').trim();
  const pictures = (Array.isArray(got.pictures) ? got.pictures : [])
    .filter((p) => p && /^data:image\//.test(String(p.url || '')));
  return text || pictures.length ? { text, pictures } : null;
}
