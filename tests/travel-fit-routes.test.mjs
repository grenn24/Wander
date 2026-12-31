import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proposeEdits, editActivities, editPrompt } from '../lib/tripEdits.js';
import { fitEntries } from '../lib/travelEntries.js';
import { offerActivities, isRealFlight } from '../lib/flights.js';
import { stopPoints, haversine } from '../lib/points.js';
import { TRAVEL_RULE } from '../lib/travelFit.js';

/*
 * The same morning as tests/travel-fit.test.mjs, through each way of making
 * an entry: a 9am checkout, an airport 50 minutes away, and a model that
 * writes a flight at 9:30.
 */
const HOTEL = { lat: 55.674, lng: 12.566 };
const CPH = { lat: 55.618, lng: 12.656 };
const OSL = { lat: 60.194, lng: 11.1 };
const DAY = '2030-05-06';
const trip = {
  name: 'North', destination: 'Copenhagen & Oslo', start_date: '2030-05-04', end_date: '2030-05-09', currency: 'EUR', timezone: 'Europe/Copenhagen',
};
const stay = {
  id: 'stay-1', day: '2030-05-04', title: 'Stay at Harbour Hotel', category: 'lodging', location: 'Harbour Hotel, Copenhagen', ...HOTEL,
  start_time: '15:00', end_time: null,
  details: { check_in_date: '2030-05-04', check_out_date: DAY, check_in_time: '15:00', check_out_time: '09:00' },
};
const opera = {
  id: 'opera-1', day: DAY, title: 'Opera House', category: 'sightseeing', location: 'Opera House, Oslo', start_time: '17:15', end_time: '18:15', lat: 59.907, lng: 10.753,
};
const trips = [stay, opera];

const INDEX = {
  CPH: { code: 'CPH', name: 'Copenhagen Airport', city: 'Copenhagen', country: 'DK', tz: 'Europe/Copenhagen', ...CPH },
  OSL: { code: 'OSL', name: 'Oslo Airport', city: 'Oslo', country: 'NO', tz: 'Europe/Oslo', ...OSL },
};
const tools = (over = {}) => ({
  minutes: async (a, b) => (haversine(a.lat, a.lng, HOTEL.lat, HOTEL.lng) < 1 && haversine(b.lat, b.lng, CPH.lat, CPH.lng) < 1
    ? 50 : Math.max(5, Math.round(haversine(a.lat, a.lng, b.lat, b.lng)))),
  abroad: () => true,
  pinned: (a) => {
    if (a.category !== 'transport' || a.subtype !== 'flight') return a;
    const from = INDEX[(a.details || {}).from];
    const to = INDEX[(a.details || {}).to];
    return {
      ...a,
      ...(from && !Number.isFinite(a.lat) ? { lat: from.lat, lng: from.lng } : {}),
      details: { ...a.details, ...(to ? { _arrive: { q: to.code, lat: to.lat, lng: to.lng } } : {}) },
    };
  },
  find: async () => [],
  ...over,
});

// A timetable with these departures; `match` as findRealFlights answers.
const realFlight = (time, code = 'SK1454') => {
  const [h, m] = time.split(':').map(Number);
  const lands = `${String(h + 1).padStart(2, '0')}:${String(m + 15).padStart(2, '0')}`;
  return offerActivities({
    legs: [{
      from: 'CPH', to: 'OSL', code, carrier: 'SAS', depart_day: DAY, depart_time: time, arrive_day: DAY, arrive_time: lands, minutes: 75,
    }],
    layovers: [], minutes: 75, price: 90, currency: 'EUR',
  }, { list: Object.values(INDEX), byCode: new Map(Object.entries(INDEX)) });
};
const timetable = (departures, asked = []) => async (drafts) => {
  asked.push(...drafts.map((d) => d._not_before || null));
  const picks = drafts.map((d) => departures.find((t) => t >= (d._not_before || '')));
  return {
    groups: drafts.map((d, i) => (picks[i] ? realFlight(picks[i]).map((l) => ({ ...l, title: d.title || l.title })) : [d])),
    found: picks.map(Boolean),
    missed: picks.map((p) => !p),
  };
};

