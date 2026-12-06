import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanCostCurrency, foreignCode, notesWithPrice, priceText, pricedEntries, pricedOps, saidCode, saidOps,
} from '../lib/stopPrices.js';
import { mailCosts, proposeEdits } from '../lib/tripEdits.js';

// Invented rates, as lib/fx.js answers: TWD has none (the bank does not cover it).
const RATES = { 'JPY>SGD': 0.0087, 'SGD>JPY': 115.06, 'GBP>SGD': 1.71 };
function fakeRates(asked = []) {
  return async (codes, to) => {
    asked.push(...codes.map((c) => `${c}>${to}`));
    return new Map(codes.map((c) => [c, RATES[`${c}>${to}`] ? { rate: RATES[`${c}>${to}`], on: '2026-12-04', from: 'ecb' } : null]));
  };
}
const noRates = async () => { throw new Error('no foreign price, so no rates asked for'); };

test('a price\'s currency: a code, and foreign only when it is not the trip\'s', () => {
  assert.equal(cleanCostCurrency(' jpy '), 'JPY');
  assert.equal(cleanCostCurrency(''), null);
  assert.equal(cleanCostCurrency('yen!'), null);
  assert.equal(foreignCode('JPY', 'SGD'), 'JPY');
  assert.equal(foreignCode('sgd', 'SGD'), null);
  assert.equal(foreignCode(null, 'SGD'), null);
});

test('the price as said, for the notes, and never twice', () => {
  assert.equal(priceText(2000, 'JPY'), '¥2,000');
  assert.equal(priceText(12.5, 'EUR'), '€12.50');
  assert.equal(priceText(1500, 'TWD'), 'NT$1,500');
  assert.equal(priceText(30, 'USD'), 'US$30');
  assert.equal(priceText(24, 'AUD'), 'A$24');
  assert.equal(notesWithPrice('', 2000, 'JPY'), 'Price: ¥2,000');
  assert.equal(notesWithPrice('Window seat', 2000, 'JPY'), 'Window seat\nPrice: ¥2,000');
  assert.equal(notesWithPrice('Total: 13,970 Yen', 13970, 'JPY'), 'Total: 13,970 Yen');
  assert.equal(notesWithPrice('about 2000 yen', 2000, 'JPY'), 'about 2000 yen');
  // Another number with the same digits in it is not the price.
  assert.equal(notesWithPrice('Seat 21,000', 1000, 'JPY'), 'Seat 21,000\nPrice: ¥1,000');
});

test('the day line\'s prices in the trip\'s currency, rounded the way it is written', async () => {
  const asked = [];
  const out = await pricedEntries([
    { title: 'Ichiran', cost: 2000, cost_currency: 'JPY', notes: '' },
    { title: 'Dinner', cost: 30, cost_currency: null, notes: '' },
    { title: 'Din Tai Fung', cost: 1500, cost_currency: 'TWD', notes: 'Booked' },
    { title: 'Tea', cost: 25, cost_currency: 'SGD', notes: '' },
    { title: 'Walk', cost: 0, cost_currency: 'JPY', notes: '' },
  ], 'SGD', { rates: fakeRates(asked) });
  assert.deepEqual(out.map((e) => e.cost), [17.4, 30, 0, 25, 0]);
  assert.deepEqual(out.map((e) => e.notes), ['Price: ¥2,000', '', 'Booked\nPrice: NT$1,500', '', '']);
  assert.ok(out.every((e) => !('cost_currency' in e)), 'nothing the page would save as a column');
  assert.deepEqual(asked.sort(), ['JPY>SGD', 'TWD>SGD'], 'only the foreign prices, once each');

  // Into yen: whole yen.
  const [yen] = await pricedEntries([{ cost: 30, cost_currency: 'SGD', notes: '' }], 'JPY', { rates: fakeRates() });
  assert.equal(yen.cost, 3452);
  assert.match(yen.notes, /^Price: SGD\s30$/);

  // Nothing foreign: no rates asked for.
  const plain = await pricedEntries([{ cost: 12, cost_currency: null, notes: '' }], 'SGD', { rates: noRates });
  assert.deepEqual(plain, [{ cost: 12, notes: '' }]);
});

