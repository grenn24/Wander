import test from 'node:test';
import assert from 'node:assert/strict';
import { itineraryEntries, morningStart, stayBefore, stayName } from '../lib/lodging.js';
import { morningStarts } from '../lib/mapDay.js';

const stay = (id, from, to, extra = {}) => ({
  id, title: `Stay at ${id}`, category: 'lodging', day: from, lat: 35.69, lng: 139.7,
  details: { check_in_date: from, check_out_date: to, check_in_time: '15:00', check_out_time: '11:00' },
  ...extra,
});
const tokyo = stay('Gracery', '2026-12-01', '2026-12-04');
const kyoto = stay('Ace', '2026-12-04', '2026-12-07');
const temple = { id: 't', title: 'Senso-ji', category: 'sight', day: '2026-12-02', lat: 35.71, lng: 139.79 };

test('the stay you wake up in: after the check-in night, through the checkout morning', () => {
  assert.equal(stayBefore([tokyo], '2026-12-01'), null); // arrived that afternoon
  assert.equal(stayBefore([tokyo], '2026-12-02'), tokyo);
  assert.equal(stayBefore([tokyo], '2026-12-04'), tokyo);
  assert.equal(stayBefore([tokyo], '2026-12-05'), null);
  // Moving hotels: the morning is the old one's, the next is the new one's.
  assert.equal(stayBefore([tokyo, kyoto], '2026-12-04'), tokyo);
  assert.equal(stayBefore([tokyo, kyoto], '2026-12-05'), kyoto);
});

test('overlapping bookings start from the later check-in', () => {
  const second = stay('Annex', '2026-12-02', '2026-12-04');
  assert.equal(stayBefore([tokyo, second], '2026-12-03'), second);
  assert.equal(stayBefore([second, tokyo], '2026-12-03'), second);
});

test('a stay without both dates, or with impossible ones, says nothing about the night', () => {
  const open = { ...tokyo, details: { check_in_date: '2026-12-01' } };
  const backwards = { ...tokyo, details: { check_in_date: '2026-12-04', check_out_date: '2026-12-01' } };
  const undated = { id: 'old', title: 'Hostel', category: 'lodging', day: '2026-12-01' };
  for (const a of [open, backwards, undated]) assert.equal(stayBefore([a], '2026-12-02'), null);
  assert.equal(stayBefore(null, '2026-12-02'), null);
});

test('the first stop of the day is reached from the stay', () => {
  const home = morningStart([tokyo, temple], '2026-12-02', temple);
  assert.equal(home.id, tokyo.id);
  assert.equal(home.day, '2026-12-02');
  assert.equal(home._source, tokyo);
  assert.equal(home._morning, true);
  assert.equal(home.cost, 0);
  assert.equal(home.end_time, null);
  assert.notEqual(home._entryId, tokyo.id);
  // Its own entry on the page is never the same as a check-in or checkout one.
  assert.ok(!itineraryEntries([tokyo]).some((e) => e._entryId === home._entryId));
});

test('no way in when the day opens at the stay itself, or there is no first stop or stay', () => {
  const checkout = itineraryEntries([tokyo]).find((e) => e._phase === 'check_out');
  assert.equal(morningStart([tokyo], '2026-12-04', checkout), null);
  assert.equal(morningStart([tokyo], '2026-12-02', undefined), null);
  assert.equal(morningStart([temple], '2026-12-02', temple), null);
  // Checking in somewhere new first thing still starts from last night's stay.
  const checkin = itineraryEntries([kyoto]).find((e) => e._phase === 'check_in');
  assert.equal(morningStart([tokyo, kyoto], '2026-12-04', checkin).id, tokyo.id);
});

test('a stay is named without "Stay at"', () => {
  assert.equal(stayName(tokyo), 'Gracery');
  assert.equal(stayName({ title: 'Hotel Gracery' }), 'Hotel Gracery');
  assert.equal(stayName(null), '');
});

test('the trip map starts each day from the stay, by its first stop', () => {
  const market = { id: 'm', title: 'Tsukiji', category: 'food', day: '2026-12-02', start_time: '12:00', lat: 35.66, lng: 139.77 };
  const tower = { id: 'w', title: 'Skytree', category: 'sight', day: '2026-12-03', lat: 35.71, lng: 139.81 };
  const starts = morningStarts([temple, market, tower], [tokyo, temple, market, tower]);
  assert.deepEqual(Object.keys(starts).sort(), ['t', 'w']); // never the day's second stop
  assert.equal(starts.t._source, tokyo);
  assert.equal(starts.w.day, '2026-12-03');
  // The check-in day has no night before it, and the checkout itself is at the hotel.
  const [checkin, checkout] = itineraryEntries([tokyo]);
  assert.deepEqual(morningStarts([checkin, checkout], [tokyo]), {});
});

test('no way from the hotel on the map where it would say something untrue', () => {
  const all = [tokyo, temple];
  // Breakfast in the hotel's own restaurant.
  assert.deepEqual(morningStarts([{ ...temple, lat: tokyo.lat, lng: tokyo.lng }], all), {});
  // A stay with no place yet.
  assert.deepEqual(morningStarts([temple], [{ ...tokyo, lat: null, lng: null }, temple]), {});
  // The morning's train has no place on the map: the hotel led to it, not to where it went.
  const train = { id: 'tr', category: 'transport', day: temple.day, start_time: '08:00', lat: null, lng: null };
  const later = { ...temple, start_time: '13:00' };
  assert.deepEqual(morningStarts([later], all, [train]), {});
  assert.deepEqual(Object.keys(morningStarts([later], all, [{ ...train, start_time: '18:00' }])), ['t']);
  assert.deepEqual(Object.keys(morningStarts([later], all, [{ ...train, category: 'food' }])), ['t']);
  // A flight that sets off from another country.
  const flight = { id: 'f', category: 'transport', day: temple.day, lat: 1.36, lng: 103.99 };
  assert.deepEqual(morningStarts([flight], all), {});
});
