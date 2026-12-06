/*
 * The Assistant and the spending log (components/Spending.jsx,
 * lib/expenses.js): what was actually paid on the trip, one entry per
 * receipt or payment, shared by everyone on it.
 *
 * The model reads the log in the trip context, each entry with a token the
 * way stops have them, then asks for changes with change_spending: an entry
 * from a receipt they sent, a payment they describe, a fix or a removal. The
 * server checks the call against the log it read and prices each amount in
 * the trip's currency (cleanSpendingCall, with rates from lib/fx.js); the
 * card (components/AskSpending.jsx) saves nothing until the traveller
 * applies it, and then against the log as it is by then (spendingSaves).
 *
 * Pure, for the server and the page alike.
 */
import { stopTokens, stopFor } from './tripAsk.js';
import {
  ECB_CURRENCIES, SPEND_CATEGORIES, byDate, inTripCurrency, isCurrency, priced, rateNote, roundMoney, spending,
} from './expenses.js';
import { cleanFileName } from './filesAsk.js';
import { categoryOf, fmtDayTiny, money } from './util.js';
import { MAIL_ID } from './gmailText.js';

export const MAX_SPENDING_CHANGES = 12;
const LISTED = 100;
const MAX_AMOUNT = 1e9;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);

/** The entry a token names, if it is still in the log. */
export const entryFor = (expenses, token) => stopFor(expenses, token);

/** Money as the model reads it: a plain number and the code, no symbols to misread. */
const plain = (n, c) => `${roundMoney(n, c)} ${c}`;

const memberName = (members, id) => {
  const m = (members || []).find((x) => x.user_id === id);
  return m ? clip(m.display_name, 40) || 'a traveller' : '';
};

/** The log, for the trip context the Assistant reads: newest first, each entry with its token. */
export function spendingContext(expenses, members, tripCurrency) {
  const all = expenses || [];
  const covered = ECB_CURRENCIES.includes(tripCurrency);
  const head = `Spending log (what was actually paid, beside the planned costs above; shared by everyone on the trip). Counted in ${tripCurrency}.`;
  if (!all.length) return `${head}\nEmpty.`;
  const { total, uncounted } = spending(all, tripCurrency);
  const token = stopTokens(all);
  const lines = [
    head,
    `${all.length} entr${all.length === 1 ? 'y' : 'ies'}, ${plain(total, tripCurrency)} in all${uncounted.length ? `, and ${uncounted.length} not counted for want of an amount in ${tripCurrency}` : ''}. Each: [token] day · what · amount paid (≈ in ${tripCurrency}) · type · paid by · receipt.`,
  ];
  for (const e of byDate(all).slice(0, LISTED)) {
    const v = inTripCurrency(e, tripCurrency);
    lines.push(`- [${token(e)}] ${e.spent_on || 'no day'} · ${clip(e.label, 80)} · ${plain(e.amount, e.currency)}${
      e.currency === tripCurrency ? '' : v == null ? ' (not counted)' : ` (≈ ${plain(v, tripCurrency)})`
    } · ${e.category || 'other'}${e.paid_by && memberName(members, e.paid_by) ? ` · paid by ${memberName(members, e.paid_by)}` : ''}${
      e.receipt_name ? ` · receipt "${clip(e.receipt_name, 60)}"` : ''}`);
  }
  if (all.length > LISTED) lines.push(`(${all.length - LISTED} older entries not shown)`);
  if (!covered) lines.push(`(No bank rates for ${tripCurrency}: amounts in other currencies need trip_currency_per_unit.)`);
  return lines.join('\n');
}

