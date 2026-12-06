/*
 * A trip's spending: what was actually paid, one row per receipt or payment
 * (trip_expenses, migrations/20261206120000_trip_expenses.sql), beside the
 * planned costs on its stops.
 *
 * An amount is kept as it was paid and in the trip's currency of the time,
 * with the rate and where it came from (lib/fx.js on the server). A row the
 * trip's currency cannot count — no rate, or the trip has changed currency
 * since — is listed but left out of the total, and the page says so.
 *
 * Receipts are stored in the private trip-receipts bucket at <trip>/<random>,
 * the way stops' files are (lib/activityFiles.js), and read by signed link.
 */
import { CATEGORIES } from './util.js';
import { fileType } from './activityFiles.js';

export const RECEIPT_BUCKET = 'trip-receipts';
export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
export const SPEND_CATEGORIES = CATEGORIES.map((c) => c.id);
const RECEIPT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']);
/** For the receipt picker. */
export const RECEIPT_ACCEPT = 'image/*,.pdf,.heic,.heif';
export const isCurrency = (c) => /^[A-Z]{3}$/.test(String(c || ''));
/** The currencies the European Central Bank's rates cover (lib/fx.js), as of December 2026. */
export const ECB_CURRENCIES = ['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS',
  'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR'];

/** How many decimals a currency is written with: 0 for JPY, 2 for SGD. */
export function currencyDigits(currency) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

/** An amount rounded the way its currency is written. */
export function roundMoney(amount, currency) {
  const unit = 10 ** currencyDigits(currency);
  return Math.round((Number(amount) || 0) * unit) / unit;
}

/** What a row counts for in the trip's currency, or null when it cannot. */
export function inTripCurrency(e, tripCurrency) {
  if (!e) return null;
  if (e.trip_currency === tripCurrency && e.amount_trip != null) return Number(e.amount_trip);
  if (e.currency === tripCurrency) return Number(e.amount);
  return null;
}

/**
 * A row's amount in the trip's currency, and how it got there. `fx` is the
 * rate found ({ rate, on, from: 'ecb' | 'web' }), or what was typed in the
 * trip's currency ({ typed }), or nothing: then the row is not counted.
 */
export function priced(row, tripCurrency, fx = null) {
  const amount = roundMoney(row.amount, row.currency);
  const base = { ...row, amount, trip_currency: tripCurrency };
  if (row.currency === tripCurrency) {
    return {
      ...base, amount_trip: amount, rate: 1, rate_on: null, rate_from: 'same',
    };
  }
  if (fx && fx.typed != null && fx.typed !== '' && Number.isFinite(Number(fx.typed))) {
    const typed = roundMoney(fx.typed, tripCurrency);
    return {
      ...base, amount_trip: typed, rate: amount > 0 && typed > 0 ? typed / amount : null, rate_on: null, rate_from: 'typed',
    };
  }
  if (fx && Number(fx.rate) > 0) {
    return {
      ...base,
      amount_trip: roundMoney(amount * Number(fx.rate), tripCurrency),
      rate: Number(fx.rate),
      rate_on: /^\d{4}-\d{2}-\d{2}$/.test(fx.on || '') ? fx.on : null,
      rate_from: fx.from === 'web' ? 'web' : 'ecb',
    };
  }
  return {
    ...base, amount_trip: null, rate: null, rate_on: null, rate_from: null,
  };
}

/** Where a converted amount's rate came from, in a few words. */
export function rateNote(e) {
  if (!e || !e.rate_from || e.rate_from === 'same') return '';
  if (e.rate_from === 'typed') return 'entered by hand';
  if (e.rate_from === 'web') return 'rate from the web';
  return e.rate_on ? `ECB rate of ${e.rate_on}` : 'ECB rate';
}

/** The spending, totalled in the trip's currency, and the rows that could not be counted. */
export function spending(expenses, tripCurrency) {
  let total = 0;
  const uncounted = [];
  for (const e of expenses || []) {
    const v = inTripCurrency(e, tripCurrency);
    if (v == null) uncounted.push(e);
    else total += v;
  }
  return { total: roundMoney(total, tripCurrency), count: (expenses || []).length, uncounted };
}

/**
 * The rows a page lists: newest day first, the undated last, and on one day
 * the order they were logged in.
 */
export function byDate(expenses) {
  return [...(expenses || [])].sort((a, b) => String(b.spent_on || '').localeCompare(String(a.spent_on || ''))
    || String(a.created_at || '').localeCompare(String(b.created_at || '')));
}

/** Why a picked file cannot be a receipt, or ''. */
export function receiptProblem(file) {
  if (!file) return 'Pick a photo or a PDF.';
  const mime = fileType(file);
  if (!RECEIPT_TYPES.has(mime)) return 'A receipt is a photo or a PDF.';
  if (file.size > MAX_RECEIPT_BYTES) return `“${file.name}” is over 10 MB.`;
  if (!file.size) return `“${file.name}” is empty.`;
  return '';
}

const extOf = (name) => {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
};
const randomName = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36));

/**
 * Store a receipt in the trip's folder. Resolves to the row's receipt fields;
 * throws with a message a person can read.
 */
export async function storeReceipt(client, tripId, file) {
  const why = receiptProblem(file);
  if (why) throw new Error(why);
  const mime = fileType(file);
  const ext = extOf(file.name) || (mime === 'application/pdf' ? 'pdf' : mime.split('/')[1]) || 'bin';
  const path = `${tripId}/${randomName()}.${ext}`;
  const { error } = await client.storage.from(RECEIPT_BUCKET).upload(path, file, { contentType: mime, upsert: false });
  if (error) {
    // A database given schema.sql but not the migration has the table and no bucket.
    throw new Error(/bucket not found/i.test(error.message || '')
      ? 'Receipts are not set up on this server yet.' : `Couldn't keep “${file.name}”.`);
  }
  return {
    receipt_path: path, receipt_name: String(file.name || 'receipt').slice(0, 255), receipt_mime: mime, receipt_size: file.size,
  };
}

const LINK_SECONDS = 60 * 60;
const links = new Map(); // path -> { url, until }

/** A signed link to a receipt: to look at it, or (`save`) to download it under its name. */
export async function receiptLink(client, e, save = false) {
  if (!e || !e.receipt_path) return '';
  const now = Date.now();
  let held = links.get(e.receipt_path);
  if (!held || held.until <= now) {
    const { data, error } = await client.storage.from(RECEIPT_BUCKET).createSignedUrl(e.receipt_path, LINK_SECONDS);
    if (error || !data) return '';
    held = { url: data.signedUrl, until: now + (LINK_SECONDS - 300) * 1000 };
    links.set(e.receipt_path, held);
  }
  if (!save) return held.url;
  const url = new URL(held.url);
  url.searchParams.set('download', e.receipt_name || 'receipt');
  return url.toString();
}

/** Take stored receipts away. A failure is logged: their rows are already gone. */
export async function dropReceipts(client, paths) {
  const list = (paths || []).filter(Boolean);
  if (!client || !list.length) return;
  list.forEach((p) => links.delete(p));
  const { error } = await client.storage.from(RECEIPT_BUCKET).remove(list);
  if (error) console.warn('[spending] could not remove receipts:', error.message);
}

/** A receipt as the file viewers take it (components/FileViewer.jsx, the Lightbox). */
export const receiptFile = (e) => (e && e.receipt_path ? {
  id: e.id, name: e.receipt_name || 'Receipt', mime: e.receipt_mime || '', path: e.receipt_path, size: e.receipt_size || 0,
} : null);
