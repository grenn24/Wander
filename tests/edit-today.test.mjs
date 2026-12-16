import test from 'node:test';
import assert from 'node:assert/strict';
import { editPrompt, todayFor } from '../lib/tripEdits.js';

const trip = { name: 'Tokyo', start_date: '2026-12-12', end_date: '2026-12-22', timezone: 'Asia/Tokyo' };
// 9:24pm in Tokyo on 16 Dec, still the 16th in UTC.
const now = new Date('2026-12-16T12:24:00Z');

test('the editor is told which trip day today and tomorrow are', () => {
  const prompt = editPrompt({ trip, activities: [], instruction: 'Add a visit to Lumine Est tomorrow', now });
  assert.match(prompt, /Today is 2026-12-16 \(Day 5\); tomorrow is 2026-12-17 \(Day 6\)/);
  assert.match(prompt, /never ask which day they mean/);
});

test('today follows the destination clock, then the asker, then the server', () => {
  // 11pm on the 16th in UTC is already the 17th in Tokyo.
  assert.equal(todayFor(trip, { now: new Date('2026-12-16T23:00:00Z') }), '2026-12-17');
  assert.equal(todayFor({ ...trip, timezone: null }, { today: '2026-12-15', now }), '2026-12-15');
  assert.equal(todayFor({}, { now }), '2026-12-16');
});

test('a tomorrow past the trip is named as outside it', () => {
  const prompt = editPrompt({ trip, activities: [], instruction: 'x', now: new Date('2026-12-22T03:00:00Z') });
  assert.match(prompt, /tomorrow is 2026-12-23 \(outside the trip's dates\)/);
});
