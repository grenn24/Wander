/*
 * A proposed change to a stop, edited before it is applied.
 *
 * The Assistant's proposal lists edits (lib/tripEdits.js ops). The traveller
 * can open one in the stop editor (components/ActivityModal.jsx), as the
 * stop will be once it is applied, fix what is wrong, and have the edit
 * rewritten to say exactly that:
 *
 *   draftFromOp  the stop as the editor opens it: a new stop as proposed, or
 *                a planned stop with the proposed edit already made.
 *   opFromDraft  the edit again from what they saved: a new stop's fields,
 *                or only what differs from the planned stop (null if nothing).
 *
 * Nothing here saves. Apply runs the edits as before (lib/tripChanges.js).
 */
import { onlySet, withNote } from './tripChanges.js';

const hm = (x) => (x ? String(x).slice(0, 5) : '');
const set = (v) => v != null && v !== '';
const words = (v) => String(v == null ? '' : v).trim();
const same = (a, b) => words(a).toLowerCase() === words(b).toLowerCase();
const amount = (v) => {
  const n = Number(v || 0);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};
const pinned = (d) => d && d.lat !== null && d.lat !== '' && d.lng !== null && d.lng !== ''
  && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng));
// A place picked from the editor's suggestions: its pin and its identity.
const pinOf = (d) => (pinned(d) ? {
  lat: Number(d.lat), lng: Number(d.lng), place_id: d.place_id || null, photo_ref: d.photo_ref || null,
} : {});

/** Which proposed edits the stop editor can open: a new stop, or an edit to one still planned. */
export function editableOp(op, activities = []) {
  if (!op) return false;
  if (op.kind === 'add_activity') return true;
  return op.kind === 'update_activity' && activities.some((a) => String(a.id) === String(op.activity_id));
}

/** The stop as the editor opens it, the proposed edit made. */
export function draftFromOp(op, stop = null, trip = null) {
  if (op.kind === 'add_activity') {
    return {
      day: op.day || (trip && trip.start_date) || '',
      title: op.title || '',
      start_time: op.start_time || null,
      end_time: op.end_time || null,
      category: op.category || 'sightseeing',
      subtype: op.category === 'transport' ? op.subtype || null : null,
      details: onlySet(op.details),
      location: op.location || '',
      lat: pinned(op) ? Number(op.lat) : null,
      lng: pinned(op) ? Number(op.lng) : null,
      place_id: op.place_id || null,
      photo_ref: op.photo_ref || null,
      cost: amount(op.cost),
      notes: op.notes || '',
      booking_ref: op.booking_ref || '',
    };
  }
  const t = stop || {};
  const moved = op.location != null && !same(op.location, t.location);
  return {
    ...t,
    day: op.day || t.day,
    title: set(op.title) ? op.title : t.title,
    start_time: op.start_time != null ? op.start_time || null : t.start_time,
    end_time: op.end_time != null ? op.end_time || null : t.end_time,
    category: op.category || t.category,
    subtype: op.subtype || t.subtype || null,
    details: op.details ? { ...(t.details || {}), ...onlySet(op.details) } : (t.details || {}),
    location: op.location != null ? op.location : t.location || '',
    // A new place drops the old pin, as applying it would (lib/tripChanges.js).
    ...(moved ? {
      lat: pinned(op) ? Number(op.lat) : null,
      lng: pinned(op) ? Number(op.lng) : null,
      place_id: op.place_id || null,
      photo_ref: op.photo_ref || null,
    } : {}),
    cost: op.cost != null ? amount(op.cost) : t.cost,
    notes: op.notes != null ? (op.notes_whole ? op.notes : withNote(t, op.notes)) : t.notes || '',
    booking_ref: op.booking_ref || t.booking_ref || '',
  };
}

/**
 * The proposed edit, rewritten from what the editor saved. A new stop takes
 * every field; an edit to a planned stop carries only what now differs from
 * it, in the editor's own shape (null for "leave as it is"), or is null when
 * nothing does. `edited` marks it as the traveller's, for the Assistant.
 */
export function opFromDraft(op, d, stop = null) {
  const { lat, lng, place_id: placeId, photo_ref: photoRef, notes_whole: whole, ...base } = op;
  if (op.kind === 'add_activity') {
    const moved = !same(d.location, op.location);
    return {
      ...base,
      day: d.day || op.day || null,
      title: words(d.title) || op.title || 'Untitled',
      start_time: d.start_time || null,
      end_time: d.end_time || null,
      category: d.category || op.category || 'sightseeing',
      subtype: d.category === 'transport' ? d.subtype || null : null,
      details: Object.keys(onlySet(d.details)).length ? d.details : null,
      location: words(d.location),
      // A place they named themselves: theirs to choose the branch of.
      named_place: moved ? true : op.named_place === true,
      cost: amount(d.cost),
      notes: d.notes || '',
      booking_ref: words(d.booking_ref) || null,
      ...pinOf(d),
      edited: true,
    };
  }

  const t = stop || {};
  const out = {
    ...base,
    day: null,
    title: null,
    start_time: null,
    end_time: null,
    category: null,
    subtype: null,
    details: null,
    location: null,
    named_place: false,
    cost: null,
    notes: null,
    booking_ref: null,
  };
  let changed = false;
  if (d.day && d.day !== t.day) { out.day = d.day; changed = true; }
  if (words(d.title) && words(d.title) !== words(t.title)) { out.title = words(d.title); changed = true; }
  // An empty time clears it (lib/entryShape.js saves '' as none); null leaves it.
  if (hm(d.start_time) !== hm(t.start_time)) { out.start_time = d.start_time || ''; changed = true; }
  if (hm(d.end_time) !== hm(t.end_time)) { out.end_time = d.end_time || ''; changed = true; }
  if (d.category && d.category !== t.category) { out.category = d.category; changed = true; }
  if (d.category === 'transport' && (d.subtype || null) !== (t.subtype || null)) { out.subtype = d.subtype || null; changed = true; }
  if (JSON.stringify(onlySet(d.details)) !== JSON.stringify(onlySet(t.details))) { out.details = d.details || {}; changed = true; }
  if (!same(d.location, t.location)) {
    out.location = words(d.location);
    // Still the place proposed: as the Assistant named it, and pinned if it was.
    const asProposed = op.location != null && same(d.location, op.location);
    out.named_place = asProposed ? op.named_place === true : true;
    Object.assign(out, pinned(d) ? pinOf(d) : asProposed ? pinOf(op) : {});
    changed = true;
  }
  if (amount(d.cost) !== amount(t.cost)) { out.cost = amount(d.cost); changed = true; }
  // Their notes as written, in place of the stop's: not a line added under them.
  if (words(d.notes) !== words(t.notes)) { out.notes = d.notes || ''; out.notes_whole = true; changed = true; }
  if (words(d.booking_ref) && words(d.booking_ref) !== words(t.booking_ref)) { out.booking_ref = words(d.booking_ref); changed = true; }
  return changed ? { ...out, edited: true } : null;
}
