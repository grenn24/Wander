/*
 * A stop's price, in the trip's currency.
 *
 * A stop's cost is in the trip's currency, and a price is often said in
 * another: "ramen, 2000 yen" typed on a trip in Singapore dollars, "about
 * ¥2000" in an instruction the Assistant writes, "Total: 13,970 Yen" in a
 * booking email. The day line and the trip editor give each price with the
 * currency it was said in (cost_currency), and it is converted here with the
 * European Central Bank's rates (lib/fx.js, as the spending log does),
 * rounded the way the trip's currency is written.
 *
 * A converted price is today's rate, not what will be paid, so a new stop
 * keeps the price as said in its notes. Where there is no rate (TWD, VND and
 * others the bank does not cover), a new stop costs 0 and the price is in its
 * notes; an edit leaves the cost as it was. Pure but for the rates, which a
 * test swaps.
 */
import { ratesInto } from './fx.js';
import { isCurrency, roundMoney } from './expenses.js';

const codeOf = (c) => String(c || '').trim().toUpperCase();

/** The schema field a model gives a price's currency in, beside its cost. */
export const COST_CURRENCY = {
  type: ['string', 'null'],
  description: 'ISO 4217 code of the currency the price was given in ("2000 yen" is JPY, '
    + '"30 quid" GBP), when it is not the trip currency. Null when it is the trip '
    + 'currency, none was named, or there is no price. A bare "$" on a trip in '
    + 'dollars is the trip currency.',
};

/** A model's cost_currency, as a code or null. */
export function cleanCostCurrency(code) {
  const c = codeOf(code);
  return isCurrency(c) ? c : null;
}

/*
 * The dollars, and how each is named when it is meant. On a trip in one of
 * them a bare "$" or "dollars" is that one: the editor read "$30" on a trip
 * in Singapore dollars as US dollars four times in six. So another dollar
 * counts only when it was named.
 */
const DOLLARS = {
  USD: ['usd', 'us$', 'u.s.$', 'us dollar', 'u.s. dollar', 'american dollar'],
  SGD: ['sgd', 's$', 'singapore dollar', 'singaporean dollar'],
  AUD: ['aud', 'a$', 'au$', 'australian dollar', 'aussie dollar'],
  NZD: ['nzd', 'nz$', 'new zealand dollar', 'kiwi dollar'],
  CAD: ['cad', 'c$', 'ca$', 'can$', 'canadian dollar'],
  HKD: ['hkd', 'hk$', 'hong kong dollar'],
  TWD: ['twd', 'ntd', 'nt$', 'taiwan dollar', 'taiwanese dollar'],
};
const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A name with no letter either side: "USD30", "us dollars", but not "plus dollars".
const named = (text, mark) => new RegExp(
  `(?<![a-z])${quote(mark)}${/[a-z]$/.test(mark) ? 's?(?![a-z])' : ''}`, 'i',
).test(text);

/**
 * The currency a price was said in, given everything that was said (the
 * words typed, the instruction, the emails read): another dollar than the
 * trip's only when it was named, else the trip's.
 */
export function saidCode(code, tripCurrency, heard) {
  const c = cleanCostCurrency(code);
  const trip = codeOf(tripCurrency || 'SGD');
  if (!c || c === trip || !DOLLARS[c] || !DOLLARS[trip]) return c;
  return DOLLARS[c].some((mark) => named(String(heard || ''), mark)) ? c : trip;
}

/** The editor's operations with saidCode on every price. */
export function saidOps(ops, tripCurrency, heard) {
  const fix = (x) => (x && x.cost_currency
    ? { ...x, cost_currency: saidCode(x.cost_currency, tripCurrency, heard) } : x);
  return ops.map((op) => {
    const out = fix(op);
    return Array.isArray(op.items) ? { ...out, items: op.items.map(fix) } : out;
  });
}

/** The currency a price was said in, when it is a real one and not the trip's. */
export function foreignCode(code, tripCurrency) {
  const c = codeOf(code);
  return isCurrency(c) && c !== codeOf(tripCurrency || 'SGD') ? c : null;
}

/**
 * How a price reads in the notes: "¥2,000", "NT$1,500", "€12.50", and
 * "US$30", never a bare "$" another dollar could be.
 */
