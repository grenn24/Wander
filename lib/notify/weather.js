/*
 * The day's forecast for the briefing, from Open-Meteo: free, no key, and
 * forecasts sixteen days ahead. A failure of any kind is no weather, never a
 * failed email: the briefing goes without that line.
 */

const WORDS = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorms', 96: 'Thunderstorms with hail', 99: 'Thunderstorms with hail',
};

export function weatherWords(code) {
  return WORDS[code] || '';
}

/** One day out of Open-Meteo's daily answer: { summary, high, low, rain }, or null. */
export function readForecast(json, day) {
  const d = json && json.daily;
  if (!d || !Array.isArray(d.time)) return null;
  const i = d.time.indexOf(day);
  if (i < 0) return null;
  const num = (arr) => (Array.isArray(arr) && Number.isFinite(arr[i]) ? Math.round(arr[i]) : null);
  const high = num(d.temperature_2m_max);
  const low = num(d.temperature_2m_min);
  const summary = weatherWords(Array.isArray(d.weather_code) ? d.weather_code[i] : null);
  if (!summary && high == null) return null;
  return { summary, high, low, rain: num(d.precipitation_probability_max) };
}

/** Where to ask about: the day's first stop with a place, else where the night before ended. */
export function weatherPoint(entries, day) {
  const placed = (entries || []).filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng));
  const today = placed.filter((a) => a.day === day)
    .sort((a, b) => String(a.start_time || '99').localeCompare(String(b.start_time || '99')));
  if (today.length) return { lat: today[0].lat, lng: today[0].lng };
  const before = placed.filter((a) => a.day < day)
    .sort((a, b) => (a.day === b.day
      ? String(a.start_time || '').localeCompare(String(b.start_time || ''))
      : (a.day < b.day ? -1 : 1)));
  const last = before[before.length - 1];
  return last ? { lat: last.lat, lng: last.lng } : null;
}

export async function fetchWeather({ lat, lng, day }) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !day) return null;
  const q = new URLSearchParams({
    latitude: lat.toFixed(3), longitude: lng.toFixed(3),
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto', start_date: day, end_date: day,
  });
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return readForecast(await res.json(), day);
  } catch {
    return null;
  }
}
