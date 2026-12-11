import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ECB_CURRENCIES, byDate, currencyDigits, inTripCurrency, priced, rateNote, receiptProblem, roundMoney, spending,
} from '../lib/expenses.js';
import { rateFor, ratesInto } from '../lib/fx.js';
import {
  SPENDING_TOOL, MAX_SPENDING_CHANGES, cleanSpendingCall, currenciesNamed, describeSpendingChange, receiptEmailsNamed,
  spendingContext, spendingSaves,
} from '../lib/spendingAsk.js';
import { changeNote } from '../lib/tripAsk.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const ME = '11111111-0000-4000-8000-000000000001';
const KAI = '22222222-0000-4000-8000-000000000002';
const MEMBERS = [{ user_id: ME, display_name: 'Di Heng' }, { user_id: KAI, display_name: 'Kai Tan' }];
const row = (id, o = {}) => ({
  id,
  label: 'Lunch',
  amount: 2000,
  currency: 'JPY',
  amount_trip: 18,
  trip_currency: 'SGD',
  rate: 0.009,
  rate_on: '2026-12-04',
  rate_from: 'ecb',
  spent_on: '2026-12-12',
  category: 'food',
  paid_by: ME,
  activity_id: null,
  receipt_name: null,
  created_at: '2026-12-12T03:00:00Z',
  ...o,
});
const LOG = [
  row('a1b2c3d4-0000-4000-8000-000000000001', { label: 'Ichiran Shibuya', amount: 2180, amount_trip: 19.62 }),
  row('b2c3d4e5-0000-4000-8000-000000000002', {
    label: 'Taxi', amount: 30, currency: 'SGD', amount_trip: 30, rate: 1, rate_from: 'same', rate_on: null, spent_on: '2026-12-11', category: 'transport', paid_by: KAI,
  }),
  row('c3d4e5f6-0000-4000-8000-000000000003', {
    label: 'Night market', amount: 500, currency: 'TWD', amount_trip: null, rate: null, rate_from: null, rate_on: null, spent_on: null,
  }),
];
const STOPS = [{ id: 'f0f0f0f0-0000-4000-8000-000000000009', title: 'Ichiran Shibuya', day: '2026-12-12' }];
const ECB = new Map([['JPY', { rate: 0.0087, on: '2026-12-04', from: 'ecb' }], ['TWD', null]]);
let n = 0;
const newId = () => { n += 1; return `99999999-0000-4000-8000-${String(n).padStart(12, '0')}`; };

/* ------------------------------------------------------------- pricing --- */

test('an amount is kept as paid, rounded the way its currency is written', () => {
  assert.equal(currencyDigits('JPY'), 0);
  assert.equal(currencyDigits('SGD'), 2);
  assert.equal(roundMoney(2180.4, 'JPY'), 2180);
  assert.equal(roundMoney(19.625, 'SGD'), 19.63);
});

test('priced: the same currency, a bank rate, a typed amount, or nothing to count it by', () => {
  const same = priced({ amount: 30, currency: 'SGD' }, 'SGD');
  assert.deepEqual([same.amount_trip, same.rate, same.rate_from], [30, 1, 'same']);

  const ecb = priced({ amount: 2180, currency: 'JPY' }, 'SGD', { rate: 0.0087, on: '2026-12-04', from: 'ecb' });
  assert.deepEqual([ecb.amount_trip, ecb.rate_on, ecb.rate_from, ecb.trip_currency], [18.97, '2026-12-04', 'ecb', 'SGD']);
  assert.equal(rateNote(ecb), 'ECB rate of 2026-12-04');

  const web = priced({ amount: 500, currency: 'TWD' }, 'SGD', { rate: 0.042, from: 'web' });
  assert.deepEqual([web.amount_trip, web.rate_from, rateNote(web)], [21, 'web', 'rate from the web']);

  const typed = priced({ amount: 500, currency: 'TWD' }, 'SGD', { typed: '21.5' });
  assert.equal(typed.amount_trip, 21.5);
  assert.equal(typed.rate_from, 'typed');
  assert.equal(rateNote(typed), 'entered by hand');

  const none = priced({ amount: 500, currency: 'TWD' }, 'SGD', null);
  assert.equal(none.amount_trip, null);
  assert.equal(none.rate_from, null);
});

