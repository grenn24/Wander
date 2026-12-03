import { addDays, dayRange, sortActs, zonedNow } from '../util.js';

/*
 * When a day's briefing goes out.
 *
 * Everything here is in the wall-clock time of wherever the day is, never in
 * UTC: "7am" means seven on the clock where the traveller wakes up, and
 * comparing the local date and minute each run sidesteps daylight saving
 * entirely. The schedule (app/api/notify/tick) runs every quarter of an hour
 * and asks, for each trip day near today, whether its briefing is due now.
 *
 * Where a day is: on a day you fly, the zone of the first flight's departure
 * (a 7am flight out of Singapore wants a Singapore-morning email, not a Tokyo
 * one); otherwise the trip's own zone; otherwise the zone the person's browser
 * was in when they turned notifications on. With none of those there is no
 * way to know when "morning" is, and the day is skipped rather than guessed:
 * zonedNow would quietly answer in Tokyo time.
 */

// A briefing missed by more than this (the schedule was down) is not sent
// late: a 7am email that turns up at lunch is noise.
export const WINDOW_MINUTES = 180;

/*
 * The two days a briefing can go on, as stored (briefing): 'morning' is the
 * day itself and 'evening' the day before. The names are from when those were
 * the only two times on offer; the time is now any minute of the day, and
 * these are only where each starts.
 */
export const DEFAULT_TIME = { morning: { hour: 7, minute: 0 }, evening: { hour: 20, minute: 0 } };

/** The zone if Intl knows it, or ''. */
export function validZone(tz) {
  if (!tz || typeof tz !== 'string') return '';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return '';
  }
}

/** The zone a trip day is lived in (see above), or '' when nothing says. */
export function zoneForDay({ trip, entries = [], day, fallback = '' }) {
  const flights = entries
    .filter((a) => a.day === day && a.category === 'transport' && a.subtype === 'flight'
      && validZone(a.details && a.details.departure_timezone))
    .sort(sortActs);
  if (flights.length) return flights[0].details.departure_timezone;
  return validZone(trip && trip.timezone) || validZone(fallback);
}

/** The local date a day's briefing is sent on: that day, or the one before. */
export function sendDate(mode, day) {
  return mode === 'evening' ? addDays(day, -1) : day;
}

/**
 * Whether a day's briefing is due at `at`, read on the clock in `zone`. The
 * schedule runs every quarter of an hour, so a briefing set for 6:40 goes on
 * the 6:45 run: within fifteen minutes of its time, never before it.
 *
 * Its window runs on past midnight: one set for 11:50pm is first due on the
 * 12am run, when the date on the clock is already the next one, and would
 * otherwise never go. (The send log is per day, so it still goes once.)
 */
export function isDue({ mode, hour, minute: setMinute = 0 }, day, zone, at = new Date()) {
  if (mode !== 'morning' && mode !== 'evening') return false;
  if (!validZone(zone) || !Number.isInteger(hour)) return false;
  const { date, minute } = zonedNow(zone, at);
  const on = sendDate(mode, day);
  const now = date === on ? minute : date === addDays(on, 1) ? minute + 24 * 60 : -1;
  const from = hour * 60 + (Number.isInteger(setMinute) ? setMinute : 0);
  return now >= 0 && now >= from && now < from + WINDOW_MINUTES;
}

/**
 * The trip's days that could be due around `at`: two either side of the UTC
 * date covers every zone on earth and the evening-before send.
 */
export function candidateDays(trip, at = new Date()) {
  if (!trip || !trip.start_date) return [];
  const today = at.toISOString().slice(0, 10);
  const lo = addDays(today, -2);
  const hi = addDays(today, 2);
  return dayRange(trip.start_date, trip.end_date || trip.start_date).filter((d) => d >= lo && d <= hi);
}

/**
 * The day a preview shows: today on a trip that is on, else the first day of
 * the next trip, else the first day of the latest one, so there is always
 * something to look at. `trips` are rows with start_date and end_date.
 */
export function previewDay(trips, today) {
  const dated = (trips || []).filter((t) => t && t.start_date)
    .map((t) => ({ trip: t, end: t.end_date && t.end_date >= t.start_date ? t.end_date : t.start_date }));
  const on = dated.find(({ trip, end }) => trip.start_date <= today && today <= end);
  if (on) return { trip: on.trip, day: today };
  const next = dated.filter(({ trip }) => trip.start_date > today)
    .sort((a, b) => (a.trip.start_date < b.trip.start_date ? -1 : 1))[0];
  if (next) return { trip: next.trip, day: next.trip.start_date };
  const last = dated.sort((a, b) => (a.trip.start_date > b.trip.start_date ? -1 : 1))[0];
  return last ? { trip: last.trip, day: last.trip.start_date } : null;
}
