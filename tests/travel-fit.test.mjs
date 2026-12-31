import test from 'node:test';
import assert from 'node:assert/strict';
import { fitTravel, notesLine, TRAVEL_RULE } from '../lib/travelFit.js';
import { timesIn, timeSaid } from '../lib/timeSaid.js';
import { haversine, stopPoints } from '../lib/points.js';

/*
 * The morning this was written for: checking out at 9am, the airport 50
 * minutes away, and a flight to Oslo at 9:30.
 */
const HOTEL = { lat: 55.674, lng: 12.566 };
const CPH = { lat: 55.618, lng: 12.656 };
const OSL = { lat: 60.194, lng: 11.1 };
const OPERA = { lat: 59.907, lng: 10.753 };
const DAY = '2030-05-06';

const stay = (over = {}) => ({
  id: 'stay', day: '2030-05-04', title: 'Stay at Harbour Hotel', category: 'lodging', ...HOTEL,
  details: {
    check_in_date: '2030-05-04', check_out_date: DAY, check_in_time: '15:00', check_out_time: '09:00', ...over,
  },
});
const flight = (over = {}, details = {}) => ({
  id: 'fly', day: DAY, title: 'Flight to Oslo', category: 'transport', subtype: 'flight',
  start_time: '09:30', end_time: '10:45', ...CPH,
  details: { from: 'CPH', to: 'OSL', _arrive: { q: 'OSL', ...OSL }, ...details }, ...over,
});
const stop = (id, title, start, end, at, over = {}) => ({
  id, day: DAY, title, category: 'sightseeing', start_time: start, end_time: end, ...(at || {}), ...over,
});
const kept = (a) => ({ key: a.id, legs: [a], free: false, changed: false });
const fresh = (a, over = {}) => ({ key: a.id, legs: [a], free: true, changed: true, ...over });
// Fifty minutes to the airport, 36 from the other, ten between neighbours.
const minutes = async (a, b) => {
  const km = haversine(a.lat, a.lng, b.lat, b.lng);
  if (a.lat === HOTEL.lat && b.lat === CPH.lat) return 50;
  if (a.lat === OSL.lat && b.lat === OPERA.lat) return 36;
  return Math.max(10, Math.round(km * 3));
};
const run = (items, over = {}) => fitTravel(items, { minutes, ...over });
const times = (out, key) => {
  const it = out.items.find((x) => x.key === key);
  return `${it.legs[0].start_time}-${it.legs[it.legs.length - 1].end_time}`;
};

test('a flight nobody could be on is moved to one they can: checkout, the way, two hours', async () => {
  const out = await run([kept(stay()), fresh(flight())]);
  assert.equal(times(out, 'fly'), '11:50-13:05');
  assert.deepEqual(out.notes.map((n) => [n.key, n.kind, n.text]), [
    ['fly', 'moved', 'Flight to Oslo moved to 11:50am: 50m from Harbour Hotel, plus 2h at the airport.'],
  ]);
});

test('a flight within one country needs ninety minutes there', async () => {
  const out = await run([kept(stay()), fresh(flight())], { abroad: () => false });
  assert.equal(times(out, 'fly'), '11:20-12:35');
});

test('what the model planned after the flight moves along with it', async () => {
  const out = await run([
    kept(stay()), fresh(flight()), fresh(stop('opera', 'Opera House', '12:00', '13:30', OPERA)),
  ]);
  // Lands 13:05, 45 minutes to get out, 36 into the city.
  assert.equal(times(out, 'opera'), '14:30-16:00');
});

test('a stop already planned that can still be reached is left alone and unmentioned', async () => {
  const out = await run([
    kept(stay()), fresh(flight()), kept(stop('opera', 'Opera House', '17:15', '18:15', OPERA)),
  ]);
  assert.equal(times(out, 'opera'), '17:15-18:15');
  assert.equal(out.notes.length, 1);
});

test('a real flight is never slid: the next one is looked up, and with none it is said', async () => {
  const asked = [];
  const items = [kept(stay()), fresh(flight(), { real: true })];
  const out = await run(items, {
    later: async (item, time) => {
      asked.push([item.key, time]);
      return [flight({ start_time: '13:00', end_time: '14:15' })];
    },
  });
  assert.deepEqual(asked, [['fly', '11:50']]);
  assert.equal(times(out, 'fly'), '13:00-14:15');
  assert.match(out.notes[0].text, /moved to 1pm/);

  const none = await run(items, { later: async () => null });
  assert.equal(times(none, 'fly'), '09:30-10:45');
  assert.equal(none.notes[0].kind, 'tight');
  assert.match(none.notes[0].text, /9:30am is too tight: 50m from Harbour Hotel, plus 2h at the airport\. No later flight found/);
});

