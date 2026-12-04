import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  changedFields, groupVersions, restoreEffect, restoredTouches, summaryLine, versionAuthor,
  versionChanges, versionHeadline, versionsMissing,
} from '../lib/itineraryVersions.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const stop = (id, over = {}) => ({
  id, day: '2027-02-01', title: `Stop ${id}`, start_time: null, end_time: null, category: 'sightseeing',
  location: '', cost: 0, booking_ref: '', notes: '', sort_order: 1, details: {}, parent_id: null, ...over,
});

test('what the app fills in by itself is not a change', () => {
  const a = stop('a', { lat: 1, lng: 2, details: { from: 'SIN' } });
  const b = { ...a, lat: 3, lng: 4, place_id: 'p', photo_ref: 'r', google_event_id: 'g', transit_pick: { lines: ['x'] }, updated_at: 'now', details: { from: 'SIN', _arrive: { lat: 1 } } };
  assert.deepEqual(changedFields(a, b), []);
  assert.deepEqual(versionChanges([a], [b]), []);
});

test('a change is named by what a person changed', () => {
  const a = stop('a', { start_time: '10:00:00' });
  assert.deepEqual(changedFields(a, { ...a, start_time: '11:30:00' }), ['time']);
  assert.deepEqual(changedFields(a, { ...a, cost: '20.00' }), ['cost']);
  assert.deepEqual(changedFields(a, { ...a, cost: '0.00' }), []);
  assert.deepEqual(changedFields(a, { ...a, location: 'Ginza', notes: 'x' }), ['place', 'notes']);
  assert.deepEqual(changedFields(a, { ...a, parent_id: 'b' }), ['group']);
});

test('lines read in itinerary order, dates first', () => {
  const before = [stop('a', { day: '2027-02-02', sort_order: 2 }), stop('b', { start_time: '09:00:00' }), stop('c')];
  const after = [stop('a', { day: '2027-02-03', sort_order: 1 }), stop('b', { start_time: '10:00:00' }), stop('d', { day: '2027-02-01', sort_order: 5 })];
  const lines = versionChanges(before, after, {
    beforeDates: { start: '2027-02-01', end: '2027-02-03' },
    afterDates: { start: '2027-02-01', end: '2027-02-04' },
  });
  assert.deepEqual(lines.map((l) => l.kind), ['dates', 'edited', 'removed', 'added', 'moved']);
  assert.equal(lines[1].text, 'Changed time of Stop b');
  assert.equal(lines[1].chip, '9am → 10am');
  assert.equal(lines[2].text, 'Removed Stop c');
  assert.match(lines[4].text, /^Moved Stop a$/);
});

test('a rename says both names', () => {
  const [line] = versionChanges([stop('a', { title: 'Senso-ji' })], [stop('a', { title: 'Sensō-ji Temple' })]);
  assert.equal(line.text, 'Renamed Senso-ji to Sensō-ji Temple');
});

test('the summary line is the change itself when there is one', () => {
  assert.equal(summaryLine({ added: 1, items: [{ change: 'added', title: 'Senso-ji' }] }), 'Added Senso-ji');
  assert.equal(summaryLine({ added: 3, moved: 1, items: [] }), '3 added · 1 moved');
  assert.equal(summaryLine({ dates: true }), 'New dates');
  assert.equal(summaryLine({}), 'No changes');
});

test('restoring says what it would do', () => {
  const now = [stop('a'), stop('b', { title: 'New' })];
  const then = [stop('a', { notes: 'old' }), stop('c')];
  const effect = restoreEffect(now, then);
  assert.equal(effect.text, 'Brings back 1 stop, removes 1 stop, changes 1 stop.');
  const touched = restoredTouches(now, then);
  assert.deepEqual(touched.ids.sort(), ['a', 'c']);
  assert.equal(touched.day, '2027-02-01');
});

test('rows are grouped by day and named for who made them', () => {
  const now = new Date(2027, 1, 10, 15, 0);
  const groups = groupVersions([
    { id: '1', updated_at: new Date(2027, 1, 10, 14, 0).toISOString() },
    { id: '2', updated_at: new Date(2027, 1, 10, 9, 0).toISOString() },
    { id: '3', updated_at: new Date(2027, 1, 9, 9, 0).toISOString() },
    { id: '4', updated_at: new Date(2027, 1, 2, 9, 0).toISOString() },
  ], now);
  assert.deepEqual(groups.map((g) => [g.label.length > 0, g.items.length]), [[true, 2], [true, 1], [true, 1]]);
  assert.equal(groups[0].label, 'Today');
  assert.equal(groups[1].label, 'Yesterday');

  assert.equal(versionAuthor({ kind: 'edit', author_id: 'me' }, 'me'), 'You');
  assert.equal(versionAuthor({ kind: 'edit', author_id: 'x', author_name: 'Alex' }, 'me'), 'Alex');
  assert.equal(versionAuthor({ kind: 'start' }, 'me'), '');
  assert.equal(versionHeadline({ kind: 'start' }), 'Starting point');
  assert.equal(versionHeadline({ kind: 'edit', name: 'Final plan' }), 'Final plan');
  assert.equal(versionHeadline({ kind: 'restore', restored_from: 'zz' }, new Map()), 'Restored an earlier version');
  assert.equal(versionHeadline({ kind: 'restore', restored_from: 'v1' }, new Map([['v1', { name: 'Original plan' }]])), 'Restored Original plan');
});

test('a database without the migration is recognised', () => {
  assert.ok(versionsMissing({ code: 'PGRST205' }));
  assert.ok(versionsMissing({ code: '42883' }));
  assert.ok(!versionsMissing({ code: '42501' }));
});

test('the SQL leaves out the same fields the dialog does', () => {
  const sql = read('supabase/migrations/20261204120000_itinerary_versions.sql');
  for (const f of ['google_event_id', 'lat', 'lng', 'place_id', 'photo_ref', 'transit_pick', '_arrive']) {
    assert.match(sql, new RegExp(`'${f}'`), f);
  }
  assert.match(read('supabase/schema.sql'), /create table if not exists public\.itinerary_versions/);
});
