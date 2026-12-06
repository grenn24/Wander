import test from 'node:test';
import assert from 'node:assert/strict';
import { askJson } from '../lib/ai.js';
import {
  ASKS_MAIL, MAIL_FUNCTION, MAIL_SEARCH, emailsFor, mailContext, mailText, numbersIn, NOTHING_IN_MAIL,
} from '../lib/mailTool.js';
import { proposeEdits } from '../lib/tripEdits.js';

const OUT = {
  id: 'm1', from: 'smartEX <info@smart-ex.jp>', subject: '[smartEX] Reservation complete', date: '3 Dec 2026',
  text: 'Reservation number: 4821\nKodama 735\nTokyo 10:03 -> Atami 10:51\nCar 7, Seat 12A',
};
const BACK = { ...OUT, id: 'm2', text: 'Reservation number: 4833\nKodama 748\nAtami 16:12 -> Tokyo 17:00' };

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
  assert.match(mailContext(got), /Kodama 735/);
  assert.doesNotMatch(mailContext(got), /Kodama 748/);
});

test('a number counts as theirs only when a picked email shows it', () => {
  const entries = [
    { details: { code: 'Kodama 735' } },
    { details: { code: 'Hikari 650' } },
    { details: {} },
  ];
  assert.deepEqual(numbersIn(entries, mailText([OUT])), ['Kodama 735']);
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
      understood: true, desk: false, question: null, summary: 'Add the train from the smartEX email.', ops: [],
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
  assert.match(edit.user, /Kodama 735/);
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
