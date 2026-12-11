import { itineraryEntries } from '../lodging.js';
import { groupDay } from '../groups.js';
import { transportLine } from '../transport.js';
import { dayRange, fmtTime } from '../util.js';
import { clockText } from '../clock.js';
import { previewDay } from './schedule.js';
import { coverPicture, placePicture } from './pictures.js';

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

/*
 * A flight's status, the thing anyone flying that day looks up: a search for
 * its number answers with the airline's own times and gate, for any airline.
 * Only for something that reads as a flight number, so nobody's typed note
 * ends up in a search.
 */
export function flightStatusUrl(a) {
  const code = String((a && a.details && a.details.code) || '').replace(/\s+/g, '').toUpperCase();
  if (!a || a.subtype !== 'flight' || !/^[A-Z0-9]{2}[A-Z]?[0-9]{1,4}[A-Z]?$/.test(code)) return '';
  return `https://www.google.com/search?q=${encodeURIComponent(`${code} flight status`)}`;
}

function stopOf(a, on, clock) {
  const transport = a.category === 'transport';
  return {
    // The activity's own id, also on a check-in or checkout (a projection of
    // its stay), so the email can open it in the itinerary and on the map
    // (both take ?focus=). Only a stop with a point is on Wander's map.
    id: a.id != null ? String(a.id) : '',
    mapped: !transport && a.lat != null && a.lng != null,
    status: on.has('bookings') ? flightStatusUrl(a) : '',
    time: a.start_time ? fmtTime(String(a.start_time).slice(0, 5), clock) : '',
    end: a.end_time && !a._phase ? fmtTime(String(a.end_time).slice(0, 5), clock) : '',
    label: PHASE[a._phase] || '',
    title: clip(a.title, 140),
    where: transport ? '' : clip(a.location, 140),
    line: on.has('bookings') && transport ? transportLine(a.subtype, a.details) : '',
    ref: on.has('bookings') ? clip(a.booking_ref, 60) : '',
    notes: on.has('notes') && !a._phase ? clockText(clip(a.notes, NOTE_CHARS), clock) : '',
    // The place's photograph, as the itinerary shows beside it.
    photo: placePicture(a.photo_ref),
  };
}

const TRIP_NOTE_CHARS = 700;
const TRIP_NOTE_LINES = 14;

/*
 * The trip's own notes (trips.notes, its Notes tab: Markdown) as the email
 * shows them: the lines kept, as they were written as a list or paragraphs,
 * each line's indent kept (it nests a list), runs of blank lines made one,
 * and cut short past a length an email can carry every day.
 */
export function tripNotesText(s) {
  const lines = String(s || '').split(/\r?\n/).map((l) => {
    const words = l.replace(/\s+/g, ' ').trim();
    return words ? l.match(/^\s*/)[0].replace(/\t/g, '    ') + words : '';
  });
  const kept = [];
  for (const l of lines) if (l || (kept.length && kept[kept.length - 1])) kept.push(l);
  while (kept.length && !kept[kept.length - 1]) kept.pop();
  let text = kept.slice(0, TRIP_NOTE_LINES).join('\n');
  const more = kept.length > TRIP_NOTE_LINES;
  if (text.length > TRIP_NOTE_CHARS) return `${text.slice(0, TRIP_NOTE_CHARS - 1).trimEnd()}…`;
  if (more) text += '\n…';
  return text;
}

/**
 * { tripName, destination, day, dayNumber, dayCount, cover, stops, weather,
 * unpacked, packed, tripNotes } — stops each with `kids`, the stops inside
 * it, and a `photo` when the place has one; cover the trip's own picture
 * (lib/notify/pictures.js); unpacked and packed the packing list's labels (on
 * the first day only); tripNotes the trip's own notes. dayNumber is 0 for a
 * day outside the trip's dates. `clock` is the reader's 12- or 24-hour time
 * (lib/clock.js), for the times and for any written into the notes; left
 * out, the browser's, as in the preview.
 */
