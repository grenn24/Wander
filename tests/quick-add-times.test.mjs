import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { usualEnd } from '../lib/util.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('a stop added with a start and no end gets its usual length', () => {
  assert.equal(usualEnd('19:00', 'food'), '20:00');
  assert.equal(usualEnd('09:30', 'sightseeing'), '11:00');
  assert.equal(usualEnd('14:00:00', 'activity'), '16:00', 'seconds from Postgres');
  assert.equal(usualEnd('22:45', 'shopping'), '23:45');
  // Never across midnight: the day would read it as running backwards.
  assert.equal(usualEnd('23:30', 'food'), null);
  // A journey's arrival is its timetable's; a stay ends at checkout.
  assert.equal(usualEnd('09:00', 'transport'), null);
  assert.equal(usualEnd('15:00', 'lodging'), null);
  assert.equal(usualEnd(null, 'food'), null);
  assert.equal(usualEnd('', 'food'), null);
  assert.equal(usualEnd('7pm', 'food'), null);
});

test('the add line asks for a start and an end, but never guesses a journey', () => {
  const route = read('app/api/parse/route.js');
  assert.match(route, /every entry gets a start and an end time/);
  assert.match(route, /Never overlap a stop already timed/);
  assert.match(route, /time is never\s+guessed/);
  assert.doesNotMatch(route, /Leave the time null when none is implied/);
  assert.match(route, /end_time: cleanTime\(a\.end_time\) \|\| usualEnd\(start, category\)/);
  // Without a planner, a typed time still gets an end.
  assert.match(read('components/QuickAdd.jsx'), /end_time: usualEnd\(start_time, 'sightseeing'\)/);
});