test('the total counts what the trip\'s currency can, and names the rest', () => {
  const out = spending(LOG, 'SGD');
  assert.equal(out.total, 49.62);
  assert.equal(out.count, 3);
  assert.deepEqual(out.uncounted.map((e) => e.label), ['Night market']);
  // A trip that has since changed currency counts only what was paid in the new one.
  assert.equal(inTripCurrency(LOG[0], 'JPY'), 2180);
  assert.equal(inTripCurrency(LOG[1], 'JPY'), null);
  // Newest day first, the undated last.
  assert.deepEqual(byDate(LOG).map((e) => e.label), ['Ichiran Shibuya', 'Taxi', 'Night market']);
});

test('a receipt is a photo or a PDF, under 10 MB', () => {
  assert.equal(receiptProblem({ name: 'r.jpg', type: 'image/jpeg', size: 1000 }), '');
  assert.equal(receiptProblem({ name: 'r.pdf', type: 'application/pdf', size: 1000 }), '');
  assert.match(receiptProblem({ name: 'r.txt', type: 'text/plain', size: 10 }), /photo or a PDF/);
  assert.match(receiptProblem({ name: 'big.png', type: 'image/png', size: 11 * 1024 * 1024 }), /over 10 MB/);
});

/* ------------------------------------------------------------------ fx --- */

test('rates come from the bank, are kept a while, and a currency it lacks is no rate', async () => {
  const asked = [];
  const fake = (body, status = 200) => async (url) => {
    asked.push(url);
    return { ok: status === 200, status, json: async () => body };
  };
  const now = Date.parse('2026-12-06T00:00:00Z');
  const got = await rateFor('JPY', 'SGD', { fetchImpl: fake({ date: '2026-12-04', rates: { SGD: 0.0087 } }), now });
  assert.deepEqual(got, { rate: 0.0087, on: '2026-12-04', from: 'ecb' });
  assert.match(asked[0], /^https:\/\/api\.frankfurter\.dev\/v1\/latest\?base=JPY&symbols=SGD$/);
  // Kept: asked again within six hours, the bank is not.
  await rateFor('JPY', 'SGD', { fetchImpl: fake({}), now: now + 3600e3 });
  assert.equal(asked.length, 1);

  assert.equal(await rateFor('TWD', 'SGD', { fetchImpl: fake({ message: 'not found' }, 404), now }), null);
  await rateFor('TWD', 'SGD', { fetchImpl: fake({}, 404), now });
  assert.equal(asked.length, 2, 'no rate is kept too');
  // A failure is not an answer: asked again next time.
  assert.equal(await rateFor('KRW', 'SGD', { fetchImpl: fake({}, 503), now }), null);
  await rateFor('KRW', 'SGD', { fetchImpl: fake({ rates: { SGD: 0.00092 } }), now });
  assert.equal(asked.length, 4);

  assert.deepEqual(await rateFor('SGD', 'SGD'), { rate: 1, on: null, from: 'same' });
  assert.equal(await rateFor('yen', 'SGD'), null);
  const map = await ratesInto(['JPY', 'TWD', 'JPY', '¥'], 'SGD', { fetchImpl: fake({}), now });
  assert.deepEqual([...map.keys()], ['JPY', 'TWD']);
  assert.equal(map.get('TWD'), null);
  assert.ok(ECB_CURRENCIES.includes('JPY') && !ECB_CURRENCIES.includes('TWD'));
});

/* ------------------------------------------------------- the Assistant --- */