export const SPENDING_TOOL = {
  type: 'function',
  name: 'change_spending',
  description: 'Add entries to the trip\'s spending log (what was actually paid, often from a receipt), edit them or remove them. The app works out each amount in the trip\'s currency, shows the traveller the changes and saves nothing until they approve.',
  strict: true,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'entries'],
    properties: {
      summary: { type: 'string', description: 'One short sentence saying what changes in the log.' },
      entries: {
        type: 'array',
        description: `Every change to the log, at most ${MAX_SPENDING_CHANGES}.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'action', 'entry', 'label', 'amount', 'currency', 'spent_on', 'category', 'paid_by', 'stop',
            'receipt_sent', 'receipt_email', 'trip_currency_per_unit',
          ],
          properties: {
            action: { type: 'string', enum: ['add', 'edit', 'remove'] },
            entry: { type: ['string', 'null'], description: 'Edit and remove: the entry\'s token from the spending log. Null when adding.' },
            label: { type: ['string', 'null'], description: 'What it was, short: the shop, restaurant or service ("Ichiran Shibuya", "Taxi to Haneda"). Null keeps it.' },
            amount: { type: ['number', 'null'], description: 'The total paid, tax and service included, in the currency paid. Null keeps it.' },
            currency: { type: ['string', 'null'], description: 'The currency paid in, as its ISO code: JPY, SGD, TWD. Null keeps it; an added entry with null is in the trip\'s currency.' },
            spent_on: { type: ['string', 'null'], description: 'The day it was paid, YYYY-MM-DD: the receipt\'s date, else the day they say, else today. Null keeps it.' },
            category: { type: ['string', 'null'], enum: [...SPEND_CATEGORIES, null], description: 'The kind of spending. Null keeps it; an added entry with null is other.' },
            paid_by: { type: ['string', 'null'], description: 'Who paid: a traveller\'s name as listed under Travellers, or "me" for the person asking. Null keeps it; an added entry with null is the person asking.' },
            stop: { type: ['string', 'null'], description: 'The planned stop it paid for, by its token, when one clearly matches. Null otherwise.' },
            receipt_sent: { type: ['string', 'null'], description: 'A photo or PDF they sent in this chat to keep as the receipt, by its name as written in the chat. Null otherwise.' },
            receipt_email: { type: ['string', 'null'], description: 'An email to keep as the receipt, saved as a PDF: the id search_email gave. Null otherwise.' },
            trip_currency_per_unit: {
              type: ['number', 'null'],
              description: 'Only when the app has no bank rate between the currency paid and the trip\'s currency: how many units of the trip\'s currency one unit of the currency paid buys, from a web search in this answer (1 TWD buys about 0.042 SGD, so 0.042). Null otherwise.',
            },
          },
        },
      },
    },
  },
};

/**
 * The currencies a call pays in, other than the trip's: the rates to look up
 * before checking it. An edit that keeps its currency needs that one's.
 */
export function currenciesNamed(args, tripCurrency, expenses = []) {
  const list = Array.isArray(args && args.entries) ? args.entries : [];
  return [...new Set(list.map((c) => {
    const own = String((c && c.currency) || '').trim().toUpperCase();
    if (own || !c || c.action !== 'edit') return own;
    const e = entryFor(expenses, c.entry);
    return e ? e.currency : '';
  }).filter((c) => isCurrency(c) && c !== tripCurrency))].slice(0, MAX_SPENDING_CHANGES);
}

/** The email ids a call keeps as receipts, to read before it is checked. */
export function receiptEmailsNamed(args) {
  const list = Array.isArray(args && args.entries) ? args.entries : [];
  return [...new Set(list.map((c) => String((c && c.receipt_email) || '').trim()).filter((id) => MAIL_ID.test(id)))]
    .slice(0, MAX_SPENDING_CHANGES);
}

const realDay = (s) => {
  const t = String(s || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  const d = new Date(`${t}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? null : t;
};

const amountOf = (v) => {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) && n >= 0 && n < MAX_AMOUNT ? n : null;
};

/** A traveller named by the model: "me", a display name, or a first name only one of them has. */
function whoPaid(said, members, asker) {
  const s = clip(said, 80).toLowerCase();
  if (!s) return null;
  if (['me', 'i', 'myself', 'you'].includes(s)) return (members || []).some((m) => m.user_id === asker) ? asker : null;
  const named = (members || []).filter((m) => clip(m.display_name, 80).toLowerCase() === s);
  if (named.length === 1) return named[0].user_id;
  const first = (members || []).filter((m) => clip(m.display_name, 80).toLowerCase().split(' ')[0] === s.split(' ')[0]);
  return first.length === 1 ? first[0].user_id : null;
}

const stopOf = (a) => (a ? { id: a.id, title: clip(a.title, 120) || 'Untitled stop', day: a.day || '' } : null);

/**
 * A rate for one currency into the trip's: the bank's when there is one,
 * else the model's own from the web, else none — then the entry is listed
 * but not counted, and can be given an amount by hand on the Budget page.
 */
function rateOf(currency, tripCurrency, rates, own) {
  if (currency === tripCurrency) return null;
  const bank = rates && rates.get(currency);
  if (bank && Number(bank.rate) > 0) return bank;
  const web = Number(own);
  return own != null && Number.isFinite(web) && web > 0 ? { rate: web, from: 'web' } : null;
}

