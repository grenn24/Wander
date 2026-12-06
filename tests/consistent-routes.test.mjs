import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanEdits, proposeEdits, ROUTES, ASSISTANT_ROUTES,
} from '../lib/tripEdits.js';
import { writePacking, writeNotes } from '../lib/listEdits.js';
import { PACKING_RULE, PACKING_TOOL } from '../lib/packingAsk.js';
import { NOTES_RULE, NOTES_KINDS, NOTES_TOOL, notesHash } from '../lib/notesAsk.js';
import { handOff, takeHandoff, HANDOFF_EVENT } from '../lib/askHandoff.js';

/*
 * The command bar, the day line and the Assistant do the same things the
 * same way: one editor decides where a request belongs, and the packing list
 * and the notes page are written under one rule and checked by one code.
 */

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const TRIP = {
  name: 'Japan', destination: 'Tokyo, Japan', start_date: '2026-12-12', end_date: '2026-12-14', currency: 'JPY', timezone: 'Asia/Tokyo',
};
const PACKING = [
  { id: 'a1b2c3d4-0000-4000-8000-000000000001', label: 'Passport', category: 'documents', qty: 1, packed: false },
];

test('the editor says where a request belongs, and hands back all but the stops', () => {
  assert.deepEqual(ROUTES, ['stops', 'desk', 'packing', 'notes', 'assistant']);
  for (const route of ['desk', 'packing', 'notes', 'assistant']) {
    assert.deepEqual(cleanEdits({ understood: false, route, summary: 'Elsewhere', ops: [{ kind: 'clear_day' }] }, []),
      { understood: true, route, summary: 'Elsewhere', ops: [] });
  }
  // The way the editor said it for the desk alone still reads.
  assert.equal(cleanEdits({ understood: true, desk: true, summary: 'x', ops: [] }, []).route, 'desk');
  // The stops, or nothing it knows: edits as before, with no route.
  for (const route of ['stops', 'somewhere', undefined]) {
    const out = cleanEdits({ understood: true, route, summary: 'Nothing', ops: [] }, []);
    assert.equal(out.route, undefined);
    assert.deepEqual(out.ops, []);
  }
});

test('a request for elsewhere checks no flights, stays or trains', async () => {
  const no = () => { throw new Error('not for the stops'); };
  const out = await proposeEdits({
    instruction: 'add sunscreen to the packing list', trip: TRIP, activities: [],
    ask: async () => ({ understood: true, route: 'packing', question: null, summary: 'Add sunscreen', ops: [] }),
    match: no, matchStays: no, matchJourneys: no,
  });
  assert.deepEqual(out, { understood: true, route: 'packing', summary: 'Add sunscreen', ops: [] });
});

