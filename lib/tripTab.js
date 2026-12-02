/*
 * The tab each trip was last left on, so opening it again from the trip list
 * or the globe lands where you were (the map, say) rather than back on the
 * Assistant. A trip with nothing remembered — a new one, a just-joined one, or
 * one on a different browser — still opens on the Assistant.
 *
 * Kept per browser in localStorage, one small map for all trips, trimmed to
 * the most recently used so it cannot grow without bound.
 */
export const TRIP_TAB_KEY = 'wander-trip-tabs-v1';
export const TRIP_TAB_LIMIT = 50;

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(TRIP_TAB_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** The remembered tab for a trip, or null when there is none worth trusting. */
export function readTripTab(storage, tripId, allowed) {
  if (!tripId) return null;
  const tab = readAll(storage)[tripId];
  return typeof tab === 'string' && (!allowed || allowed.includes(tab)) ? tab : null;
}

/** Remember the tab a trip is on; the latest trip moves to the end. */
export function writeTripTab(storage, tripId, tab) {
  if (!storage || !tripId || !tab) return;
  const all = readAll(storage);
  if (all[tripId] === tab) return;
  delete all[tripId];
  all[tripId] = tab;
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - TRIP_TAB_LIMIT))) delete all[id];
  try { storage.setItem(TRIP_TAB_KEY, JSON.stringify(all)); } catch { /* not remembered */ }
}