test('the log reads newest first, with tokens, the total and what is not counted', () => {
  const text = spendingContext(LOG, MEMBERS, 'SGD');
  assert.match(text, /Counted in SGD\./);
  assert.match(text, /3 entries, 49\.62 SGD in all, and 1 not counted/);
  assert.match(text, /- \[a1b2c3\] 2026-12-12 · Ichiran Shibuya · 2180 JPY \(≈ 19\.62 SGD\) · food · paid by Di Heng/);
  assert.match(text, /- \[b2c3d4\] 2026-12-11 · Taxi · 30 SGD · transport · paid by Kai Tan/);
  assert.match(text, /- \[c3d4e5\] no day · Night market · 500 TWD \(not counted\)/);
  assert.match(spendingContext([], MEMBERS, 'SGD'), /\nEmpty\.$/);
  assert.match(spendingContext(LOG, MEMBERS, 'TWD'), /No bank rates for TWD/);
});

test('the tool is strict, and every field is required', () => {
  assert.equal(SPENDING_TOOL.name, 'change_spending');
  assert.equal(SPENDING_TOOL.strict, true);
  const entry = SPENDING_TOOL.parameters.properties.entries.items;
  assert.deepEqual(new Set(entry.required), new Set(Object.keys(entry.properties)));
  assert.match(entry.properties.trip_currency_per_unit.description, /1 TWD buys about 0\.042 SGD, so 0\.042/);
});

const call = (entries, more = {}) => cleanSpendingCall({ summary: 'Log it', entries }, {
  expenses: LOG, members: MEMBERS, activities: STOPS, tripCurrency: 'SGD', rates: ECB, asker: ME, newId, ...more,
});
const add = (o) => ({
  action: 'add', entry: null, label: 'Ramen', amount: 1200, currency: 'JPY', spent_on: '2026-12-13', category: 'food', paid_by: null, stop: null, receipt_sent: null, receipt_email: null, trip_currency_per_unit: null, ...o,
});
const edit = (entry, o) => ({
  action: 'edit', entry, label: null, amount: null, currency: null, spent_on: null, category: null, paid_by: null, stop: null, receipt_sent: null, receipt_email: null, trip_currency_per_unit: null, ...o,
});

test('an added entry is priced with the bank\'s rate, paid by the asker unless named, with an id of its own', () => {
  const out = call([add({ receipt_sent: 'IMG_2041.jpg', stop: 'f0f0f0' })]);
  assert.equal(out.type, 'spending');
  assert.equal(out.currency, 'SGD');
  const [it] = out.items;
  assert.equal(it.action, 'add');
  assert.match(it.row.id, /^99999999-/);
  assert.deepEqual(
    [it.row.amount, it.row.currency, it.row.amount_trip, it.row.rate_from, it.row.paid_by, it.row.activity_id],
    [1200, 'JPY', 10.44, 'ecb', ME, STOPS[0].id],
  );
  assert.equal(it.paidBy, 'Di Heng');
  assert.deepEqual(it.receipt, { source: 'sent', sent: 'IMG_2041.jpg', name: 'IMG_2041.jpg' });
  // Named by first name, or "me".
  assert.equal(call([add({ paid_by: 'kai' })]).items[0].row.paid_by, KAI);
  assert.equal(call([add({ paid_by: 'me' })]).items[0].row.paid_by, ME);
  // Someone not on the trip pays for nobody: left blank, not the asker.
  assert.equal(call([add({ paid_by: 'Mum' })]).items[0].row.paid_by, null);
  // No currency: the trip's.
  assert.equal(call([add({ currency: null, amount: 12.5 })]).items[0].row.rate_from, 'same');
});

test('the model\'s own rate is used only where the bank has none', () => {
  const twd = call([add({ currency: 'TWD', amount: 500, trip_currency_per_unit: 0.042 })]).items[0].row;
  assert.deepEqual([twd.amount_trip, twd.rate_from], [21, 'web']);
  // The bank has yen: an inverted rate from the model changes nothing.
  const jpy = call([add({ trip_currency_per_unit: 115 })]).items[0].row;
  assert.deepEqual([jpy.amount_trip, jpy.rate_from], [10.44, 'ecb']);
  // No rate at all: listed, not counted.
  const bare = call([add({ currency: 'TWD', amount: 500 })]).items[0].row;
  assert.equal(bare.amount_trip, null);
  assert.match(describeSpendingChange(call([add({ currency: 'TWD', amount: 500 })]).items[0], 'SGD').text, /not counted/);
});

