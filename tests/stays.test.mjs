import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  clock24, readHotels, nameMatch, pickHotel, stayWithHotel, nightsBetween, searchHotels, cancelDateHolds, sameHotel,
} from '../lib/hotels.js';
import { staysToLookUp, findRealStays, findRealStaysForEdits } from '../lib/realStays.js';
import { proposeEdits } from '../lib/tripEdits.js';
import { applyChanges, expandAll } from '../lib/tripChanges.js';
import { money } from '../lib/util.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// The shape of a SerpApi Google Hotels answer (serpapi.com/google-hotels-api).
const hotel = (name, extra = {}) => ({
  type: 'hotel',
  name,
  property_token: `tok-${name}`,
  gps_coordinates: { latitude: 35.6951, longitude: 139.7016 },
  check_in_time: '3:00 PM',
  check_out_time: '11:00 AM',
  rate_per_night: { lowest: '¥18,000', extracted_lowest: 18000 },
  total_rate: { lowest: '¥54,000', extracted_lowest: 54000 },
  overall_rating: 4.36,
  reviews: 5234,
  extracted_hotel_class: 4,
  prices: [
    { source: 'Booking.com', rate_per_night: { extracted_lowest: 19000 } },
    { source: 'Agoda', rate_per_night: { extracted_lowest: 18000 }, free_cancellation: true, free_cancellation_until_date: 'Dec 1' },
  ],
  ...extra,
});
const ANSWER = { properties: [hotel('Hotel Gracery Shinjuku'), hotel('Shinjuku Granbell Hotel', { overall_rating: 4.5 })] };

/* ---------------------------------------------------------- reading --- */

test('a hotel\'s own clock reads as 24-hour times', () => {
  assert.equal(clock24('3:00 PM'), '15:00');
  assert.equal(clock24('11:00 AM'), '11:00');
  assert.equal(clock24('12 PM'), '12:00');
  assert.equal(clock24('12:30 am'), '00:30');
  assert.equal(clock24('noon'), '');
  assert.equal(clock24(''), '');
});

test('a Google Hotels answer reads as hotels, from a list or one hotel\'s page', () => {
  const [first] = readHotels(ANSWER);
  assert.deepEqual(first, {
    name: 'Hotel Gracery Shinjuku', token: 'tok-Hotel Gracery Shinjuku', lat: 35.6951, lng: 139.7016,
    address: '', check_in_time: '15:00', check_out_time: '11:00', nightly: 18000, total: 54000,
    rating: 4.36, reviews: 5234, stars: 4, cheapest_at: 'Agoda', free_cancel_until: 'Dec 1',
    free_cancel_at: 'Agoda', free_cancel_nightly: 18000,
  });
  assert.equal(readHotels(hotel('Park Hyatt Tokyo', { address: '3-7-1-2 Nishishinjuku' }))[0].address, '3-7-1-2 Nishishinjuku');
  assert.deepEqual(readHotels({ properties: [{ type: 'hotel' }] }), [], 'a hotel with no name is left out');
  assert.deepEqual(readHotels(null), []);
  assert.deepEqual(readHotels({ search_metadata: {} }), []);
});

