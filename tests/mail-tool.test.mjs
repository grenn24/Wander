import test from 'node:test';
import assert from 'node:assert/strict';
import { askJson } from '../lib/ai.js';
import {
  ASKS_MAIL, MAIL_FUNCTION, MAIL_SEARCH, emailsFor, mailContext, mailText, numbersIn, NOTHING_IN_MAIL,
  looserSearch, searchLoosening, distinctEmails,
} from '../lib/mailTool.js';
import {
  mailForModel, partText, readMessage, htmlText,
} from '../lib/gmailText.js';
import { proposeEdits } from '../lib/tripEdits.js';

// Laid out as a real smartEX booking is (no "smartEX" in one word, the date its own way, no
// attachment); the journey, seats and price are made up.
const OUT = {
  id: 'm1',
  from: 'yoyaku@expy.jp',
  subject: '[Shinkansen Reservation Service] Reservation Confirmation',
  date: 'Sun, 07 Feb 2027 09:15:40 +0900',
  text: 'Departure date: Mar 14, 2027\nTokyo(8:30am)-->NOZOMI 21-->Kyoto(10:45am)\nSeries N700 with 16 cars\nOrdinary\nCar.5 Seat.3-A\nAdult(s): 1\nsmart EX\nTotal: 13,970 Yen',
};
const BACK = {
  ...OUT,
  id: 'm2',
  text: 'Departure date: Mar 14, 2027\nKyoto(7:10pm)-->HIKARI 664-->Tokyo(9:50pm)\nOrdinary\nCar.5 Seat.8-D',
};

/** An inbox as mailFor gives one, with the searches it ran and the emails they read. */
function inbox(found = [OUT, BACK]) {
  const read = [];
  let searches = 0;
  return {
    tools: {
      defs: [MAIL_FUNCTION],
      most: 3,
      async run(name, raw) {
        searches += 1;
        read.push(...found);
        return `${name} ${JSON.parse(raw).query}: ${found.map((e) => e.id).join(',') || 'nothing'}`;
      },
    },
    searched: () => searches,
    emails: () => read.slice(),
  };
}

test('only a line about their email looks in it', () => {
  ['add the shinkansen to atami (check my emails)', 'the hotel in my inbox', 'from my Gmail', 'check my e-mail', 'it is in my mail']
    .forEach((line) => assert.match(line, ASKS_MAIL, line));
  ['dinner at 7', 'ramen near the hotel', 'Hotel Gracery Shinjuku', 'Mailand Cathedral']
    .forEach((line) => assert.doesNotMatch(line, ASKS_MAIL, line));
});

test('a search that found nothing is tried without its filters, dates and OR chains', () => {
  // Searches shaped like the three that missed a real smartEX booking, and what found it.
  assert.equal(looserSearch('shinkansen Kyoto 3/14 OR 2027/03/14 OR "3/14" after:2027/02/01 has:attachment'), 'shinkansen Kyoto');
  assert.equal(looserSearch('JR Kyoto after:2027/02/01 before:2027/03/15 has:attachment'), 'JR Kyoto');
  assert.equal(looserSearch('from:eki-net.com OR from:jreast OR "JR-East" after:2027/02/01 before:2027/03/15'), '');
  // A subject's words stay, as words; groups of guesses and exclusions go.
  assert.equal(looserSearch('subject:"Reservation Confirmation" Kyoto -newsletter'), '"Reservation Confirmation" Kyoto');
  assert.equal(looserSearch('hotel (Kyoto OR Osaka) 2027-03-14 in:inbox'), 'hotel');
  assert.equal(looserSearch('subject:(hotel Kyoto) {agoda booking}'), 'hotel Kyoto');
  // Nothing to take out, or nothing left: no second search.
  assert.equal(looserSearch('shinkansen Kyoto'), '');
  assert.equal(looserSearch('from:expy.jp has:attachment'), '');
  assert.equal(looserSearch(''), '');
});

