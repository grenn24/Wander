import test from 'node:test';
import assert from 'node:assert/strict';
import { TRIP_TAB_KEY, TRIP_TAB_LIMIT, readTripTab, writeTripTab } from '../lib/tripTab.js';

const memory = (seed = {}) => {
  const data = { ...seed };
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    data,
  };
};
const TABS = ['assistant', 'itinerary', 'map', 'budget', 'packing', 'notes'];

test('a trip with nothing remembered has no tab', () => {
  assert.equal(readTripTab(memory(), 'a', TABS), null);
});

test('the last tab is remembered per trip', () => {
  const s = memory();
  writeTripTab(s, 'a', 'map');
  writeTripTab(s, 'b', 'budget');
  writeTripTab(s, 'a', 'notes');
  assert.equal(readTripTab(s, 'a', TABS), 'notes');
  assert.equal(readTripTab(s, 'b', TABS), 'budget');
});

test('unknown tabs and corrupt storage are ignored', () => {
  assert.equal(readTripTab(memory({ [TRIP_TAB_KEY]: '{"a":"settings"}' }), 'a', TABS), null);
  assert.equal(readTripTab(memory({ [TRIP_TAB_KEY]: 'not json' }), 'a', TABS), null);
  assert.equal(readTripTab(memory({ [TRIP_TAB_KEY]: '["map"]' }), '0', TABS), null);
  assert.equal(readTripTab(null, 'a', TABS), null);
  const s = memory({ [TRIP_TAB_KEY]: 'not json' });
  writeTripTab(s, 'a', 'map');
  assert.equal(readTripTab(s, 'a', TABS), 'map');
});

test('only the most recently used trips are kept', () => {
  const s = memory();
  for (let i = 0; i < TRIP_TAB_LIMIT + 5; i += 1) writeTripTab(s, `t${i}`, 'map');
  writeTripTab(s, 't0', 'notes');
  const kept = Object.keys(JSON.parse(s.data[TRIP_TAB_KEY]));
  assert.equal(kept.length, TRIP_TAB_LIMIT);
  assert.equal(kept.at(-1), 't0');
  assert.equal(readTripTab(s, 't5', TABS), null);
  assert.equal(readTripTab(s, 't6', TABS), 'map');
});

test('a storage that refuses writes does not throw', () => {
  const s = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
  assert.doesNotThrow(() => writeTripTab(s, 'a', 'map'));
});