test('a time the traveller gave is never moved, only questioned', async () => {
  const out = await run([kept(stay()), fresh(flight(), { free: false })]);
  assert.equal(times(out, 'fly'), '09:30-10:45');
  assert.deepEqual(out.notes.map((n) => [n.kind, n.text]), [
    ['tight', 'Flight to Oslo at 9:30am is too tight: 50m from Harbour Hotel, plus 2h at the airport.'],
  ]);
});

test('a flight before the checkout hour is their early start, not a late one', async () => {
  const out = await run([kept(stay({ check_out_time: '11:00' })), fresh(flight())]);
  assert.equal(times(out, 'fly'), '09:30-10:45');
  assert.deepEqual(out.notes, []);
});

test('a stop placed before a fixed flight ends in time for it', async () => {
  const out = await run([
    kept(flight({ start_time: '15:00', end_time: '16:15' })),
    fresh(stop('walk', 'Garden walk', '11:00', '13:00', HOTEL)),
  ]);
  // 15:00, less two hours there and fifty minutes on the way.
  assert.equal(times(out, 'walk'), '10:10-12:10');
  assert.equal(times(out, 'fly'), '15:00-16:15');
});

test('with no room before a fixed stop, it goes after it', async () => {
  const out = await run([
    kept(stay()),
    kept(stop('tour', 'Booked tour', '10:00', '12:00', HOTEL)),
    fresh(stop('cafe', 'Cafe', '09:45', '10:45', { lat: 55.75, lng: 12.50 })),
  ]);
  const start = times(out, 'cafe').slice(0, 5);
  assert.ok(start > '12:00' && start < '13:00', start);
  assert.equal(times(out, 'tour'), '10:00-12:00');
  assert.equal(out.notes.length, 1);
});

test('one that fits neither before nor after a fixed stop stays before it, and that stop is the one in doubt', async () => {
  // A morning in Copenhagen, an afternoon already planned in Oslo, and no flight.
  const slow = async (a, b) => (haversine(a.lat, a.lng, b.lat, b.lng) > 100 ? 380 : 75);
  const castle = { lat: 56.039, lng: 12.621 };
  const out = await run([
    kept(stay()),
    kept(stop('opera', 'Opera House', '14:40', '15:40', OPERA)),
    fresh(stop('castle', 'Castle', '09:05', '10:30', castle)),
  ], { minutes: slow });
  assert.equal(times(out, 'castle'), '10:15-11:40');
  assert.deepEqual(out.notes.map((n) => [n.key, n.kind, n.text]), [
    ['castle', 'moved', 'Castle moved to 10:15am: 1h 15m from Harbour Hotel.'],
    ['opera', 'tight', 'Opera House at 2:40pm is too tight: 6h 20m from Castle.'],
  ]);
});

test('two stops across town get the way between them; neighbours are left as they are', async () => {
  const far = { lat: 55.75, lng: 12.50 };
  const near = { lat: 55.6745, lng: 12.5665 };
  const out = await run([
    fresh(stop('a', 'Museum', '10:00', '11:00', HOTEL)),
    fresh(stop('b', 'Cafe', '11:15', '12:00', near)),
    fresh(stop('c', 'Beach', '12:00', '13:00', far)),
  ]);
  assert.equal(times(out, 'b'), '11:15-12:00');
  const way = await minutes(near, far);
  assert.equal(times(out, 'c').slice(0, 5), `12:${String(Math.ceil(way / 5) * 5).padStart(2, '0')}`);
});

test('a stop inside a longer one is not late for it', async () => {
  const out = await run([
    fresh(stop('park', 'Theme park', '10:00', '18:00', HOTEL)),
    fresh(stop('lunch', 'Lunch at the park', '12:30', '13:30', { lat: 55.6742, lng: 12.5668 })),
  ]);
  assert.deepEqual(out.notes, []);
});

test('a day at the park that starts later takes its lunch along, and dinner waits for the park', async () => {
  const out = await run([
    kept(stay({ check_out_time: '11:00' })),
    fresh(stop('park', 'Theme park', '11:00', '18:00', CPH)),
    fresh(stop('lunch', 'Lunch at the park', '11:15', '12:15', { lat: 55.6182, lng: 12.6562 })),
    fresh(stop('dinner', 'Dinner', '18:15', '19:30', { lat: 55.62, lng: 12.58 })),
  ]);
  assert.equal(times(out, 'park'), '11:50-18:50');
  assert.equal(times(out, 'lunch'), '12:05-13:05');
  assert.ok(times(out, 'dinner').slice(0, 5) >= '19:00', times(out, 'dinner'));
});

