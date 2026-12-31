/*
 * Where stops are and how far apart, as plain arithmetic.
 *
 * On its own because lib/geo.js, where this used to live, is a browser file
 * ('use client'): a route handler that calls a function from one gets a
 * placeholder that throws, and the travel check (lib/travelFit.js) measures
 * the same hops on the server that the itinerary draws in the browser.
 * lib/geo.js passes these on, so nothing in the browser changed.
 */

/** Great-circle distance in km. */
export function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export const isPoint = (lat, lng) => Number.isFinite(lat) && Math.abs(lat) <= 90
  && Number.isFinite(lng) && Math.abs(lng) <= 180;

/** Where an activity is pinned, or null: for a journey, where it sets off. */
export function pinOf(a) {
  return a && isPoint(a.lat, a.lng) ? { lat: a.lat, lng: a.lng } : null;
}

/**
 * The far end of a journey, as written on it: a flight's "To", a taxi's drop
 * off. Every mode keeps that end in details.to (lib/transport).
 */
export function arrivalText(a) {
  return a && a.category === 'transport' ? String(a.details?.to || '').trim() : '';
}

/**
 * Where an activity leaves you.
 *
 * Most things finish where they are pinned. A flight, train or transfer is
 * pinned where it departs, so it finishes at its arrival pin, which is only
 * believed while it was found for the words in "To" now. With no such pin,
 * where it finishes is unknown, not where it set off: the way to Ginza after
 * NH804 starts at Narita, not at Changi.
 */
export function activityEnd(a) {
  if (!a) return null;
  if (arrivalText(a)) {
    const pin = a.details._arrive;
    return pin && pin.q === arrivalText(a) && isPoint(pin.lat, pin.lng)
      ? { lat: pin.lat, lng: pin.lng } : null;
  }
  return pinOf(a);
}

/** Only adjacent, located activities on the same day describe a transfer. */
export function activityDistance(from, to) {
  if (!from?.day || from.day !== to?.day || !to || !isPoint(to.lat, to.lng)) return null;
  const start = activityEnd(from);
  return start ? haversine(start.lat, start.lng, to.lat, to.lng) : null;
}

/**
 * Each stop's pin and, for a journey, where it arrives, by id. The trip
 * editor is sent this beside the stops rather than on them: it measures the
 * way between them, and the model has no use for coordinates.
 */
export function stopPoints(activities) {
  return Object.fromEntries((Array.isArray(activities) ? activities : [])
    .filter((a) => a && a.id != null && (pinOf(a) || activityEnd(a)))
    .map((a) => [a.id, {
      at: pinOf(a), ...(arrivalText(a) ? { arrive: activityEnd(a) } : {}),
    }]));
}
