'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun,
} from 'lucide-react';
import Popover from '@/components/Popover';
import Waiting, { Skel } from '@/components/Waiting';
import useWheelScrollX from '@/components/useWheelScrollX';
import { authHeader } from '@/lib/supabase';
import { itineraryEntries } from '@/lib/lodging';
import { fmtDay, fmtTime } from '@/lib/util';
import { weatherPlan } from '@/lib/weather';
import s from './DayWeather.module.css';

/*
 * The weather on each day's header: what it was on the days gone, the
 * forecast for the days ahead, and the weather now on today. Pressed, it opens
 * the day in full: hour by hour, rain, wind, UV, sunrise and sunset. Asked
 * through /api/weather; nothing shows until it answers, and nothing at all for
 * days beyond the forecast's reach.
 */

const FRESH = 15 * 60 * 1000;
// Answers kept for this tab, so going back to the itinerary shows them at once.
const held = new Map(); // "keys|from|to" -> { at, places }
const details = new Map(); // "key|day" -> { at, value }

/** { [day]: { summary, high, low, rain, mm, code, now, key, place } } for the days that have weather. */
export function useDayWeather(activities, days, today) {
  const plan = useMemo(() => weatherPlan(itineraryEntries(activities || []), days, today),
    [activities, days, today]);
  const sig = plan.keys.length ? `${plan.keys.join(';')}|${plan.from}|${plan.to}` : '';
  const [places, setPlaces] = useState(() => (held.get(sig) || {}).places || {});
  // Asked again while the page stays open, so "now" stays now.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') setTick((n) => n + 1);
    }, FRESH);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!sig) return undefined;
    const h = held.get(sig);
    if (h) setPlaces((p) => ({ ...p, ...h.places }));
    if (h && Date.now() - h.at < FRESH) return undefined;
    let alive = true;
    (async () => {
      try {
        const [at, from, to] = sig.split('|');
        const res = await fetch(`/api/weather?${new URLSearchParams({ at, from, to })}`, {
          headers: { ...(await authHeader()) },
        });
        if (!res.ok) return;
        const body = await res.json();
        const got = {};
        Object.entries((body && body.places) || {}).forEach(([k, v]) => { if (v) got[k] = v; });
        held.set(sig, { at: Date.now(), places: got });
        while (held.size > 40) held.delete(held.keys().next().value);
        if (alive) setPlaces((p) => ({ ...p, ...got }));
      } catch {
        // Offline or refused: the headers simply go without.
      }
    })();
    return () => { alive = false; };
  }, [sig, tick]);

  return useMemo(() => {
    const out = {};
    Object.entries(plan.byDay).forEach(([d, key]) => {
      const place = places[key];
      if (!place) return;
      const day = place.days ? place.days[d] : null;
      const now = d === today ? place.now : null;
      if (day || now) out[d] = { ...(day || {}), now, key, place: plan.names[d] || '' };
    });
    return out;
  }, [plan, places, today]);
}

/** One day in full at one place, asked for when its panel opens: { value, failed }. */
function useWeatherDetail(key, day, open) {
  const id = key && day ? `${key}|${day}` : '';
  const [state, setState] = useState({ id: '', value: null, failed: false });
  useEffect(() => {
    if (!open || !id) return undefined;
    const h = details.get(id);
    if (h && Date.now() - h.at < FRESH) {
      setState({ id, value: h.value, failed: false });
      return undefined;
    }
    let alive = true;
    (async () => {
      let value = null;
      try {
        const res = await fetch(`/api/weather/day?${new URLSearchParams({ at: key, day })}`, {
          headers: { ...(await authHeader()) },
        });
        const body = res.ok ? await res.json() : null;
        value = (body && body.day) || null;
      } catch {
        value = null;
      }
      if (value) {
        details.set(id, { at: Date.now(), value });
        while (details.size > 60) details.delete(details.keys().next().value);
      }
      // A reply for a day no longer open is dropped by the id check below.
      if (alive) setState({ id, value, failed: !value });
    })();
    return () => { alive = false; };
  }, [open, id, key, day]);
  return state.id === id ? state : { id, value: null, failed: false };
}

