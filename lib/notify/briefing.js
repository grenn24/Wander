import { itineraryEntries } from '../lodging.js';
import { groupDay } from '../groups.js';
import { transportLine } from '../transport.js';
import { dayRange, fmtTime } from '../util.js';

/*
 * One day of a trip, as the briefing email tells it.
 *
 * Built from the same functions the itinerary draws a day with, so the two
 * can never disagree: itineraryEntries (lib/lodging.js) for stays, whose
 * check-in and checkout days are projections rather than rows of their own,
 * and groupDay (lib/groups.js) for stops inside stops. Reading the day's
 * activity rows alone would miss every checkout morning.
 *
 * Pure: the caller fetches the trip, its activities, its packing list and the
 * weather, and renders what this returns (lib/notify/email.js).
 */

const PHASE = { check_in: 'Check-in', check_out: 'Checkout' };
const NOTE_CHARS = 280;

function clip(s, n) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
}

function stopOf(a, on) {
  const transport = a.category === 'transport';
  return {
    time: a.start_time ? fmtTime(String(a.start_time).slice(0, 5)) : '',
    end: a.end_time && !a._phase ? fmtTime(String(a.end_time).slice(0, 5)) : '',
    label: PHASE[a._phase] || '',
    title: clip(a.title, 140),
    where: transport ? '' : clip(a.location, 140),
    line: on.has('bookings') && transport ? transportLine(a.subtype, a.details) : '',
    ref: on.has('bookings') ? clip(a.booking_ref, 60) : '',
    notes: on.has('notes') && !a._phase ? clip(a.notes, NOTE_CHARS) : '',
  };
}

/**
 * { tripName, destination, day, dayNumber, dayCount, stops, weather, unpacked }
 * — stops each with `kids`, the stops inside it. dayNumber is 0 for a day
 * outside the trip's dates.
 */
export function buildBriefing({ trip, activities = [], packing = [], day, sections = [], weather = null }) {
  const on = new Set(sections);
  const entries = itineraryEntries(activities).filter((a) => a.day === day);
  const { tops } = groupDay(entries);
  const days = dayRange(trip.start_date, trip.end_date || trip.start_date);
  const index = days.indexOf(day);
  const unpacked = on.has('packing') && index === 0
    ? packing.filter((p) => !p.packed).map((p) => clip(p.label, 80)).filter(Boolean)
    : [];
  return {
    tripName: clip(trip.name, 120) || 'Your trip',
    destination: clip(trip.destination, 80),
    day,
    dayNumber: index + 1,
    dayCount: days.length,
    stops: tops.map(({ a, kids }) => ({ ...stopOf(a, on), kids: kids.map((k) => stopOf(k, on)) })),
    weather: on.has('weather') ? weather : null,
    unpacked,
  };
}

/** Whether a briefing has anything to say: a stop, or at least the weather. */
export function hasContent(model) {
  return !!model && (model.stops.length > 0 || !!model.weather || model.unpacked.length > 0);
}
