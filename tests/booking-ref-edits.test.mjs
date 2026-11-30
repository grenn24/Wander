import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChanges, expand, withNote } from '../lib/tripChanges.js';
import { cleanEdits, editActivities } from '../lib/tripEdits.js';
import { activityListing } from '../lib/commandListing.js';

/*
 * "The Kyubey booking reference is KB-55821" once came back as notes on an
 * update_activity, which replaced whatever the stop's notes already said:
 * the editor has no booking field and is never shown a stop's notes.
 */

const day = '2026-12-28';
const trip = { id: 't', start_date: '2026-12-27', end_date: '2026-12-31' };
const kyubey = { id: 'k', day, title: 'Kyubey', category: 'food', notes: 'Omakase counter, cash only' };
const hotel = { id: 'h', day, title: 'Park Hyatt', category: 'lodging', notes: 'Late check-in', details: { check_in_date: day } };

function recorder() {
  const calls = [];
  return {
    calls,
    api: {
      addActivities: async (rows) => { calls.push(['add', rows]); },
      saveActivity: async (a) => { calls.push(['save', a]); },
      moveActivity: async () => {},
      deleteActivity: async () => {},
      updateTrip: async () => {},
    },
  };
}

test('the editor sees references on file and can set one', () => {
  assert.match(activityListing(editActivities([{ ...kyubey, booking_ref: 'KB-1' }])), /\| ref=KB-1/);
  const out = cleanEdits({
    understood: true,
    summary: 's',
    ops: [
      { kind: 'update_activity', describe: 'Add ref', activity_id: 'k', booking_ref: '  KB-55821 ' },
      { kind: 'add_activity', describe: 'Add', title: 'Sushi', day, booking_ref: 'T-9' },
      { kind: 'delete_activity', describe: 'Delete', activity_id: 'k', booking_ref: 'nope' },
    ],
  }, [kyubey]);
  assert.deepEqual(out.ops.map((o) => o.booking_ref), ['KB-55821', 'T-9', null]);
});

test('a reference is saved as one, and notes it never saw are kept', async () => {
  const { calls, api } = recorder();
  await applyChanges({
    expanded: [
      { kind: 'update_activity', activity_id: 'k', booking_ref: 'KB-55821', notes: 'Arrive 10 minutes early' },
      { kind: 'add_activity', title: 'Sushi', day, category: 'food', booking_ref: 'T-9' },
    ],
    activities: [kyubey], trip, api, newId: () => 'n1',
  });
  const save = calls.find((c) => c[0] === 'save')[1];
  assert.equal(save.booking_ref, 'KB-55821');
  assert.equal(save.notes, 'Omakase counter, cash only\nArrive 10 minutes early');
  assert.equal(calls.find((c) => c[0] === 'add')[1][0].booking_ref, 'T-9');
});

test('notes: added under, never doubled, cleared only on purpose', () => {
  assert.equal(withNote(kyubey, 'Cash only'), 'Omakase counter, cash only\nCash only');
  assert.equal(withNote(kyubey, 'counter, cash only'), kyubey.notes, 'already there');
  assert.equal(withNote(kyubey, ''), '', 'an empty string clears');
  assert.equal(withNote({ id: 'x', notes: '' }, 'First'), 'First');
  // A stay's notes are shown to the editor, so it may rewrite them.
  assert.equal(withNote(hotel, 'Early check-in'), 'Early check-in');
  // edit_many already appends; going through again must not repeat the old notes.
  const [line] = expand({ kind: 'edit_many', items: [{ activity_id: 'k', note_add: 'Bring yen' }] }, [kyubey]);
  assert.equal(withNote(kyubey, line.notes), 'Omakase counter, cash only\nBring yen');
});
