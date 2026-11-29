import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanDeskCall, deskContext, deskNotes, deskSaves, describeDeskNote, DESK_TOOL } from '../lib/deskAsk.js';
import { findPhotos, photoKey, MAX_PHOTO_SEARCHES } from '../lib/realPhotos.js';
import { deskChanges } from '../lib/sharedPlanningDesk.js';

const days = ['2026-09-05', '2026-09-06', '2026-09-07'];
const live = deskNotes([
  { id: 'aaaaaaaa-1111-4000-8000-000000000001', payload: { kind: 'note', text: 'buy from ralph lauren', day: '2026-09-05', side: 'left', colour: 'sand', height: 190 } },
  { id: 'bbbbbbbb-2222-4000-8000-000000000002', payload: { kind: 'note', text: 'yen for lockers', day: null, side: 'right' } },
  { id: 'cccccccc-3333-4000-8000-000000000003', deleted: true, payload: { text: 'gone' } },
]);
const call = (notes, summary = 'Desk notes') => cleanDeskCall({ summary, notes }, { notes: live, days });
const blank = { note: null, text: null, day: null, colour: null, photo: null, remove_photo: false };

test('the desk reads into the context with a token per note, and its own name', () => {
  const text = deskContext(live, days);
  assert.match(text, /^Planning desk: .*not the trip notes/);
  assert.match(text, /\[aaaaaa\] Day 1 \(2026-09-05\) · "buy from ralph lauren"/);
  assert.match(text, /\[bbbbbb\] Whole trip · "yen for lockers"/);
  assert.doesNotMatch(text, /gone/);
  assert.match(deskContext([], days), /The planning desk is empty/);
});

test('the tool schema is strict: every property required', () => {
  const item = DESK_TOOL.parameters.properties.notes.items;
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
});

test('a call is checked against the desk: unknown notes, foreign days and empty adds are dropped', () => {
  const out = call([
    { ...blank, action: 'add', text: 'Bellroy backpack', day: '2026-09-05', photo: 'MoMA  Design Store, Ginza Loft, Tokyo' },
    { ...blank, action: 'add', text: 'stray', day: '2027-01-01', colour: 'neon' },
    { ...blank, action: 'add', text: '  ' },
    { ...blank, action: 'edit', note: 'ffffff', text: 'nope' },
    { ...blank, action: 'remove', note: 'cccccc' },
    { ...blank, action: 'edit', note: '[bbbbbb]', day: '2026-09-06', colour: 'sky' },
    { ...blank, action: 'edit', note: 'aaaaaa', text: 'buy from ralph lauren' },
    { ...blank, action: 'remove', note: 'aaaaaa' },
  ]);
  assert.deepEqual(out.notes, [
    { action: 'add', text: 'Bellroy backpack', day: '2026-09-05', query: 'MoMA Design Store, Ginza Loft, Tokyo' },
    { action: 'add', text: 'stray', day: null },
    { action: 'edit', id: live[1].id, was: { text: 'yen for lockers', day: null }, day: '2026-09-06', colour: 'sky' },
    { action: 'remove', id: live[0].id, was: { text: 'buy from ralph lauren', day: '2026-09-05' } },
  ]);
  assert.equal(out.summary, 'Desk notes');
  assert.equal(photoKey('MoMA  Design Store, Ginza Loft, Tokyo'), out.notes[0].query);
  assert.equal(describeDeskNote(out.notes[2], days), 'Edit “yen for lockers”: move to Day 2, sky paper');
});

