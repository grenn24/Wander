/*
 * Exchange rates for the spending log (lib/expenses.js): the European Central
 * Bank's daily reference rates, through Frankfurter (frankfurter.dev, free, no
 * key). About thirty currencies; for the rest there is no rate here, and the
 * Assistant's own, or one typed in, is used instead.
 *
 * Only the two currency codes leave the server. Each pair is kept for six
 * hours, an answer of "no rate" included, so a page of receipts asks once.
 */
const HOURS = 6 * 3600 * 1000;
const cache = new Map(); // "JPY>SGD" -> { at, value }
const CODE = /^[A-Z]{3}$/;

/**
 * The rate from one currency to another: { rate, on, from } with `from`
 * 'same' or 'ecb', or null when there is none.
 */
export async function rateFor(from, to, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!CODE.test(from || '') || !CODE.test(to || '')) return null;
  if (from === to) return { rate: 1, on: null, from: 'same' };
  const key = `${from}>${to}`;
  const held = cache.get(key);
  if (held && now - held.at < HOURS) return held.value;
  let value = null;
  try {
    const res = await fetchImpl(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=${to}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const body = await res.json();
      const rate = Number(body && body.rates && body.rates[to]);
      if (Number.isFinite(rate) && rate > 0) {
        value = { rate, on: /^\d{4}-\d{2}-\d{2}$/.test(body.date || '') ? body.date : null, from: 'ecb' };
      }
    } else if (res.status !== 404 && res.status !== 422) {
      // A failure, not an answer: asked again next time.
      return null;
    }
  } catch {
    return null;
  }
  cache.set(key, { at: now, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

/** Rates for several currencies into one, at once: Map of code -> rate or null. */
export async function ratesInto(codes, to, opts) {
  const list = [...new Set((codes || []).filter((c) => CODE.test(c || '')))];
  const got = await Promise.all(list.map((c) => rateFor(c, to, opts)));
  return new Map(list.map((c, i) => [c, got[i]]));
}