const nulls = {
  activity_id: null, inside: null, booking_ref: null, named_place: false, cost: 90, cost_currency: null, notes: null,
  trip_name: null, destination: null, start_date: null, end_date: null, currency: null, timezone: null, budget: null,
  minutes: null, to_day: null, items: null,
};
const flightOp = (over = {}) => ({
  ...nulls, kind: 'add_activity', describe: 'Add flight to Oslo at 9:30am', day: DAY, title: 'Flight to Oslo',
  start_time: '09:30', end_time: '10:45', time_given: false, category: 'transport', subtype: 'flight',
  details: { from: 'CPH', to: 'OSL' }, location: 'Copenhagen Airport', ...over,
});
const editor = (ops, over = {}) => proposeEdits({
  instruction: 'add a flight to Oslo on day 3',
  trip,
  activities: editActivities(trips),
  points: stopPoints(trips),
  ask: async () => ({ understood: true, route: 'stops', question: null, summary: 'Add a flight to Oslo', ops }),
  match: timetable([]),
  matchStays: async (entries) => ({ entries, found: entries.map(() => false) }),
  matchJourneys: async (entries) => ({ entries, found: entries.map(() => false) }),
  tools: tools(),
  ...over,
});

test('the trip editor: a flight past the timetable is moved to one they can reach, and says so', async () => {
  const out = await editor([flightOp()]);
  assert.equal(out.ops.length, 1);
  assert.equal(out.ops[0].start_time, '11:50');
  assert.equal(out.ops[0].end_time, '13:05');
  assert.equal(out.ops[0].describe, 'Add flight to Oslo at 11:50am');
  assert.match(out.summary, /^Add a flight to Oslo\. Flight to Oslo moved to 11:50am: 50m from Harbour Hotel, plus 2h at the airport\.$/);
  // Nothing of the check's own is left for the page or the database.
  ['_flight', '_near', 'time_given', 'not_before'].forEach((k) => assert.equal(k in out.ops[0], false, k));
});

test('the trip editor: a real 9:30 is swapped for the first real one after they can be there', async () => {
  const asked = [];
  const out = await editor([flightOp()], { match: timetable(['09:30', '13:00', '18:00'], asked) });
  assert.deepEqual(asked, [null, '11:50']);
  assert.equal(out.ops[0].start_time, '13:00');
  assert.match(out.ops[0].describe, /1pm/);
  assert.equal(out.ops[0].details.code, 'SK1454');
  assert.equal(out.ops[0].kind, 'add_activity');
});

test('the trip editor: with no later flight, the one there is stays and the summary warns', async () => {
  const out = await editor([flightOp()], { match: timetable(['09:30']) });
  assert.equal(out.ops[0].start_time, '09:30');
  assert.match(out.summary, /too tight: 50m from Harbour Hotel, plus 2h at the airport\. No later flight found that day\./);
});

test('the trip editor: their own 9:30, a booked one and one from their calendar are kept, with the warning', async () => {
  const kept = async (op, over) => {
    const out = await editor([flightOp(op)], over);
    assert.equal(out.ops[0].start_time, '09:30');
    assert.match(out.summary, /at 9:30am is too tight/);
  };
  await kept({}, { instruction: 'add my 9.30am flight to Oslo' });
  await kept({ booking_ref: 'ABC123' });
  await kept({ time_given: true });
  await kept({}, { calendar: { status: 'ready', booked: [{ title: 'Oslo flight', start: `${DAY}T09:30:00` }] } });
  await kept({}, { history: [{ role: 'Traveller', kind: 'message', content: 'my flight is at 9:30' }] });
});

test('the Assistant: a time it wrote itself is not theirs unless it says so', async () => {
  const asks = (instruction) => editor([flightOp({ time_given: true })], { instruction, said: 'find me a flight to Oslo' });
  assert.equal((await asks('Add Flight to Oslo on Day 3, 09:30-10:45')).ops[0].start_time, '11:50');
  assert.equal((await asks('Add their flight to Oslo, booked at 09:30')).ops[0].start_time, '09:30');
});