test('the editor\'s prices: a new stop converted, an edit converted or left as it was', async () => {
  const out = await pricedOps([
    { kind: 'add_activity', title: 'Ichiran', cost: 2000, cost_currency: 'JPY', notes: null },
    { kind: 'add_activity', title: 'Din Tai Fung', cost: 1500, cost_currency: 'TWD', notes: null },
    { kind: 'update_activity', activity_id: 'a1', cost: 13970, cost_currency: 'JPY', notes: null },
    { kind: 'update_activity', activity_id: 'a2', cost: 1500, cost_currency: 'TWD', notes: null },
    { kind: 'update_activity', activity_id: 'a3', cost: 40, cost_currency: null, notes: null },
    {
      kind: 'edit_many',
      cost: null,
      cost_currency: null,
      items: [
        { activity_id: 'a1', cost: 3000, cost_currency: 'JPY' },
        { activity_id: 'a2', cost: 1500, cost_currency: 'TWD' },
        { activity_id: 'a3', cost: null, cost_currency: null },
      ],
    },
    { kind: 'clear_day', day: '2026-12-14', cost: null, cost_currency: null },
  ], 'SGD', { rates: fakeRates() });
  assert.deepEqual(out.map((op) => op.cost), [17.4, 0, 121.54, null, 40, null, null]);
  assert.deepEqual(out.map((op) => op.notes), ['Price: ¥2,000', 'Price: NT$1,500', null, null, null, undefined, undefined],
    'a new stop keeps the price as said; an edit is not given a note it did not ask for');
  assert.deepEqual(out[5].items.map((it) => it.cost), [26.1, null, null]);
  assert.ok(out.every((op) => !('cost_currency' in op)));
  assert.ok(out[5].items.every((it) => !('cost_currency' in it)));
});

test('an email cost given in its own currency is converted, not guarded to 0', () => {
  const look = {
    emails: [{ subject: 'Booking', text: 'Total: 13,970 Yen' }], said: 'add the train (check my email)', currency: 'SGD',
  };
  const out = mailCosts([
    { kind: 'add_activity', title: 'Nozomi', cost: 13970, cost_currency: 'JPY' },
    { kind: 'add_activity', title: 'Nozomi', cost: 13.97, cost_currency: null },
    { kind: 'edit_many', items: [{ activity_id: 'a1', cost: 13970, cost_currency: 'JPY' }] },
  ], look);
  assert.deepEqual(out.map((op) => op.cost), [13970, 0, undefined]);
  assert.equal(out[2].items[0].cost, 13970);
});

test('a price typed in another currency reaches the plan in the trip\'s', async () => {
  const ask = async () => ({
    understood: true, route: 'stops', question: null, summary: 'Add Ichiran.',
    ops: [{
      kind: 'add_activity', describe: 'Add Ichiran Shibuya', activity_id: null, day: '2026-12-14', title: 'Ichiran Shibuya',
      start_time: '19:00', end_time: '20:00', category: 'food', subtype: null, details: null, location: 'Ichiran Shibuya, Tokyo',
      named_place: true, cost: 2000, cost_currency: 'jpy', notes: null, trip_name: null, destination: null, start_date: null,
      end_date: null, currency: null, timezone: null, budget: null, minutes: null, to_day: null, items: null, inside: null, booking_ref: null,
    }],
  });
  const none = async (drafts) => ({ entries: drafts, found: drafts.map(() => false), groups: drafts.map((d) => [d]) });
  const out = await proposeEdits({
    instruction: 'ichiran at 7 on the 14th, about 2000 yen',
    trip: { name: 'Japan', destination: 'Japan', start_date: '2026-12-12', end_date: '2026-12-20', currency: 'SGD' },
    activities: [], calendar: { booked: [], status: 'ready' }, ask, rates: fakeRates(),
    match: none, matchStays: none, matchJourneys: none,
  });
  assert.equal(out.ops[0].cost, 17.4);
  assert.equal(out.ops[0].notes, 'Price: ¥2,000');
  assert.ok(!('cost_currency' in out.ops[0]));

  // "$30" on a trip in Singapore dollars, which the model called US dollars: 30, and no rate asked for.
  const dollars = await proposeEdits({
    instruction: 'add dinner at Gyukatsu Motomura Shibuya at 7pm on the 14th, $30',
    trip: { name: 'Japan', destination: 'Japan', start_date: '2026-12-12', end_date: '2026-12-20', currency: 'SGD' },
    activities: [], calendar: { booked: [], status: 'ready' }, ask: async (req) => ({
      ...(await ask(req)),
      ops: [{ ...(await ask(req)).ops[0], cost: 30, cost_currency: 'USD' }],
    }),
    rates: noRates, match: none, matchStays: none, matchJourneys: none,
  });
  assert.equal(dollars.ops[0].cost, 30);
  assert.equal(dollars.ops[0].notes, null);
});

