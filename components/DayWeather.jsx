'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun,
} from 'lucide-react';
import { authHeader } from '@/lib/supabase';
import { itineraryEntries } from '@/lib/lodging';
import { weatherPlan } from '@/lib/weather';

/*
 * The weather on each day's header: the forecast for the days ahead, and the
 * weather now on today. Asked through /api/weather; nothing shows until it
 * answers, and nothing at all for days past or out of the forecast's reach.
 */

// Answers kept for this tab, so going back to the itinerary shows them at once.
const FRESH = 15 * 60 * 1000;
const held = new Map(); // place key -> { at, value }

function heldNow(keys) {
  const out = {};
  keys.forEach((k) => { const h = held.get(k); if (h) out[k] = h.value; });
  return out;
}

/** { [day]: { summary, high, low, rain, code, now } } for the days that have weather. */
export function useDayWeather(activities, days, today) {
  const plan = useMemo(() => weatherPlan(itineraryEntries(activities || []), days, today),
    [activities, days, today]);
  const sig = plan.keys.join(';');
  const [places, setPlaces] = useState(() => heldNow(plan.keys));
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
    const keys = sig.split(';');
    const stale = keys.filter((k) => { const h = held.get(k); return !h || Date.now() - h.at >= FRESH; });
    setPlaces((p) => ({ ...p, ...heldNow(keys) }));
    if (!stale.length) return undefined;
    let alive = true;
    (async () => {
      try {
        const res = await fetch(`/api/weather?at=${encodeURIComponent(stale.join(';'))}`, {
          headers: { ...(await authHeader()) },
        });
        if (!res.ok) return;
        const body = await res.json();
        const got = (body && body.places) || {};
        Object.entries(got).forEach(([k, v]) => { if (v) held.set(k, { at: Date.now(), value: v }); });
        if (alive) setPlaces((p) => ({ ...p, ...heldNow(keys) }));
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
      if (day || now) out[d] = { ...(day || {}), now };
    });
    return out;
  }, [plan, places, today]);
}

/** The picture for a WMO weather code, drawn as at night where it shows. */
function iconFor(code, night) {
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

/*
 * One fact in the day header's row: an icon and the temperatures, the words
 * and the chance of rain on hover. Today shows the weather now. The one span
 * inside is the low, which globals.css shows and hides itself: on a phone the
 * row hides every other span but its last.
 */
export default function DayWeather({ weather }) {
  if (!weather) return null;
  const { now } = weather;
  const range = weather.high != null && weather.low != null ? `${weather.high}° / ${weather.low}°`
    : weather.high != null ? `${weather.high}°` : '';
  // A few per cent is a dry day; saying so is noise.
  const rain = weather.rain >= 10 ? `${weather.rain}% chance of rain` : '';
  const Icon = now ? iconFor(now.code, now.night) : iconFor(weather.code, false);
  if (!now && weather.high == null) return null;
  const tip = now
    ? [now.summary ? `${now.summary} now` : '', range ? `${range} today` : '', rain].filter(Boolean).join(' · ')
    : [weather.summary, rain].filter(Boolean).join(' · ');
  const label = now
    ? [`${now.temp}° now`, now.summary, range ? `${range} today` : '', rain].filter(Boolean).join(', ')
    : [weather.summary, range, rain].filter(Boolean).join(', ');
  return (
    <span className="day-weather" role="img" aria-label={label} data-tip={tip || undefined}>
      <Icon size={12} aria-hidden="true" />
      {now ? `${now.temp}° now` : `${weather.high}°`}
      {/* The low, which a phone leaves out so the header stays one row. */}
      {!now && weather.low != null ? <span className="day-weather-low">/ {weather.low}°</span> : null}
    </span>
  );
}
