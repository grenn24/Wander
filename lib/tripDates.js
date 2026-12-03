import { itineraryEntries } from './lodging.js';

/*
 * Days that have something planned and would fall outside new trip dates.
 *
 * Stays count on their check-in and checkout days, as the itinerary lists
 * them. Days already outside the trip are left out: the itinerary shows those
 * on their own already, and this is about what the change would do.
 */
export function droppedDays({ activities, days, start, end }) {
  if (!start || !end) return [];
  const inTrip = new Set(days || []);
  const out = new Set();
  for (const e of itineraryEntries(activities || [])) {
    if (e.day && inTrip.has(e.day) && (e.day < start || e.day > end)) out.add(e.day);
  }
  return [...out].sort();
}
