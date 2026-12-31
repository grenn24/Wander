'use client';
import { authHeader } from './supabase.js';
import { pinQueries, applyPins } from './geo.js';
import { theirTime } from './timeSaid.js';
import { withoutListedCheckout } from './lodging.js';

/*
 * The checks every new entry goes through before it is saved, as the browser
 * asks for them: real flights (fetchRealFlights, /api/flights), real journeys
 * (fetchRealJourneys, /api/journeys), real stays (fetchRealStays, /api/stays)
 * and exact places (fetchExactPlaces, /api/places/resolve), then whether there
 * is time to get to each (fetchTravelFit, /api/travel); or all of them in
 * order (checkNewEntries). The trip editor (command bar, Assistant) uses the same
 * two services in its own order: flights in the server before it proposes
 * (lib/tripEdits.js), places on Apply (components/useApplyChanges.js).
 */

/**
 * Put each new entry on its exact spot before it is written.
 *
 * The words a model chooses ("Ralph Lauren Ginza, Ginza, Tokyo") are a search,
 * not an address. Google's answer is the address: the entry leaves here with
 * its street address in `location`, its pin and its photo, so it is right the
 * first time it is drawn.
 *
 * Each place goes with its name, kind and day, so a chain resolves to the
 * branch that fits, and an uncertain match gets the same second opinion the
 * planner and the command bar use.
 *
 * Never throws. Whatever cannot be found is returned as it came.
 */
export async function fetchExactPlaces(drafts, bias = '') {
  const list = Array.isArray(drafts) ? drafts : [];
  const items = pinQueries(list);
  if (!items.length) return list;
  try {
    const res = await fetch('/api/places/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ items, bias, reviewAmbiguous: true }),
    });
    if (!res.ok) return list;
    const { results } = await res.json();
    return applyPins(list, results);
  } catch {
    return list;
  }
}

const isFlight = (d) => !!d && d.category === 'transport' && d.subtype === 'flight';

/**
 * New entries with their flights made real, through the same service the
 * trip editor uses in the server (findRealFlights, lib/realFlights.js, behind
 * /api/flights). `groups[i]` replaces `drafts[i]`: itself, or its real flight
 * a leg each. `said` is what the traveller wrote, so the flight numbers in it
 * are held to.
 *
 * Asks nothing when there is no flight among them, and never throws.
 */
export async function fetchRealFlights(drafts, { said = '', currency = '', signal } = {}) {
  const list = Array.isArray(drafts) ? drafts : [];
  const same = list.map((d) => [d]);
  if (!list.some(isFlight)) return same;
  try {
    const res = await fetch('/api/flights', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ mode: 'legs', rows: list, said, currency }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return same;
    const { groups } = await res.json();
    return Array.isArray(groups) && groups.length === list.length
      && groups.every((g) => Array.isArray(g) && g.length) ? groups : same;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return same;
  }
}

const isStay = (d) => !!d && d.category === 'lodging'
  && /^\d{4}-\d{2}-\d{2}$/.test((d.details || {}).check_in_date || '')
  && /^\d{4}-\d{2}-\d{2}$/.test((d.details || {}).check_out_date || '');

/**
 * New entries with their hotels made real, through the stay check
 * (findRealStays, lib/realStays.js, behind /api/stays): `{ entries, found }`,
 * the same length and order as `drafts`. Asks nothing when there is no stay
 * with nights among them; never throws but for a cancel.
 */
export async function fetchRealStays(drafts, { currency = '', signal } = {}) {
  const list = Array.isArray(drafts) ? drafts : [];
  const same = { entries: list, found: list.map(() => false) };
  if (!list.some(isStay)) return same;
  try {
    const res = await fetch('/api/stays', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ rows: list, currency }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return same;
    const { entries, found } = await res.json();
    return Array.isArray(entries) && entries.length === list.length && Array.isArray(found)
      ? { entries, found } : same;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return same;
  }
}

const isJourney = (d) => !!d && d.category === 'transport' && ['train', 'bus', 'ferry'].includes(d.subtype);

/**
 * New entries with their trains, buses and ferries made real, through the
 * journey check (findRealJourneys, lib/realJourneys.js, behind /api/journeys):
 * `{ entries, found }`, the same length and order as `drafts`. A journey
 * comes back pinned at its station even when its service is not found.
 * `zone` is the trip's clock. Never throws but for a cancel.
 */
