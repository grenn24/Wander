import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clockOf, clockTime, clockText, clockRule, currentClock, setClock,
} from '../lib/clock.js';
import { fmtTime, fmtMinute } from '../lib/util.js';
import { buildBriefing } from '../lib/notify/briefing.js';

test('the choice is read off the account, 12-hour unless it says 24', () => {
  assert.equal(clockOf(null), '12h');
  assert.equal(clockOf({ user_metadata: {} }), '12h');
  assert.equal(clockOf({ user_metadata: { clock: '24h' } }), '24h');
  assert.equal(clockOf({ user_metadata: { clock: 'nonsense' } }), '12h');
});

test('a kept time, either way', () => {
  assert.equal(clockTime('14:30', '24h'), '14:30');
  assert.equal(clockTime('09:05:00', '24h'), '09:05');
  assert.equal(clockTime('00:00', '24h'), '00:00');
  assert.equal(clockTime('14:30', '12h'), '2:30pm');
  assert.equal(clockTime('', '24h'), '');
  assert.equal(fmtTime('18:00', '24h'), '18:00');
  assert.equal(fmtMinute(1453, '24h'), '00:13');
});

test('the server never takes a page clock: one person is not the next', () => {
  setClock('24h');
  assert.equal(currentClock(), '12h');
  assert.equal(fmtTime('14:30'), '2:30pm');
});

test('times written into words are put the reader\'s way', () => {
  const both = (text, twelve, twentyFour) => {
    assert.equal(clockText(text, '12h'), twelve, `12h: ${text}`);
    assert.equal(clockText(text, '24h'), twentyFour, `24h: ${text}`);
  };
  both('Leave at 14:30, back by 16:05.', 'Leave at 2:30pm, back by 4:05pm.', 'Leave at 14:30, back by 16:05.');
  both('Open 09:00–17:00', 'Open 9am–5pm', 'Open 09:00–17:00');
  both('Arrive 2:30 PM, then 9 a.m. tomorrow', 'Arrive 2:30pm, then 9am tomorrow', 'Arrive 14:30, then 09:00 tomorrow');
  both('9–11am, 11–1pm, 7-9pm', '9am–11am, 11am–1pm, 7pm-9pm', '09:00–11:00, 11:00–13:00, 19:00-21:00');
  both('12am and 12pm', '12am and 12pm', '00:00 and 12:00');
  both('8:00 Tsukiji', '8am Tsukiji', '08:00 Tsukiji');
});

test('what only looks like a time is left alone', () => {
  for (const clock of ['12h', '24h']) {
    for (const text of [
      'UTC+09:00', 'GMT-05:00', '2026-12-05T14:30:00', '1:30 hours', '0:45 min', '1:23:45', 'ratio 16:9',
      'https://example.com/?t=10:30', 'Open 24 hours', '20–30 min away', 'I am here', '10 amenities', 'Sunrise',
    ]) assert.equal(clockText(text, clock), text, `${clock}: ${text}`);
  }
  assert.equal(clockText(undefined, '24h'), undefined);
});

test('the model is told the reader\'s way', () => {
  assert.match(clockRule('24h'), /14:30/);
  assert.match(clockRule('12h'), /2pm/);
});

test('the daily email is drawn on the reader\'s clock', () => {
  const trip = { name: 'Tokyo', start_date: '2026-12-10', end_date: '2026-12-12', notes: 'Meet at 18:30.' };
  const activities = [{ id: 1, day: '2026-12-10', title: 'Senso-ji', start_time: '14:30:00', end_time: '16:00:00', notes: 'Gates shut 5pm' }];
  const sections = ['notes', 'trip_notes'];
  const day24 = buildBriefing({ trip, activities, day: '2026-12-10', sections, clock: '24h' });
  assert.equal(day24.stops[0].time, '14:30');
  assert.equal(day24.stops[0].end, '16:00');
  assert.equal(day24.stops[0].notes, 'Gates shut 17:00');
  const day12 = buildBriefing({ trip, activities, day: '2026-12-10', sections, clock: '12h' });
  assert.equal(day12.stops[0].time, '2:30pm');
  assert.equal(day12.tripNotes, 'Meet at 6:30pm.');
});
