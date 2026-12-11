import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PROPOSAL_FIELDS, PROPOSAL_KINDS, changeKey, failedProposal, pendingProposals, proposalEvents, replaced,
  savedWithout, without,
} from '../lib/askProposals.js';
import { draftFromOp, editableOp, opFromDraft } from '../lib/proposalEdits.js';
import { alreadyPinned, applyChanges, placesToLookUp } from '../lib/tripChanges.js';
import { changeNote } from '../lib/tripAsk.js';
import { deskSaves } from '../lib/deskAsk.js';
import { packingGroups, packingRows } from '../lib/packingAsk.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ok = (value) => ({ status: 'fulfilled', value });
const no = (reason) => ({ status: 'rejected', reason });

const trip = { id: 't1', start_date: '2026-12-12', end_date: '2026-12-15', currency: 'JPY' };
const stop = {
  id: 'a-sofmap', day: '2026-12-15', title: 'Sofmap', start_time: '13:00:00', end_time: '14:00:00', category: 'shopping',
  location: 'Sofmap Akiba, Chiyoda City, Tokyo', lat: 35.7, lng: 139.77, place_id: 'p-sof', photo_ref: 'ph-sof',
  cost: 0, notes: 'Look at cameras', booking_ref: '', details: {},
};
const add = {
  kind: 'add_activity', describe: 'Add Yodobashi', activity_id: null, inside: null,
  day: '2026-12-15', title: 'Yodobashi Camera Multimedia Akiba', start_time: '14:00', end_time: '15:00',
  category: 'shopping', subtype: null, details: null, location: 'Yodobashi Akiba, 1-1 Kanda Hanaokacho, Chiyoda City, Tokyo',
  named_place: false, cost: null, notes: 'Buy DJI Osmo Nano. Bring passport for tax-free.', booking_ref: null,
};

/* ------------------------------------------------- several kinds at once --- */

test('every kind an answer asked for comes back, in order, and a failure stays its own', () => {
  const trip1 = { type: 'proposal', summary: 'Add Yodobashi', ops: [add] };
  const desk = { type: 'desk', summary: 'Reminder', notes: [{ action: 'add', text: 'Buy the Osmo', day: null }] };
  const events = proposalEvents([
    ['trip', ok(trip1)],
    ['desk', ok(desk)],
    ['packing', no(new Error('boom'))],
    ['notes', ok(null)],
  ]);
  assert.deepEqual(events.map((e) => e.type), ['proposal', 'desk', 'packing']);
  assert.equal(events[0], trip1);
  // A failed kind is a card with nothing to apply and the reason, not a broken answer.
  assert.deepEqual(events[2], { type: 'packing', summary: failedProposal('packing').summary, items: [] });
  assert.equal(failedProposal('trip').type, 'proposal_error');
  assert.deepEqual(failedProposal('notes'), { type: 'notes', summary: failedProposal('notes').summary, edits: [], base: '' });
});

test('a stops instruction the editor handed to the desk gives way to the desk call itself', () => {
  const routed = { type: 'desk', summary: 'from change_trip', notes: [{ action: 'add', text: 'x' }] };
  const direct = { type: 'desk', summary: 'from change_desk', notes: [{ action: 'add', text: 'y' }] };
  assert.deepEqual(proposalEvents([['trip', ok(routed)], ['desk', ok(direct)]]), [direct]);
  // Asked of the trip alone, it still goes to the desk.
  assert.deepEqual(proposalEvents([['trip', ok(routed)]]), [routed]);
});

test('the review lists what is still waiting, stops first, and nothing empty or settled', () => {
  const m = {
    deskProposal: { notes: [{ action: 'add', text: 'a' }], state: 'pending' },
    proposal: { ops: [add], state: 'pending' },
    packingProposal: { items: [], summary: 'Already packed' },
    notesProposal: { edits: [{ action: 'add', text: 'x' }], state: 'applied' },
    spendingProposal: { items: [{ action: 'add' }], state: 'discarded' },
  };
  assert.deepEqual(pendingProposals(m).map(([k]) => k), ['trip', 'desk']);
  assert.deepEqual(PROPOSAL_KINDS.map((k) => PROPOSAL_FIELDS[k]),
    ['proposal', 'deskProposal', 'packingProposal', 'notesProposal', 'filesProposal', 'spendingProposal']);
});