export async function fetchRealJourneys(drafts, {
  said = '', currency = '', zone = '', signal,
} = {}) {
  const list = Array.isArray(drafts) ? drafts : [];
  const same = { entries: list, found: list.map(() => false) };
  if (!list.some(isJourney)) return same;
  try {
    const res = await fetch('/api/journeys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ rows: list, said, currency, zone }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return same;
    const { entries, found } = await res.json();
    return Array.isArray(entries) && entries.length === list.length && Array.isArray(found)
      ? { entries, found } : same;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return same;
  }
}

/** The trip's stops that new entries on `days` have to fit: a day either side, and every stay. */
export function stopsAround(activities, days) {
  const on = new Set(days.filter(Boolean).flatMap((d) => [-1, 0, 1]
    .map((n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10))));
  return (Array.isArray(activities) ? activities : [])
    .filter((a) => a && (on.has(a.day) || a.category === 'lodging'))
    .map((a) => ({
      id: a.id,
      day: a.day,
      title: a.title,
      start_time: a.start_time,
      end_time: a.end_time,
      category: a.category,
      subtype: a.subtype,
      details: a.details,
      lat: a.lat,
      lng: a.lng,
      parent_id: a.parent_id || null,
      booking_ref: a.booking_ref || '',
    }));
}

/**
 * New entries with time to get to each one, through the travel check
 * (fitEntries, lib/travelEntries.js, behind /api/travel): `{ groups, notes }`.
 *
 * `groups[i]` is one entry, or a flight's legs, already checked and pinned;
 * `given[i]` whether its time is the traveller's own, which is never moved;
 * `existing` the trip's stops around them; `written[i]` the entry before any
 * check, which says whether a hotel's checkout is only its listing's. Each note is `{ index, kind,
 * text }`: a time that was moved, or one left that cannot be made. Asks
 * nothing when there is nothing to come from; never throws but for a cancel.
 */
export async function fetchTravelFit(groups, {
  given = [], existing = [], written = [], said = '', currency = '', zone = '', signal,
} = {}) {
  const same = { groups, notes: [] };
  if (groups.length + existing.length < 2 || !groups.some((g) => g.some((d) => d.start_time))) return same;
  try {
    const res = await fetch('/api/travel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({
        groups: groups.map((g, i) => g.map((d) => withoutListedCheckout(d, written[i]))),
        given,
        existing,
        said,
        currency,
        zone,
      }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return same;
    const { groups: fitted, notes } = await res.json();
    return Array.isArray(fitted) && fitted.length === groups.length
      && fitted.every((g) => Array.isArray(g) && g.length)
      ? {
        // A stay is measured from, never moved: it comes back as it was.
        groups: fitted.map((g, i) => (groups[i][0].category === 'lodging' ? groups[i] : g)),
        notes: Array.isArray(notes) ? notes : [],
      } : same;
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return same;
  }
}

/**
 * Every check a new entry goes through before it is written, for the pages
 * that make entries (quick add, suggestions). First, all at the same time: flights
 * to the flight check, trains, buses and ferries to the journey check, hotels
 * to the stay check, and everything else to the place check.
 *
 * The flight and journey checks pin what they check themselves (at the
 * airport, at the station), so those skip the place check. A hotel goes to
 * both the stay and the place check, and the stay check's answer wins where
 * it found the hotel: asking for both at once is a place lookup spent
 * against a wait saved. A flight or journey that came back unpinned (no
 * airport or station found) is then looked up as a place, alone.
 *
 * Then, with every one real and on the map, the travel check: a time a model
 * chose is moved to when they can be there, among the trip's own stops
 * (`existing`). What it moved, or could not, goes to `tell` as notes.
 */
export async function checkNewEntries(drafts, {
  bias = '', said = '', currency = '', zone = '', existing = [], tell = null,
} = {}) {
  const wrote = Array.isArray(drafts) ? drafts : [];
  // Read before a real flight's time takes the place of the one written.
  const given = wrote.map((d) => theirTime(d, said));
  const list = wrote.map(({ time_given: ignored, ...d }) => d);
  const flights = [];
  const journeys = [];
  const others = [];
  list.forEach((d, i) => {
    if (isFlight(d)) flights.push(i);
    else if (isJourney(d)) journeys.push(i);
    else others.push(i);
  });
  const stays = others.filter((i) => isStay(list[i]));
  const [groups, rode, real, placed] = await Promise.all([
    fetchRealFlights(flights.map((i) => list[i]), { said, currency }),
    fetchRealJourneys(journeys.map((i) => list[i]), { said, currency, zone }),
    fetchRealStays(stays.map((i) => list[i]), { currency }),
    fetchExactPlaces(others.map((i) => list[i]), bias),
  ]);
  const slots = new Array(list.length);
  flights.forEach((i, k) => { slots[i] = groups[k]; });
  journeys.forEach((i, k) => { slots[i] = [rode.entries[k]]; });
  others.forEach((i, k) => { slots[i] = [placed[k]]; });
  stays.forEach((i, k) => { if (real.found[k]) slots[i] = [real.entries[k]]; });
  // Which draft each entry is for: a flight's legs share one.
  const from = slots.flatMap((g, i) => g.map(() => i));
  const out = slots.flat();
  const stray = out.map((d, i) => ((isFlight(d) || isJourney(d)) && d.lat == null
    && String(d.location || '').trim() ? i : -1)).filter((i) => i >= 0);
  if (stray.length) {
    const found = await fetchExactPlaces(stray.map((i) => out[i]), bias);
    stray.forEach((i, k) => { out[i] = found[k]; });
  }
  const { groups: fitted, notes } = await fetchTravelFit(
    list.map((_, i) => out.filter((_entry, k) => from[k] === i)),
    {
      given, written: list, existing: stopsAround(existing, out.map((d) => d.day)), said, currency, zone,
    },
  );
  if (tell && notes.length) tell(notes);
  return fitted.flat();
}