test('the hotel asked for, and never another in its place', () => {
  const hotels = readHotels(ANSWER);
  assert.equal(nameMatch('Stay at Hotel Gracery Shinjuku', 'Hotel Gracery Shinjuku'), 1);
  assert.equal(pickHotel(hotels, 'Hotel Gracery Shinjuku').name, 'Hotel Gracery Shinjuku');
  assert.equal(pickHotel(hotels, 'Gracery Shinjuku').name, 'Hotel Gracery Shinjuku');
  assert.equal(pickHotel(hotels, 'Park Hyatt Tokyo'), null, 'a better-rated hotel nearby is a different stay');
  assert.equal(pickHotel(hotels, 'Hotel'), null, 'a word that names no hotel matches none');
  // The planner's name and Google's on the first live run: "kyoto" is where it is.
  const celestine = { name: 'The Celestine Hotel Gion', address: 'Japan, 〒605-0811 Kyoto, Higashiyama Ward, Komatsucho, 572' };
  assert.equal(pickHotel([celestine], 'Hotel The Celestine Kyoto Gion')?.name, 'The Celestine Hotel Gion', 'by its address');
  assert.equal(pickHotel([{ name: celestine.name }], 'Hotel The Celestine Kyoto Gion', 'Kyoto')?.name, celestine.name, 'by the stay\'s city');
  assert.equal(pickHotel([{ name: celestine.name }], 'Hotel The Celestine Kyoto Gion'), null, 'with neither, two words in three is not enough');
  // Brand and city are not a branch.
  assert.equal(pickHotel([{ name: 'Toyoko Inn Kyoto Gojo', address: 'Shimogyo Ward, Kyoto' }], 'Toyoko Inn Kyoto Shijo', 'Kyoto'), null);
  assert.equal(pickHotel([{ name: 'Hilton Tokyo', address: '6 Chome-6-2 Nishishinjuku, Shinjuku City, Tokyo' }], 'Hilton Tokyo Odaiba', 'Tokyo'), null);
  assert.equal(pickHotel([{ name: 'Hilton', address: 'Tokyo' }], 'Tokyo Hotel'), null, 'a city is not a hotel');
  assert.equal(sameHotel('Toyoko Inn Kyoto Shijo', 'Toyoko Inn Kyoto Gojo'), false, 'moving branches is another hotel');
  assert.equal(nightsBetween('2026-12-03', '2026-12-06'), 3);
  assert.equal(nightsBetween('2026-12-06', '2026-12-03'), 0);
});

const stay = (extra = {}) => ({
  day: '2026-12-03', title: 'Hotel Gracery Shinjuku', category: 'lodging',
  location: 'Hotel Gracery Shinjuku, Kabukicho, Shinjuku City, Tokyo',
  details: { check_in_date: '2026-12-03', check_out_date: '2026-12-06' }, notes: 'Godzilla on the roof.', cost: 0,
  ...extra,
});

test('a stay with its real hotel: pinned, timed and priced, its own words kept', () => {
  const [found] = readHotels(ANSWER);
  const real = stayWithHotel(stay(), found, { currency: 'JPY', nights: 3 });
  assert.equal(real.lat, 35.6951);
  assert.deepEqual(real.details, {
    check_in_date: '2026-12-03', check_out_date: '2026-12-06', check_in_time: '15:00', check_out_time: '11:00',
  });
  assert.equal(real.cost, 54000, 'the whole stay, stored once');
  assert.match(real.notes, /About ¥18,000 a night, ¥54,000 for 3 nights for one guest, cheapest on Agoda/);
  assert.match(real.notes, /Free cancellation until Dec 1\./);
  assert.match(real.notes, /Rated 4\.4 from 5,234 reviews\./);
  assert.match(real.notes, /Not booked/);
  assert.match(real.notes, /\nGodzilla on the roof\.$/, 'what was written stays');

  const theirs = stayWithHotel(stay({ cost: 61000, details: { check_in_date: '2026-12-03', check_out_date: '2026-12-06', check_in_time: '18:00' } }),
    found, { currency: 'JPY', nights: 3, booked: true });
  assert.equal(theirs.cost, 61000, 'what they paid is not what Google shows now');
  assert.equal(theirs.details.check_in_time, '18:00', 'their arrival time stands');
  assert.equal(theirs.details.check_out_time, '11:00');
  assert.doesNotMatch(theirs.notes, /Not booked|a night/);
});

/* ---------------------------------------------------------- the service --- */

test('only a hotel with its nights is searched, by name and city', () => {
  const targets = staysToLookUp([
    stay(),
    stay({ details: { check_in_date: '2026-12-03' } }),
    { title: 'Dinner', category: 'food' },
    stay({ title: 'Park Hyatt Tokyo', location: 'Park Hyatt Tokyo, Shinjuku, Tokyo', booking_ref: 'PH-123' }),
  ]);
  assert.deepEqual(targets.map((t) => [t.index, t.query, t.nights, t.booked]), [
    [0, 'Hotel Gracery Shinjuku, Tokyo', 3, false],
    [3, 'Park Hyatt Tokyo', 3, true],
  ]);
});