test('the trip editor: a flight already there, moved to a time nobody can make, is moved on too', async () => {
  const there = {
    id: 'fly-1', day: DAY, title: 'Flight to Oslo', category: 'transport', subtype: 'flight', start_time: '14:00', end_time: '15:15',
    location: 'Copenhagen Airport', ...CPH, details: { from: 'CPH', to: 'OSL', _arrive: { q: 'OSL', ...OSL } },
  };
  const out = await editor([flightOp({
    kind: 'update_activity', activity_id: 'fly-1', title: null, category: null, subtype: null, details: null, location: null, cost: null, day: null,
    describe: 'Move the flight to 09:30',
  })], {
    instruction: 'an earlier flight please', activities: editActivities([...trips, there]), points: stopPoints([...trips, there]),
  });
  assert.equal(out.ops[0].start_time, '11:50');
  assert.equal(out.ops[0].describe, 'Move the flight to 11:50');
});

test('the trip editor: a new place is found before the way to it is measured, and kept for Apply', async () => {
  const park = {
    ...nulls, kind: 'add_activity', describe: 'Add the castle at 9:15', day: DAY, title: 'Castle', start_time: '09:15', end_time: '10:15',
    time_given: false, category: 'sightseeing', subtype: null, details: null, location: 'Castle, Helsingor',
  };
  const at = { lat: 56.039, lng: 12.621 };
  const found = (confidence) => tools({
    find: async (items) => items.map((it) => ({
      id: it.id, found: true, confidence, ...at, label: '1 Castle Road', place_id: 'p1', photo_ref: 'f1',
    })),
  });
  const sure = await editor([park], { tools: found('high') });
  const way = Math.round(haversine(HOTEL.lat, HOTEL.lng, at.lat, at.lng));
  const leaves = Math.ceil((9 * 60 + way) / 5) * 5;
  assert.equal(sure.ops[0].start_time, `${String(Math.floor(leaves / 60)).padStart(2, '0')}:${String(leaves % 60).padStart(2, '0')}`);
  assert.deepEqual([sure.ops[0].place_id, sure.ops[0].location], ['p1', '1 Castle Road']);
  // Which branch is still a question for them: timed by it, not pinned to it.
  const unsure = await editor([park], { tools: found('medium') });
  assert.equal(unsure.ops[0].start_time, sure.ops[0].start_time);
  assert.equal(unsure.ops[0].lat, undefined);
  assert.equal(unsure.ops[0].location, 'Castle, Helsingor');
});

test('the trip editor: an edit that sets no time is passed through as it was', async () => {
  const op = {
    ...flightOp(), kind: 'update_activity', activity_id: 'opera-1', describe: 'Rename', title: 'Oslo Opera', start_time: null, end_time: null,
    category: null, subtype: null, details: null, location: null, cost: null, day: null,
  };
  const out = await editor([op]);
  assert.equal(out.summary, 'Add a flight to Oslo');
  assert.equal(out.ops[0].title, 'Oslo Opera');
  assert.equal(out.ops[0].start_time, null);
});

test('the trip editor: a check that breaks leaves the proposal as it was', async () => {
  const out = await editor([flightOp()], { tools: { get minutes() { throw new Error('down'); } } });
  assert.equal(out.ops[0].start_time, '09:30');
  assert.equal('_flight' in out.ops[0], false);
});

/* ------------------------------------------- the pages' entries --- */

const flightRow = (over = {}) => ({
  id: 'row-1', day: DAY, title: 'Flight to Oslo', start_time: '09:30', end_time: '10:45', category: 'transport', subtype: 'flight',
  details: { from: 'CPH', to: 'OSL' }, location: 'Copenhagen Airport', ...CPH, cost: 90, notes: '', ...over,
});