test('two flights that cannot connect are not taken for a connection', async () => {
  const one = flight({ id: 'one', start_time: '12:00', end_time: '13:15' });
  const two = flight({ id: 'two', start_time: '12:30', end_time: '13:45', ...OSL }, { from: 'OSL', to: 'CPH', _arrive: { q: 'CPH', ...CPH } });
  const out = await run([kept(one), fresh(two)]);
  assert.ok(times(out, 'two').slice(0, 5) > '13:15', times(out, 'two'));
});

test('when the only later flight is in the evening, what was planned after it says so', async () => {
  const out = await run([
    kept(stay()), fresh(flight(), { real: true }), fresh(stop('opera', 'Opera House', '12:00', '13:30', OPERA)),
  ], { later: async () => [flight({ start_time: '19:00', end_time: '20:15' })] });
  assert.equal(times(out, 'fly'), '19:00-20:15');
  assert.equal(times(out, 'opera'), '12:00-13:30');
  assert.equal(out.notes.at(-1).text, 'Opera House at 12pm is before Flight to Oslo, now at 7pm.');
});

test('days nothing changed on, and stops with no place or time, are not touched', async () => {
  const out = await run([
    kept(stop('x', 'Old one', '09:00', '10:00', HOTEL)),
    kept(stop('y', 'Old two', '10:00', '11:00', { lat: 55.9, lng: 12.3 })),
    fresh(stop('z', 'Somewhere', null, null, null, { day: '2030-05-07' })),
  ]);
  assert.deepEqual(out.notes, []);
  assert.deepEqual(out.items.map((i) => i.legs[0].start_time), ['09:00', '10:00', null]);
});

test('an overnight flight holds up the morning it lands on', async () => {
  const out = await run([
    kept(flight({ day: '2030-05-05', start_time: '23:30', end_time: '08:00' }, { arrival_date: DAY })),
    fresh(stop('opera', 'Opera House', '08:15', '09:30', OPERA)),
  ]);
  assert.equal(times(out, 'opera'), '09:25-10:40');
});

test('both legs of a connection move as one, and one flight to the next is their own business', async () => {
  const a = flight({ id: 'a', end_time: '11:00' }, { to: 'ARN', _arrive: { q: 'ARN', lat: 59.65, lng: 17.92 } });
  const b = flight({ id: 'b', start_time: '11:50', end_time: '12:50', lat: 59.65, lng: 17.92 }, { from: 'ARN' });
  const out = await run([kept(stay()), { key: 'fly', legs: [a, b], free: true, changed: true }]);
  assert.deepEqual(out.items[1].legs.map((l) => [l.start_time, l.end_time]), [['11:50', '13:20'], ['14:10', '15:10']]);
});

test('a failed route lookup falls back to the estimate rather than letting it through', async () => {
  const out = await run([kept(stay()), fresh(flight())], { minutes: async () => { throw new Error('down'); } });
  assert.ok(times(out, 'fly').slice(0, 5) >= '11:20');
});

/* ------------------------------------------------- arriving at a hotel --- */

const ROOM = { lat: 59.911, lng: 10.748 };
const checkin = (time) => ({
  id: 'room', day: DAY, title: 'Stay at Fjord Hotel', category: 'lodging', ...ROOM,
  details: { check_in_date: DAY, check_out_date: '2030-05-08', check_in_time: time, check_out_time: '' },
});

test('a check-in they are still on the way to does not put them at the hotel', async () => {
  // Lands 14:30, 45 minutes to get out, 36 into the city: nowhere near the opera house at 15:15.
  const out = await run([
    fresh(flight({ start_time: '13:15', end_time: '14:30' }), { free: false }),
    fresh(checkin('15:00'), { free: false }),
    fresh(stop('opera', 'Opera House', '15:15', '16:15', OPERA)),
  ]);
  assert.equal(times(out, 'opera'), '15:55-16:55');
  assert.match(out.notes[0].text, /^Opera House moved to 3:55pm: 36m from Flight to Oslo, plus 45m to leave the airport\.$/);
});

test('a check-in they reach in time is where the next stop is measured from', async () => {
  const out = await run([
    fresh(flight({ start_time: '11:00', end_time: '12:15' }), { free: false }),
    fresh(checkin('15:00'), { free: false }),
    fresh(stop('opera', 'Opera House', '15:15', '16:15', OPERA)),
  ]);
  assert.equal(times(out, 'opera'), '15:15-16:15');
  assert.deepEqual(out.notes, []);
});

/* ------------------------------------------------------- the date line --- */

