import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dayDetail, isDay, outlookFor, parsePlaceKey, placeKey, readDetail, readOutlook, splitRange, weatherPlan, windowFor,
} from '../lib/weather.js';

const answer = (lat, temp) => ({
  latitude: lat,
  current: { temperature_2m: temp, weather_code: 2, is_day: 0 },
  daily: {
    time: ['2026-12-07', '2026-12-08', '2026-12-09'],
    weather_code: [63, 0, null],
    temperature_2m_max: [12.5, 17.2, null],
    temperature_2m_min: [11.2, 10.6, null],
    precipitation_probability_max: [100, 4, null],
    precipitation_sum: [12.34, 0, null],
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

test('isDay takes real dates only', () => {
  assert.equal(isDay('2026-12-07'), true);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('2026-12-7'), false);
  assert.equal(isDay(null), false);
});

test('windowFor and splitRange keep every date inside a service window', () => {
  const today = '2026-12-07';
  assert.equal(windowFor('2026-12-22', today), 'forecast'); // the sixteenth day
  assert.equal(windowFor('2026-12-23', today), null);
  assert.equal(windowFor('2026-11-07', today), 'forecast'); // 30 days back
  assert.equal(windowFor('2026-11-06', today), 'archive');
  assert.equal(windowFor('1999-01-01', today), 'archive');

  assert.deepEqual(splitRange('2026-12-06', '2026-12-30', today),
    { forecast: ['2026-12-06', '2026-12-22'], archive: null });
  assert.deepEqual(splitRange('2026-10-30', '2026-11-10', today),
    { forecast: ['2026-11-07', '2026-11-10'], archive: ['2026-10-30', '2026-11-06'] });
  assert.deepEqual(splitRange('2025-05-01', '2025-05-04', today),
    { forecast: null, archive: ['2025-05-01', '2025-05-04'] });
  assert.deepEqual(splitRange('2027-01-01', '2027-01-04', today), { forecast: null, archive: null });
});

test('weatherPlan asks about each day up to the forecast, past days too, at its first stop', () => {
  const entries = [
    { day: '2026-12-06', start_time: '09:00', lat: 1.35, lng: 103.99, title: 'Changi' },
    { day: '2026-12-07', start_time: '15:00', lat: '35.0116', lng: '135.7681', title: 'Kiyomizu-dera' }, // strings
    { day: '2026-12-07', start_time: '09:00', lat: 35.6812, lng: 139.7671, title: 'Tokyo Station' },
    { day: '2026-12-08', start_time: null, lat: null, lng: null, title: 'Rest' }, // no place: the night before's
  ];
  const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-22', '2026-12-23'];
  const plan = weatherPlan(entries, days, '2026-12-07');
  assert.deepEqual(plan.byDay, {
    '2026-12-06': '1.35,103.99', // a day gone: what the weather was
    '2026-12-07': '35.68,139.77',
    '2026-12-08': '35.01,135.77',
    '2026-12-22': '35.01,135.77', // the sixteenth day, today included
  });
  assert.deepEqual(plan.names, {
    '2026-12-06': 'Changi', '2026-12-07': 'Tokyo Station', '2026-12-08': 'Kiyomizu-dera', '2026-12-22': 'Kiyomizu-dera',
  });
  assert.deepEqual(plan.keys, ['1.35,103.99', '35.01,135.77', '35.68,139.77']);
  assert.equal(plan.from, '2026-12-06');
  assert.equal(plan.to, '2026-12-22');
  assert.deepEqual(weatherPlan(entries, days, '').keys, []);
});

test('readOutlook keeps each day with weather and the weather now', () => {
  const out = readOutlook(answer(35.68, 12.5));
  assert.deepEqual(Object.keys(out.days), ['2026-12-07', '2026-12-08']);
  assert.deepEqual(out.days['2026-12-07'], { summary: 'Rain', high: 13, low: 11, rain: 100, mm: 12.3, code: 63 });
  assert.equal(out.days['2026-12-08'].summary, 'Clear');
  assert.deepEqual(out.now, { temp: 13, code: 2, summary: 'Partly cloudy', night: true });
  assert.deepEqual(readOutlook(null), { days: {}, now: null });
});

test('outlookFor asks each service once for its own dates, keeps answers, survives failure', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const archive = url.startsWith('https://archive-api.');
    const one = (lat) => ({
      ...answer(lat, 14.3),
      daily: archive
        ? { time: ['2026-09-04'], weather_code: [3], temperature_2m_max: [28], temperature_2m_min: [22], precipitation_sum: [0] }
        : answer(lat, 14.3).daily,
      current: archive ? undefined : answer(lat, 14.3).current,
    });
    return { ok: true, json: async () => [one(35.0), one(35.7)] };
  };
  const now = Date.parse('2026-12-07T01:00:00Z');
  const got = await outlookFor(['10.01,20.01', '10.02,20.02', 'bad'],
    { from: '2026-09-04', to: '2026-12-09', fetchImpl, now });
  assert.equal(calls.length, 2);
  const f = calls.find((u) => u.startsWith('https://api.open-meteo.com/'));
  const a = calls.find((u) => u.startsWith('https://archive-api.open-meteo.com/'));
  assert.match(f, /latitude=10\.01%2C10\.02/);
  assert.match(f, /start_date=2026-11-07&end_date=2026-12-09/);
  assert.match(f, /precipitation_probability_max/);
  assert.match(a, /start_date=2026-09-04&end_date=2026-11-06/);
  assert.doesNotMatch(a, /probability|uv_index|current/);
  assert.deepEqual(Object.keys(got), ['10.01,20.01', '10.02,20.02']);
  assert.equal(got['10.01,20.01'].now.temp, 14);
  assert.deepEqual(Object.keys(got['10.01,20.01'].days).sort(), ['2026-09-04', '2026-12-07', '2026-12-08']);

  // Held: no request again within fifteen minutes for the same days.
  await outlookFor(['10.01,20.01'], { from: '2026-09-04', to: '2026-12-09', fetchImpl, now: now + 60000 });
  assert.equal(calls.length, 2);

  const broken = await outlookFor(['10.03,20.03'], {
    fetchImpl: async () => { throw new Error('offline'); }, now,
  });
  assert.deepEqual(broken, { '10.03,20.03': null });
});