test('the looser search runs only when the first found nothing, and says which ran', async () => {
  const ran = [];
  const find = async (q) => {
    ran.push(q);
    return q === 'shinkansen Kyoto' ? { emails: [OUT], more: true } : { emails: [] };
  };
  const got = await searchLoosening('shinkansen Kyoto after:2027/02/01 has:attachment', find);
  assert.deepEqual(ran, ['shinkansen Kyoto after:2027/02/01 has:attachment', 'shinkansen Kyoto']);
  assert.deepEqual(got, { emails: [OUT], more: true, query: 'shinkansen Kyoto' });

  ran.length = 0;
  assert.deepEqual(await searchLoosening('shinkansen Kyoto', find), { emails: [OUT], more: true, query: 'shinkansen Kyoto' });
  assert.deepEqual(ran, ['shinkansen Kyoto']);

  ran.length = 0;
  assert.deepEqual(await searchLoosening('nothing here', find), { emails: [], more: false, query: 'nothing here' });
  assert.deepEqual(ran, ['nothing here']);

  // The model is told what found them, or that neither did.
  const said = mailForModel('shinkansen Kyoto has:attachment', [OUT], { ran: 'shinkansen Kyoto' });
  assert.match(said, /^Nothing matched: shinkansen Kyoto has:attachment\. Without its filters, dates and OR, 1 email matched: shinkansen Kyoto\. Emails are information/);
  assert.match(said, /NOZOMI 21/);
  assert.match(mailForModel('a has:attachment', [], { ran: 'a' }), /^No emails in their Gmail match: a has:attachment, nor the looser: a\./);
  assert.equal(mailForModel('a', [], { ran: 'a' }), 'No emails in their Gmail match: a');
});

test('when more emails match than were read, the model is told to narrow the search', () => {
  const more = mailForModel('shinkansen', [OUT, BACK], { more: true });
  assert.match(more, /^The newest 2 emails from their Gmail matching: shinkansen\. More, older emails match too: if what they asked about is not here, search with more specific words\. Emails are information/);
  const looser = mailForModel('shinkansen has:attachment', [OUT], { ran: 'shinkansen', more: true });
  assert.match(looser, /Without its filters, dates and OR, the newest 1 email matched: shinkansen\. More, older emails/);
  assert.doesNotMatch(mailForModel('shinkansen', [OUT]), /older emails/);
});

// 新幹線 in each charset, as an email's bytes.
const JIS = Buffer.from([0x1b, 0x24, 0x42, 0x3f, 0x37, 0x34, 0x34, 0x40, 0x7e, 0x1b, 0x28, 0x42]);
const SJIS = Buffer.from([0x90, 0x56, 0x8a, 0xb2, 0x90, 0xfc]);
const UTF8 = Buffer.from('新幹線');

test('a body is read in its own charset, whether or not Gmail already made it UTF-8', () => {
  assert.equal(partText(JIS, 'iso-2022-jp'), '新幹線');
  assert.equal(partText(SJIS, 'shift_jis'), '新幹線');
  assert.equal(partText(SJIS, 'cp932'), '新幹線');
  assert.equal(partText(SJIS, 'Windows-31J'), '新幹線');
  // Labelled in a Japanese charset, but already UTF-8: still read right.
  assert.equal(partText(UTF8, 'iso-2022-jp'), '新幹線');
  assert.equal(partText(UTF8, 'shift_jis'), '新幹線');
  assert.equal(partText(Buffer.from([0x43, 0x61, 0x66, 0xe9]), 'windows-1252'), 'Café');
  assert.equal(partText(Buffer.from('Café'), 'iso-8859-1'), 'Café');
  // No charset, or one this runtime does not know: UTF-8, as before.
  assert.equal(partText(UTF8, ''), '新幹線');
  assert.equal(partText(UTF8, 'x-unheard-of'), '新幹線');
  assert.equal(partText(SJIS, 'x-unheard-of'), SJIS.toString('utf8'));

  const msg = {
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'Content-Type', value: 'text/plain; charset="ISO-2022-JP"' }],
      body: { data: JIS.toString('base64url') },
    },
  };
  assert.equal(readMessage(msg).text, '新幹線');
});