export function priceText(amount, code) {
  const n = Number(amount);
  try {
    const text = new Intl.NumberFormat('en', {
      style: 'currency', currency: code, maximumFractionDigits: n % 1 === 0 ? 0 : 2,
    }).format(n);
    return code === 'USD' ? text.replace(/^\$/, 'US$') : text;
  } catch {
    return `${n} ${code}`;
  }
}

/** The notes with the price as said, unless they already give that amount. */
export function notesWithPrice(notes, amount, code) {
  const text = String(notes || '').trim();
  const n = Number(amount);
  const plain = String(n);
  const grouped = n.toLocaleString('en');
  const said = new RegExp(`(^|[^\\d.,])(${plain.replace('.', '\\.')}|${grouped.replace(/[.,]/g, '\\$&')})(?![\\d])`);
  if (said.test(text)) return text;
  return [text, `Price: ${priceText(n, code)}`].filter(Boolean).join('\n');
}

/** The rates for every foreign price in a list of [cost, code] pairs: Map of code -> { rate } or null. */
export async function ratesForPrices(pairs, tripCurrency, rates = ratesInto) {
  const codes = [...new Set(pairs
    .filter(([cost]) => Number(cost) > 0)
    .map(([, code]) => foreignCode(code, tripCurrency))
    .filter(Boolean))];
  return codes.length ? rates(codes, codeOf(tripCurrency || 'SGD')) : new Map();
}

/** One price in the trip's currency, or null when there is no rate for it. */
export function inTrip(cost, code, tripCurrency, fx) {
  const fx1 = fx.get(code);
  const rate = fx1 && Number(fx1.rate);
  return rate > 0 ? roundMoney(Number(cost) * rate, codeOf(tripCurrency || 'SGD')) : null;
}

/**
 * A new stop's cost and notes, its price in the trip's currency: converted,
 * with the price as said kept in the notes; or 0 with it there, when there
 * is no rate. A price already in the trip's currency is left as it is.
 */
export function newStopPrice({ cost, notes }, code, tripCurrency, fx) {
  const from = foreignCode(code, tripCurrency);
  if (!from || !(Number(cost) > 0)) return { cost, notes };
  const converted = inTrip(cost, from, tripCurrency, fx);
  return { cost: converted == null ? 0 : converted, notes: notesWithPrice(notes, cost, from) };
}

/** An edit's cost in the trip's currency; null (left as it was) when there is no rate. */
export function editPrice(cost, code, tripCurrency, fx) {
  const from = foreignCode(code, tripCurrency);
  if (!from || cost == null || !(Number(cost) > 0)) return cost;
  return inTrip(cost, from, tripCurrency, fx);
}

/**
 * The trip editor's operations (lib/tripEdits.js) with every price in the
 * trip's currency and no cost_currency left on them: a stop added gets
 * newStopPrice, an edit and each of edit_many's items editPrice.
 */
export async function pricedOps(ops, tripCurrency, { rates = ratesInto } = {}) {
  const pairs = ops.flatMap((op) => [
    [op.cost, op.cost_currency],
    ...(Array.isArray(op.items) ? op.items.map((it) => [it && it.cost, it && it.cost_currency]) : []),
  ]);
  const fx = await ratesForPrices(pairs, tripCurrency, rates);
  return ops.map(({ cost_currency: code, ...op }) => {
    const out = op.kind === 'add_activity'
      ? { ...op, ...newStopPrice(op, code, tripCurrency, fx) }
      : { ...op, cost: editPrice(op.cost, code, tripCurrency, fx) };
    if (Array.isArray(op.items)) {
      out.items = op.items.map((it) => {
        if (!it) return it;
        const { cost_currency: c, ...rest } = it;
        return { ...rest, cost: editPrice(rest.cost, c, tripCurrency, fx) };
      });
    }
    return out;
  });
}

/** The day line's entries, the same way: each a new stop, none with cost_currency left. */
export async function pricedEntries(entries, tripCurrency, { rates = ratesInto } = {}) {
  const fx = await ratesForPrices(entries.map((e) => [e.cost, e.cost_currency]), tripCurrency, rates);
  return entries.map(({ cost_currency: code, ...e }) => ({ ...e, ...newStopPrice(e, code, tripCurrency, fx) }));
}
