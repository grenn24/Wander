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
const blank = { note: null, text: null, day: null, colour: null, stop: null, photo: null, remove_photo: false };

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
  const queries = ['Ginza Loft', 'Ginza  Loft', 'Broken', 'Nowhere', ...'ABCDEFGHIJ'.split('').map((c) => `${c}${c}${c}`), 'E'];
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

test('the trip editor hands a desk request back instead of editing every stop', async () => {
  const { cleanEdits, proposeEdits } = await import('../lib/tripEdits.js');
  assert.deepEqual(cleanEdits({ understood: true, desk: true, summary: 'Photo notes for each day', ops: [{ kind: 'edit_many' }] }, []),
    { understood: true, route: 'desk', summary: 'Photo notes for each day', ops: [] });
  const out = await proposeEdits({
    instruction: 'add notes throughout the trip with pics', trip: {}, activities: [],
    ask: async () => ({ understood: true, route: 'desk', question: null, summary: 'For the desk', ops: [] }),
    match: () => { throw new Error('no flight check for a desk request'); },
  });
  assert.equal(out.route, 'desk');
  assert.deepEqual(out.ops, []);
});

test('a note about a planned stop shows the stop\'s own photo, with no search', async () => {
  const { deskProposal } = await import('../lib/deskEdits.js');
  const activities = [
    { id: 'abcdef12-0000-4000-8000-000000000001', title: 'Senso-ji', location: 'Asakusa, Tokyo', photo_ref: 'places/s/photos/1', lat: 35.71, lng: 139.79, day: '2026-09-05' },
    { id: '99887766-0000-4000-8000-000000000002', title: 'Ameyoko', location: 'Ueno, Tokyo', day: '2026-09-06' },
  ];
  const searched = [];
  const find = async (qs) => { searched.push(...qs); return new Map(qs.map((q) => [q, { ref: 'places/a/photos/2', author: 'Yui', authorUri: '', place: 'Ameyoko' }])); };
  const out = await deskProposal({ summary: 'Day notes', notes: [
    { ...blank, action: 'add', text: 'Go early', day: '2026-09-05', stop: 'abcdef' },
    { ...blank, action: 'add', text: 'Cash for snacks', day: '2026-09-06', stop: '998877' },
    { ...blank, action: 'add', text: 'Lockers', day: 'trip', photo: 'Ginza Six, Ginza, Tokyo' },
  ] }, { notes: [], days, activities }, find);
  assert.deepEqual(out.notes[0].photo, { ref: 'places/s/photos/1', author: '', authorUri: '', place: 'Senso-ji' });
  assert.equal(out.notes[1].photo.place, 'Ameyoko');
  assert.deepEqual(searched, ['Ameyoko, Ueno, Tokyo', 'Ginza Six, Ginza, Tokyo']);
  assert.equal(out.type, 'desk');
});

test('the desk writer sees the stops with tokens and the desk, and its answer is checked', async () => {
  const { writeDeskNotes } = await import('../lib/deskEdits.js');
  let prompt;
  const out = await writeDeskNotes({
    trip: { name: 'Tokyo', start_date: '2026-09-05', end_date: '2026-09-07' },
    activities: [{ id: 'abcdef12-0000-4000-8000-000000000001', title: 'Senso-ji', day: '2026-09-05', start_time: '09:00:00', photo_ref: 'places/s/photos/1' }],
    notes: live, instruction: 'add notes throughout the trip with pics',
    ask: async ({ user, schema }) => {
      prompt = user;
      assert.deepEqual(schema, DESK_TOOL.parameters);
      return { summary: 'A note a day', notes: [{ ...blank, action: 'add', text: 'Go early', day: '2026-09-05', stop: 'abcdef' }, { ...blank, action: 'edit', note: 'deadbe', text: 'x' }] };
    },
    find: async () => new Map(),
  });
  assert.match(prompt, /Day 1 \(2026-09-05\)\n- \[abcdef\] 09:00 Senso-ji · has a photo/);
  assert.match(prompt, /\[aaaaaa\] Day 1 \(2026-09-05\) · "buy from ralph lauren"/);
  assert.match(prompt, /Instruction: add notes throughout the trip with pics/);
  assert.equal(out.notes.length, 1);
  assert.equal(out.notes[0].photo.ref, 'places/s/photos/1');
});
