import test from 'node:test';
import assert from 'node:assert/strict';
import { droppedDays } from '../lib/tripDates.js';

const days = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'];

test('new dates name the planned days they would leave out, and only those', () => {
  const activities = [
    { id: 1, day: '2026-12-12', category: 'food' },
    { id: 2, day: '2026-12-12', category: 'sightseeing' },
    { id: 3, day: '2026-12-14', category: 'food' },
    // Already outside the trip: listed on its own by the itinerary, not news.
    { id: 4, day: '2026-12-01', category: 'food' },
  ];
  assert.deepEqual(droppedDays({ activities, days, start: '2026-12-13', end: '2026-12-15' }), ['2026-12-12']);
  assert.deepEqual(droppedDays({ activities, days, start: '2026-12-12', end: '2026-12-20' }), []);
  assert.deepEqual(droppedDays({ activities, days, start: '2026-12-15', end: '2026-12-15' }),
    ['2026-12-12', '2026-12-14']);
});

test('a stay counts on its check-in and checkout days', () => {
  const stay = {
    id: 9, day: '2026-12-12', category: 'lodging',
    details: { check_in_date: '2026-12-12', check_out_date: '2026-12-15' },
  };
  assert.deepEqual(droppedDays({ activities: [stay], days, start: '2026-12-12', end: '2026-12-14' }),
    ['2026-12-15']);
});

test('no answer until both dates are picked', () => {
  const activities = [{ id: 1, day: '2026-12-12', category: 'food' }];
  assert.deepEqual(droppedDays({ activities, days, start: '', end: '2026-12-13' }), []);
  assert.deepEqual(droppedDays({ activities, days, start: '2026-12-13', end: '' }), []);
});
