import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  changedFields, groupChanges, groupVersions, restoreEffect, restoredTouches, summaryLine, tripChanges,
  versionAuthor, versionChanges, versionCounts, versionHeadline, versionsMissing,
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
  assert.equal(summaryLine({ added: 3, moved: 1, items: [] }), '3 stops added, 1 moved');
  assert.equal(summaryLine({ dates: true }), 'New dates');
  assert.equal(summaryLine({}), 'No changes');
});

test('restoring says what it would do', () => {
  const now = { activities: [stop('a'), stop('b', { title: 'New' })] };
  const then = { activities: [stop('a', { notes: 'old' }), stop('c')] };
  const effect = restoreEffect(now, then);
  assert.equal(effect.text, 'Brings back 1 stop, removes 1 stop and changes 1 stop.');
  assert.ok(effect.stops);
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
  assert.equal(versionHeadline({ kind: 'start', summary: { created: true } }), 'Created the trip');
  assert.equal(versionAuthor({ kind: 'start', summary: { created: true }, author_id: 'me' }, 'me'), 'You');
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
  const sql = read('supabase/migrations/20261205090000_trip_history.sql');
  for (const f of ['google_event_id', 'lat', 'lng', 'place_id', 'photo_ref', 'transit_pick', '_arrive']) {
    assert.match(sql, new RegExp(`'${f}'`), f);
  }
  // Where a note sits on the desk, and what a bookmark's map pin is.
  assert.match(sql, /- 'x' - 'y' - 'width' - 'height' - 'rotation' - 'side'/);
  assert.match(sql, /'bookmarks'\s+then e - 'created_at' - 'created_by' - 'lat' - 'lng' - 'place_id' - 'photo_ref'/);
  // The trip's own fields, without who owns it, its link, or whether it is archived.
  assert.match(sql, /'trip'\s+then r - 'id' - 'owner_id' - 'created_at' - 'updated_at' - 'share_code' - 'deleted_at'/);
  const schema = read('supabase/schema.sql');
  assert.match(schema, /create table if not exists public\.itinerary_versions/);
  assert.ok(schema.includes(sql.slice(sql.indexOf('create table if not exists public.itinerary_versions'))),
    'schema.sql carries the migration as it is');
});

const trip = (over = {}) => ({
  name: 'Tokyo & Kyoto', destination: 'Japan', start_date: '2027-02-01', end_date: '2027-02-05',
  currency: 'SGD', budget: null, notes: '', timezone: 'Asia/Tokyo', budget_member_ids: null,
  cover_ref: null, cover_path: null, ...over,
});
const row = (over = {}) => ({
  trip: trip(), activities: [], packing: [], bookmarks: [], categories: [], desk: [],
  start_date: '2027-02-01', end_date: '2027-02-05', ...over,
});
const item = (id, over = {}) => ({ id, label: `Item ${id}`, category: 'general', qty: 1, packed: false, sort_order: 0, created_at: '2027-01-01T00:00:00Z', ...over });
const note = (id, payload = {}) => ({ id, created_at: '2027-01-01T00:00:00Z', payload: { kind: 'note', text: 'Book the onsen', day: '2027-02-02', x: 0.3, y: 60, colour: 'sand', ...payload } });

test('a renamed trip is a change, with both names', () => {
  const lines = tripChanges(row(), row({ trip: trip({ name: 'Japan 2027', notes: 'Bring JR pass', budget: '3000.00' }) }));
  assert.deepEqual(lines.map((l) => [l.section, l.field]), [['trip', 'name'], ['trip', 'budget'], ['trip', 'notes']]);
  assert.equal(lines[0].text, 'Renamed Tokyo & Kyoto to Japan 2027');
  assert.equal(lines[2].text, 'Added trip notes');
  const dates = tripChanges(row(), row({ trip: trip({ end_date: '2027-02-06' }), end_date: '2027-02-06' }));
  assert.deepEqual(dates.map((l) => l.kind), ['dates']);
  assert.deepEqual(tripChanges(row(), row({ trip: trip({ cover_path: 'a/b.jpg' }) })).map((l) => l.text), ['Added a cover']);
});

