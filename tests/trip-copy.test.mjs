import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tripPayload, copyActivities, activityCopy, COPIED_ACTIVITY_COLUMNS,
} from '../lib/tripCopy.js';
import { amountError } from '../lib/util.js';
import { daysLabel } from '../lib/guideKit.js';

const AT = new Date('2026-12-03T00:00:00Z');

test('the trip dialog cleans its fields the same way for a new trip and an edit', () => {
  const p = tripPayload({
    id: 't1', name: '  Japan  ', destination: 'Tokyo', start_date: '2026-12-10', end_date: '2026-12-05',
    currency: '', timezone: '', budget: '3000', owner_id: 'someone', cover_path: 'x.jpg',
  }, AT);
  assert.deepEqual(p, {
    name: 'Japan', destination: 'Tokyo', start_date: '2026-12-10', end_date: '2026-12-10',
    currency: 'SGD', timezone: null, budget: 3000, updated_at: AT.toISOString(),
  });
  // Only what the dialog edits: never the id, the owner or the cover.
  assert.equal('id' in p || 'owner_id' in p || 'cover_path' in p, false);
  assert.equal(tripPayload({ name: '', budget: '' }, AT).name, 'Untitled trip');
  assert.equal(tripPayload({ budget: '' }, AT).budget, null);
  assert.equal(tripPayload({ budget: null }, AT).budget, null);
});

test('a copied trip keeps its pins, booking references and groups, under new ids', () => {
  const rows = [
    { id: 'a', trip_id: 'old', day: '2026-12-10', title: 'Ginza', lat: 35.67, lng: 139.76, booking_ref: '', parent_id: null },
    { id: 'b', trip_id: 'old', day: '2026-12-10', title: 'Itoya', lat: 35.672, lng: 139.767, booking_ref: 'X1', parent_id: 'a' },
    { id: 'c', trip_id: 'old', day: '2026-12-11', title: 'Hotel', lat: 1, lng: 2, booking_ref: 'H9', parent_id: 'gone' },
  ];
  let n = 0;
  const out = copyActivities(rows, 'new', () => `n${++n}`);
  assert.deepEqual(out.map((r) => r.id), ['n1', 'n2', 'n3']);
  assert.ok(out.every((r) => r.trip_id === 'new'));
  assert.equal(out[1].parent_id, 'n1', 'grouped under the copy of its group');
  assert.equal(out[2].parent_id, null, 'a group that is not in the trip is not pointed at');
  assert.deepEqual([out[1].lat, out[1].lng, out[1].booking_ref], [35.672, 139.767, 'X1']);
});

test('a copy never carries a calendar event or a saved train route', () => {
  const row = {
    id: 'a', title: 'Train', google_event_id: 'evt', transit_pick: { after: 'z', lines: ['JR'] },
    created_at: 'c', updated_at: 'u', trip_id: 't', day: '2026-12-10', parent_id: 'p',
  };
  const [copied] = copyActivities([row], 'new', () => 'n1');
  assert.equal('google_event_id' in copied || 'transit_pick' in copied, false);
  assert.equal('created_at' in copied || 'updated_at' in copied, false);

  const same = activityCopy(row);
  assert.equal('id' in same || 'google_event_id' in same || 'transit_pick' in same, false);
  // Within its own trip it stays in its group and on its trip.
  assert.equal(same.parent_id, 'p');
  assert.equal(same.trip_id, 't');
});

test('the copy reads the columns it carries over', () => {
  ['id', 'lat', 'lng', 'booking_ref', 'parent_id', 'place_id', 'details'].forEach((c) => {
    assert.ok(COPIED_ACTIVITY_COLUMNS.split(', ').includes(c), c);
  });
  assert.ok(!COPIED_ACTIVITY_COLUMNS.includes('google_event_id'));
  assert.ok(!COPIED_ACTIVITY_COLUMNS.includes('transit_pick'));
});

test('an amount that cannot be read is said, not saved as nothing', () => {
  ['', '  ', null, undefined, '0', '3000', '12.50', 1200, 0].forEach((v) => assert.equal(amountError(v), '', String(v)));
  ['3,000', '12,50', 'abc', '$20', '1 200'].forEach((v) => assert.notEqual(amountError(v), '', v));
  assert.notEqual(amountError('-5'), '');
});

test('a one-day guide is one day', () => {
  assert.equal(daysLabel({ days: [1, 1] }), '1 day');
  assert.equal(daysLabel({ days: [5, 5] }), '5 days');
  assert.equal(daysLabel({ days: [5, 7] }), '5–7 days');
});
