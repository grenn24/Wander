import { CATEGORIES, categoryOf } from './util.js';
import { TRANSPORT, transportOf } from './transport.js';

/*
 * The itinerary narrowed to some kinds of activity: only the flights, only
 * where you eat.
 *
 * A kind is an activity's category, except that transport is split by how it
 * travels. "Transport" alone would put the airport run, the Shinkansen and the
 * ferry in with the flights, and the flights are what someone asking for this
 * wants to see:
 *
 *   'food', 'sightseeing', …   a category (lib/util CATEGORIES)
 *   'transport:flight', …      a transport mode (lib/transport TRANSPORT)
 *   'transport'                transport with no mode, or one no longer known
 *
 * Unlike the map's filter (lib/mapFilter), this is a list of what is SHOWN,
 * because the question is "show me the flights", not "hide everything else".
 * The empty list is everything.
 */

// Said of a whole list of them, so mostly plural; a mode added to TRANSPORT
// later still gets a chip, under its own label, until it is given one here.
const PLURAL = {
  activity: 'Activities',
  flight: 'Flights',
  train: 'Trains',
  bus: 'Buses and coaches',
  ferry: 'Ferries and boats',
  car: 'Cars and taxis',
  transfer: 'Transfers and walks',
};

/** Every kind, in the order the app lists categories, with transport's modes in its place. */
export const KINDS = CATEGORIES.flatMap((c) => (c.id === 'transport'
  ? [
    ...TRANSPORT.map((t) => ({ key: `transport:${t.id}`, label: PLURAL[t.id] || t.label, category: 'transport', mode: t.id })),
    { key: 'transport', label: 'Other transport', category: 'transport', mode: null },
  ]
  : [{ key: c.id, label: PLURAL[c.id] || c.label, category: c.id, mode: null }]));

/** The kind of an activity, or of the stay a check-in or checkout entry comes from. */
export function kindOf(a) {
  const act = (a && a._source) || a;
  const category = categoryOf(act && act.category).id;
  if (category !== 'transport') return category;
  const mode = transportOf(act.subtype);
  return mode ? `transport:${mode.id}` : 'transport';
}

/**
 * The kinds this trip has, each with how many of its activities are of it. A
 * stay is one activity however many entries it makes on the page.
 */
export function tripKinds(activities) {
  const n = new Map();
  (activities || []).forEach((a) => {
    const k = kindOf(a);
    n.set(k, (n.get(k) || 0) + 1);
  });
  const have = KINDS.filter((k) => n.has(k.key)).map((k) => ({ ...k, count: n.get(k.key) }));
  // "Other" than what? With no flight or train beside it, it is just transport.
  const modes = have.some((k) => k.category === 'transport' && k.mode);
  return have.map((k) => (k.key === 'transport' && !modes ? { ...k, label: 'Transport' } : k));
}

/** Whether an entry is shown under the kinds picked. */
export function showsKind(only, a) {
  if (!only || !only.length) return true;
  return only.includes(kindOf(a));
}

/** A kind picked, or put back. */
export function toggleKind(only, key) {
  const list = only || [];
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/*
 * The kinds picked that the trip still has. A filter for flights, kept from
 * before the one flight was deleted, would show an empty page with nothing lit
 * to say why.
 */
export function liveKinds(only, kinds) {
  const have = new Set((kinds || []).map((k) => k.key));
  return (only || []).filter((k) => have.has(k));
}

/*
 * Kept for the trip in this browser tab, so the map and back, or a reload,
 * does not undo it. Only for the tab, as the map's is: a filter that outlived
 * it would open the itinerary a week later with most of the trip missing.
 */
const storeKey = (tripId) => `wander:itinerary-kinds:${tripId}`;

export function readKinds(tripId) {
  if (!tripId || typeof sessionStorage === 'undefined') return [];
  try {
    const list = JSON.parse(sessionStorage.getItem(storeKey(tripId)) || '[]');
    return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export function writeKinds(tripId, only) {
  if (!tripId || typeof sessionStorage === 'undefined') return;
  try {
    if (only && only.length) sessionStorage.setItem(storeKey(tripId), JSON.stringify(only));
    else sessionStorage.removeItem(storeKey(tripId));
  } catch {
    // Private mode or a full store: the filter still works for this visit.
  }
}
