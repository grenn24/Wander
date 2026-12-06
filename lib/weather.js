/*
 * The weather on the itinerary's day headers: what it was on the days gone,
 * the forecast for the next sixteen, and for today the weather now; and one
 * day in full when its weather is opened. Open-Meteo, as for the daily
 * briefing (lib/notify/weather.js), asked from the server so it sees the
 * places and never who is asking.
 *
 * Two of its services: the forecast, asked for the last 30 days and the next
 * 16, and the archive for anything older (back to 1940). The forecast takes
 * dates 92 days back but has nothing for most of them (blank from about 70,
 * seen 2026-12-07), while the archive is whole up to yesterday; 30 leaves room
 * both ways. A date outside a service's window fails the whole request, so
 * every date sent is clamped to it first (windowFor). Both windows are by UTC
 * date, which is how Open-Meteo checks.
 *
 * A day's place is the briefing's: its first stop with a place, else where the
 * night before ended. Places are rounded to two decimals (about a kilometre,
 * finer than the forecast's own grid), so a city's days share one answer.
 */
import { readForecast, weatherPoint, weatherWords } from './notify/weather.js';

/** How far ahead Open-Meteo forecasts, today included. */
export const FORECAST_DAYS = 16;
/** How far back the forecast service is asked; older days are the archive's. */
export const PAST_DAYS = 30;
/** The most places one page asks about at once. */
export const MAX_PLACES = 20;

const KEY = /^(-?\d{1,2}\.\d{2}),(-?\d{1,3}\.\d{2})$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** "35.68,139.76" for a place, or null. */
export function placeKey(point) {
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) return null;
  // toFixed keeps a "-0.00" for a tiny negative; the same place either way.
  const fix = (n) => n.toFixed(2).replace(/^-(0\.00)$/, '$1');
  return `${fix(point.lat)},${fix(point.lng)}`;
}

