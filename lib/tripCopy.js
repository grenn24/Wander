/*
 * A trip's own fields as the trip dialog hands them over, and a trip's stops
 * copied into another trip.
 *
 * Both used to be written out inline where they were used. The dialog's fields
 * were normalised twice, once by the trips list and once by the trip itself,
 * and the list's copy only ever inserted, so "Edit details" from a trip's row
 * menu made a second trip instead of changing the first. The copy of a trip's
 * stops picked its columns by hand and left out the pins, the booking
 * references and the groups, so a duplicated trip had to look every stop up on
 * the map again (a billed search each) and came back flattened.
 */

import { todayISO } from './util.js';

/** The columns the trip dialog edits, cleaned for a write. */
export function tripPayload(d, at = new Date()) {
  const draft = d || {};
  const start = draft.start_date || todayISO();
  const end = draft.end_date && draft.end_date >= start ? draft.end_date : start;
  return {
    name: String(draft.name || '').trim() || 'Untitled trip',
    destination: draft.destination || '',
    start_date: start,
    end_date: end,
    currency: draft.currency || 'SGD',
    timezone: draft.timezone || null,
    budget: draft.budget === '' || draft.budget == null ? null : Number(draft.budget),
    updated_at: at.toISOString(),
  };
}

/** What a copy of a trip's stops reads from the original. */
export const COPIED_ACTIVITY_COLUMNS = [
  'id', 'day', 'start_time', 'end_time', 'title', 'category', 'location', 'lat', 'lng',
  'cost', 'booking_ref', 'notes', 'place_id', 'photo_ref', 'sort_order', 'subtype', 'details', 'parent_id',
].join(', ');

/**
 * The stops of one trip as new rows of another.
 *
 * Every row gets an id of its own, and a stop inside a group points at its
 * group's new id, so the copy is grouped the way the original was. Left behind
 * on purpose: a calendar event id (two rows on one Google event would write
 * over each other on the next push) and a saved train route, which names the
 * stop before it by its old id.
 */
export function copyActivities(rows, tripId, newId = () => crypto.randomUUID()) {
  const list = (rows || []).filter(Boolean);
  const ids = new Map(list.map((a) => [String(a.id), newId()]));
  return list.map(({
    id, parent_id: parent, google_event_id: _event, transit_pick: _pick,
    created_at: _c, updated_at: _u, trip_id: _t, ...rest
  }) => ({
    ...rest,
    id: ids.get(String(id)),
    trip_id: tripId,
    parent_id: parent != null && ids.has(String(parent)) ? ids.get(String(parent)) : null,
  }));
}

/** An activity copied within its own trip: the same, less what only the original may hold. */
export function activityCopy(act) {
  const {
    id: _id, created_at: _c, updated_at: _u, google_event_id: _event, transit_pick: _pick, ...rest
  } = act || {};
  return rest;
}
