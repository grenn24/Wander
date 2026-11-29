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