test('a change left out keeps the keys of the ones around it, and saved places move up', () => {
  const list = [{ text: 'a' }, { text: 'b' }, { text: 'c' }];
  const left = without(list, 0);
  assert.deepEqual(left.map((x) => x.key), ['k1', 'k2']);
  // Dropping again keeps the first keys given, not new places.
  assert.deepEqual(without(left, 0).map((x) => x.key), ['k2']);
  const fixed = replaced(left, 1, { text: 'C' });
  assert.deepEqual(fixed[1], { text: 'C', key: 'k2' });
  assert.equal(changeKey({ text: 'x' }, 4), 'k4');
  assert.deepEqual(savedWithout([0, 2, 3], 2), [0, 2]);
});

test('a desk note left out above another cannot hand its id to it on a retry', () => {
  const live = [];
  const notes = without([{ action: 'add', text: 'first' }, { action: 'add', text: 'second' }], 0);
  const seen = [];
  deskSaves({ notes }, live, (n) => { seen.push(changeKey(n, notes.indexOf(n))); return 'id'; });
  assert.deepEqual(seen, ['k1']);
});

/* --------------------------------------------------- fixing a stop first --- */

test('a proposed new stop opens in the stop editor as proposed, and comes back as edited', () => {
  assert.equal(editableOp(add), true);
  assert.equal(editableOp({ kind: 'delete_activity', activity_id: 'a-sofmap' }, [stop]), false);
  assert.equal(editableOp({ kind: 'update_activity', activity_id: 'gone' }, [stop]), false);
  const draft = draftFromOp(add, null, trip);
  assert.equal(draft.id, undefined);
  assert.equal(draft.title, add.title);
  assert.equal(draft.start_time, '14:00');
  assert.equal(draft.notes, add.notes);
  assert.equal(draft.lat, null);

  // Moved half an hour, the note fixed: everything else as proposed.
  const op = opFromDraft(add, { ...draft, start_time: '14:30', end_time: '15:30', notes: 'Buy the Osmo Nano.' });
  assert.equal(op.kind, 'add_activity');
  assert.equal(op.start_time, '14:30');
  assert.equal(op.end_time, '15:30');
  assert.equal(op.notes, 'Buy the Osmo Nano.');
  assert.equal(op.location, add.location);
  assert.equal(op.named_place, false);
  assert.equal(op.edited, true);
  // Not pinned: still looked up when applied.
  assert.equal(alreadyPinned(op), null);
  assert.equal(placesToLookUp([op], [], trip).targets.length, 1);
});

test('a place picked in the stop editor is kept, pin and all, and not looked up again', () => {
  const draft = {
    ...draftFromOp(add, null, trip), location: 'Yodobashi-Akiba, Tokyo', lat: 35.698, lng: 139.774, place_id: 'p-yodo', photo_ref: 'ph-yodo',
  };
  const op = opFromDraft(add, draft);
  assert.equal(op.named_place, true);
  assert.deepEqual(alreadyPinned(op), {
    lat: 35.698, lng: 139.774, label: 'Yodobashi-Akiba, Tokyo', place_id: 'p-yodo', photo_ref: 'ph-yodo',
  });
  assert.equal(placesToLookUp([op], [], trip).targets.length, 0);
  // Opened again, it shows the place they picked.
  assert.equal(draftFromOp(op, null, trip).place_id, 'p-yodo');
});

test('an edit to a planned stop opens with the edit made and keeps only what differs', () => {
  const proposed = {
    kind: 'update_activity', activity_id: 'a-sofmap', day: null, title: null, start_time: '12:30', end_time: null,
    category: null, subtype: null, details: null, location: null, named_place: false, cost: null,
    notes: 'Then Yodobashi', booking_ref: null,
  };
  const draft = draftFromOp(proposed, stop, trip);
  assert.equal(draft.id, 'a-sofmap');
  assert.equal(draft.start_time, '12:30');
  assert.equal(draft.end_time, '14:00:00');
  assert.equal(draft.notes, 'Look at cameras\nThen Yodobashi');

  // Opened and closed with Done: the same edit, notes written out whole.
  const same = opFromDraft(proposed, draft, stop);
  assert.equal(same.start_time, '12:30');
  assert.equal(same.end_time, null);
  assert.equal(same.title, null);
  assert.equal(same.location, null);
  assert.equal(same.notes, 'Look at cameras\nThen Yodobashi');
  assert.equal(same.notes_whole, true);

  // Put back as it was: no edit left at all.
  assert.equal(opFromDraft(proposed, { ...draft, start_time: '13:00', notes: 'Look at cameras' }, stop), null);

  // A time cleared is said as '' (saved as none), not null (left alone).
  const cleared = opFromDraft(proposed, { ...draft, start_time: null, end_time: null, notes: stop.notes }, stop);
  assert.equal(cleared.start_time, '');
  assert.equal(cleared.end_time, '');
});