/** The picture for a WMO weather code, drawn as at night where it shows. */
export function iconFor(code, night) {
  if (code == null) return Cloud;
  if (code <= 1) return night ? Moon : Sun;
  if (code === 2) return night ? CloudMoon : CloudSun;
  if (code === 45 || code === 48) return CloudFog;
  if (code >= 51 && code <= 57) return CloudDrizzle;
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return CloudRain;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return CloudSnow;
  if (code >= 95) return CloudLightning;
  return Cloud;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const compass = (deg) => (Number.isFinite(deg) ? COMPASS[Math.round(deg / 45) % 8] : '');
const uvWord = (uv) => (uv <= 2 ? 'Low' : uv <= 5 ? 'Moderate' : uv <= 7 ? 'High' : uv <= 10 ? 'Very high' : 'Extreme');
const range = (high, low) => (high != null && low != null ? `${high}° / ${low}°` : high != null ? `${high}°` : '');

/*
 * One fact in the day header's row, and a button: an icon and the
 * temperatures, the words and the rain on hover, the day in full when pressed.
 * Today shows the weather now. The one span inside is the low, which
 * globals.css shows and hides itself: on a phone the row hides every other
 * span but its last.
 */
export default function DayWeather({ weather, day, isToday = false, past = false }) {
  const [open, setOpen] = useState(false);
  const btn = useRef(null);
  if (!weather) return null;
  const now = isToday ? weather.now : null;
  if (!now && weather.high == null) return null;
  const span = range(weather.high, weather.low);
  // A few per cent is a dry day; saying so is noise. A day gone says how much fell.
  const rain = past
    ? (weather.mm >= 0.5 ? `${weather.mm} mm of rain` : '')
    : (weather.rain >= 10 ? `${weather.rain}% chance of rain` : '');
  const Icon = now ? iconFor(now.code, now.night) : iconFor(weather.code, false);
  const tip = now
    ? [now.summary ? `${now.summary} now` : '', span ? `${span} today` : '', rain].filter(Boolean).join(' · ')
    : [weather.summary, rain].filter(Boolean).join(' · ');
  const label = now
    ? [`${now.temp}° now`, now.summary, span ? `${span} today` : '', rain].filter(Boolean).join(', ')
    : [weather.summary, span, rain].filter(Boolean).join(', ');
  return (
    <>
      <button ref={btn} type="button" className="day-weather" data-tip={tip || undefined}
        aria-label={`Weather: ${label}`} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        <Icon size={12} aria-hidden="true" />
        {now ? `${now.temp}° now` : `${weather.high}°`}
        {/* The low, which a phone leaves out so the header stays one row. */}
        {!now && weather.low != null ? <span className="day-weather-low">/ {weather.low}°</span> : null}
      </button>
      <Popover anchorEl={btn.current} open={open} width={300} onClose={() => setOpen(false)}>
        <WeatherPanel weather={weather} day={day} isToday={isToday} past={past} open={open} />
      </Popover>
    </>
  );
}

/** The day in full: what the header says, then hour by hour and the rest. */
function WeatherPanel({ weather, day, isToday, past, open }) {
  const { value: d, failed } = useWeatherDetail(weather.key, day, open);
  const nowOf = isToday ? ((d && d.now) || weather.now) : null;
  const hoursRef = useRef(null);
  useWheelScrollX(hoursRef, !!d);

  const summary = nowOf ? nowOf.summary : (d && d.summary) || weather.summary;
  const Icon = nowOf ? iconFor(nowOf.code, nowOf.night) : iconFor(d ? d.code : weather.code, false);
  const high = d ? d.high : weather.high;
  const low = d ? d.low : weather.low;
  const feels = nowOf
    ? (nowOf.feels != null ? `Feels ${nowOf.feels}°` : '')
    : d && d.feelsHigh != null ? `Feels ${range(d.feelsHigh, d.feelsLow)}` : '';

  // Today from this hour on, where the first is now; any other day all of it.
  const hours = useMemo(() => {
    if (!d) return [];
    const from = nowOf && nowOf.time ? `${nowOf.time.slice(0, 2)}:00` : '';
    return from ? d.hours.filter((h) => h.time >= from) : d.hours;
  }, [d, nowOf]);
  // Another day opens on its morning rather than at midnight.
  useEffect(() => {
    const el = hoursRef.current;
    if (!el || nowOf || !hours.length) return;
    const i = Math.max(0, hours.findIndex((h) => h.time >= '08:00'));
    const cell = el.children[i];
    if (cell) el.scrollLeft = cell.offsetLeft - el.children[0].offsetLeft;
  }, [hours, nowOf]);

  const facts = [];
  if (d) {
    if (nowOf) facts.push(['Today', range(high, low)]);
    const mm = d.mm != null ? `${d.mm} mm` : '';
    // A day gone says how much fell; its chance of rain is a forecast nobody needs now.
    if (d.rain != null && !past) facts.push(['Rain', [`${d.rain}%`, d.mm > 0 ? mm : ''].filter(Boolean).join(' · ')]);
    else if (mm) facts.push(['Rain', mm]);
    if (d.wind != null) facts.push(['Wind', `${d.wind} km/h ${compass(d.windFrom)}`.trim()]);
    if (nowOf && nowOf.humidity != null) facts.push(['Humidity', `${nowOf.humidity}%`]);
    if (d.uv != null) facts.push(['UV', `${d.uv} · ${uvWord(d.uv)}`]);
    if (d.sunrise) facts.push(['Sunrise', fmtTime(d.sunrise)]);
    if (d.sunset) facts.push(['Sunset', fmtTime(d.sunset)]);
  }

  return (
    <div className="date-panel" role="dialog" aria-label={`Weather, ${fmtDay(day)}`}>
      <div className={s.head}>
        <Icon size={28} aria-hidden="true" />
        <div className={s.headText}>
          <div className="day-date">{nowOf ? `${nowOf.temp}°` : range(high, low)}</div>
          <div className="small">{[nowOf && summary ? `${summary} now` : summary, feels].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <p className="small muted">{[fmtDay(day), weather.place].filter(Boolean).join(' · ')}</p>

      {/* The hours and facts drawn in outline while they are fetched. */}
      {!d && !failed ? (
        <Waiting label="Fetching the forecast">
          <div className={s.hours} aria-hidden="true" style={{ overflow: 'hidden' }}>
            {[0, 1, 2, 3, 4, 5].map((k) => (
              <div key={k} className={s.hour}>
                <Skel className="skel-line" w={30} />
                <Skel w={16} h={16} style={{ borderRadius: 999 }} />
                <Skel className="skel-line" w={22} />
              </div>
            ))}
          </div>
          <div className={s.facts} aria-hidden="true">
            {['62%', '48%', '56%', '40%'].map((w) => (
              <div key={w} style={{ display: 'grid', gap: 6 }}>
                <Skel className="skel-line" w="40%" />
                <Skel className="skel-line" w={w} />
              </div>
            ))}
          </div>
        </Waiting>
      ) : null}
      {failed ? <p className="small muted">Couldn&rsquo;t load the details.</p> : null}

      {hours.length ? (
        <ul ref={hoursRef} className={s.hours} aria-label="Hour by hour">
          {hours.map((h, i) => {
            const HourIcon = iconFor(h.code, h.night);
            const wet = h.rain != null && !past ? (h.rain >= 10 ? `${h.rain}%` : '') : (h.mm >= 0.1 ? `${h.mm} mm` : '');
            return (
              <li key={h.time} className={s.hour}>
                <span className="kpi-sub mono">{nowOf && i === 0 ? 'Now' : fmtTime(h.time)}</span>
                <HourIcon size={16} aria-hidden="true" />
                <span className="small">{h.temp}°</span>
                <span className="kpi-sub">{wet || ' '}</span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {facts.length ? (
        <dl className={s.facts}>
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt className="kpi-label">{k}</dt>
              <dd className="small">{k === 'Sunrise' || k === 'Sunset' ? <span className="mono">{v}</span> : v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