test('the add line, ideas and the planner: the flight is moved, and nothing else on the entry', async () => {
  const row = flightRow();
  const out = await fitEntries([[row]], { given: [false], existing: trips, tools: tools(), match: timetable([]) });
  assert.deepEqual(out.groups, [[{ ...row, start_time: '11:50', end_time: '13:05' }]]);
  assert.deepEqual(out.notes.map((n) => [n.index, n.kind]), [[0, 'moved']]);
});

test('a real flight among them is swapped for a later real one, under the same id', async () => {
  const real = { ...realFlight('09:30')[0], id: 'row-1' };
  assert.equal(isRealFlight(real), true);
  assert.equal(isRealFlight(flightRow()), false);
  const out = await fitEntries([[real]], {
    given: [false], existing: trips, tools: tools(), match: timetable(['09:30', '13:00']),
  });
  assert.equal(out.groups[0][0].start_time, '13:00');
  assert.equal(out.groups[0][0].id, 'row-1');
  assert.equal(isRealFlight(out.groups[0][0]), true);
});

test('a whole plan: the hotel, the flight and the evening are all new, and still held to the way', async () => {
  const dinner = {
    id: 'd', day: DAY, title: 'Dinner by the fjord', start_time: '12:00', end_time: '13:30', category: 'food', lat: 59.907, lng: 10.753,
  };
  const out = await fitEntries([[stay], [flightRow()], [dinner]], { given: [false, false, false], tools: tools(), match: timetable([]) });
  assert.equal(out.groups[1][0].start_time, '11:50');
  // Lands 13:05, 45 minutes to leave the airport, then the way in.
  assert.ok(out.groups[2][0].start_time >= '14:10', out.groups[2][0].start_time);
  assert.deepEqual(out.groups[0][0], stay);
});

test('the pages run it last, with the trip around the entry, and never save its own marks', async () => {
  const { checkNewEntries } = await import('../lib/entryChecks.js');
  const was = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push([url, body]);
    if (url === '/api/flights') return { ok: true, json: async () => ({ groups: body.rows.map((r) => [{ ...r, ...CPH }]) }) };
    if (url === '/api/travel') {
      return { ok: true, json: async () => fitEntries(body.groups, { ...body, tools: tools(), match: timetable([]) }) };
    }
    return { ok: false };
  };
  try {
    const draft = { ...flightRow({ id: undefined, lat: undefined, lng: undefined }), time_given: false };
    const told = [];
    const [saved] = await checkNewEntries([draft], { said: 'flight to Oslo', existing: trips, tell: (n) => told.push(...n) });
    assert.equal(saved.start_time, '11:50');
    assert.equal('time_given' in saved, false);
    assert.equal(calls.at(-1)[0], '/api/travel');
    assert.equal(told.length, 1);
    const [theirs] = await checkNewEntries([draft], { said: 'flight to Oslo at 9:30', existing: trips, tell: (n) => told.push(...n) });
    assert.equal(theirs.start_time, '09:30');
    assert.equal(told[1].kind, 'tight');
    // Alone in the trip there is nowhere to come from, so nothing is asked.
    calls.length = 0;
    await checkNewEntries([draft], {});
    assert.equal(calls.some(([url]) => url === '/api/travel'), false);
  } finally { globalThis.fetch = was; }
});