const TOKYO = { lat: 35.68, lng: 139.76 };
const NRT = { lat: 35.77, lng: 140.39 };
const LAX = { lat: 33.94, lng: -118.41 };
const LA = { lat: 34.05, lng: -118.25 };
const over = (start, end, lands = DAY) => flight(
  { title: 'Flight to Los Angeles', start_time: start, end_time: end, ...NRT },
  { from: 'NRT', to: 'LAX', arrival_date: lands, _arrive: { q: 'LAX', ...LAX } },
);

test('a flight that lands before it left is not held to lunch on the other side', async () => {
  const out = await run([
    fresh(stop('garden', 'Garden', '10:00', '11:30', TOKYO)),
    fresh(over('17:00', '10:00')),
    fresh(stop('lunch', 'Lunch', '13:00', '14:00', LA)),
  ]);
  assert.deepEqual(out.notes, []);
  assert.deepEqual([times(out, 'fly'), times(out, 'lunch')], ['17:00-10:00', '13:00-14:00']);
});

test('across the date line there is still the way to the airport, and out of the other one', async () => {
  const out = await run([
    fresh(stop('garden', 'Garden', '10:00', '11:30', TOKYO), { free: false }),
    fresh(over('12:30', '06:30')),
    fresh(stop('lunch', 'Brunch', '09:30', '10:30', LA)),
  ]);
  // The way out to the airport and two hours there; the landing moves with it, and brunch after that.
  assert.ok(times(out, 'fly').slice(0, 5) >= '14:00', times(out, 'fly'));
  const landed = times(out, 'fly').slice(6);
  assert.ok(times(out, 'lunch').slice(0, 5) > landed, `${times(out, 'lunch')} after ${landed}`);
  assert.equal(out.notes.length, 2);
});

test('a flight that ends before it starts, with no date on it, lands the next day', async () => {
  const night = { ...over('23:00', '06:30', ''), day: '2030-05-05' };
  const out = await run([fresh(night), fresh(stop('early', 'Breakfast', '07:00', '08:00', LA))]);
  assert.ok(times(out, 'early').slice(0, 5) > '07:15', times(out, 'early'));
});

test('the notes read as one line, what is still wrong first', () => {
  const n = (kind, text) => ({ key: text, kind, text });
  assert.equal(notesLine([]), '');
  assert.equal(notesLine([n('moved', 'A.'), n('moved', 'B.'), n('tight', 'C.'), n('moved', 'D.')]), 'C. A. 2 more times adjusted for travel.');
});

test('the rule every prompt carries names the case it came from', () => {
  assert.match(TRAVEL_RULE, /2 hours there for an\s+international flight/);
  assert.match(TRAVEL_RULE, /never put one at 09:30/);
});

test('the times in somebody\'s own words', () => {
  const said = (text) => [...timesIn(text)].sort();
  assert.deepEqual(said('flight at 9.30am'), ['09:30']);
  assert.deepEqual(said('dinner 19:00'), ['19:00']);
  assert.deepEqual(said('dinner at 7'), ['07:00', '19:00']);
  assert.deepEqual(said('dinner at 7pm'), ['19:00']);
  assert.deepEqual(said('meet at 0930'), ['09:30']);
  assert.ok(timeSaid('museum from 9 to 11am', '09:00'));
  assert.ok(timeSaid('museum from 9 to 11am', '11:00'));
  assert.ok(timeSaid('lunch at noon', '12:00:00'));
  assert.deepEqual(said('add a flight to Oslo on 6 Dec 2027 for 2 people, about €90'), []);
  assert.equal(timeSaid('add a flight to Oslo', '09:30'), false);
  assert.deepEqual(said('move dinner to 8'), ['08:00', '20:00']);
  assert.deepEqual(said('on dec 6 9:30 at the pier'), ['09:30', '21:30']);
  assert.deepEqual(said('move it on day 3 to 8pm'), ['20:00']);
  assert.deepEqual(said('dinner on dec 6 at 7pm'), ['19:00']);
  assert.equal(timeSaid('', ''), false);
});

test('the days in a brief are not hours: a dinner the planner put at 8 is still the planner\'s', () => {
  ['Tokyo from 6 to 8 December', 'Dec 6 to 8 in Tokyo', 'from 6 dec to 8 dec', 'back by 12 December', 'until the 8th',
    'days 3 to 5 in Kyoto', 'up to 8 stops a day', 'change it to 3 nights'].forEach((t) => assert.deepEqual([...timesIn(t)], [], t));
});

test('where the stops are is sent beside them, a journey with both ends', () => {
  const pts = stopPoints([flight(), stop('n', 'Nowhere', '10:00', null, null)]);
  assert.deepEqual(pts, { fly: { at: CPH, arrive: OSL } });
});
