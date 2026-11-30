import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChanges, expand } from '../lib/tripChanges.js';
import { cleanEdits, editActivities, editPrompt } from '../lib/tripEdits.js';
import { activityListing } from '../lib/commandListing.js';
import { tripContext } from '../lib/tripAsk.js';

/*
 * Stops inside a stop, as the command bar, the Assistant and the planner see
 * and change them (lib/groups.js for the rules themselves).
 */

const day = '2026-12-28';
const trip = { id: 't', name: 'Tokyo', start_date: '2026-12-27', end_date: '2026-12-31', timezone: 'Asia/Tokyo', currency: 'JPY' };
const ginza = { id: 'g', day, start_time: '14:00', end_time: '17:30', title: 'Ginza', category: 'shopping' };
const ralph = { id: 'r', day, title: 'Ralph Lauren Ginza', category: 'shopping', parent_id: 'g' };
const moma = { id: 'm', day, title: 'MoMA Design Store', category: 'shopping', parent_id: 'g' };
const dinner = { id: 'd', day, start_time: '18:00', title: 'Kyubey', category: 'food' };
const train = { id: 'x', day, start_time: '09:00', title: 'Shinkansen', category: 'transport', subtype: 'train' };
const hotel = { id: 'h', day, title: 'Park Hyatt', category: 'lodging', details: { check_in_date: day, check_out_date: '2026-12-29' } };
const all = [ginza, ralph, moma, dinner, train, hotel];

function recorder() {
  const calls = [];
  const api = {
    addActivities: async (rows) => { calls.push(['add', rows]); return rows; },
    saveActivity: async (a) => { calls.push(['save', a]); },
    moveActivity: async (a, to) => { calls.push(['move', a.id, to]); },
    deleteActivity: async (a) => { calls.push(['delete', a.id]); },
    updateTrip: async (p) => { calls.push(['trip', p]); },
    setActivityGroup: async (id, parent) => { calls.push(['group', id, parent]); },
  };
  let n = 0;
  return { calls, api, newId: () => `new-${n += 1}` };
}

test('the editor reads which stop each one is inside', () => {
  const listing = activityListing(editActivities(all));
  assert.match(listing, /id=r \| 2026-12-28 \| no time set \| Ralph Lauren Ginza \| shopping \| inside=g/);
  assert.doesNotMatch(listing.split('\n').find((l) => l.startsWith('id=g ')), /inside=/);
  // A parent that is gone leaves no stale link behind.
  assert.doesNotMatch(activityListing([{ ...ralph, parent_id: 'gone' }]), /inside=/);
  assert.match(editPrompt({ trip, activities: editActivities(all), instruction: 'x' }), /inside=g/);
});

test('grouping edits are kept only where they can mean something', () => {
  const out = cleanEdits({
    understood: true,
    summary: 's',
    ops: [
      { kind: 'group_activity', describe: 'Put Kyubey inside Ginza', activity_id: 'd', inside: 'g' },
      { kind: 'group_activity', describe: 'Take Kyubey out', activity_id: 'd', inside: null },
      { kind: 'group_activity', describe: 'Take MoMA out', activity_id: 'm', inside: null },
      { kind: 'group_activity', describe: 'Nobody', activity_id: 'nope', inside: 'g' },
      { kind: 'group_activity', describe: 'Itself', activity_id: 'g', inside: 'g' },
      { kind: 'add_activity', describe: 'Add Itoya inside Ginza', title: 'Itoya', day, inside: 'g' },
      { kind: 'update_activity', describe: 'Retime', activity_id: 'd', inside: 'g' },
    ],
  }, all);
  assert.deepEqual(out.ops.map((o) => [o.kind, o.activity_id, o.inside]), [
    ['group_activity', 'd', 'g'],
    // Taking out what is not in a group is dropped; MoMA is in one.
    ['group_activity', 'm', null],
    // Into itself means taking it out of a group it is not in: dropped too.
    ['add_activity', null, 'g'],
    ['update_activity', 'd', null],
  ]);
});

