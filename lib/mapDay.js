import { activityDistance } from './geo.js';
import { morningStart } from './lodging.js';
import { sortActs } from './util.js';

/*
 * Which day the trip map opens on.
 *
 * The one asked for by address (?day=, the itinerary's Map button) wins, and
 * 'all' is a day like any other there. Otherwise today, while the trip is on —
 * the map is most used standing in the street — and the first day before it
 * starts or after it ends, since a whole trip at once was the view nobody
 * could read. `placeDays` (a Set) are the days with somewhere to be on them,
 * so the first day that is only a flight out is passed over.
 *
 * `today` is the trip's own date (public/trip-time clockAt(...).day), the same
 * one the itinerary marks as Today, so the two never disagree.
 */
export function openingDay(days, today, asked, placeDays = null) {
  if (asked === 'all') return 'all';
  if (asked && days.includes(asked)) return asked;
  if (today && days.includes(today)) return today;
  // A first day that is only the flight out would open on the airport at home.
  const first = placeDays ? days.find((d) => placeDays.has(d)) : null;
  return first || days[0] || 'all';
}

/**
 * Where each day's way to its first stop starts: the stay slept in the night
 * before (lib/lodging morningStart), by that first stop's id, as the itinerary
 * has it. `stops` are the ones on the map, in the order they are listed.
 *
 * None where the first stop is in the hotel itself, where a journey the map
 * has no place for comes first (the way from the hotel was to that, not to
 * where it went), or where the first stop is a journey from another part of
 * the world, which nobody reached from the hotel.
 */
export function morningStarts(stops, activities, unplaced = []) {
  const out = {};
  let day = null;
  stops.forEach((a) => {
    if (a.day === day) return;
    day = a.day;
    const home = morningStart(activities, a.day, a);
    const km = activityDistance(home, a);
    if (km == null || km < 0.05 || (km > 300 && a.category === 'transport')) return;
    if (unplaced.some((u) => u.day === a.day && u.category === 'transport' && sortActs(u, a) < 0)) return;
    out[a.id] = home;
  });
  return out;
}

/**
 * The stop still to come on a day being lived: the first whose start is at
 * or after `minute` (minutes after midnight, the trip's clock). Stops without
 * a time are passed over, since nobody can say whether they are next.
 */
export function nextStop(stops, minute, toMinutes) {
  let best = null;
  stops.forEach((a) => {
    const at = toMinutes(a.start_time);
    if (at == null || at < minute) return;
    if (!best || at < best.at) best = { id: a.id, at };
  });
  return best ? best.id : null;
}