test('one service makes any entry\'s hotel real, and keeps what it cannot find', async () => {
  const asked = [];
  const search = async (q) => { asked.push(q); return readHotels(ANSWER); };
  const dinner = { title: 'Dinner', category: 'food' };
  const out = await findRealStays([dinner, stay(), stay({ title: 'Nowhere Inn Sapporo' })], { search, currency: 'JPY' });
  assert.deepEqual(out.found, [false, true, false]);
  assert.equal(out.matched, 1);
  assert.equal(out.entries[0], dinner);
  assert.equal(out.entries[1].cost, 54000);
  assert.equal(out.entries[2].title, 'Nowhere Inn Sapporo', 'kept as written for the place check');
  assert.deepEqual(asked.map((q) => [q.query, q.checkIn, q.checkOut, q.currency]), [
    ['Hotel Gracery Shinjuku, Tokyo', '2026-12-03', '2026-12-06', 'JPY'],
    ['Nowhere Inn Sapporo, Tokyo', '2026-12-03', '2026-12-06', 'JPY'],
  ]);
  const was = process.env.SERPAPI_API_KEY;
  delete process.env.SERPAPI_API_KEY;
  try {
    assert.equal((await findRealStays([stay()])).why, 'no_key');
  } finally {
    if (was !== undefined) process.env.SERPAPI_API_KEY = was;
  }
});

test('the search asks Google Hotels for one guest on those dates', async () => {
  const was = { fetch: globalThis.fetch, key: process.env.SERPAPI_API_KEY };
  let asked;
  process.env.SERPAPI_API_KEY = 'test-key';
  globalThis.fetch = async (url) => { asked = new URL(url); return { ok: true, json: async () => ANSWER }; };
  try {
    const hotels = await searchHotels({ query: 'Hotel Gracery Shinjuku, Tokyo', checkIn: '2026-12-03', checkOut: '2026-12-06', currency: 'GBP', country: 'GB' });
    assert.equal(hotels.length, 2);
    const p = asked.searchParams;
    assert.equal(p.get('engine'), 'google_hotels');
    assert.equal(p.get('q'), 'Hotel Gracery Shinjuku, Tokyo');
    assert.equal(p.get('check_in_date'), '2026-12-03');
    assert.equal(p.get('check_out_date'), '2026-12-06');
    assert.equal(p.get('adults'), '1');
    assert.equal(p.get('currency'), 'GBP');
    assert.equal(p.get('gl'), 'uk');
  } finally {
    globalThis.fetch = was.fetch;
    if (was.key === undefined) delete process.env.SERPAPI_API_KEY; else process.env.SERPAPI_API_KEY = was.key;
  }
});

/* -------------------------------------------------------- the editor --- */

const match = (entries, opts) => findRealStays(entries, { ...opts, search: async () => readHotels(ANSWER) });
const blank = Object.fromEntries(['kind', 'describe', 'activity_id', 'day', 'title', 'start_time', 'end_time',
  'category', 'subtype', 'details', 'location', 'named_place', 'cost', 'notes', 'items'].map((k) => [k, null]));

test('the editor proposes the real hotel: a new stay priced, a moved one re-timed', async () => {
  const trip = { start_date: '2026-12-01', end_date: '2026-12-08', currency: 'JPY' };
  const booked = {
    id: 'h1', day: '2026-12-03', title: 'Hotel Gracery Shinjuku', category: 'lodging', notes: 'Booked on Agoda',
    location: 'Hotel Gracery Shinjuku, Tokyo', details: { check_in_date: '2026-12-03', check_out_date: '2026-12-05' },
  };
  const ops = await findRealStaysForEdits([
    { ...blank, kind: 'add_activity', describe: 'Add a hotel', day: '2026-12-03', title: 'Hotel Gracery Shinjuku', category: 'lodging', location: 'Shinjuku, Tokyo', details: { check_in_date: '2026-12-03', check_out_date: '2026-12-06' } },
    { ...blank, kind: 'update_activity', describe: 'Stay a night longer', activity_id: 'h1', details: { check_out_date: '2026-12-06' } },
    { ...blank, kind: 'delete_activity', describe: 'Delete dinner', activity_id: 'd1' },
  ], { activities: [booked], trip, match });
  // money() writes in the machine's own locale: "¥54,000" in the US, "JP¥54,000" in Singapore.
  assert.equal(ops[0].describe, `Add Hotel Gracery Shinjuku, 3 nights, about ${money(54000, 'JPY')}`);
  assert.equal(ops[0].cost, 54000);
  assert.equal(ops[0].lat, 35.6951, 'pinned at the hotel');
  assert.equal(ops[0].details.check_in_time, '15:00');
  assert.equal(ops[1].notes, null, 'their notes are theirs');
  assert.equal(ops[1].cost, null, 'a stay already there keeps its price');
  assert.equal(ops[1].details.check_out_date, '2026-12-06');
  assert.equal(ops[1].details.check_out_time, '11:00');
  assert.equal(ops[2].describe, 'Delete dinner');

  // Apply keeps the hotel's pin rather than looking it up again.
  let added = [];
  await applyChanges({
    expanded: expandAll([ops[0]], []), activities: [], trip, api: { addActivities: async (rows) => { added = rows; } },
  });
  assert.equal(added[0].lat, 35.6951);
  assert.equal(added[0].details.check_in_time, '15:00');
});