test('the editor is told the routes, and what "notes" means in the Assistant\'s words', async () => {
  let asked;
  await proposeEdits({
    instruction: 'x', trip: TRIP, activities: [],
    ask: async (a) => { asked = a; return { understood: true, route: 'assistant', question: null, summary: '', ops: [] }; },
  });
  assert.deepEqual(asked.schema.properties.route.enum, ROUTES);
  assert.ok(asked.schema.required.includes('route'));
  assert.ok(!asked.schema.properties.desk);
  assert.ok(asked.system.includes(NOTES_KINDS));
  assert.match(asked.system, /"assistant": everything else/);
  assert.match(asked.system, /what was spent never goes into a\s+stop's cost/);
});

test('the Assistant\'s own change_trip is never handed back to it', async () => {
  let asked;
  await proposeEdits({
    instruction: 'Add Ichiran Shibuya on Day 2, 19:00, about ¥2000', trip: TRIP, activities: [], routes: ASSISTANT_ROUTES,
    ask: async (a) => { asked = a; return { understood: true, route: 'stops', question: null, summary: '', ops: [] }; },
  });
  assert.deepEqual(asked.schema.properties.route.enum, ['stops', 'desk', 'packing', 'notes']);
  assert.doesNotMatch(asked.system, /"assistant"/);
  assert.match(asked.system, /"notes": the trip notes page\.\n"Notes" can mean/);
  // The bar keeps the whole list.
  await proposeEdits({
    instruction: 'x', trip: TRIP, activities: [],
    ask: async (a) => { asked = a; return { understood: true, route: 'stops', question: null, summary: '', ops: [] }; },
  });
  assert.match(asked.system, /"assistant": everything else/);
});

test('a request for elsewhere that read their email goes to the Assistant, which reads it too', async () => {
  const email = {
    id: 'm1', from: 'Hotel Example <stay@example.com>', subject: 'Your stay', date: '2026-12-01', text: 'Wi-Fi: guest / 0000',
  };
  const mail = {
    tools: { defs: [], run: async () => '', most: 1 },
    searched: () => true,
    emails: () => [email],
  };
  const out = await proposeEdits({
    instruction: 'put the hotel wifi from my email in the notes', trip: TRIP, activities: [], mail,
    ask: async (a) => (a.schemaName === 'trip_edits'
      ? { understood: true, route: 'notes', question: null, summary: 'Hotel Wi-Fi to the notes', ops: [] }
      : { emails: ['m1'] }),
  });
  assert.equal(out.route, 'assistant');
});

test('the command bar writes the packing list as the Assistant does, and checks it the same way', async () => {
  let asked;
  const out = await writePacking({
    trip: TRIP,
    activities: [{ id: 'f0f0f0f0-0000-4000-8000-000000000009', day: '2026-12-12', title: 'Hakone onsen' }],
    packing: PACKING,
    instruction: 'add sunscreen and my passport, and tick the passport',
    ask: async (a) => {
      asked = a;
      return {
        summary: 'Add sunscreen; tick the passport',
        items: [
          { action: 'add', item: null, label: 'Sunscreen', group: 'toiletries', qty: null, packed: null },
          { action: 'add', item: null, label: 'passport', group: 'documents', qty: null, packed: null },
          { action: 'edit', item: 'a1b2c3', label: null, group: null, qty: null, packed: true },
          { action: 'remove', item: 'ffffff', label: null, group: null, qty: null, packed: null },
        ],
      };
    },
  });
  assert.equal(asked.task, 'command');
  assert.equal(asked.schema, PACKING_TOOL.parameters);
  assert.ok(asked.system.includes(PACKING_RULE));
  assert.match(asked.user, /Packing list: 1 items, 0 packed/);
  assert.match(asked.user, /\[a1b2c3\] Passport/);
  assert.match(asked.user, /Hakone onsen/);
  assert.match(asked.user, /Instruction: add sunscreen/);
  assert.equal(out.type, 'packing');
  assert.deepEqual(out.items.map((i) => [i.action, i.label || i.was.label]), [['add', 'Sunscreen'], ['edit', 'Passport']]);
  assert.deepEqual(out.skipped, ['passport is already on the list']);
});

test('the command bar writes the notes page as the Assistant does, by the lines it was shown', async () => {
  const notes = 'Wi-Fi: ask at the desk\nVisa: none needed';
  let asked;
  const out = await writeNotes({
    trip: TRIP,
    notes,
    instruction: 'the hotel wifi password is sakura22',
    ask: async (a) => {
      asked = a;
      return {
        summary: 'Add the Wi-Fi password',
        edits: [
          { action: 'replace', line: 1, to_line: null, text: 'Wi-Fi: sakura22' },
          { action: 'remove', line: 9, to_line: null, text: null },
        ],
      };
    },
  });
  assert.equal(asked.schema, NOTES_TOOL.parameters);
  assert.ok(asked.system.includes(NOTES_RULE));
  assert.match(asked.user, /1\| Wi-Fi: ask at the desk/);
  assert.equal(out.type, 'notes');
  assert.equal(out.base, notesHash(notes));
  assert.deepEqual(out.edits, [{ action: 'replace', from: 1, to: 1, was: 'Wi-Fi: ask at the desk', text: 'Wi-Fi: sakura22' }]);
  assert.deepEqual(out.skipped, ['No lines 9–9']);
});

test('the Assistant, the command bar and the day line share the rules and the routes', () => {
  const ask = read('app/api/trips/ask/route.js');
  assert.match(ask, /- change_packing: \$\{PACKING_RULE\}/);
  assert.match(ask, /- change_notes: \$\{NOTES_RULE\}/);
  assert.match(ask, /- \$\{NOTES_KINDS\}/);
  // A change the Assistant asked of the trip, but for another list, is written there.
  assert.match(ask, /out\.route === 'packing'[\s\S]{0,120}writePacking/);
  assert.match(ask, /out\.route === 'notes'[\s\S]{0,120}writeNotes/);

  const command = read('app/api/command/route.js');
  assert.match(command, /out\.route === 'packing' \|\| out\.route === 'notes'/);
  assert.match(command, /from\('packing_items'\)\.select\('id, label, category, qty, packed'\)/);
  assert.doesNotMatch(command, /\.from\([^)]*\)\s*\.(insert|update|delete|upsert)\(/);
  const bar = read('components/Command.jsx');
  assert.match(bar, /<AskPacking bare/);
  assert.match(bar, /<AskNotes bare/);
  assert.match(bar, /handOff\(tripId/);

  const line = read('app/api/parse/route.js');
  assert.match(line, /required: \['understood', 'elsewhere', 'question', 'activities'\]/);
  assert.match(read('components/QuickAdd.jsx'), /openCommand\(\{ text: `On \$\{label\}: \$\{raw\}`, run: true \}\)/);
  assert.match(read('components/TripAsk.jsx'), /takeHandoff\(trip\.id\)/);
});

/* ----------------------------------------------------------- the hand-off --- */

function tab({ quota = Infinity } = {}) {
  const store = new Map();
  const events = [];
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (v.length > quota) throw new Error('QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = { dispatchEvent: (e) => events.push(e) };
  globalThis.CustomEvent = class { constructor(type, o) { this.type = type; this.detail = o && o.detail; } };
  return { store, events };
}

test('a request handed to the Assistant is taken once, for its own trip', () => {
  const { events } = tab();
  const pic = { url: 'data:image/jpeg;base64,AAAA', name: 'receipt.jpg' };
  assert.equal(handOff('t1', { text: 'I paid 3200 yen for the taxi', pictures: [pic, { url: 'https://x/y.jpg' }] }), true);
  assert.equal(events[0].type, HANDOFF_EVENT);
  assert.equal(events[0].detail, 't1');
  assert.equal(takeHandoff('t2'), null);
  assert.deepEqual(takeHandoff('t1'), { text: 'I paid 3200 yen for the taxi', pictures: [pic] });
  assert.equal(takeHandoff('t1'), null);
});

test('pictures too big for the tab go as the words read from them', () => {
  tab({ quota: 400 });
  handOff('t1', { text: '', pictures: [{ url: `data:image/jpeg;base64,${'A'.repeat(500)}`, name: 'p' }], brief: 'From an attached picture: a taxi receipt, ¥3,200' });
  assert.deepEqual(takeHandoff('t1'), { text: 'From an attached picture: a taxi receipt, ¥3,200', pictures: [] });
});

test('a hand-off left behind does not ask later', () => {
  const { store } = tab();
  store.set('wander:handoff:t1', JSON.stringify({ text: 'what time is my flight', pictures: [], at: Date.now() - 120000 }));
  assert.equal(takeHandoff('t1'), null);
});