test('notes rewritten while reviewing replace the stop\'s own instead of adding a line', async () => {
  const saved = [];
  const api = {
    saveActivity: async (a) => { saved.push(a); }, addActivities: async () => {}, deleteActivity: async () => {},
    moveActivity: async () => {}, updateTrip: async () => {}, setActivityGroup: async () => {},
  };
  const base = {
    kind: 'update_activity', activity_id: 'a-sofmap', title: null, start_time: null, end_time: null, location: null, cost: null,
  };
  await applyChanges({
    expanded: [{ ...base, notes: 'Cameras on floor 2', notes_whole: true }], activities: [stop], trip, api,
  });
  assert.equal(saved[0].notes, 'Cameras on floor 2');
  await applyChanges({ expanded: [{ ...base, notes: 'Cameras on floor 2' }], activities: [stop], trip, api });
  assert.equal(saved[1].notes, 'Look at cameras\nCameras on floor 2');
});

/* ------------------------------------------------------- what it reads --- */

test('the Assistant is told of every kind an answer proposed, and which were edited', () => {
  const note = changeNote({
    proposal: { summary: 'Add Yodobashi', ops: [add], state: 'applied', edited: true },
    deskProposal: { summary: 'Reminder to buy', notes: [{ action: 'add' }], state: 'pending' },
  });
  assert.equal(note, [
    '[Proposed change: Add Yodobashi. the traveller applied it after editing it]',
    '[Proposed planning desk change: Reminder to buy. not applied yet]',
  ].join('\n'));
  // One kind reads as it always did.
  assert.equal(changeNote({ deskProposal: { summary: 'x', notes: [{}], state: 'discarded' } }),
    '[Proposed planning desk change: x. the traveller discarded it, so nothing changed]');
  assert.equal(changeNote({ proposalError: 'Nope' }), '[The change could not be worked out: Nope]');
});

test('packing rows know which items they stand for, so a group can be edited', () => {
  const items = [
    { action: 'add', label: 'Sunscreen', category: 'toiletries', qty: 1 },
    { action: 'remove', id: 'i1', was: { label: 'Umbrella' } },
    { action: 'add', label: 'Toothbrush', category: 'toiletries', qty: 2 },
  ];
  assert.deepEqual(packingGroups(items), [
    { kind: 'add', group: 'toiletries', at: [0, 2], text: 'Add to toiletries: Sunscreen · Toothbrush ×2' },
    { kind: 'remove', text: 'Remove Umbrella', at: [1] },
  ]);
  assert.deepEqual(packingRows(items).map((r) => Object.keys(r)), [['kind', 'text'], ['kind', 'text']]);
});

/* ------------------------------------------------------------ the wiring --- */

test('on Claude an answer may carry one call of each kind, worked out side by side', () => {
  const route = read('app/api/trips/ask/route.js');
  assert.match(route, /INSTRUCTIONS\.replace\('<<CHANGES_RULE>>', onClaude \? MANY_CHANGES : ONE_CHANGE\)/);
  assert.match(route, /at most one call of each of change_trip, change_desk, change_files, change_packing, change_notes and change_spending/);
  assert.match(route, /Promise\.allSettled\(jobs\.map/);
  assert.match(route, /proposalEvents\(jobs\.map/);
  // No kind waits on another any more.
  assert.doesNotMatch(route, /&& !changes\.length &&/);
  assert.doesNotMatch(route, /const listed = /);
  assert.match(route, /if \(said && !changes\.includes\(said\)\) changes\.push\(said\)/);
});

test('the page reviews every kind in one card, each section handing over its Apply', () => {
  const answer = read('components/AskAnswer.jsx');
  assert.match(answer, /<AskReview message=\{message\}/);
  const review = read('components/AskReview.jsx');
  assert.match(review, /onMark\(id, patch, PROPOSAL_FIELDS\[kind\]\)/);
  assert.match(review, /if \(run && !\(await run\(\)\)\) break;/);
  for (const [file, kind] of [['AskChanges', 'trip'], ['DeskChanges', 'desk'], ['AskPacking', 'packing'],
    ['AskNotes', 'notes'], ['AskFiles', 'files'], ['AskSpending', 'spending']]) {
    const src = read(`components/${file}.jsx`);
    assert.match(src, new RegExp(`useReviewSection\\('${kind}'\\)`), file);
    assert.match(src, /applyWith\(apply\);/, file);
  }
  // The stop editor saves into the proposal, with nothing to delete.
  const modal = read('components/ActivityModal.jsx');
  assert.match(modal, /draft\.id && onDelete \?/);
  assert.match(read('components/AskChanges.jsx'), /saveLabel="Done"/);
});