test('moving a stay to another hotel prices it there and drops the last hotel\'s facts', async () => {
  // "move the Tokyo hotel to the Park Hyatt Tokyo", on a planned trip, 29 November 2026.
  const trip = { start_date: '2026-12-27', end_date: '2026-12-31', currency: 'JPY' };
  const gracery = {
    id: 'h1', day: '2026-12-27', title: 'Hotel Gracery Shinjuku', category: 'lodging', cost: 74904, booking_ref: '',
    location: '1 Chome-19-1 Kabukicho, Shinjuku City, Tokyo 160-8466, Japan',
    details: { check_in_date: '2026-12-27', check_out_date: '2026-12-29', check_in_time: '14:00', check_out_time: '11:00' },
    notes: 'About ¥37,452 a night, ¥74,904 for 2 nights for one guest, cheapest on Priceline, when the trip was planned. '
      + 'Rated 4.3 from 6,510 reviews. Not booked: check the rate before you book.\nA practical Shinjuku base.',
  };
  const hyatt = (entries, opts) => findRealStays(entries, {
    ...opts,
    search: async () => readHotels({
      properties: [hotel('Park Hyatt Tokyo', {
        check_in_time: '3:00 PM', check_out_time: '12:00 PM', address: '3-7-1-2 Nishishinjuku, Shinjuku City, Tokyo',
        rate_per_night: { extracted_lowest: 135000 }, total_rate: { extracted_lowest: 270000 }, prices: [],
      })],
    }),
  });
  const [moved, renamed, echoed, theirs] = await findRealStaysForEdits([
    { ...blank, kind: 'update_activity', describe: 'Change Hotel Gracery Shinjuku to Park Hyatt Tokyo', activity_id: 'h1', title: 'Park Hyatt Tokyo', category: 'lodging' },
    { ...blank, kind: 'update_activity', describe: 'Rename', activity_id: 'h1', title: 'Gracery Shinjuku' },
    // What the live editor sent: the stay's own times copied into the edit.
    { ...blank, kind: 'update_activity', activity_id: 'h1', title: 'Park Hyatt Tokyo', category: 'lodging', details: { ...gracery.details } },
    { ...blank, kind: 'update_activity', activity_id: 'h1', title: 'Park Hyatt Tokyo', category: 'lodging', details: { check_in_time: '18:00' } },
  ], { activities: [gracery], trip, match: hyatt });
  assert.equal(echoed.details.check_in_time, '15:00', 'the Gracery\'s 14:00, repeated by the model, is not theirs');
  assert.equal(theirs.details.check_in_time, '18:00', 'an arrival time they gave is kept');
  assert.equal(theirs.details.check_out_time, '12:00');
  assert.equal(moved.describe, `Change Hotel Gracery Shinjuku to Park Hyatt Tokyo, 2 nights, about ${money(270000, 'JPY')}`,
    'the rate is shown before Apply');
  assert.equal(moved.cost, 270000);
  assert.deepEqual([moved.details.check_in_time, moved.details.check_out_time], ['15:00', '12:00'], 'its own clock, not the Gracery\'s');
  assert.match(moved.notes, /^About ¥135,000 a night, ¥270,000 for 2 nights/);
  assert.match(moved.notes, /\nA practical Shinjuku base\.$/, 'the rest of the notes stay');
  assert.doesNotMatch(moved.notes, /37,452|6,510/, 'none of the last hotel\'s facts');
  assert.equal(renamed.cost, null, 'the same hotel by a shorter name is not another hotel');
});