const detailAnswer = {
  current: {
    time: '2026-12-07T02:15', temperature_2m: 12.3, apparent_temperature: 11.9, relative_humidity_2m: 93,
    wind_speed_10m: 4.7, wind_direction_10m: 9, weather_code: 3, is_day: 0,
  },
  daily: {
    time: ['2026-12-07'], weather_code: [61], temperature_2m_max: [14.4], temperature_2m_min: [9.6],
    apparent_temperature_max: [12.2], apparent_temperature_min: [7.1], precipitation_sum: [4.26],
    precipitation_probability_max: [80], wind_speed_10m_max: [18.4], wind_direction_10m_dominant: [45],
    uv_index_max: [2.65], sunrise: ['2026-12-07T06:39'], sunset: ['2026-12-07T16:28'],
  },
  hourly: {
    time: ['2026-12-06T23:00', '2026-12-07T00:00', '2026-12-07T01:00'],
    temperature_2m: [11, 10.6, null], weather_code: [3, 61, 61],
    precipitation: [0, 0.4, 0.2], precipitation_probability: [10, 55, 60], is_day: [0, 0, 0],
  },
};

test('readDetail reads one day in full, its hours and the weather now', () => {
  const d = readDetail(detailAnswer, '2026-12-07');
  assert.equal(d.summary, 'Light rain');
  assert.deepEqual([d.high, d.low, d.feelsHigh, d.feelsLow], [14, 10, 12, 7]);
  assert.deepEqual([d.rain, d.mm, d.wind, d.windFrom, d.uv], [80, 4.3, 18, 45, 3]);
  assert.deepEqual([d.sunrise, d.sunset], ['06:39', '16:28']);
  assert.deepEqual(d.hours, [{ time: '00:00', temp: 11, code: 61, rain: 55, mm: 0.4, night: true }]);
  assert.deepEqual(d.now, {
    day: '2026-12-07', time: '02:15', temp: 12, feels: 12, humidity: 93, wind: 5, windFrom: 9, code: 3, summary: 'Overcast', night: true,
  });
  assert.equal(readDetail(detailAnswer, '2026-12-08'), null);
});

test('dayDetail asks the archive for an old day, without what it does not have', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, json: async () => ({ ...detailAnswer, current: undefined, daily: { ...detailAnswer.daily, time: ['2025-05-01'] } }) };
  };
  const now = Date.parse('2026-12-07T01:00:00Z');
  const d = await dayDetail('35.68,139.77', '2025-05-01', { fetchImpl, now });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/archive-api\.open-meteo\.com\/v1\/archive\?/);
  assert.doesNotMatch(calls[0], /probability|uv_index|current/);
  assert.equal(d.summary, 'Light rain');
  assert.equal(d.now, null);
  assert.equal(await dayDetail('35.68,139.77', '2027-06-01', { fetchImpl, now }), null); // beyond the forecast
  assert.equal(calls.length, 1);
});