test("adding a shop inside Ginza, by id or by a new stop's title", async () => {
  const { calls, api, newId } = recorder();
  const done = await applyChanges({
    expanded: [
      { kind: 'add_activity', title: 'Itoya', day, category: 'shopping', inside: 'g' },
      { kind: 'add_activity', title: 'Nakamise', day: '2026-12-29', category: 'shopping' },
      { kind: 'add_activity', title: 'Bandai stall', day: '2026-12-29', category: 'shopping', inside: 'nakamise' },
      // Wrong day for Ginza, and a train cannot go inside anything: both stand alone.
      { kind: 'add_activity', title: 'Uniqlo', day: '2026-12-29', category: 'shopping', inside: 'g' },
      { kind: 'add_activity', title: 'Hikari', day, category: 'transport', inside: 'g' },
    ],
    activities: all, trip, api, newId,
  });
  assert.equal(done, 5);
  const rows = calls.find((c) => c[0] === 'add')[1];
  assert.deepEqual(rows.map((r) => [r.title, r.id, r.parent_id || null]), [
    ['Itoya', 'new-1', 'g'],
    ['Nakamise', 'new-2', null],
    ['Bandai stall', 'new-3', 'new-2'],
    ['Uniqlo', 'new-4', null],
    ['Hikari', 'new-5', null],
  ]);
  assert.ok(rows.every((r) => !('inside' in r)), "the editor's word for it is not a column");
});

test('grouping and ungrouping existing stops, after the stops they name exist', async () => {
  const { calls, api, newId } = recorder();
  const done = await applyChanges({
    expanded: [
      { kind: 'group_activity', activity_id: 'd', inside: 'Ginza' },
      { kind: 'group_activity', activity_id: 'm', inside: null },
      { kind: 'group_activity', activity_id: 'x', inside: 'g' }, // a journey: never
      { kind: 'group_activity', activity_id: 'h', inside: 'g' }, // a stay: never
      { kind: 'group_activity', activity_id: 'g', inside: 'd' }, // holds stops: one level only
      { kind: 'group_activity', activity_id: 'd', inside: 'r' }, // inside a stop that is inside: no
      { kind: 'add_activity', title: 'Evening in Yurakucho', day, category: 'food' },
      { kind: 'group_activity', activity_id: 'd', inside: 'Evening in Yurakucho' },
    ],
    activities: all, trip, api, newId,
  });
  const groups = calls.filter((c) => c[0] === 'group');
  assert.deepEqual(groups, [['group', 'd', 'g'], ['group', 'm', null], ['group', 'd', 'new-1']]);
  assert.ok(calls.findIndex((c) => c[0] === 'add') < calls.findIndex((c) => c[0] === 'group'), 'added first');
  assert.equal(done, 4);
});

test('a group moves as one, whichever way the edit says it', async () => {
  // A whole day: the holder moves, and carries its stops; they are not moved again.
  assert.deepEqual(expand({ kind: 'move_day', day, to_day: '2026-12-30' }, all).map((o) => o.activity_id), ['g', 'd', 'x', 'h']);

  const { calls, api, newId } = recorder();
  await applyChanges({
    expanded: [
      { kind: 'move_activity', activity_id: 'g', day: '2026-12-30' },
      { kind: 'move_activity', activity_id: 'r', day: '2026-12-30' },
      // Moved somewhere else than its group: it leaves it, as by hand.
      { kind: 'move_activity', activity_id: 'm', day: '2026-12-31' },
    ],
    activities: all, trip, api, newId,
  });
  assert.deepEqual(calls.filter((c) => c[0] === 'move'), [['move', 'g', '2026-12-30'], ['move', 'm', '2026-12-31']]);

  // A new day given as an edit to the holder is a move first.
  const again = recorder();
  await applyChanges({
    expanded: [{ kind: 'update_activity', activity_id: 'g', day: '2026-12-30', title: 'Ginza afternoon', start_time: null, end_time: null }],
    activities: all, trip, api: again.api, newId: again.newId,
  });
  assert.deepEqual(again.calls.map((c) => c[0]), ['move', 'save']);
  assert.equal(again.calls[1][1].title, 'Ginza afternoon');
});

test('the Assistant reads a group as stops indented under their stop', () => {
  const ctx = tripContext({ trip, activities: all, now: new Date('2026-12-01T00:00:00Z') });
  const lines = ctx.split('\n');
  const at = lines.findIndex((l) => l.includes(', Ginza (shopping)'));
  assert.ok(at > 0);
  assert.match(lines[at + 1], /^ {2}- \[[^\]]+\] no time, (Ralph Lauren Ginza|MoMA Design Store) \(shopping\)/);
  assert.match(lines[at + 2], /^ {2}- /);
  assert.match(lines[at + 3], /^- .*Kyubey/, 'dinner after the group, not between its shops');
});
