import { after } from 'next/server';
import { railTransit } from './railTransit.js';
import { computeRoute, routesKey } from './routes.js';
import { cachedRoute, keepRoute, routeCacheKey } from './routeCache.js';
import { airports, airportOf } from './airports.js';
import { resolveMany, placesKey } from './places.js';
import { haversine, activityEnd, pinOf } from './points.js';
import {
  estimateMinutes, nearOwn, realRoute, suggestMode,
} from './travel.js';

/**
 * The lookups behind the travel check (lib/travelFit.js): how long a hop
 * takes, where a flight's airports are, and where a stop not yet saved is.
 * Server only; loaded when used, so the tests hand the check their own.
 */

const WAIT_MS = 6000;

function within(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => clearTimeout(timer));
}

/** Google's route, from the shared cache or kept in it for the next to ask. */
async function googleRoute(from, to, mode) {
  if (!routesKey()) return null;
  const key = routeCacheKey(from, to, mode);
  const kept = await cachedRoute(key);
  if (kept) return kept;
  const answer = await computeRoute({ from, to, mode });
  // Kept once the answer has gone. Outside a request there is no "after".
  try { after(() => keepRoute(key, answer)); } catch { void keepRoute(key, answer); }
  return answer;
}

const minutesOf = (answer) => Math.max(1, Math.round(answer.seconds / 60));

/**
 * Minutes from one point to another, door to door, the way the itinerary
 * shows first (suggestMode, lib/travel.js): on foot when it is near, by train
 * or bus when it is not, never the quicker drive, which is a taxi nobody
 * planned. The same routes and the same cache as the itinerary's, so the gap
 * a day is given is the one it is then shown to need. Where no train or bus
 * goes, the drive; where nothing can be asked, the app's own estimate.
 */
export async function travelMinutes(from, to) {
  const km = haversine(from.lat, from.lng, to.lat, to.lng);
  const mode = suggestMode(km);
  const rough = estimateMinutes(km, mode);
  const ask = async () => {
    // Trains in Japan, which Google does not have (lib/railTransit.js).
    if (mode === 'TRANSIT' && nearOwn(from) && nearOwn(to)) {
      const own = await railTransit({ from, to }).catch(() => null);
      if (own && own.found && Number.isFinite(own.seconds)) return minutesOf(own);
      return rough;
    }
    const first = await googleRoute(from, to, mode).catch(() => null);
    if (realRoute(first)) return minutesOf(first);
    if (mode === 'WALK') return rough;
    const drive = await googleRoute(from, to, 'DRIVE').catch(() => null);
    // A car still has to come, and stop.
    return realRoute(drive) ? minutesOf(drive) + 10 : rough;
  };
  return (await within(ask(), WAIT_MS)) ?? rough;
}

/** What the travel check asks, each hop once however often the walk needs it. */
export async function travelTools() {
  const index = await airports().catch(() => null);
  const asked = new Map();
  const codeOf = (a, end) => airportOf(index, (a.details || {})[end]);
  return {
    minutes(from, to) {
      const key = routeCacheKey(from, to, '');
      if (!asked.has(key)) asked.set(key, travelMinutes(from, to));
      return asked.get(key);
    },
    // Unknown airports are taken as abroad: the longer wait is the safe one.
    abroad(a) {
      const from = codeOf(a, 'from');
      const to = codeOf(a, 'to');
      return !from || !to || from.country !== to.country;
    },
    /** A flight with both ends where its airports are, which needs no lookup. */
    pinned(a) {
      if (a.category !== 'transport' || a.subtype !== 'flight') return a;
      const from = codeOf(a, 'from');
      const to = codeOf(a, 'to');
      return {
        ...a,
        ...(from && !pinOf(a) ? { lat: from.lat, lng: from.lng } : {}),
        details: {
          ...(a.details || {}),
          ...(to && !activityEnd(a) ? { _arrive: { q: String(a.details.to).trim(), lat: to.lat, lng: to.lng } } : {}),
        },
      };
    },
    /** Stops not yet on the map, found as Apply finds them: [{ id, query, title, category, day }]. */
    async find(items, near) {
      if (!placesKey() || !items.length) return [];
      return (await within(resolveMany(items, near), 2 * WAIT_MS)) || [];
    },
  };
}
