import test from 'node:test';
import assert from 'node:assert/strict';
import { deskChanges, sharedDesk } from '../lib/sharedPlanningDesk.js';

test('only changed fields are sent, preserving other members edits', () => {
  const before = [{ id: 'a', text: 'old', x: .2 }, { id: 'b', text: 'other note' }];
  assert.deepEqual(deskChanges(before, [{ ...before[0], x: .8 }, before[1]]),
    [{ id: 'a', patch: { x: .8 }, create: false, blob: null }]);
  assert.deepEqual(deskChanges(before, [before[1]]), [{ id: 'a', patch: {}, remove: true }]);
});

test('font size and new paper colours sync without replacing note text', () => {
  const before = [{ id: 'a', text: 'Keep this text', colour: 'sand' }];
  const changes = deskChanges(before, [{ ...before[0], fontSize: 20, colour: 'lavender' }]);
  assert.deepEqual(changes[0].patch, { colour: 'lavender', fontSize: 20 });
  assert.equal(changes[0].create, false);
});

test('migration ignores duplicate IDs, so stale local copies cannot overwrite shared notes', async () => {
  const rows = [];
  const remote = sharedDesk({ from: table => ({ upsert: async (row, options) => {
    rows.push({ table, row, options }); return {};
  } }) }, 'trip');
  await remote.importLocal([{ id: 'a', kind: 'note', text: 'local' }]);
  assert.equal(rows[0].table, 'trip_desk_items');
  assert.equal(rows[0].row.trip_id, 'trip');
  assert.deepEqual(rows[0].options, { onConflict: 'trip_id,id', ignoreDuplicates: true });
});

test('photo upload failures prevent publishing a broken shared picture', async () => {
  let saved = false;
  const remote = sharedDesk({
    storage: { from: () => ({ upload: async () => ({ error: new Error('offline') }) }) },
    rpc: async () => { saved = true; return {}; },
  }, 'trip');
  await assert.rejects(remote.save({ id: 'a', create: true, patch: {}, blob: new Blob(['photo'], { type: 'image/png' }) }), /offline/);
  assert.equal(saved, false);
});

test('retrying an uploaded picture uses the existing private object', async () => {
  let args;
  const remote = sharedDesk({
    storage: { from: bucket => ({ upload: async (path) => {
      assert.equal(bucket, 'planning-desk'); assert.equal(path, 'trip/a');
      return { error: { statusCode: '409' } };
    } }) },
    rpc: async (name, values) => { args = { name, values }; return {}; },
  }, 'trip');
  await remote.save({ id: 'a', create: true, patch: { kind: 'photo' }, blob: new Blob(['photo'], { type: 'image/png' }) });
  assert.equal(args.name, 'save_desk_item');
  assert.equal(args.values.p_patch.picture, 'trip/a');
});

test('a picture added to, swapped on or taken off an existing note is sent', () => {
  const first = new Blob(['one'], { type: 'image/png' }), second = new Blob(['two'], { type: 'image/png' });
  const note = { id: 'a', kind: 'note', text: 'Ginza' };
  assert.deepEqual(deskChanges([note], [{ ...note, blob: first }]), [{ id: 'a', patch: {}, create: false, blob: first }]);
  assert.equal(deskChanges([{ ...note, blob: first }], [{ ...note, blob: second }])[0].blob, second);
  assert.deepEqual(deskChanges([{ ...note, blob: first }], [note]), [{ id: 'a', patch: { picture: null }, create: false, blob: null }]);
  assert.deepEqual(deskChanges([{ ...note, blob: first }], [{ ...note, blob: first }]), []);
});

test('a later picture gets a path of its own, reused when the save is retried', async () => {
  const paths = [], saved = [];
  const remote = sharedDesk({
    storage: { from: () => ({ upload: async path => { paths.push(path); return {}; } }) },
    rpc: async (name, values) => { saved.push(values.p_patch.picture); return {}; },
  }, 'trip');
  const blob = new Blob(['photo'], { type: 'image/png' });
  await remote.save({ id: 'a', create: false, patch: {}, blob });
  await remote.save({ id: 'a', create: false, patch: {}, blob });
  assert.match(paths[0], /^trip\/a-[0-9a-f]{8}$/);
  assert.equal(paths[1], paths[0]);
  assert.deepEqual(saved, [paths[0], paths[0]]);
});