export function buildBriefing({ trip, activities = [], packing = [], day, sections = [], weather = null, clock }) {
  const on = new Set(sections);
  const entries = itineraryEntries(activities).filter((a) => a.day === day);
  const { tops } = groupDay(entries);
  const days = dayRange(trip.start_date, trip.end_date || trip.start_date);
  const index = days.indexOf(day);
  const list = on.has('packing') && index === 0 ? packing : [];
  const labels = (packed) => list.filter((p) => !!p.packed === packed).map((p) => clip(p.label, 80)).filter(Boolean);
  return {
    tripName: clip(trip.name, 120) || 'Your trip',
    destination: clip(trip.destination, 80),
    day,
    dayNumber: index + 1,
    dayCount: days.length,
    cover: coverPicture(trip),
    stops: tops.map(({ a, kids }) => ({ ...stopOf(a, on, clock), kids: kids.map((k) => stopOf(k, on, clock)) })),
    weather: on.has('weather') ? weather : null,
    unpacked: labels(false),
    packed: labels(true),
    tripNotes: on.has('trip_notes') ? clockText(tripNotesText(trip.notes), clock) : '',
  };
}

/*
 * How much of what the settings switch on a day's briefing would show:
 * first how many of bookings, stop notes, packing and trip notes it has at
 * all (a preview
 * where ticking Notes changes nothing teaches nothing), then how many of
 * each, bookings counting most, then how many stops. 0 for an empty day.
 */
const SHOWN = ['bookings', 'notes', 'trip_notes', 'packing'];
function fullness(model) {
  const all = model.stops.flatMap((s) => [s, ...s.kids]);
  // Packed things count too: the email shows them, ticked.
  const packing = model.unpacked.length + model.packed.length;
  if (!all.length && !packing) return 0;
  const bookings = all.filter((s) => s.line || s.ref).length;
  const notes = all.filter((s) => s.notes).length;
  const kinds = (bookings ? 1 : 0) + (notes ? 1 : 0) + (packing ? 1 : 0) + (model.tripNotes ? 1 : 0);
  return kinds * 1000 + Math.min(bookings, 6) * 40 + Math.min(notes, 6) * 20
    + Math.min(packing, 6) * 10 + Math.min(all.length, 12);
}

/**
 * The day the Settings preview (and Send me one) shows: of every day of
 * `trips`, the one whose briefing has the most in it, so each box there
 * visibly changes something. Ties go to the soonest day from `today` on,
 * then to the latest before it. `data` is a Map of a trip's id to its
 * { activities, packing }. { trip, day }, or null when no day has anything.
 */
export function richestDay(trips, data, today) {
  let best = null;
  for (const trip of trips || []) {
    const d = trip && trip.start_date && data.get(trip.id);
    if (!d) continue;
    for (const day of dayRange(trip.start_date, trip.end_date || trip.start_date)) {
      const score = fullness(buildBriefing({
        trip, activities: d.activities, packing: d.packing, day, sections: SHOWN,
      }));
      if (!score) continue;
      const ahead = day >= today;
      const better = !best || score > best.score
        || (score === best.score && ahead && (!best.ahead || day < best.day))
        || (score === best.score && !ahead && !best.ahead && day > best.day);
      if (better) best = { trip, day, score, ahead };
    }
  }
  return best && { trip: best.trip, day: best.day };
}

/**
 * The trip and day the Settings preview shows, and Send test email sends.
 * `want` is what the person picked there: { trip, day }. A trip of theirs on
 * a day of it is that day; a trip alone (or with a day not on it) is its own
 * fullest day; nothing picked, or a trip that is not one of `trips`, is the
 * fullest day of them all. Each falls back to previewDay when nothing has
 * anything in it. `data` is a Map of trip id to { activities, packing }, and
 * needs only the trips that can be picked from.
 */
export function pickPreview(trips, data, today, want = {}) {
  const dated = (trips || []).filter((t) => t && t.start_date);
  const trip = want && want.trip != null && want.trip !== ''
    ? dated.find((t) => String(t.id) === String(want.trip)) : null;
  if (trip) {
    if (dayRange(trip.start_date, trip.end_date || trip.start_date).includes(want.day)) {
      return { trip, day: want.day };
    }
    return richestDay([trip], data, today) || previewDay([trip], today);
  }
  return richestDay(dated, data, today) || previewDay(dated, today);
}

/** Whether a briefing has anything to say: a stop, or at least the weather. */
export function hasContent(model) {
  return !!model && (model.stops.length > 0 || !!model.weather || model.unpacked.length > 0);
}