const PRICE_KEYS = ['amount', 'currency', 'amount_trip', 'trip_currency', 'rate', 'rate_on', 'rate_from'];
const pricing = (row) => Object.fromEntries(PRICE_KEYS.map((k) => [k, row[k] === undefined ? null : row[k]]));

/** What an entry was, for the card and for a proposal applied later. */
const wasOf = (e) => ({
  label: clip(e.label, 200),
  amount: Number(e.amount),
  currency: e.currency,
  amount_trip: e.amount_trip == null ? null : Number(e.amount_trip),
  trip_currency: e.trip_currency || null,
  spent_on: e.spent_on || null,
  category: e.category || 'other',
  paid_by: e.paid_by || null,
  receipt_name: e.receipt_name || null,
});

/**
 * A change_spending call, checked against the log it was shown and priced
 * in the trip's currency, as the card shows it. `rates`: the bank's rates
 * for the currencies it names (lib/fx.js ratesInto); `emails`: id → email,
 * every one read for this answer. An added entry carries an id made here, so
 * Apply run twice cannot add it twice.
 */
export function cleanSpendingCall(args, {
  expenses = [], members = [], activities = [], tripCurrency = 'SGD', rates = new Map(), emails = new Map(), asker = null,
  newId = () => crypto.randomUUID(),
} = {}) {
  const asked = Array.isArray(args && args.entries) ? args.entries.slice(0, MAX_SPENDING_CHANGES) : [];
  const items = [];
  const skipped = [];
  const touched = new Set();

  const receiptOf = (c, label) => {
    const sent = clip(c.receipt_sent, 160);
    if (sent) return { source: 'sent', sent, name: sent };
    const id = String(c.receipt_email || '').trim();
    if (!id) return null;
    const email = MAIL_ID.test(id) ? emails.get(id) : null;
    if (!email) { skipped.push(`${label}: the receipt email could not be found`); return null; }
    return {
      source: 'email',
      email: {
        id, subject: clip(email.subject, 200), from: clip(email.from, 200), date: clip(email.date, 80),
      },
      name: cleanFileName(email.subject || 'Receipt', 'pdf') || 'Receipt.pdf',
    };
  };

  for (const c of asked) {
    if (!c || !['add', 'edit', 'remove'].includes(c.action)) continue;
    const label = clip(c.label, 200);
    const amount = amountOf(c.amount);
    const code = String(c.currency || '').trim().toUpperCase();
    const currency = isCurrency(code) ? code : null;
    if (c.currency && !currency) { skipped.push(`${label || 'An entry'}: ${clip(c.currency, 12)} is not a currency`); continue; }
    const day = realDay(c.spent_on);
    const category = SPEND_CATEGORIES.includes(c.category) ? c.category : null;
    const paidBy = c.paid_by ? whoPaid(c.paid_by, members, asker) : null;
    const stop = c.stop ? stopFor(activities, c.stop) : null;

    if (c.action === 'add') {
      if (!label) { skipped.push('An entry with nothing to call it'); continue; }
      if (amount == null) { skipped.push(`${label}: no amount`); continue; }
      const cur = currency || tripCurrency;
      const payer = paidBy || ((members || []).some((m) => m.user_id === asker) && !c.paid_by ? asker : null);
      const row = priced({
        id: newId(),
        label,
        amount,
        currency: cur,
        spent_on: day,
        category: category || 'other',
        paid_by: payer,
        activity_id: stop ? stop.id : null,
      }, tripCurrency, rateOf(cur, tripCurrency, rates, c.trip_currency_per_unit));
      items.push({
        action: 'add', row, paidBy: memberName(members, payer), stop: stopOf(stop), receipt: receiptOf(c, label),
      });
      continue;
    }

    const e = entryFor(expenses, c.entry);
    if (!e) { skipped.push(`${label || 'An entry'}: not in the log`); continue; }
    if (touched.has(e.id)) continue;
    touched.add(e.id);
    const was = wasOf(e);
    if (c.action === 'remove') { items.push({ action: 'remove', id: e.id, was }); continue; }

    const patch = {};
    if (label && label !== was.label) patch.label = label;
    if (day && day !== was.spent_on) patch.spent_on = day;
    if (category && category !== was.category) patch.category = category;
    if (paidBy && paidBy !== was.paid_by) patch.paid_by = paidBy;
    if (stop && stop.id !== e.activity_id) patch.activity_id = stop.id;
    const newAmount = amount != null && roundMoney(amount, currency || e.currency) !== Number(e.amount);
    const newCurrency = currency && currency !== e.currency;
    // Priced again only when what was paid changes; the same currency keeps the rate it had.
    if (newAmount || newCurrency) {
      const cur = currency || e.currency;
      const kept = !newCurrency && e.trip_currency === tripCurrency && (e.rate_from === 'ecb' || e.rate_from === 'web')
        && Number(e.rate) > 0 ? { rate: Number(e.rate), on: e.rate_on, from: e.rate_from } : null;
      const fx = kept || rateOf(cur, tripCurrency, rates, c.trip_currency_per_unit);
      Object.assign(patch, pricing(priced({ amount: amount != null ? amount : Number(e.amount), currency: cur }, tripCurrency, fx)));
    }
    const receipt = receiptOf(c, was.label);
    if (!Object.keys(patch).length && !receipt) continue;
    items.push({
      action: 'edit',
      id: e.id,
      was,
      patch,
      ...(patch.paid_by ? { paidBy: memberName(members, patch.paid_by) } : {}),
      ...(patch.activity_id ? { stop: stopOf(stop) } : {}),
      ...(receipt ? { receipt } : {}),
    });
  }
  return {
    type: 'spending',
    summary: clip(args && args.summary, 300),
    currency: tripCurrency,
    items,
    ...(skipped.length ? { skipped: skipped.slice(0, 6) } : {}),
  };
}