test('a bare "$" on a trip in dollars is the trip\'s own; another dollar only when named', () => {
  assert.equal(saidCode('USD', 'SGD', 'dinner at 7, $30'), 'SGD');
  assert.equal(saidCode('USD', 'SGD', 'taxi to the hotel, 25 dollars'), 'SGD');
  assert.equal(saidCode('USD', 'SGD', 'dinner at 7, US$30'), 'USD');
  assert.equal(saidCode('USD', 'SGD', 'dinner, 30 USD'), 'USD');
  assert.equal(saidCode('USD', 'SGD', 'dinner, USD30'), 'USD');
  assert.equal(saidCode('USD', 'SGD', 'dinner, 30 US dollars'), 'USD');
  assert.equal(saidCode('USD', 'SGD', 'a taxi plus dollars for tips'), 'SGD', '"plus dollars" names no US dollar');
  assert.equal(saidCode('AUD', 'SGD', 'brunch, A$24'), 'AUD');
  assert.equal(saidCode('CAD', 'SGD', 'arcade, $20'), 'SGD', '"arcade" is not CAD');
  assert.equal(saidCode('TWD', 'SGD', 'lunch 1500 TWD'), 'TWD');
  assert.equal(saidCode('SGD', 'USD', 'dinner, $30'), 'USD', 'the other way round too');
  // Not a dollar either side: as given.
  assert.equal(saidCode('JPY', 'SGD', 'ramen, 2000 yen'), 'JPY');
  assert.equal(saidCode('USD', 'JPY', 'dinner, $30'), 'USD', 'a "$" on a trip in yen is a dollar');
  assert.equal(saidCode(null, 'SGD', '$30'), null);

  const ops = saidOps([
    { kind: 'add_activity', cost: 30, cost_currency: 'USD' },
    { kind: 'edit_many', items: [{ activity_id: 'a1', cost: 30, cost_currency: 'USD' }, null] },
  ], 'SGD', 'add dinner, $30');
  assert.equal(ops[0].cost_currency, 'SGD');
  assert.equal(ops[1].items[0].cost_currency, 'SGD');
  assert.equal(ops[1].items[1], null);
});

test('the day line and the editor are told to give the currency, and the day line never answers with it', async () => {
  const { readFileSync } = await import('node:fs');
  const route = readFileSync(new URL('../app/api/parse/route.js', import.meta.url), 'utf8');
  assert.match(route, /'cost', 'cost_currency',/);
  assert.match(route, /"2000 yen" is cost 2000 and JPY/);
  assert.match(route, /delete blank\.cost_currency/);
  assert.match(route, /cost_currency: saidCode\(a\.cost_currency, currency, heard\)/);
  assert.doesNotMatch(route, /become the number alone/);
  const ask = readFileSync(new URL('../app/api/trips/ask/route.js', import.meta.url), 'utf8');
  assert.match(ask, /Give a price in the currency it was quoted in/);
});