test('applying re-reads the desk: notes deleted since are skipped, never brought back', () => {
  const photo = { ref: 'places/x/photos/y', author: 'A', authorUri: '', place: 'Ginza Loft' };
  const proposal = { notes: [
    { action: 'add', text: 'Bellroy backpack', day: '2026-09-05', photo },
    { action: 'edit', id: live[0].id, text: 'new text', photo },
    { action: 'edit', id: 'deleted-since', text: 'x' },
    { action: 'remove', id: 'deleted-since' },
    { action: 'edit', id: live[1].id, removePhoto: true, day: '2026-09-06' },
    { action: 'remove', id: live[1].id },
  ] };
  const { changes, skipped } = deskSaves(proposal, live, () => 'new-1');
  assert.equal(skipped, 2);
  assert.deepEqual(changes[0], { id: 'new-1', create: true, patch: {
    kind: 'note', text: 'Bellroy backpack', side: 'left', day: '2026-09-05', x: 0.3, y: 105,
    width: 224, height: 300, rotation: -2, colour: 'rose', photo,
  } });
  assert.deepEqual(changes[1], { id: live[0].id, patch: { text: 'new text', photo, picture: null, height: 300 } });
  assert.deepEqual(changes[2], { id: live[1].id, patch: { day: '2026-09-06', y: 50, photo: null, picture: null } });
  assert.deepEqual(changes[3], { id: live[1].id, patch: {}, remove: true });
});

test('photos: each place searched once, capped, credited, and a failure is just no photo', async () => {
  const asked = [];
  const search = async (q) => {
    asked.push(q);
    if (q === 'Broken') throw new Error('quota');
    if (q === 'Nowhere') return [];
    return [{ name: `${q} place`, photo_ref: `places/p/photos/${asked.length}`, photos: [{ ref: `places/p/photos/${asked.length}`, author: 'Kenji', authorUri: 'https://maps.google.com/contrib/1' }] }];
  };
  const queries = ['Ginza Loft', 'Ginza  Loft', 'Broken', 'Nowhere', 'A', 'B', 'C', 'D', 'E'];
  const out = await findPhotos(queries, null, { search, configured: () => 'key' });
  assert.equal(asked.length, MAX_PHOTO_SEARCHES);
  assert.deepEqual(out.get('Ginza Loft'), { ref: 'places/p/photos/1', author: 'Kenji', authorUri: 'https://maps.google.com/contrib/1', place: 'Ginza Loft place' });
  assert.equal(out.get('Broken'), null);
  assert.equal(out.get('Nowhere'), null);
  assert.equal(out.get('E'), null);
  const off = await findPhotos(['Ginza Loft'], null, { search, configured: () => '' });
  assert.equal(off.get('Ginza Loft'), null);
});

test('a Google photo on a note syncs, and your own picture replaces it', () => {
  const photo = { ref: 'places/x/photos/y' };
  const note = { id: 'a', text: 't', photo };
  const blob = new Blob(['me'], { type: 'image/png' });
  assert.deepEqual(deskChanges([note], [{ ...note, blob, photo: null }]), [{ id: 'a', patch: { photo: null }, create: false, blob }]);
  assert.deepEqual(deskChanges([note], [{ ...note, blob: undefined, photo: null }]), [{ id: 'a', patch: { photo: null }, create: false, blob: null }]);
  assert.deepEqual(deskChanges([note], [{ ...note }]), []);
});

test('the history tells the model what became of a desk proposal', async () => {
  const { changeNote } = await import('../lib/tripAsk.js');
  assert.equal(changeNote({ deskProposal: { summary: 'A photo note for Ginza Loft', notes: [{}], state: 'applied' } }),
    '[Proposed planning desk change: A photo note for Ginza Loft. the traveller applied it]');
  assert.match(changeNote({ deskProposal: { notes: [], summary: '' } }), /change_desk: nothing needed changing/);
});

test('a photo is never of another branch: the area named in the description decides', async () => {
  const { pickHit } = await import('../lib/realPhotos.js');
  const hits = [
    { name: 'MoMA Design Store Ikebukuro Loft', label: 'Minamiikebukuro, Toshima City, Tokyo', photo_ref: 'p/1' },
    { name: 'Ginza Loft', label: '2-chōme-4-6 Ginza, Chuo City, Tokyo', photo_ref: 'p/2' },
  ];
  assert.equal(pickHit('MoMA Design Store Ginza Loft', hits).name, 'Ginza Loft');
  assert.equal(pickHit('MoMA Design Store, Tokyo', hits).name, 'MoMA Design Store Ikebukuro Loft');
  assert.equal(pickHit('anything', [{ name: 'x', label: '' }]), null);
});
