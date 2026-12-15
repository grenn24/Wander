import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KINDS, kindOf, tripKinds, showsKind, toggleKind, liveKinds, readKinds, writeKinds,
} from '../lib/itineraryFilter.js';
import { itineraryEntries } from '../lib/lodging.js';

const flight = { id: 'f1', category: 'transport', subtype: 'flight', title: 'SQ 638' };
const train = { id: 't1', category: 'transport', subtype: 'train', title: 'Hikari 503' };
const ramen = { id: 'r1', category: 'food', title: 'Ichiran' };
const temple = { id: 's1', category: 'sightseeing', title: 'Kiyomizu-dera' };
const hotel = {
  id: 'h1', category: 'lodging', title: 'Hotel Gracery', day: '2026-12-20',
  details: { check_in_date: '2026-12-20', check_out_date: '2026-12-23' },
};

test('transport is told apart by how it travels; everything else by its category', () => {
  assert.equal(kindOf(flight), 'transport:flight');
  assert.equal(kindOf(train), 'transport:train');
  assert.equal(kindOf(ramen), 'food');
  // No mode, or one the app no longer has, is still transport.
  assert.equal(kindOf({ category: 'transport' }), 'transport');
  assert.equal(kindOf({ category: 'transport', subtype: 'hovercraft' }), 'transport');
  // No category, or an unknown one, reads as "other", as everywhere else.
  assert.equal(kindOf({ category: '' }), 'other');
  assert.equal(kindOf({ category: 'museum' }), 'other');
  assert.equal(kindOf(null), 'other');
});

test('a check-in or checkout entry is the kind of the stay it comes from', () => {
  const entries = itineraryEntries([hotel]);
  assert.equal(entries.length, 2);
  entries.forEach((e) => assert.equal(kindOf(e), 'lodging'));
});

test('flights only shows the flights', () => {
  const only = ['transport:flight'];
  assert.equal(showsKind(only, flight), true);
  assert.equal(showsKind(only, train), false);
  assert.equal(showsKind(only, ramen), false);
  assert.equal(showsKind(only, temple), false);
});

test('nothing picked shows everything; several picked shows each of them', () => {
  [flight, train, ramen, temple].forEach((a) => {
    assert.equal(showsKind([], a), true);
    assert.equal(showsKind(undefined, a), true);
  });
  const only = ['transport:flight', 'food'];
  assert.equal(showsKind(only, flight), true);
  assert.equal(showsKind(only, ramen), true);
  assert.equal(showsKind(only, train), false);
});

test('the trip offers only the kinds it has, in the app\'s order, with a stay counted once', () => {
  const kinds = tripKinds([ramen, flight, hotel, temple, { ...flight, id: 'f2' }, train]);
  assert.deepEqual(kinds.map((k) => k.key),
    ['sightseeing', 'food', 'transport:flight', 'transport:train', 'lodging']);
  assert.deepEqual(kinds.map((k) => k.count), [1, 1, 2, 1, 1]);
  assert.equal(kinds.find((k) => k.key === 'transport:flight').label, 'Flights');
  assert.deepEqual(tripKinds([]), []);
});

test('transport with no mode is "Other transport" beside flights and trains, and just "Transport" alone', () => {
  const bare = { id: 'x', category: 'transport' };
  assert.equal(tripKinds([flight, bare]).find((k) => k.key === 'transport').label, 'Other transport');
  assert.equal(tripKinds([ramen, bare]).find((k) => k.key === 'transport').label, 'Transport');
});

test('every category and every transport mode has a kind, each once', () => {
  const keys = KINDS.map((k) => k.key);
  assert.equal(new Set(keys).size, keys.length);
  ['sightseeing', 'food', 'lodging', 'activity', 'shopping', 'other', 'transport',
    'transport:flight', 'transport:train', 'transport:bus', 'transport:ferry', 'transport:car', 'transport:transfer',
  ].forEach((k) => assert.ok(keys.includes(k), k));
});

test('toggling a kind puts it in or takes it out once', () => {
  assert.deepEqual(toggleKind([], 'food'), ['food']);
  assert.deepEqual(toggleKind(['food'], 'food'), []);
  assert.deepEqual(toggleKind(['food'], 'transport:flight'), ['food', 'transport:flight']);
  assert.deepEqual(toggleKind(undefined, 'food'), ['food']);
});

test('a kind the trip no longer has stops counting, so the page is never empty for nothing lit', () => {
  const kinds = tripKinds([ramen, temple]);
  assert.deepEqual(liveKinds(['transport:flight'], kinds), []);
  assert.deepEqual(liveKinds(['transport:flight', 'food'], kinds), ['food']);
  assert.deepEqual(liveKinds(undefined, kinds), []);
});

test('the filter is kept for the trip in this tab, and a bad store reads as nothing', () => {
  const store = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    assert.deepEqual(readKinds('trip-1'), []);
    writeKinds('trip-1', ['transport:flight']);
    assert.deepEqual(readKinds('trip-1'), ['transport:flight']);
    assert.deepEqual(readKinds('trip-2'), []);
    // Showing everything leaves nothing behind.
    writeKinds('trip-1', []);
    assert.equal(store.size, 0);
    store.set('wander:itinerary-kinds:trip-1', '{not json');
    assert.deepEqual(readKinds('trip-1'), []);
    store.set('wander:itinerary-kinds:trip-1', JSON.stringify(['food', 7, null]));
    assert.deepEqual(readKinds('trip-1'), ['food']);
  } finally {
    delete globalThis.sessionStorage;
  }
});
