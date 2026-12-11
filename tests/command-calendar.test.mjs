import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  calendarRange, overlapsTrip, readCommandCalendar, calendarContext, explicitlyNeedsCalendar, editCalendar, ownTurns,
  eventWindow, onTripDays,
} from '../lib/commandCalendar.js';

const trip = { start_date: '2026-11-26', end_date: '2026-12-03' };
const hotel = { id: 'event-id', iCalUID: 'booking-id', summary: 'Hotel confirmation',
  description: '<p>Shenzhen Bay Hotel. Booking ABC123. Check in 15:00, check out 11:00.</p>',
  location: 'Full hotel address', start: { date: '2026-11-25' }, end: { date: '2026-12-04' } };
const primary = { id: 'primary', primary: true, summary: 'Personal' };

test('lookup waits, follows pagination and finds a booking beyond the first forty entries on another selected calendar', async () => {
  const requests = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let settled = false;
  const promise = readCommandCalendar(async (path) => {
    requests.push(path);
    if (path.startsWith('/users')) return { items: [primary, { id: 'travel@calendar', selected: true, summary: 'Travel' }, { id: 'hidden', selected: false }] };
    if (path.includes('/primary/')) return { items: Array.from({ length: 45 }, (_, i) => ({
      id: `meeting-${i}`, summary: `Meeting ${i}`, start: { date: '2026-11-26' }, end: { date: '2026-11-27' },
    })) };
    if (!path.includes('pageToken=')) return { items: [], nextPageToken: 'second-page' };
    await gate;
    return { items: [hotel] };
  }, trip).then((result) => { settled = true; return result; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  release();
  const result = await promise;
  assert.equal(result.length, 46);
  assert.ok(requests.some((p) => p.includes('travel%40calendar')));
  assert.ok(requests.some((p) => p.includes('pageToken=second-page')));
  assert.ok(!requests.some((p) => p.includes('/hidden/')));
  const booking = result.find((e) => e.title === hotel.summary);
  assert.equal(booking.end, '2026-12-04');
  assert.equal(booking.where, hotel.location);
  assert.match(booking.details, /Shenzhen Bay Hotel.*ABC123/);
  assert.equal(booking.calendar, 'Travel');
  assert.equal(booking.id, undefined);
  assert.match(calendarContext(result), /ABC123/);
});

test('same booking in multiple calendars is deduplicated; exported and cancelled events are excluded', async () => {
  const result = await readCommandCalendar(async (path) => path.startsWith('/users')
    ? { items: [primary, { id: 'secondary', selected: true }] }
    : { items: [hotel, { ...hotel, id: 'cancelled', status: 'cancelled' },
      { ...hotel, id: 'export', extendedProperties: { private: { wanderTrip: 'trip-id' } } }] }, trip);
  assert.equal(result.length, 1);
});

test('overlapping stays are included; exclusive checkout and timezone edges are respected', () => {
  const range = calendarRange(trip);
  assert.equal(overlapsTrip(hotel, range), true);
  assert.equal(overlapsTrip({ ...hotel, end: { date: '2026-11-26' } }, range), false);
  assert.equal(overlapsTrip({ ...hotel, start: { date: '2026-12-04' } }, range), false);
  const early = { start: { dateTime: '2026-11-26T00:30:00+14:00' }, end: { dateTime: '2026-11-26T01:00:00+14:00' } };
  assert.equal(overlapsTrip(early, range), true);
  assert.ok(Date.parse(range.timeMin) < Date.parse(early.start.dateTime));
});

test('invalid and excessive date ranges fail before any calendar request', async () => {
  for (const input of [{}, { start_date: '2026-02-30', end_date: '2026-03-03' },
    { start_date: '2026-12-03', end_date: '2026-11-26' }, { start_date: '2026-01-01', end_date: '2026-12-01' }]) {
    await assert.rejects(readCommandCalendar(() => assert.fail('must not fetch'), input), { code: 'calendar_range' });
  }
});

test('empty calendar, reconnect and partial failure remain distinct', async () => {
  const empty = await readCommandCalendar(async (path) => ({ items: path.startsWith('/users') ? [primary] : [] }), trip);
  assert.match(calendarContext(empty), /No entries overlap/);
  assert.match(calendarContext([], 'not connected or expired'), /could not be read/);
  assert.doesNotMatch(calendarContext([], 'unavailable'), /No entries overlap/);
  await assert.rejects(readCommandCalendar(async (path) => {
    if (path.startsWith('/users')) return { items: [primary, { id: 'second', selected: true }] };
    if (path.includes('/primary/')) return { items: [hotel] };
    throw Object.assign(new Error('Reconnect'), { code: 'reconnect' });
  }, trip), { code: 'reconnect' });
});

test('lookup budget errors never return a silently truncated calendar', async () => {
  await assert.rejects(readCommandCalendar(async (path) => path.startsWith('/users')
    ? { items: [primary] } : { items: [], nextPageToken: 'endless' }, trip), { code: 'calendar_limit' });
  await assert.rejects(readCommandCalendar(async (path) => path.startsWith('/users')
    ? { items: [primary] } : { items: Array.from({ length: 251 }, (_, i) => ({ ...hotel, id: `${i}`, iCalUID: `${i}` })) }, trip), { code: 'calendar_limit' });
});

test('calendar intent carries through follow-ups while ordinary edits remain possible', () => {
  assert.equal(explicitlyNeedsCalendar('Add my hotel stay, u can check my calendar'), true);
  assert.equal(explicitlyNeedsCalendar('Add my hotel', ['Use my calendar']), true);
  assert.equal(explicitlyNeedsCalendar('Move dinner to 7pm'), false);
});

test('the Assistant needs the calendar only when the traveller asked for it in their own words', async () => {
  const gone = () => Promise.reject(Object.assign(new Error('No Google Calendar is connected.'), { code: 'reconnect' }));
  // A date change, confirmed with "yup": the instruction the model writes may
  // name the calendar, but that is not checked.
  const shift = [
    { role: 'user', content: 'shift the start date forward to 17 jan' },
    { role: 'assistant', content: 'Arrive on 17 Jan and keep the calendar entry for onboarding? Shall I?' },
  ];
  const quiet = await editCalendar(gone, 'yup', ownTurns(shift));
  assert.equal(quiet.error, undefined);
  assert.equal(quiet.status, 'not connected or expired');
  // Asked for a turn ago, then confirmed: still needed, and says how to fix it.
  const booking = [
    { role: 'user', content: 'add my flight from my calendar' },
    { role: 'assistant', content: 'The 08:40 to SFO on 17 Jan?' },
  ];
  const needed = await editCalendar(gone, 'yup', ownTurns(booking));
  assert.equal(needed.error.code, 'reconnect');
  assert.deepEqual(ownTurns([...booking, { role: 'user', content: 'a' }, { role: 'user', content: 'b' }]), ['a', 'b']);
  const route = readFileSync(new URL('../app/api/trips/ask/route.js', import.meta.url), 'utf8');
  assert.match(route, /editCalendar\(\(\) => calendar, said, earlier\)/);
  assert.match(route, /earlier: ownTurns\(history\)/);
});

test('command authenticates and awaits calendar before AI, with no client diary or forty-event truncation', () => {
  const route = readFileSync(new URL('../app/api/command/route.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../components/Command.jsx', import.meta.url), 'utf8');
  assert.ok(route.indexOf("timing.measure('auth'") < route.indexOf("timing.measure('calendar'"));
  assert.ok(route.indexOf("timing.measure('calendar'") < route.indexOf("timing.measure('ai'"));
  assert.doesNotMatch(route, /body\.calendar/);
  assert.doesNotMatch(client, /useCommitments|Object\.values\(booked\)/);
  assert.match(client, /Authorization: `Bearer \$\{token\}`/);
  const editor = readFileSync(new URL('../lib/tripEdits.js', import.meta.url), 'utf8');
  assert.match(editor, /If one booking clearly matches, propose adding it without asking/);
});

test('the itinerary and planner calendar window reaches past UTC midnight at both ends of the trip', () => {
  const { timeMin, timeMax } = eventWindow('2026-12-06', '2026-12-12');
  // 8am on day one in Tokyo is 11pm the day before in UTC; 9pm on the last day in New York is the next day.
  assert.ok(timeMin <= '2026-12-05T23:00:00.000Z');
  assert.ok(timeMax >= '2026-12-13T02:00:00.000Z');
  const tokyoMorning = { start: '2026-12-06T08:00:00+09:00', end: '2026-12-06T09:00:00+09:00', allDay: false };
  const newYorkEvening = { start: '2026-12-12T21:00:00-05:00', end: '2026-12-12T23:00:00-05:00', allDay: false };
  assert.equal(onTripDays(tokyoMorning, '2026-12-06', '2026-12-12'), true);
  assert.equal(onTripDays(newYorkEvening, '2026-12-06', '2026-12-12'), true);
  // What the wider window brings in from either side is left out again.
  assert.equal(onTripDays({ start: '2026-12-05T22:00:00+09:00', end: '2026-12-05T23:00:00+09:00' }, '2026-12-06', '2026-12-12'), false);
  assert.equal(onTripDays({ start: '2026-12-13T08:00:00-05:00', end: '2026-12-13T09:00:00-05:00' }, '2026-12-06', '2026-12-12'), false);
  // All-day events end the day after their last day; one that only touches the start still counts.
  assert.equal(onTripDays({ start: '2026-12-05', end: '2026-12-06', allDay: true }, '2026-12-06', '2026-12-12'), false);
  assert.equal(onTripDays({ start: '2026-12-04', end: '2026-12-07', allDay: true }, '2026-12-06', '2026-12-12'), true);
  assert.equal(onTripDays({ start: '', end: '' }, '2026-12-06', '2026-12-12'), false);
});