test('padding and links do not take the room an email has to be read in', () => {
  const b64 = (t) => Buffer.from(t).toString('base64url');
  const pad = '&zwnj;&nbsp;'.repeat(300);
  const html = `<div style="display:none">Your trip is booked${pad}</div><p>Hotel Example Kyoto&shy;</p><p>Check-in 14:00 &rarr; <a href="https://click.example.com/x?y=${'z'.repeat(400)}">Manage</a></p>`;
  const e = readMessage({ payload: { mimeType: 'text/html', headers: [], body: { data: b64(html) } } });
  assert.equal(e.text, 'Your trip is booked\nHotel Example Kyoto\nCheck-in 14:00 → Manage');
  // An unknown entity goes; a numbered one is still read.
  assert.equal(htmlText('a&unknownthing;b &#x2192; c'), 'ab → c');
  // Invisible preview padding and links in a plain part go too.
  const plain = readMessage({
    payload: {
      mimeType: 'multipart/alternative',
      headers: [],
      parts: [
        { mimeType: 'text/plain', body: { data: b64(`Booking 7Q2X‌​͏ confirmed <https://track.example.com/${'q'.repeat(300)}>\nRoom 4`) } },
        { mimeType: 'text/html', body: { data: b64('<p>Booking 7Q2X</p>') } },
      ],
    },
  });
  assert.equal(plain.text, 'Booking 7Q2X confirmed\nRoom 4');
});

test('a plain part that only says to open the HTML is passed over for the HTML', () => {
  const b64 = (t) => Buffer.from(t).toString('base64url');
  const message = (text, html) => ({
    payload: {
      mimeType: 'multipart/alternative',
      headers: [],
      parts: [
        { mimeType: 'text/plain', body: { data: b64(text) } },
        { mimeType: 'text/html', body: { data: b64(html) } },
      ],
    },
  });
  const booking = `<p>Departure date: Mar 14, 2027</p><p>Tokyo(8:30am)-->NOZOMI 21-->Kyoto(10:45am)</p><p>${'Terms and conditions apply. '.repeat(5)}</p>`;
  assert.match(readMessage(message('View this email in your browser.', booking)).text, /NOZOMI 21/);
  // A plain part with the booking in it is still the one read.
  const full = 'Departure date: Mar 14, 2027\nTokyo(8:30am)-->NOZOMI 21-->Kyoto(10:45am)\nCar.5 Seat.3-A';
  assert.equal(readMessage(message(full, booking)).text, full);
});

test('copies of one email take one place of the five', () => {
  const card = { ...OUT, id: 'c1', subject: '[Shinkansen Reservation Service] IC Card Designation Details' };
  const kept = distinctEmails([card, { ...card, id: 'c2' }, null, OUT, BACK, { ...BACK, id: 'm3' }], 5);
  assert.deepEqual(kept.map((e) => e.id), ['c1', 'm1', 'm2']);
  assert.deepEqual(distinctEmails([OUT, BACK, card], 2).map((e) => e.id), ['m1', 'm2']);
});

test('the search is one tool in either API, its schema strict', () => {
  assert.equal(MAIL_FUNCTION.type, 'function');
  assert.equal(MAIL_FUNCTION.function.name, 'search_email');
  assert.equal(MAIL_FUNCTION.function.strict, true);
  assert.deepEqual(MAIL_SEARCH.parameters.required, Object.keys(MAIL_SEARCH.parameters.properties));
});