/** A key back into { lat, lng }, or null for anything that is not one. */
export function parsePlaceKey(key) {
  const m = KEY.exec(String(key || ''));
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** A real calendar date in YYYY-MM-DD, nothing else. */
export function isDay(s) {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function addDay(iso, n) {
  const t = Date.parse(`${iso}T00:00:00Z`) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Today's date in UTC, the calendar Open-Meteo checks dates against. */
export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Which service has a day: 'forecast' (from 30 days back to 15 ahead),
 * 'archive' (anything older) or null (too far ahead for either).
 */
export function windowFor(day, today) {
  if (!isDay(day) || !isDay(today)) return null;
  if (day > addDay(today, FORECAST_DAYS - 1)) return null;
  return day >= addDay(today, -PAST_DAYS) ? 'forecast' : 'archive';
}

/**
 * The part of from..to each service is asked for: { forecast: [a, b] | null,
 * archive: [a, b] | null }, each inside that service's window.
 */
export function splitRange(from, to, today) {
  const out = { forecast: null, archive: null };
  if (!isDay(from) || !isDay(to) || from > to || !isDay(today)) return out;
  const first = addDay(today, -PAST_DAYS);
  const last = addDay(today, FORECAST_DAYS - 1);
  const fa = from > first ? from : first;
  const fb = to < last ? to : last;
  if (fa <= fb) out.forecast = [fa, fb];
  const ab = to < addDay(first, -1) ? to : addDay(first, -1);
  if (from <= ab) out.archive = [from, ab];
  return out;
}

/** Where a stop is, as the weather's place is named: a stop's own name. */
function placeName(a) {
  return String((a && (a.title || a.location)) || '').trim();
}

/**
 * Which place each day is asked about: { byDay: { '2026-12-08': '35.68,139.76' },
 * names: { day: 'Fushimi Inari' }, keys: [...], from, to }. Days past are
 * asked about too (what the weather was); days beyond the forecast are not.
 * `today` is the trip's own date.
 */
export function weatherPlan(entries, days, today) {
  const byDay = {};
  const names = {};
  if (!today) return { byDay, names, keys: [], from: null, to: null };
  const last = addDay(today, FORECAST_DAYS - 1);
  // Coordinates as numbers: a row edited in this tab may still hold strings.
  const placed = (entries || []).map((a) => ({
    day: a.day,
    start_time: a.start_time,
    lat: a.lat == null || a.lat === '' ? NaN : Number(a.lat),
    lng: a.lng == null || a.lng === '' ? NaN : Number(a.lng),
    name: placeName(a),
  }));
  (days || []).forEach((d) => {
    if (!isDay(d) || d > last) return;
    const point = weatherPoint(placed, d);
    const key = placeKey(point);
    if (!key) return;
    byDay[d] = key;
    const at = placed.find((a) => a.lat === point.lat && a.lng === point.lng && a.day <= d);
    if (at && at.name) names[d] = at.name;
  });
  const keys = [...new Set(Object.values(byDay))].sort().slice(0, MAX_PLACES);
  const kept = new Set(keys);
  Object.keys(byDay).forEach((d) => {
    if (!kept.has(byDay[d])) { delete byDay[d]; delete names[d]; }
  });
  const dates = Object.keys(byDay).sort();
  return { byDay, names, keys, from: dates[0] || null, to: dates[dates.length - 1] || null };
}

const round1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

/**
 * One place's answer: { days: { date: { summary, high, low, rain, mm, code } },
 * now: { temp, summary, code, night } | null }. `rain` is the chance, which
 * only the forecast has; `mm` how much fell or will.
 */
export function readOutlook(json) {
  const d = json && json.daily;
  const days = {};
  if (d && Array.isArray(d.time)) {
    d.time.forEach((day, i) => {
      const f = readForecast(json, day);
      if (!f) return;
      const code = Array.isArray(d.weather_code) && Number.isFinite(d.weather_code[i]) ? d.weather_code[i] : null;
      const mm = Array.isArray(d.precipitation_sum) ? round1(d.precipitation_sum[i]) : null;
      days[day] = { ...f, mm, code };
    });
  }
  const c = json && json.current;
  const now = c && Number.isFinite(c.temperature_2m) ? {
    temp: Math.round(c.temperature_2m),
    code: Number.isFinite(c.weather_code) ? c.weather_code : null,
    summary: weatherWords(c.weather_code),
    night: c.is_day === 0,
  } : null;
  return { days, now };
}

/** One day in full, out of a day's answer from either service, or null. */
export function readDetail(json, day) {
  const d = json && json.daily;
  const i = d && Array.isArray(d.time) ? d.time.indexOf(day) : -1;
  if (i < 0) return null;
  const at = (name) => (Array.isArray(d[name]) && Number.isFinite(d[name][i]) ? d[name][i] : null);
  const whole = (name) => { const v = at(name); return v == null ? null : Math.round(v); };
  const clock = (name) => {
    const s = Array.isArray(d[name]) ? d[name][i] : null;
    return typeof s === 'string' && /T\d{2}:\d{2}/.test(s) ? s.slice(11, 16) : null;
  };
  const code = at('weather_code');
  const out = {
    code,
    summary: weatherWords(code),
    high: whole('temperature_2m_max'),
    low: whole('temperature_2m_min'),
    feelsHigh: whole('apparent_temperature_max'),
    feelsLow: whole('apparent_temperature_min'),
    rain: whole('precipitation_probability_max'),
    mm: round1(at('precipitation_sum')),
    wind: whole('wind_speed_10m_max'),
    windFrom: at('wind_direction_10m_dominant'),
    uv: whole('uv_index_max'),
    sunrise: clock('sunrise'),
    sunset: clock('sunset'),
    hours: [],
    now: null,
  };
  if (out.high == null && !out.summary) return null;
  const h = json.hourly;
  if (h && Array.isArray(h.time)) {
    const num = (name, j) => (Array.isArray(h[name]) && Number.isFinite(h[name][j]) ? h[name][j] : null);
    h.time.forEach((t, j) => {
      if (typeof t !== 'string' || !t.startsWith(day)) return;
      const temp = num('temperature_2m', j);
      if (temp == null) return;
      const rain = num('precipitation_probability', j);
      out.hours.push({
        time: t.slice(11, 16),
        temp: Math.round(temp),
        code: num('weather_code', j),
        rain: rain == null ? null : Math.round(rain),
        mm: round1(num('precipitation', j)),
        night: Array.isArray(h.is_day) && h.is_day[j] === 0,
      });
    });
  }
  const c = json.current;
  if (c && Number.isFinite(c.temperature_2m)) {
    const fin = (v) => (Number.isFinite(v) ? v : null);
    out.now = {
      day: typeof c.time === 'string' ? c.time.slice(0, 10) : null,
      time: typeof c.time === 'string' ? c.time.slice(11, 16) : null,
      temp: Math.round(c.temperature_2m),
      feels: fin(c.apparent_temperature) == null ? null : Math.round(c.apparent_temperature),
      humidity: fin(c.relative_humidity_2m),
      wind: fin(c.wind_speed_10m) == null ? null : Math.round(c.wind_speed_10m),
      windFrom: fin(c.wind_direction_10m),
      code: fin(c.weather_code),
      summary: weatherWords(c.weather_code),
      night: c.is_day === 0,
    };
  }
  return out;
}

const HOSTS = {
  forecast: 'https://api.open-meteo.com/v1/forecast',
  archive: 'https://archive-api.open-meteo.com/v1/archive',
};
// The archive has no chance of rain and no UV; asking it for either fails the call.
const DAILY = {
  forecast: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum',
  archive: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum',
};
const DETAIL_DAILY = {
  forecast: 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,'
    + 'precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_direction_10m_dominant,uv_index_max,sunrise,sunset',
  archive: 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,'
    + 'precipitation_sum,wind_speed_10m_max,wind_direction_10m_dominant,sunrise,sunset',
};
const DETAIL_HOURLY = {
  forecast: 'temperature_2m,weather_code,precipitation,precipitation_probability,is_day',
  archive: 'temperature_2m,weather_code,precipitation,is_day',
};

/**
 * One request for several places: their answers in the order asked, or null
 * on any failure. Open-Meteo's reason is logged, since a refused request
 * otherwise looks exactly like a day with no weather.
 */
async function ask(service, points, params, fetchImpl) {
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lng.toFixed(2)).join(','),
    timezone: 'auto',
    ...params,
  });
  try {
    const res = await fetchImpl(`${HOSTS[service]}?${q}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      let reason = '';
      try { reason = (await res.json()).reason || ''; } catch { /* not JSON */ }
      console.warn(`[weather] ${service} ${res.status} ${reason}`);
      return null;
    }
    const body = await res.json();
    // One place comes back as an object, several as a list in the order asked.
    return Array.isArray(body) ? body : [body];
  } catch (e) {
    console.warn(`[weather] ${service} ${e && e.name}`);
    return null;
  }
}

const FRESH = 15 * 60 * 1000; // Open-Meteo updates the weather now every fifteen minutes.
const SETTLED = 24 * 3600 * 1000; // the archive's days do not change
const cache = new Map(); // "place|service|from|to" -> { at, ttl, value }

function heldValue(k, now) {
  const h = cache.get(k);
  return h && now - h.at < h.ttl ? h : null;
}
function hold(k, value, ttl, now) {
  cache.set(k, { at: now, ttl, value });
  while (cache.size > 800) cache.delete(cache.keys().next().value);
}

/** Each place's answer from one service for one range, from the cache or one request. */
async function part(service, keys, range, fetchImpl, now) {
  const out = {};
  const missing = [];
  keys.forEach((key) => {
    const h = heldValue(`${key}|${service}|${range[0]}|${range[1]}`, now);
    if (h) out[key] = h.value;
    else missing.push(key);
  });
  if (!missing.length) return out;
  const params = { daily: DAILY[service], start_date: range[0], end_date: range[1] };
  if (service === 'forecast') params.current = 'temperature_2m,weather_code,is_day';
  const list = await ask(service, missing.map(parsePlaceKey), params, fetchImpl);
  missing.forEach((key, i) => {
    const value = list && list[i] ? readOutlook(list[i]) : null;
    out[key] = value;
    if (value) hold(`${key}|${service}|${range[0]}|${range[1]}`, value, service === 'archive' ? SETTLED : FRESH, now);
  });
  return out;
}

/**
 * The outlook for each place key over from..to, past days included:
 * { [key]: { days, now } | null }. Days with no answer are simply absent;
 * nothing here throws.
 */
export async function outlookFor(keys, { from, to, fetchImpl = fetch, now = Date.now() } = {}) {
  const today = utcDay(now);
  const list = [...new Set((keys || []).filter((k) => parsePlaceKey(k)))].slice(0, MAX_PLACES);
  const out = {};
  list.forEach((k) => { out[k] = null; });
  if (!list.length) return out;
  const { forecast, archive } = splitRange(isDay(from) ? from : today, isDay(to) ? to : today, today);
  const [f, a] = await Promise.all([
    forecast ? part('forecast', list, forecast, fetchImpl, now) : {},
    archive ? part('archive', list, archive, fetchImpl, now) : {},
  ]);
  list.forEach((k) => {
    if (!f[k] && !a[k]) return;
    out[k] = {
      days: { ...((a[k] && a[k].days) || {}), ...((f[k] && f[k].days) || {}) },
      now: (f[k] && f[k].now) || null,
    };
  });
  return out;
}

/** One day in full at one place (readDetail's shape), or null. */
export async function dayDetail(key, day, { fetchImpl = fetch, now = Date.now() } = {}) {
  const point = parsePlaceKey(key);
  const service = point ? windowFor(day, utcDay(now)) : null;
  if (!service) return null;
  const k = `${key}|detail|${day}`;
  const h = heldValue(k, now);
  if (h) return h.value;
  const params = {
    daily: DETAIL_DAILY[service], hourly: DETAIL_HOURLY[service], start_date: day, end_date: day,
  };
  if (service === 'forecast') {
    params.current = 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code,is_day';
  }
  const list = await ask(service, [point], params, fetchImpl);
  const value = list && list[0] ? readDetail(list[0], day) : null;
  if (value) hold(k, value, service === 'archive' ? SETTLED : FRESH, now);
  return value;
}
