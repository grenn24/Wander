import test from 'node:test';
import assert from 'node:assert/strict';
import { outlookFor, parsePlaceKey, placeKey, readOutlook, weatherPlan } from '../lib/weather.js';

const answer = (lat, temp) => ({
  latitude: lat,
  current: { temperature_2m: temp, weather_code: 2, is_day: 0 },
  daily: {
    time: ['2026-12-07', '2026-12-08', '2026-12-09'],
    weather_code: [63, 0, null],
    temperature_2m_max: [12.5, 17.2, null],
    temperature_2m_min: [11.2, 10.6, null],
    precipitation_probability_max: [100, 4, null],
  },
});

test('placeKey rounds to two decimals and reads back', () => {
  assert.equal(placeKey({ lat: 35.6812, lng: 139.7671 }), '35.68,139.77');
  assert.equal(placeKey({ lat: -0.001, lng: 0 }), '0.00,0.00');
  assert.equal(placeKey({ lat: NaN, lng: 1 }), null);
  assert.deepEqual(parsePlaceKey('35.68,139.77'), { lat: 35.68, lng: 139.77 });
  assert.equal(parsePlaceKey('91.00,0.00'), null);
  assert.equal(parsePlaceKey('35.6,139.7'), null);
  assert.equal(parsePlaceKey('35.68,139.77&x=1'), null);
});

test('weatherPlan asks about each day within the forecast, at its first stop', () => {
  const entries = [
    { day: '2026-12-06', start_time: '09:00', lat: 1.35, lng: 103.99 }, // before today
    { day: '2026-12-07', start_time: '15:00', lat: '35.0116', lng: '135.7681' }, // strings
    { day: '2026-12-07', start_time: '09:00', lat: 35.6812, lng: 139.7671 },
    { day: '2026-12-08', start_time: null, lat: null, lng: null }, // no place: the night before's
  ];
  const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-22', '2026-12-23'];
  const { byDay, keys } = weatherPlan(entries, days, '2026-12-07');
  assert.deepEqual(byDay, {
    '2026-12-07': '35.68,139.77',
    '2026-12-08': '35.01,135.77',
    '2026-12-22': '35.01,135.77', // the sixteenth day, today included
  });
  assert.deepEqual(keys, ['35.01,135.77', '35.68,139.77']);
  assert.deepEqual(weatherPlan(entries, days, '').keys, []);
});

test('readOutlook keeps each day with weather and the weather now', () => {
  const out = readOutlook(answer(35.68, 12.5));
  assert.deepEqual(Object.keys(out.days), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(out.days['2026-12-07'], { summary: 'Rain', high: 13, low: 11, rain: 100, code: 63 });
  assert.equal(out.days['2026-12-08'].summary, 'Clear');
  assert.deepEqual(out.now, { temp: 13, code: 2, summary: 'Partly cloudy', night: true });
  assert.deepEqual(readOutlook(null), { days: {}, now: null });
});

test('outlookFor asks once for several places, keeps answers, survives failure', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => [answer(35.0, 14.3), answer(35.7, 12.5)] };
  };
  const now = Date.parse('2026-12-07T01:00:00Z');
  const got = await outlookFor(['10.01,20.01', '10.02,20.02', 'bad'], { fetchImpl, now });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /latitude=10\.01%2C10\.02/);
  assert.match(calls[0], /forecast_days=16/);
  assert.deepEqual(Object.keys(got), ['10.01,20.01', '10.02,20.02']);
  assert.equal(got['10.01,20.01'].now.temp, 14);

  // Held: no second request within fifteen minutes.
  await outlookFor(['10.01,20.01'], { fetchImpl, now: now + 60000 });
  assert.equal(calls.length, 1);

  const broken = await outlookFor(['10.03,20.03'], {
    fetchImpl: async () => { throw new Error('offline'); }, now,
  });
  assert.deepEqual(broken, { '10.03,20.03': null });
});
