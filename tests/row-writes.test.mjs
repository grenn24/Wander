import test from 'node:test';
import assert from 'node:assert/strict';
import { createRowWrites } from '../lib/rowWrites.js';

const tick = () => new Promise((resolve) => setImmediate(resolve));

// A database whose updates answer only when told to, in any order.
function fakeDb(rows) {
  const db = new Map(rows.map((r) => [r.id, { ...r }]));
  const waiting = [];
  const sent = [];
  return {
    db,
    sent,
    waiting,
    send: (id) => (patch) => {
      sent.push({ id, patch });
      return new Promise((resolve) => {
        waiting.push({
          land: () => { Object.assign(db.get(id), patch); resolve({ error: null }); },
          refuse: (message = 'refused') => resolve({ error: { message } }),
        });
      });
    },
    read: () => [...db.values()].map((r) => ({ ...r })),
  };
}

test('quick taps go one at a time, and the database ends on the last', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }]);
  const w = createRowWrites();
  w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  w.write('cam', { packed: false }, { id: 'cam', packed: true }, f.send('cam'));
  const last = w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  assert.equal(f.sent.length, 1, 'only one request out at once');
  f.waiting.shift().land(); await tick();
  // The two later taps fold into one request for what is shown now.
  assert.equal(f.sent.length, 1, 'true then false then true needs nothing more');
  assert.deepEqual(await last, { error: null });
  assert.equal(f.db.get('cam').packed, true);
});

test('a tap undone while its request is out is sent again', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }]);
  const w = createRowWrites();
  w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  const last = w.write('cam', { packed: false }, { id: 'cam', packed: true }, f.send('cam'));
  f.waiting.shift().land(); await tick();
  assert.deepEqual(f.sent.map((s) => s.patch), [{ packed: true }, { packed: false }]);
  f.waiting.shift().land();
  assert.deepEqual(await last, { error: null });
  assert.equal(f.db.get('cam').packed, false);
});

test('a reload that read between taps does not put the older tick back', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }, { id: 'phone', packed: false }]);
  const w = createRowWrites();
  w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  f.waiting.shift().land(); await tick();
  // The first tap's realtime echo sets a reload off; the second tap comes
  // before its answer, and the answer still says "packed".
  const since = w.readStarted();
  const stale = f.read();
  const last = w.write('cam', { packed: false }, { id: 'cam', packed: true }, f.send('cam'));
  const shown = w.overlay(stale, since);
  assert.equal(shown.find((r) => r.id === 'cam').packed, false);
  assert.equal(shown.find((r) => r.id === 'phone').packed, false);

  // Saved, but a reload that set off before then can still answer late.
  const early = w.readStarted();
  const earlyRead = f.read();
  f.waiting.shift().land(); await last;
  assert.equal(w.overlay(earlyRead, early).find((r) => r.id === 'cam').packed, false);
});

test('a reload that set off after the writes settled is the truth', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }]);
  const w = createRowWrites();
  const done = w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  f.waiting.shift().land(); await done;
  // Someone else unticks it; this reload is theirs to show.
  f.db.get('cam').packed = false;
  const since = w.readStarted();
  assert.equal(w.overlay(f.read(), since)[0].packed, false);
  // And the row is no longer held, so later reloads are left alone too.
  f.db.get('cam').packed = true;
  assert.equal(w.overlay(f.read(), w.readStarted())[0].packed, true);
});

test('a failed last change reports once, with what the database still holds', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }]);
  const w = createRowWrites();
  const first = w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  f.waiting.shift().refuse();
  const out = await first;
  assert.equal(out.error.message, 'refused');
  assert.deepEqual(out.values, { packed: false });
  // A reload that set off before the failure shows the database's value too.
  assert.equal(w.overlay([{ id: 'cam', packed: false }], 0)[0].packed, false);
});

test('an overtaken call resolves null, and a later tap carries one that failed', async () => {
  const f = fakeDb([{ id: 'cam', packed: false, qty: 1 }]);
  const w = createRowWrites();
  const first = w.write('cam', { packed: true }, { id: 'cam', packed: false, qty: 1 }, f.send('cam'));
  const second = w.write('cam', { qty: 2 }, { id: 'cam', packed: true, qty: 1 }, f.send('cam'));
  assert.equal(await first, null);
  f.waiting.shift().refuse(); await tick();
  // The tick that failed goes again with the newer change.
  assert.deepEqual(f.sent[1].patch, { packed: true, qty: 2 });
  f.waiting.shift().land();
  assert.deepEqual(await second, { error: null });
  assert.deepEqual(f.db.get('cam'), { id: 'cam', packed: true, qty: 2 });
});

test('rows are independent, and a thrown request counts as a failure', async () => {
  const f = fakeDb([{ id: 'cam', packed: false }, { id: 'phone', packed: false }]);
  const w = createRowWrites();
  w.write('cam', { packed: true }, { id: 'cam', packed: false }, f.send('cam'));
  const phone = w.write('phone', { packed: true }, { id: 'phone', packed: false }, () => {
    throw new Error('offline');
  });
  assert.equal(f.sent.length, 1);
  const out = await phone;
  assert.equal(out.error.message, 'offline');
  assert.deepEqual(out.values, { packed: false });
  f.waiting.shift().land(); await tick();
  assert.equal(f.db.get('cam').packed, true);
});