/**
 * The saves that apply a proposal to the log as it is now (`live`), in the
 * proposal's order, each with its index so a partly applied card can try
 * only what is left. An added entry already in the log is done; an entry
 * since removed is neither edited nor brought back; one already gone needs
 * no removing.
 */
export function spendingSaves(proposal, live = []) {
  const steps = [];
  let leftOut = 0;
  ((proposal && proposal.items) || []).forEach((it, index) => {
    if (!it) return;
    if (it.action === 'add') {
      if (!it.row || live.some((e) => e.id === it.row.id)) return;
      steps.push({
        index, kind: 'add', row: it.row, receipt: it.receipt || null,
      });
      return;
    }
    const row = live.find((e) => e.id === it.id);
    if (it.action === 'remove') {
      if (row) steps.push({ index, kind: 'remove', row });
      return;
    }
    if (!row) { leftOut += 1; return; }
    steps.push({
      index, kind: 'edit', row: { ...row, ...(it.patch || {}) }, receipt: it.receipt || null,
    });
  });
  return { steps, leftOut };
}

/** What was paid, and what it counts for in the trip's currency. */
function paidText(r, tripCurrency) {
  const paid = money(r.amount, r.currency);
  if (r.currency === tripCurrency) return paid;
  return r.amount_trip == null ? `${paid}, not counted` : `${paid} ≈ ${money(r.amount_trip, tripCurrency)}`;
}

/**
 * How a change reads on the card: a line, the day it is on, and the small
 * print under it (the kind, who paid, the receipt, where a rate came from).
 */
export function describeSpendingChange(it, tripCurrency) {
  if (!it) return { text: '', day: '', more: '' };
  const was = it.was || {};
  if (it.action === 'remove') {
    return { text: `Remove ${was.label} · ${money(was.amount, was.currency)}`, day: was.spent_on || '', more: '' };
  }
  const receipt = it.receipt ? `receipt ${it.receipt.name}` : '';
  if (it.action === 'add') {
    const r = it.row || {};
    const more = [
      categoryOf(r.category).label, it.paidBy ? `paid by ${it.paidBy}` : '', it.stop ? `for ${it.stop.title}` : '', receipt, rateNote(r),
    ].filter(Boolean).join(' · ');
    return { text: `${r.label} · ${paidText(r, tripCurrency)}`, day: r.spent_on || '', more };
  }
  const p = it.patch || {};
  const bits = [];
  if (p.label) bits.push(`rename to ${p.label}`);
  if (p.amount !== undefined) bits.push(`${money(was.amount, was.currency)} → ${paidText(p, tripCurrency)}`);
  if (p.category) bits.push(categoryOf(p.category).label);
  if (p.paid_by) bits.push(`paid by ${it.paidBy || 'someone else'}`);
  if (p.activity_id && it.stop) bits.push(`for ${it.stop.title}`);
  if (p.spent_on) bits.push(`move to ${fmtDayTiny(p.spent_on)}`);
  if (receipt) bits.push(was.receipt_name ? `new ${receipt}` : `add ${receipt}`);
  return {
    text: `${was.label}: ${bits.join(', ')}`,
    day: p.spent_on || was.spent_on || '',
    more: p.amount !== undefined ? rateNote(p) : '',
  };
}
