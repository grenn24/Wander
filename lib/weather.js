/*
 * The weather on the itinerary's day headers: a forecast for each of the next
 * sixteen days, and for today the weather now. Open-Meteo, as for the daily
 * briefing (lib/notify/weather.js), asked from the server so it sees the
 * places and never who is asking.
 *
 * A day's place is the briefing's: its first stop with a place, else where the
 * night before ended. Places are rounded to two decimals (about a kilometre,
 * finer than the forecast's own grid), so a city's days share one answer.
 */
import { readForecast, weatherPoint, weatherWords } from './notify/weather.js';

/** How far ahead Open-Meteo forecasts, today included. */
export const FORECAST_DAYS = 16;
/** The most places one page asks about at once. */
export const MAX_PLACES = 20;

const KEY = /^(-?\d{1,2}\.\d{2}),(-?\d{1,3}\.\d{2})$/;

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

function addDay(iso, n) {
  const t = Date.parse(`${iso}T00:00:00Z`) + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/**
 * Which place each day is asked about, for the days the forecast reaches:
 * { byDay: { '2026-12-08': '35.68,139.76' }, keys: [...] }. Days already gone
 * have no forecast and are left out; `today` is the trip's own date.
 */
export function weatherPlan(entries, days, today) {
  const byDay = {};
  if (!today) return { byDay, keys: [] };
  const last = addDay(today, FORECAST_DAYS - 1);
  // Coordinates as numbers: a row edited in this tab may still hold strings.
  const placed = (entries || []).map((a) => ({
    day: a.day,
    start_time: a.start_time,
    lat: a.lat == null || a.lat === '' ? NaN : Number(a.lat),
    lng: a.lng == null || a.lng === '' ? NaN : Number(a.lng),
  }));
  (days || []).forEach((d) => {
    if (d < today || d > last) return;
    const key = placeKey(weatherPoint(placed, d));
    if (key) byDay[d] = key;
  });
  const keys = [...new Set(Object.values(byDay))].sort().slice(0, MAX_PLACES);
  const kept = new Set(keys);
  Object.keys(byDay).forEach((d) => { if (!kept.has(byDay[d])) delete byDay[d]; });
  return { byDay, keys };
}

/**
 * One place's answer: { days: { date: { summary, high, low, rain, code } },
 * now: { temp, summary, code, night } | null }.
 */
export function readOutlook(json) {
  const d = json && json.daily;
  const days = {};
  if (d && Array.isArray(d.time)) {
    d.time.forEach((day, i) => {
      const f = readForecast(json, day);
      if (!f) return;
      const code = Array.isArray(d.weather_code) && Number.isFinite(d.weather_code[i]) ? d.weather_code[i] : null;
      days[day] = { ...f, code };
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

const FRESH = 15 * 60 * 1000; // Open-Meteo updates the weather now every fifteen minutes.
const cache = new Map(); // key -> { at, value }

/**
 * The outlook for each place key, in one request for the ones not already
 * held: { [key]: outlook | null }. A failure is null for those places and is
 * asked again next time; nothing here throws.
 */
export async function outlookFor(keys, { fetchImpl = fetch, now = Date.now() } = {}) {
  const out = {};
  const ask = [];
  (keys || []).slice(0, MAX_PLACES).forEach((key) => {
    if (!parsePlaceKey(key) || key in out) return;
    const held = cache.get(key);
    if (held && now - held.at < FRESH) out[key] = held.value;
    else { out[key] = null; ask.push(key); }
  });
  if (!ask.length) return out;
  const points = ask.map(parsePlaceKey);
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lng.toFixed(2)).join(','),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    current: 'temperature_2m,weather_code,is_day',
    timezone: 'auto',
    forecast_days: String(FORECAST_DAYS),
  });
  try {
    const res = await fetchImpl(`https://api.open-meteo.com/v1/forecast?${q}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return out;
    const body = await res.json();
    // One place comes back as an object, several as a list in the order asked.
    const list = Array.isArray(body) ? body : [body];
    ask.forEach((key, i) => {
      const value = list[i] ? readOutlook(list[i]) : null;
      out[key] = value;
      if (value) cache.set(key, { at: now, value });
    });
    while (cache.size > 500) cache.delete(cache.keys().next().value);
  } catch {
    // No weather, never a broken page.
  }
  return out;
}
