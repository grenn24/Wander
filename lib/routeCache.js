import { admin } from './supabaseServer';

/*
 * Google's route between two points, shared by everyone who asks
 * (supabase: route_cache). Each device keeps the routes it has fetched, but
 * each device used to pay for its own: a collaborator opening the same trip,
 * or the same person on their phone, asked Google again for every hop. Now the
 * first answer is kept here and handed to the next person who asks.
 *
 * Only Google's answers are kept. The app's own trains in Japan cost nothing
 * and are answered fresh, and "transit leaving now" depends on the minute it
 * is asked, so it is never kept. A failure is never kept either.
 *
 * Kept for a fortnight, as on the device. No route is an answer too, but a
 * fragile one (no bus at the hour it was asked), so it is kept for a day.
 *
 * The cache is a saving, never a dependency: with no service key, no table
 * (the SQL not yet run on that database) or the database slow to answer, the
 * route is asked of Google as before.
 */

const FRESH_MS = 14 * 24 * 60 * 60 * 1000;
const NOT_FOUND_MS = 24 * 60 * 60 * 1000;
// Rows nobody has asked for in this long are cleared, a few writes in a hundred.
const CLEAR_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const WAIT_MS = 1500;

/** The cache key: the way, and both points to about a metre. */
export function routeCacheKey(from, to, mode) {
  const p = (point) => `${Number(point.lat).toFixed(5)},${Number(point.lng).toFixed(5)}`;
  return `${mode}:${p(from)}>${p(to)}`;
}

function within(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
  ]).finally(() => clearTimeout(timer));
}

let warned = false;
function warn(where, error) {
  if (warned) return;
  warned = true;
  console.warn(`[routes] cache ${where} skipped:`, (error && error.message) || error);
}

/** The kept answer for this key while it is fresh, or null. */
export async function cachedRoute(key) {
  const db = admin();
  if (!db) return null;
  try {
    const res = await within(
      db.from('route_cache').select('answer, fetched_at').eq('key', key).maybeSingle(),
      WAIT_MS,
    );
    if (!res) return null;
    if (res.error) { warn('read', res.error); return null; }
    const row = res.data;
    if (!row || !row.answer) return null;
    const age = Date.now() - new Date(row.fetched_at).getTime();
    return age < (row.answer.found === false ? NOT_FOUND_MS : FRESH_MS) ? row.answer : null;
  } catch (e) {
    warn('read', e);
    return null;
  }
}

/** Keep Google's answer for the next person. Never throws. */
export async function keepRoute(key, answer) {
  const db = admin();
  if (!db || !answer) return;
  try {
    const res = await within(
      db.from('route_cache').upsert({ key, answer, fetched_at: new Date().toISOString() }),
      WAIT_MS,
    );
    if (res && res.error) { warn('write', res.error); return; }
    if (Math.random() < 0.03) {
      await within(
        db.from('route_cache').delete().lt('fetched_at', new Date(Date.now() - CLEAR_AFTER_MS).toISOString()),
        WAIT_MS,
      );
    }
  } catch (e) {
    warn('write', e);
  }
}