test('nonsense is left out with a reason', () => {
  const out = call([
    add({ currency: '¥' }), add({ amount: null }), add({ label: '  ' }), add({ spent_on: '2026-02-30' }),
    edit('ffffff'), { action: 'pay' },
  ]);
  assert.equal(out.items.length, 1, 'an impossible day is no day, not a lost entry');
  assert.equal(out.items[0].row.spent_on, null);
  assert.deepEqual(out.skipped, ['Ramen: ¥ is not a currency', 'Ramen: no amount', 'An entry with nothing to call it', 'An entry: not in the log']);
  assert.equal(call(Array.from({ length: 20 }, () => add({}))).items.length, MAX_SPENDING_CHANGES);
});

test('an edit changes only what it names, and keeps the rate it had', () => {
  const [kind] = call([edit('a1b2c3', { category: 'shopping' })]).items;
  assert.deepEqual(kind.patch, { category: 'shopping' }, 'the amount is not touched');
  assert.equal(kind.was.amount, 2180);

  const [more] = call([edit('a1b2c3', { amount: 2400 })]).items;
  assert.deepEqual(
    [more.patch.amount, more.patch.currency, more.patch.rate, more.patch.amount_trip, more.patch.rate_on],
    [2400, 'JPY', 0.009, 21.6, '2026-12-04'],
  );
  // A new currency is priced afresh.
  const [moved] = call([edit('b2c3d4', { currency: 'JPY', amount: 3300 })]).items;
  assert.deepEqual([moved.patch.amount_trip, moved.patch.rate_from], [28.71, 'ecb']);
  // Nothing new: nothing to do.
  assert.equal(call([edit('a1b2c3', { amount: 2180, label: 'Ichiran Shibuya' })]).items.length, 0);
  // Removed by token, once.
  const gone = call([{ ...edit('c3d4e5'), action: 'remove' }, { ...edit('c3d4e5'), action: 'remove' }]).items;
  assert.equal(gone.length, 1);
  assert.equal(gone[0].was.label, 'Night market');
  assert.match(describeSpendingChange(gone[0], 'SGD').text, /^Remove Night market · /);
  // The rates to look up include an edited entry's own currency.
  assert.deepEqual(currenciesNamed({ entries: [edit('c3d4e5', { amount: 600 }), add({}), add({ currency: 'SGD' })] }, 'SGD', LOG), ['TWD', 'JPY']);
});

test('an email kept as a receipt must be one read in this answer', () => {
  const id = '18c2f0a9b7d6e5f4';
  const emails = new Map([[id, { id, subject: 'Your Klook receipt', from: 'Klook <no-reply@klook.com>', date: 'Fri, 4 Dec 2026' }]]);
  const [it] = call([add({ receipt_email: id })], { emails }).items;
  assert.deepEqual(it.receipt.email.subject, 'Your Klook receipt');
  assert.equal(it.receipt.name, 'Your Klook receipt.pdf');
  const lost = call([add({ receipt_email: 'abcdef0123456789' })]);
  assert.equal(lost.items[0].receipt, null, 'logged without it');
  assert.deepEqual(lost.skipped, ['Ramen: the receipt email could not be found']);
  assert.deepEqual(receiptEmailsNamed({ entries: [add({ receipt_email: id }), add({ receipt_email: 'nope' })] }), [id]);
});

