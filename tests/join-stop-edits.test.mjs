import test from 'node:test';
import assert from 'node:assert/strict';
import { joinStopEdits } from '../lib/tripChanges.js';

const up = (id, fields) => ({ kind: 'update_activity', activity_id: id, ...fields });

test('two edits to one stop setting different fields become one', () => {
  const ops = [
    up(1, { location: '1111 S Figueroa St', lat: 34, lng: -118, cost: 456.45, booking_ref: '38-35069' }),
    up(2, { location: '1 Warriors Wy' }),
    up(1, { notes: 'Section 102, Row 7', notes_whole: true }),
  ];
  const out = joinStopEdits(ops);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], up(1, {
    location: '1111 S Figueroa St', lat: 34, lng: -118, cost: 456.45, booking_ref: '38-35069',
    notes: 'Section 102, Row 7', notes_whole: true,
  }));
  assert.equal(out[1].activity_id, 2);
});

test('edits that set the same field are left apart', () => {
  const ops = [up(1, { notes: 'a' }), up(1, { notes: 'b' })];
  assert.deepEqual(joinStopEdits(ops), ops);
});

test('nothing joins across another change to that stop or a bulk edit', () => {
  const moved = [up(1, { cost: 5 }), { kind: 'move_activity', activity_id: 1, day: '2027-01-02' }, up(1, { notes: 'x' })];
  assert.equal(joinStopEdits(moved).length, 3);
  const shifted = [up(1, { notes: 'x' }), { kind: 'shift_times', minutes: 30 }, up(1, { start_time: '19:00' })];
  assert.equal(joinStopEdits(shifted).length, 3);
});

test('a time cleared while reviewing still counts as set', () => {
  const out = joinStopEdits([up(1, { start_time: '' }), up(1, { start_time: '19:00' })]);
  assert.equal(out.length, 2);
});

test('empty and odd input', () => {
  assert.deepEqual(joinStopEdits(null), []);
  assert.deepEqual(joinStopEdits([{ kind: 'update_trip', name: 'x' }]), [{ kind: 'update_trip', name: 'x' }]);
});