test('the shared editor checks flights and hotels at the same time', async () => {
  const order = [];
  const out = await proposeEdits({
    instruction: 'Add the Gracery for 3 nights and a flight to Sapporo on the 6th',
    trip: { name: 'Japan', start_date: '2026-12-01', end_date: '2026-12-08', currency: 'JPY' },
    ask: async () => ({
      understood: true,
      question: null,
      summary: 'Add a hotel and a flight',
      ops: [
        { kind: 'add_activity', describe: 'Add a hotel', day: '2026-12-03', title: 'Hotel Gracery Shinjuku', category: 'lodging', location: 'Tokyo', details: { check_in_date: '2026-12-03', check_out_date: '2026-12-06' } },
        { kind: 'add_activity', describe: 'Add a flight', day: '2026-12-06', title: 'Flight to Sapporo', start_time: '10:30', category: 'transport', subtype: 'flight', details: { from: 'HND', to: 'CTS' } },
      ],
    }),
    matchStays: async (entries, opts) => { order.push('stays start'); const r = await match(entries, opts); order.push('stays end'); return r; },
    match: async (drafts) => {
      order.push('flights start');
      await new Promise((done) => { setTimeout(done, 10); });
      order.push('flights end');
      return { groups: drafts.map((d) => [{ ...d, start_time: '11:00', details: { ...d.details, code: 'JL513' }, lat: 35.55, lng: 139.78, location: 'Haneda' }]), found: drafts.map(() => true) };
    },
  });
  assert.deepEqual(order.slice(0, 2).sort(), ['flights start', 'stays start'], 'both asked before either answers');
  assert.equal(out.ops[0].cost, 54000);
  assert.equal(out.ops[1].details.code, 'JL513');
});

/* ------------------------------------------------------------- wiring --- */