test('Apply works on the log as it is by then: nothing added twice, nothing brought back', () => {
  const proposal = call([add({}), edit('a1b2c3', { category: 'shopping' }), edit('b2c3d4', { label: 'Cab' }), { ...edit('c3d4e5'), action: 'remove' }]);
  const added = proposal.items[0].row;
  // Since then: the taxi was deleted, the night market too, and the ramen is in (an earlier try).
  const live = [LOG[0], { ...added, created_by: ME }];
  const { steps, leftOut } = spendingSaves(proposal, live);
  assert.equal(leftOut, 1, 'the taxi is not brought back');
  assert.deepEqual(steps.map((s) => [s.index, s.kind]), [[1, 'edit']]);
  assert.equal(steps[0].row.category, 'shopping');
  assert.equal(steps[0].row.amount, 2180, 'merged onto the live entry');
  const fresh = spendingSaves(proposal, LOG);
  assert.deepEqual(fresh.steps.map((s) => s.kind), ['add', 'edit', 'edit', 'remove']);
});

test('a past proposal is described to the model', () => {
  const p = { summary: 'Log the Ichiran receipt', items: [{ action: 'add' }], state: 'applied' };
  assert.equal(changeNote({ spendingProposal: p }), '[Proposed spending log change: Log the Ichiran receipt. the traveller applied it]');
  assert.match(changeNote({ spendingProposal: { ...p, state: 'discarded' } }), /discarded it, so nothing changed/);
  assert.match(changeNote({ spendingProposal: { summary: '', items: [] } }), /^\[change_spending: nothing needed changing/);
});

/* ---------------------------------------------------------- the wiring --- */

test('the Assistant reads the log with ids, offers the tool only where the table is, and saves nothing itself', () => {
  const route = read('app/api/trips/ask/route.js');
  assert.match(route, /from\('trip_expenses'\)\.select\('id, /);
  assert.match(route, /const spendingOn = !spent\.error;/);
  assert.match(route, /\$\{spendingOn \? SPENDING_ON : SPENDING_OFF\}/);
  assert.match(route, /'change_notes', 'change_spending'\]/);
  assert.match(route, /ratesInto\(currenciesNamed\(spendingCall, tripCurrency, expenses\), tripCurrency\)/);
  assert.match(route, /asker: user\.id/);
  assert.match(route, /What was spent never goes into a stop's cost or the budget/);
  assert.doesNotMatch(route, /\.from\([^)]*\)\s*\.(insert|update|delete|upsert)\(/);

  const thread = read('components/askThread.js');
  assert.match(thread, /m\.spendingProposal \|\| m\.editQuestion/, 'a reply that is only a card is kept');
  assert.match(thread, /ev\.type === 'spending'/);
  // The answer's review marks each kind on its own field (lib/askProposals.js).
  assert.match(read('lib/askProposals.js'), /spending: 'spendingProposal'/);
  assert.match(read('components/AskReview.jsx'), /onMark\(id, patch, PROPOSAL_FIELDS\[kind\]\)/);
  const card = read('components/AskSpending.jsx');
  assert.match(card, /spendingSaves\(p, expenses\)/);
  assert.match(card, /receiptProblem\(file\)/);
  // One helper for a file sent in the chat, for both cards.
  assert.match(read('components/AskFiles.jsx'), /sentAsFile\(supabase, tripId, it\.sent, it\.name\)/);
});

test('the log is a table of its own with a private receipts bucket, and the page shows it only where it exists', () => {
  const sql = read('supabase/migrations/20261206120000_trip_expenses.sql');
  assert.match(sql, /create table if not exists public\.trip_expenses/);
  for (const p of ['trip_expenses_read', 'trip_expenses_add', 'trip_expenses_change', 'trip_expenses_remove']) assert.match(sql, new RegExp(p));
  assert.match(sql, /'trip-receipts'/);
  assert.match(sql, /alter publication supabase_realtime add table public\.trip_expenses/);
  assert.match(read('supabase/schema.sql'), /create table if not exists public\.trip_expenses/);
  // Deleting an account takes its receipts too.
  assert.match(read('app/api/account/route.js'), /TRIP_BUCKETS = \[[^\]]*RECEIPT_BUCKET\]/);
  const budget = read('components/Budget.jsx');
  assert.match(budget, /expensesOn \? <Spending /);
  // The rate route is for people signed in, and sends only the two codes.
  const fx = read('app/api/fx/route.js');
  assert.match(fx, /userFromRequest/);
});