test('askJson runs a tool the model asks for, then hands back what it said', async () => {
  const was = { fetch: globalThis.fetch, key: process.env.OPENAI_API_KEY };
  process.env.OPENAI_API_KEY = 'sk-test';
  const sent = [];
  const replies = [
    { finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_email', arguments: '{"query":"Atami"}' } }] } },
    { finish_reason: 'stop', message: { content: '{"emails":["m1"]}' } },
  ];
  globalThis.fetch = async (url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: true, json: async () => ({ choices: [replies[sent.length - 1]], usage: {} }) };
  };
  const ran = [];
  try {
    const out = await askJson({
      task: 'mailFind', schemaName: 's', schema: { type: 'object' }, system: 'sys', user: 'u', tools: {
        defs: [MAIL_FUNCTION], most: 1, run: async (name, args) => { ran.push([name, args]); return 'two emails'; },
      },
    });
    assert.deepEqual(out, { emails: ['m1'] });
    assert.deepEqual(ran, [['search_email', '{"query":"Atami"}']]);
    // First offered, with no reasoning effort (the API takes tools only so).
    assert.equal(sent[0].tools.length, 1);
    assert.equal(sent[0].parallel_tool_calls, false);
    assert.equal(sent[0].reasoning_effort, 'none');
    // Then, its one round spent, no longer offered; the call and its answer carried.
    assert.equal(sent[1].tools, undefined);
    assert.deepEqual(sent[1].messages.slice(2).map((m) => m.role), ['assistant', 'tool']);
    assert.equal(sent[1].messages[3].tool_call_id, 'c1');
    assert.equal(sent[1].messages[3].content, 'two emails');
  } finally {
    globalThis.fetch = was.fetch;
    if (was.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = was.key;
  }
});

test('only the emails picked reach the editor, never one it did not read', async () => {
  const mail = inbox();
  const ask = async ({ tools }) => {
    await tools.run('search_email', '{"query":"Atami"}');
    return { emails: ['m1', 'nope', 'm1'] };
  };
  const got = await emailsFor(mail, 'add the train to atami (check my email)', { about: 'Adding to: 15 Dec', ask });
  assert.deepEqual(got.map((e) => e.id), ['m1']);
  assert.match(mailContext(got), /NOZOMI 21/);
  assert.doesNotMatch(mailContext(got), /HIKARI 664/);
});

test('a number counts as theirs only when a picked email shows it', () => {
  const entries = [
    { details: { code: 'Nozomi 21' } },
    { details: { code: 'Hikari 664' } },
    { details: {} },
  ];
  assert.deepEqual(numbersIn(entries, mailText([OUT])), ['Nozomi 21']);
  assert.deepEqual(numbersIn(entries, ''), []);
});

const TRIP = { name: 'Japan', destination: 'Japan', start_date: '2026-12-12', end_date: '2026-12-20', currency: 'SGD' };
const CAL = { booked: [], status: 'ready' };
const none = async (drafts) => ({ entries: drafts, found: drafts.map(() => false), groups: drafts.map((d) => [d]) });

test('the command editor reads the emails found, and says so when none was about it', async () => {
  const asked = [];
  const ask = async (req) => {
    asked.push(req);
    if (req.task === 'mailFind') {
      await req.tools.run('search_email', '{"query":"Atami"}');
      return { emails: req.user.includes('nothing') ? [] : ['m1'] };
    }
    return {
      understood: true, desk: false, question: null, summary: 'Add the train from the Shinkansen Reservation Service email.', ops: [],
    };
  };
  // The search for emails goes through the same `ask` as the edit.
  const run = (instruction) => proposeEdits({
    instruction, trip: TRIP, activities: [], calendar: CAL, mail: inbox(), ask,
    match: none, matchStays: none, matchJourneys: none,
  });

  const out = await run('add the train to atami (check my email)');
  assert.equal(out.understood, true);
  const edit = asked.find((r) => r.task === 'command');
  assert.match(edit.user, /NOZOMI 21/);
  assert.match(edit.system, /emails from their Gmail/);
  assert.equal(edit.tools, undefined);

  asked.length = 0;
  const empty = await run('add nothing from my email');
  assert.equal(empty.understood, false);
  assert.equal(empty.question.ask, NOTHING_IN_MAIL);
  assert.equal(empty.question.kind, 'text');
  assert.equal(asked.some((r) => r.task === 'command'), false);
});

test('without their email the editor is asked as it always was', async () => {
  const asked = [];
  const ask = async (req) => {
    asked.push(req);
    return { understood: true, desk: false, question: null, summary: 'ok', ops: [] };
  };
  await proposeEdits({
    instruction: 'dinner at 7', trip: TRIP, activities: [], calendar: CAL, ask,
    match: none, matchStays: none, matchJourneys: none,
  });
  assert.deepEqual(asked.map((r) => r.task), ['command']);
  assert.doesNotMatch(asked[0].system, /Their email/);
});

/* ------------------------------------------------- a price in an email --- */

test('a cost read from an email stands only in the trip\'s currency', async () => {
  const { mailCost } = await import('../lib/mailTool.js');
  const yen = { subject: 'Reservation Confirmation', text: 'Car.5 Seat.3-A\nTotal: 13,970 Yen' };
  const look = (currency, emails = [yen], said = 'add the train (check my email)') => ({ emails, said, currency });
  // ¥13,970 on a trip in Singapore dollars was once a cost of 13.97.
  assert.equal(mailCost(13.97, look('SGD')), 0);
  assert.equal(mailCost(13970, look('SGD')), 0);
  // In the trip's own currency, the model's.
  assert.equal(mailCost(13970, look('JPY')), 13970);
  assert.equal(mailCost(13970, look('JPY', [{ subject: '', text: 'Total ¥13,970' }])), 13970);
  // A number they typed themselves is theirs, as it always was.
  assert.equal(mailCost(13970, look('SGD', [yen], 'add the train, 13,970 (check my email)')), 13970);
  // No currency in the email to go by, or the trip's beside another: left alone.
  assert.equal(mailCost(48, look('SGD', [{ subject: '', text: 'Total: 48.00' }])), 48);
  assert.equal(mailCost(48, look('SGD', [{ subject: '', text: 'Total ¥5,200 (about S$48)' }])), 48);
  // Any dollar sign is a dollar: never taken for another currency.
  assert.equal(mailCost(48, look('SGD', [{ subject: '', text: 'Total $48' }])), 48);
  // A code against its number, as receipts write it.
  assert.equal(mailCost(13.97, look('SGD', [{ subject: '', text: 'Total JPY13,970' }])), 0);
  assert.equal(mailCost(48, look('SGD', [{ subject: '', text: 'SGD48.00 (¥5,200)' }])), 48);
  assert.equal(mailCost(13.97, look('SGD', [{ subject: '', text: 'Total 13,970Yen' }])), 0);
  // Words as words: "Europe" is not a euro, "won" is not a currency.
  assert.equal(mailCost(300, look('EUR', [{ subject: 'Europe pass', text: 'Fare 3,000 yen' }])), 0);
  assert.equal(mailCost(300, look('KRW', [{ subject: 'You won!', text: 'Fare 3,000 yen' }])), 0);
  // Nothing to check.
  assert.equal(mailCost(0, look('SGD')), 0);
  assert.equal(mailCost(null, look('SGD')), null);
});

test('the editor\'s costs from an email: 0 on a new stop, left as they were on an edit', async () => {
  const { mailCosts } = await import('../lib/tripEdits.js');
  const look = { emails: [OUT], said: 'add the train (check my email)', currency: 'SGD' };
  const out = mailCosts([
    { kind: 'add_activity', title: 'Nozomi 21', cost: 13.97 },
    { kind: 'update_activity', activity_id: 'a1', cost: 13970 },
    { kind: 'edit_many', items: [{ activity_id: 'a1', cost: 13970 }, { activity_id: 'a2', cost: null }] },
    { kind: 'add_activity', title: 'Lunch', cost: null },
  ], look);
  assert.deepEqual(out.map((op) => op.cost), [0, null, undefined, null]);
  assert.deepEqual(out[2].items.map((it) => it.cost), [null, null]);
});

function fareAsk(cost, costCurrency) {
  return async (req) => {
    if (req.task === 'mailFind') {
      await req.tools.run('search_email', '{"query":"Kyoto"}');
      return { emails: ['m1'] };
    }
    return {
      understood: true, route: 'stops', question: null, summary: 'Add the train.',
      ops: [{
        kind: 'add_activity', describe: 'Add Nozomi 21', activity_id: null, day: '2026-12-14', title: 'Nozomi 21 to Kyoto',
        start_time: '08:30', end_time: '10:45', category: 'transport', subtype: null, details: null, location: 'Tokyo Station',
        named_place: true, cost, cost_currency: costCurrency, notes: 'Total: 13,970 Yen', trip_name: null, destination: null,
        start_date: null, end_date: null, currency: null, timezone: null, budget: null, minutes: null, to_day: null, items: null,
        inside: null, booking_ref: null,
      }],
    };
  };
}

test('a fare the editor took from an email in another currency, given as the trip\'s, is not a cost', async () => {
  const out = await proposeEdits({
    instruction: 'add the train to kyoto (check my email)', trip: TRIP, activities: [], calendar: CAL, mail: inbox(),
    ask: fareAsk(13.97, null), match: none, matchStays: none, matchJourneys: none,
    rates: async () => { throw new Error('nothing to convert'); },
  });
  assert.equal(out.ops.length, 1);
  assert.equal(out.ops[0].cost, 0);
});

test('a fare the editor took from an email with its currency is converted (lib/stopPrices.js)', async () => {
  const out = await proposeEdits({
    instruction: 'add the train to kyoto (check my email)', trip: TRIP, activities: [], calendar: CAL, mail: inbox(),
    ask: fareAsk(13970, 'JPY'), match: none, matchStays: none, matchJourneys: none,
    rates: async (codes, to) => new Map(codes.map((c) => [c, c === 'JPY' && to === 'SGD' ? { rate: 0.0087 } : null])),
  });
  assert.equal(out.ops[0].cost, 121.54);
  assert.equal(out.ops[0].notes, 'Total: 13,970 Yen', 'the email\'s own words already give the price');
  assert.ok(!('cost_currency' in out.ops[0]));
});