test('every way of making entries checks hotels through the same service', () => {
  assert.match(read('app/api/stays/route.js'), /await findRealStays\(rows/);
  const checks = read('lib/entryChecks.js');
  assert.match(checks, /fetchRealStays\(stays\.map\(\(i\) => list\[i\]\), \{ currency \}\)/);
  assert.match(checks, /await Promise\.all\(\[\s*fetchRealFlights[\s\S]*fetchRealStays[\s\S]*fetchExactPlaces/);
  const page = read('app/plan/page.js');
  assert.match(page, /fetchRealStays\(stayRows\.map/);
  assert.match(page, /places\.uncertain\.filter\(\(u\) => !stayed\.has\(String\(u\.id\)\)\)/, 'no question about a hotel already found');
  assert.match(read('app/api/plan/route.js'), /suggest one hotel for each place they sleep/);
  assert.match(read('lib/flights.js'), /from '\.\/serpApi\.js'/, 'one SerpApi client');
  assert.match(read('lib/realFlights.js'), /spendSearches\(userId/, 'one search budget');
  assert.match(read('lib/realStays.js'), /spendSearches\(userId/);
});

/* ------------------------------------ the first live answer (29 November) --- */

// "Hotel Gracery Shinjuku, Tokyo", 20-23 December, JPY: SerpApi answered with
// the hotel's own page, trimmed (four of its eight sellers; no links, photos,
// reviews or token). The cheapest seller has no free cancellation.
const LIVE_PAGE = {
  type: 'hotel',
  name: 'Hotel Gracery Shinjuku',
  address: '1 Chome-19-1 Kabukicho, Shinjuku City, Tokyo 160-8466, Japan',
  gps_coordinates: { latitude: 35.695358299999995, longitude: 139.7020345 },
  check_in_time: '2:00 PM',
  check_out_time: '11:00 AM',
  rate_per_night: { lowest: 'JP¥27,564', extracted_lowest: 27564 },
  total_rate: { lowest: 'JP¥82,692', extracted_lowest: 82692 },
  prices: [
    {
      source: 'Hotel Gracery Shinjuku', official: true, num_guests: 1, rate_per_night: { extracted_lowest: 35900 },
      total_rate: { extracted_lowest: 107700 }, free_cancellation: true, free_cancellation_until_date: 'Dec 18',
    },
    { source: 'Catchit.com', num_guests: 2, rate_per_night: { extracted_lowest: 27564 }, total_rate: { extracted_lowest: 82692 } },
    {
      source: 'Booking.com', num_guests: 2, rate_per_night: { extracted_lowest: 35600 }, total_rate: { extracted_lowest: 106800 },
      free_cancellation: true, free_cancellation_until_date: 'Dec 18', free_cancellation_until_time: '11:59 PM',
    },
    {
      source: 'Wego.com', num_guests: 2, rate_per_night: { extracted_lowest: 30967 }, total_rate: { extracted_lowest: 92901 },
      free_cancellation: true, free_cancellation_until_date: 'Dec 10', free_cancellation_until_time: '5:58 PM',
    },
  ],
  hotel_class: '4-star hotel',
  extracted_hotel_class: 4,
  overall_rating: 4.3,
  reviews: 6510,
};

test('a real hotel page: its clock, its rate, and free cancellation from the seller that has it', () => {
  const [found] = readHotels(LIVE_PAGE);
  assert.deepEqual([found.check_in_time, found.check_out_time, found.nightly, found.total, found.cheapest_at],
    ['14:00', '11:00', 27564, 82692, 'Catchit.com']);
  assert.deepEqual([found.free_cancel_until, found.free_cancel_at, found.free_cancel_nightly], ['Dec 10', 'Wego.com', 30967],
    'the cheapest rate that can be cancelled, not the first seller listed');
  const real = stayWithHotel(stay({ details: { check_in_date: '2026-12-20', check_out_date: '2026-12-23' } }),
    found, { currency: 'JPY', nights: 3 });
  assert.equal(real.location, LIVE_PAGE.address);
  assert.match(real.notes, /cheapest on Catchit\.com, when the trip was planned\. Free cancellation until Dec 10 on Wego\.com, about ¥30,967 a night\./,
    'the cheapest rate is not said to be free to cancel');
  const listed = readHotels({ properties: [{ ...LIVE_PAGE, address: undefined, prices: undefined }] });
  assert.equal(pickHotel(listed, 'Hotel Gracery Shinjuku').address, '', 'a list gives no address or sellers, and the hotel is still found');
});

// Motel One Frankfurt-Römer for the night of 16 December, searched on 29
// November: the planner's note said "Free cancellation until Jun 15". Built
// from its real offers across two searches: Google gave some sellers "Jun 15,
// 2:00 AM" and one "Dec 16, 6:00 AM".
const MOTEL_ONE = {
  search_metadata: { created_at: '2026-11-29 06:21:40 UTC' },
  search_parameters: { check_in_date: '2026-12-16', check_out_date: '2026-12-17' },
  type: 'hotel',
  name: 'Hotel Motel One Frankfurt-Römer',
  gps_coordinates: { latitude: 50.110324000000006, longitude: 8.677999699999999 },
  rate_per_night: { extracted_lowest: 136 },
  total_rate: { extracted_lowest: 136 },
  prices: [
    { source: 'Hotels.com', rate_per_night: { extracted_lowest: 136 }, free_cancellation: true, free_cancellation_until_date: 'Jun 15', free_cancellation_until_time: '2:00 AM' },
    { source: 'Booking.com', rate_per_night: { extracted_lowest: 144 }, free_cancellation: true, free_cancellation_until_date: 'Dec 16', free_cancellation_until_time: '6:00 AM' },
  ],
};

test('a free-cancellation date that had passed when Google was asked is not believed', () => {
  assert.equal(cancelDateHolds('Jun 15', '2026-12-16', '2026-11-29'), false, '15 June 2026 was gone by 29 November');
  assert.equal(cancelDateHolds('Dec 16', '2026-12-16', '2026-11-29'), true, 'the day of check-in itself');
  assert.equal(cancelDateHolds('Dec 30', '2027-01-05', '2026-11-29'), true, 'December before a January stay');
  assert.equal(cancelDateHolds('Nov 2', '2026-12-16', '2026-11-29'), false);
  assert.equal(cancelDateHolds('Dec 18', '', ''), true, 'with nothing to measure by, as Google gives it');
  const [found] = readHotels(MOTEL_ONE);
  assert.deepEqual([found.cheapest_at, found.free_cancel_until, found.free_cancel_at], ['Hotels.com', 'Dec 16', 'Booking.com']);
  const real = stayWithHotel(stay({ details: { check_in_date: '2026-12-16', check_out_date: '2026-12-17' } }), found, { currency: 'EUR', nights: 1 });
  assert.match(real.notes, /Free cancellation until Dec 16 on Booking\.com, about €144 a night\./);
  assert.doesNotMatch(real.notes, /Jun 15/);
});