test('packing, bookmarks and the desk are named for what changed', () => {
  const lines = tripChanges(
    row({
      packing: [item('p1', { label: 'Passport' }), item('p2', { label: 'Adapter' })],
      categories: [{ id: 'c1', name: 'Food', emoji: '🍜', sort_order: 0 }, { id: 'c2', name: 'Sights', emoji: '', sort_order: 1 }],
      bookmarks: [{ id: 'b1', name: 'Ichiran', category_id: 'c1', note: '', address: '', lat: 1, lng: 2 }],
      desk: [note('d1'), note('d2', { text: 'Old idea' })],
    }),
    row({
      packing: [item('p1', { label: 'Passport', packed: true }), item('p3', { label: 'Socks', qty: 3 })],
      categories: [{ id: 'c1', name: 'Food', emoji: '🍜', sort_order: 0 }, { id: 'c2', name: 'Sights', emoji: '', sort_order: 1 }],
      bookmarks: [{ id: 'b1', name: 'Ichiran', category_id: 'c2', note: '', address: '', lat: 5, lng: 6 }],
      desk: [note('d1', { text: 'Book the onsen in Hakone', x: 0.9 }), note('d2', { text: 'Old idea', x: 0.1, y: 400, rotation: 2 })],
    }),
  );
  assert.deepEqual(lines.map((l) => [l.section, l.kind, l.text, l.chip]), [
    ['packing', 'packed', 'Packed Passport', ''],
    ['packing', 'added', 'Added Socks', '×3'],
    ['packing', 'removed', 'Removed Adapter', ''],
    ['bookmarks', 'moved', 'Moved Ichiran', '🍜 Food → Sights'],
    ['desk', 'edited', 'Edited note “Book the onsen in Hakone”', 'text'],
  ]);
  assert.deepEqual(groupChanges(lines).map((g) => [g.label, g.lines.length]), [['Packing list', 3], ['Bookmarks', 1], ['Planning desk', 1]]);
});

test('a version from before the whole trip was kept leaves the rest out', () => {
  const old = { activities: [stop('a')], start_date: '2027-02-01', end_date: '2027-02-05', trip: null, packing: null, desk: null, bookmarks: null, categories: null };
  const now = row({ activities: [stop('a')], trip: trip({ name: 'Japan 2027' }), packing: [item('p1')] });
  assert.deepEqual(tripChanges(old, now), []);
  const effect = restoreEffect(now, old);
  assert.equal(effect.text, 'No visible change.');
  assert.ok(!effect.stops);
  assert.equal(versionCounts(now), '1 stop · 1 packing item');
});

test('restoring the whole trip says each part it changes', () => {
  const now = row({ trip: trip({ name: 'Japan 2027' }), packing: [item('p1'), item('p2')], desk: [note('d1')] });
  const then = row({ desk: [note('d1', { x: 0.7 })] });
  const effect = restoreEffect(now, then);
  assert.equal(effect.text, 'Renames the trip and removes 2 packing items.');
  assert.ok(!effect.stops);
  const back = restoreEffect(then, now);
  assert.equal(back.text, 'Renames the trip and brings back 2 packing items.');
});

test('the summary names the part of the trip that changed', () => {
  assert.equal(summaryLine({ added: 0, trip: ['name'], trip_name: 'Japan 2027' }), 'Renamed the trip to Japan 2027');
  assert.equal(summaryLine({ trip: ['notes'] }), 'Edited trip notes');
  assert.equal(summaryLine({ trip: ['budget', 'name', 'notes'] }), 'Edited trip details');
  assert.equal(summaryLine({ packing: { packed: 1, items: [{ change: 'packed', title: 'Passport' }] } }), 'Packed Passport');
  assert.equal(summaryLine({ packing: { added: 2, packed: 1, items: [] } }), '2 packing items added, 1 packed');
  assert.equal(summaryLine({ bookmarks: { added: 1, items: [{ change: 'added', title: 'Ichiran' }] } }), 'Bookmarked Ichiran');
  assert.equal(summaryLine({ desk: { edited: 1, items: [{ change: 'edited', title: 'Book the onsen in Hakone before it fills up' }] } }),
    'Edited desk note “Book the onsen in Hakone before…”');
  assert.equal(summaryLine({ added: 1, items: [{ change: 'added', title: 'Senso-ji' }], trip: ['name'], trip_name: 'Japan' }),
    'Added Senso-ji · Renamed the trip to Japan');
});