/* ------------------------------------------------- every prompt --- */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('every prompt that sets a time carries the rule, and every page runs the check', () => {
  ['lib/tripEdits.js', 'app/api/plan/route.js', 'app/api/parse/route.js', 'app/api/suggest/route.js', 'app/api/trips/ask/route.js']
    .forEach((path) => assert.match(read(path), /\$\{TRAVEL_RULE/, path));
  ['components/QuickAdd.jsx', 'components/AiSuggest.jsx'].forEach((path) => assert.match(read(path), /existing: activities, tell:/, path));
  assert.match(read('app/plan/page.js'), /await fetchTravelFit\(groups\.map/);
  assert.match(read('components/Command.jsx'), /points: stopPoints\(activities\)/);
  assert.match(read('app/api/trips/ask/route.js'), /points: stopPoints\(activities\)/);
  assert.match(read('app/api/command/route.js'), /points: body\.points/);
  assert.ok(TRAVEL_RULE.length < 2500, 'short enough for every prompt');
});

test('where the stops are is never put in front of the model', () => {
  const prompt = editPrompt({ trip, activities: editActivities(trips), instruction: 'x' });
  assert.doesNotMatch(prompt, /55\.674|12\.566/);
});

/* ---------------------------------------- a checkout only the listing gave --- */

test('a checkout filled in from the hotel\'s listing holds nobody back; one they gave does', async () => {
  const { withoutListedCheckout } = await import('../lib/lodging.js');
  const asked = { ...stay, details: { ...stay.details, check_out_time: '' } };
  const listed = { ...stay, details: { ...stay.details, check_out_time: '12:00' } };
  assert.equal(withoutListedCheckout(listed, asked).details.check_out_time, '');
  assert.equal(withoutListedCheckout(listed, stay).details.check_out_time, '12:00');
  assert.equal(withoutListedCheckout(listed, null).details.check_out_time, '12:00');
  assert.equal(withoutListedCheckout(opera, opera), opera);
});

test('the planner\'s flight home at 1:30 is not called tight for a noon checkout nobody chose', async () => {
  const { fetchTravelFit } = await import('../lib/entryChecks.js');
  const asked = { ...stay, details: { ...stay.details, check_out_time: '' } };
  const listed = { ...stay, details: { ...stay.details, check_out_time: '12:00' } };
  const home = {
    id: 'home', day: DAY, title: 'Flight to Oslo', category: 'transport', subtype: 'flight', start_time: '13:30', end_time: '14:45',
    ...CPH, details: { from: 'CPH', to: 'OSL' },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/travel');
    const body = JSON.parse(init.body);
    return Response.json(await fitEntries(body.groups, { ...body, tools: tools() }));
  };
  try {
    const ask = (written) => fetchTravelFit([[listed], [home]], { given: [false, true], written });
    const out = await ask([asked, home]);
    assert.deepEqual(out.notes, []);
    // What is saved still has the hotel's own hour on it.
    assert.equal(out.groups[0][0].details.check_out_time, '12:00');
    assert.match((await ask([stay, home])).notes[0].text, /is too tight: 50m from Harbour Hotel/);
  } finally { globalThis.fetch = real; }
});

test('the trip editor: a new hotel\'s listed checkout holds nobody back; one already in the trip still does', async () => {
  const hotel = {
    ...nulls, kind: 'add_activity', describe: 'Add the hotel', day: '2030-05-04', title: 'Harbour Hotel', start_time: null, end_time: null,
    time_given: false, category: 'lodging', subtype: null, location: 'Harbour Hotel, Copenhagen',
    details: { check_in_date: '2030-05-04', check_out_date: DAY },
  };
  const lists = async (entries) => ({
    entries: entries.map((e) => (e.category === 'lodging'
      ? { ...e, ...HOTEL, details: { ...e.details, check_in_time: '15:00', check_out_time: '12:00' } } : e)),
    found: entries.map(() => true),
  });
  const fly = flightOp({ start_time: '13:30', end_time: '14:45' });
  const out = await editor([hotel, fly], {
    activities: editActivities([opera]), points: stopPoints([opera]), matchStays: lists,
  });
  assert.equal(out.ops.find((o) => o.title === 'Flight to Oslo').start_time, '13:30');
  assert.equal(out.ops.find((o) => o.title === 'Harbour Hotel').details.check_out_time, '12:00');

  // The one in the trip says 9am; giving it a new note does not blank that.
  const renamed = {
    ...nulls, kind: 'update_activity', activity_id: 'stay-1', describe: 'Rename the hotel', day: null, title: 'Harbour Hotel', start_time: null,
    end_time: null, time_given: false, category: 'lodging', subtype: null, location: null, details: { room: 'Twin' },
  };
  const both = await editor([renamed, flightOp()]);
  assert.equal(both.ops.find((o) => o.title === 'Flight to Oslo').start_time, '11:50');
});
