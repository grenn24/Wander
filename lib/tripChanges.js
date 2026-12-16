import { LODGING_KEYS, cleanLodging, moveStay } from './lodging.js';
import { canGroup, groupDay } from './groups.js';

/**
 * Carrying out edits a traveller has approved.
 *
 * The editor (lib/tripEdits.js) proposes; this is what happens after the
 * Apply button, wherever it was pressed — the command bar or a chat with the
 * Assistant. One path, so an edit lands the same way from either, and nothing
 * here runs before someone has seen the list.
 */

/**
 * The keys that were actually set, out of a shape that always carries all.
 *
 * Strict schemas require every property, so a request to set one gate arrives
 * with eleven nulls beside it. Writing those through would blank fields nobody
 * asked about.
 */
export function onlySet(details) {
  if (!details || typeof details !== 'object') return {};
  return Object.entries(details).reduce((o, [k, v]) => {
    const val = String(v == null ? '' : v).trim();
    return val || (LODGING_KEYS.includes(k) && v === '') ? { ...o, [k]: val } : o;
  }, {});
}

/**
 * A stop's notes after an edit gives some. The editor is shown a hotel stay's
 * notes (lib/tripEdits.js, editActivities) and may rewrite those; any other
 * stop's it never saw, so what it sends is a line added under them, not a
 * replacement for words it could not read. An empty string clears them.
 */
export function withNote(target, notes) {
  const line = String(notes == null ? '' : notes).trim();
  if (!line || (target && target.category === 'lodging')) return line;
  const had = String((target && target.notes) || '').trim();
  // Already the old notes with the line under them (edit_many, expanded).
  if (!had || line.startsWith(had)) return line;
  return had.includes(line) ? had : [had, line].join('\n');
}

/** Nudge a HH:MM by some minutes, staying inside the day. */
export function shiftTime(t, minutes) {
  if (!t) return null;
  const [h, m] = String(t).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  // Clamped rather than rolled over: a stop that silently moves to tomorrow is
  // a worse surprise than one pinned to the end of today.
  const total = Math.max(0, Math.min(23 * 60 + 59, (h * 60) + m + minutes));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/**
 * Bulk operations name an intent; this turns one into the edits that carry it
 * out. Doing the expansion here rather than asking the model to enumerate it
 * is the difference between one operation and fifty — and fifty was what kept
 * running long requests out of room.
 */
export function expand(op, activities) {
  const onDay = (day) => activities.filter((a) => a.day === day);

  if (op.kind === 'shift_times') {
    const scope = op.day ? onDay(op.day) : activities;
    const by = op.minutes || 0;
    if (!by) return [];
    return scope
      .filter((a) => a.start_time || a.end_time)
      .map((a) => ({
        kind: 'update_activity',
        activity_id: a.id,
        start_time: shiftTime(a.start_time, by),
        end_time: shiftTime(a.end_time, by),
      }));
  }

  if (op.kind === 'clear_day') {
    return onDay(op.day).map((a) => ({ kind: 'delete_activity', activity_id: a.id }));
  }

  if (op.kind === 'edit_many') {
    return (op.items || []).map((it) => {
      const target = activities.find((a) => String(a.id) === String(it.activity_id));
      if (!target) return null;
      let notes = null;
      if (it.note_add) {
        /*
         * Appended, never substituted. The model is not told what an activity
         * already says, so letting it write the notes field outright would
         * quietly replace whatever was there — and "add the train line" is not
         * a request to delete the booking reference someone typed last week.
         */
        const had = (target.notes || '').trim();
        const line = it.note_add.trim();
        notes = !had ? line : had.includes(line) ? had : [had, line].join('\n');
      }
      return {
        kind: 'update_activity',
        activity_id: it.activity_id,
        notes,
        start_time: it.start_time || null,
        end_time: it.end_time || null,
        cost: it.cost == null ? null : it.cost,
        subtype: it.subtype || null,
        details: it.details || null,
      };
    }).filter(Boolean);
  }

  if (op.kind === 'move_day') {
    if (!op.to_day) return [];
    // A stop inside another goes with it; moved on its own it would leave it.
    const held = new Set(groupDay(onDay(op.day)).tops.flatMap((g) => g.kids));
    return onDay(op.day).filter((a) => !held.has(a))
      .map((a) => ({ kind: 'move_activity', activity_id: a.id, day: op.to_day }));
  }

  return [op];
}

/** Every proposed operation, as the single edits it lands on. */
export function expandAll(ops, activities) {
  return (ops || []).flatMap((o) => expand(o, activities));
}

/**
 * Where an edit already knows its spot: a flight the editor matched is
 * pinned at its airport (lib/realFlights.js), and a place the traveller
 * picked while editing the proposal keeps the place it is (lib/proposalEdits.js).
 * Neither needs a lookup.
 */
export function alreadyPinned(op) {
  if (!op || !Number.isFinite(op.lat) || !Number.isFinite(op.lng)) return null;
  return {
    lat: op.lat, lng: op.lng, label: op.location || '', place_id: op.place_id || null, photo_ref: op.photo_ref || null,
  };
}

/**
 * The new and changed places among some edits, to be looked up before
 * anything is saved, and the destination to look them up near.
 */
export function placesToLookUp(expanded, activities, trip) {
  const byId = new Map(activities.map((a) => [String(a.id), a]));
  let destination = (trip && trip.destination) || '';
  expanded.forEach((op) => {
    if (op.kind === 'update_trip' && op.destination != null) destination = op.destination;
  });

  const targets = [];
  expanded.forEach((op, opIndex) => {
    if (alreadyPinned(op)) return;
    let target;
    if (op.kind === 'add_activity') {
      target = {
        id: `op-${opIndex}`, query: op.location, title: op.title,
        category: op.category, day: op.day || trip.start_date,
        named: op.named_place === true,
      };
    } else if (op.kind === 'update_activity' && op.location != null) {
      const current = byId.get(String(op.activity_id));
      const changed = current && String(op.location || '').trim().toLowerCase()
        !== String(current.location || '').trim().toLowerCase();
      if (changed) {
        target = {
          id: `op-${opIndex}`, query: op.location, title: op.title || current.title,
          category: op.category || current.category, day: op.day || current.day,
          named: op.named_place === true,
        };
      }
    }
    if (target && String(target.query || '').trim()) targets.push(target);
  });
  return { targets, destination };
}

/**
 * What the place lookup came back with: the places it was sure of, and the
 * ones with several plausible matches that a person has to choose between.
 *
 * Which branch is a question only for a place the traveller named: they know
 * which one they meant. A venue the editor chose is the editor's to settle, so
 * it takes the match the lookup ranked first, or, when the ranking trusted none
 * of them, keeps its words without a pin, as "None of these" would have.
 */
export function splitPlaceMatches(results, targets) {
  const resolved = {};
  const uncertain = [];
  (results || []).forEach((result) => {
    if (!result.found) {
      resolved[result.id] = null;
      return;
    }
    const request = targets.find((item) => item.id === result.id);
    const several = result.ambiguous && Array.isArray(result.candidates)
      && result.candidates.length;
    if (several && request && !request.named) {
      resolved[result.id] = result.confidence === 'low' ? null : result;
    } else if (several) {
      uncertain.push({
        id: result.id,
        title: request ? request.title : 'Activity',
        category: (request && request.category) || 'other',
        query: request ? request.query : '',
        reason: result.resolution_reason || '',
        candidates: result.candidates,
      });
    } else {
      resolved[result.id] = result;
    }
  });
  return { resolved, uncertain };
}

/** The places someone chose, folded into the ones that were already sure. */
export function withChosenPlaces(resolved, items, selected) {
  const out = { ...resolved };
  items.forEach((item) => {
    const choice = selected[item.id];
    out[item.id] = choice === '__none__'
      ? null : item.candidates.find((candidate) => candidate.place_id === choice) || null;
  });
  return out;
}

/**
 * Write a fully reviewed proposal. No trip mutation happens before this.
 *
 * `api` is the trip's own save functions (TripProvider): addActivities,
 * updateTrip, deleteActivity, moveActivity, saveActivity. Resolves to how many
 * changes were made. `touched`, when given, is filled with where they landed:
 * { id, day } for each stop added or changed, { id: null, day } for a removal,
 * so the itinerary can be opened on them.
 */
export async function applyChanges({
  expanded, resolved = {}, activities, trip, api, newId = () => crypto.randomUUID(), touched = null,
}) {
  const mark = (id, day) => { if (touched) touched.push({ id: id == null ? null : String(id), day: day || null }); };
  const byId = new Map(activities.map((a) => [String(a.id), a]));
  const additions = [];
  // Grouping waits for everything else: the stop it names may be added or
  // moved by an edit further down the list.
  const grouping = [];
  let done = 0;

  /*
   * Groups as they stand (lib/groups.js): which stops hold others, and where
   * every stop is by the time the edits before it have run.
   */
  const kidsOf = new Map();
  const holderOf = new Map();
  [...new Set(activities.map((a) => a.day))].forEach((day) => {
    groupDay(activities.filter((a) => a.day === day)).tops.forEach((g) => {
      if (!g.kids.length) return;
      kidsOf.set(String(g.a.id), g.kids);
      g.kids.forEach((k) => holderOf.set(String(k.id), String(g.a.id)));
    });
  });
  const dayOf = new Map(activities.map((a) => [String(a.id), a.day]));
  const movesTo = new Map(expanded.filter((op) => op.kind === 'move_activity')
    .map((op) => [String(op.activity_id), op.day]));
  const landed = (id, day) => {
    dayOf.set(String(id), day);
    (kidsOf.get(String(id)) || []).forEach((k) => dayOf.set(String(k.id), day));
  };

  for (let opIndex = 0; opIndex < expanded.length; opIndex += 1) {
    const op = expanded[opIndex];
    const place = resolved[`op-${opIndex}`] || alreadyPinned(op);
    if (op.kind === 'group_activity') {
      grouping.push(op);
    } else if (op.kind === 'add_activity') {
      additions.push({
        // Its id is chosen here so a stop added in the same answer can name
        // it as the one it sits inside.
        id: newId(),
        inside: op.inside || null,
        day: op.day || trip.start_date,
        title: op.title || 'Untitled',
        start_time: op.start_time,
        end_time: op.end_time,
        category: op.category || 'sightseeing',
        subtype: op.category === 'transport' ? op.subtype || null : null,
        details: op.category === 'lodging' ? cleanLodging({ check_in_date: '', ...onlySet(op.details) })
          : op.category === 'transport' ? onlySet(op.details) : {},
        location: (place && place.label) || op.location || '',
        lat: place ? place.lat : null,
        lng: place ? place.lng : null,
        place_id: place ? place.place_id : null,
        photo_ref: place ? place.photo_ref : null,
        cost: op.cost || 0,
        notes: op.notes || '',
        booking_ref: op.booking_ref || '',
      });
      mark(additions[additions.length - 1].id, additions[additions.length - 1].day);
      done += 1;
    } else if (op.kind === 'update_trip') {
      const patch = {};
      if (op.trip_name) patch.name = op.trip_name;
      if (op.destination != null) patch.destination = op.destination;
      if (op.start_date) patch.start_date = op.start_date;
      if (op.end_date) patch.end_date = op.end_date;
      if (op.currency) patch.currency = op.currency;
      if (op.timezone) patch.timezone = op.timezone;
      if (op.budget != null) patch.budget = op.budget;
      if (Object.keys(patch).length) {
        await api.updateTrip(patch); // eslint-disable-line no-await-in-loop
        done += 1;
      }
    } else {
      const target = byId.get(String(op.activity_id));
      if (!target) continue;
      const id = String(target.id);
      if (op.kind === 'delete_activity') {
        await api.deleteActivity(target); // eslint-disable-line no-await-in-loop
        mark(null, target.day);
      } else if (op.kind === 'move_activity') {
        mark(id, op.day);
        // Its group's stop moves it already; moved again on its own, it
        // would leave the group it was just carried along with.
        const holder = holderOf.get(id);
        if (!(holder && op.day && movesTo.get(holder) === op.day)) {
          await api.moveActivity(target, op.day); // eslint-disable-line no-await-in-loop
        }
        landed(id, op.day);
      } else {
        // A new day for a stop that holds others is a move first, which
        // takes them along; the rest of the edit is saved after it.
        if (op.day && op.day !== target.day && kidsOf.has(id)) {
          await api.moveActivity(target, op.day); // eslint-disable-line no-await-in-loop
        }
        if (op.day) landed(id, op.day);
        const patch = { ...target };
        if (op.title != null) patch.title = op.title;
        if (op.start_time !== null) patch.start_time = op.start_time;
        if (op.end_time !== null) patch.end_time = op.end_time;
        if (op.category != null) patch.category = op.category;
        if (op.subtype != null) patch.subtype = op.subtype;
        /*
         * Merged, not replaced. Setting the gate on a flight should not
         * wipe the seat number somebody typed last week, and the model is
         * only ever told to send what it means to change.
         */
        if (op.details) {
          patch.details = { ...(target.details || {}), ...onlySet(op.details) };
        }
        if (op.location != null) {
          const changed = String(op.location || '').trim().toLowerCase()
            !== String(target.location || '').trim().toLowerCase();
          patch.location = op.location;
          if (changed) {
            // An address and its pin are one fact. Keeping the old pin
            // after changing only the text makes the map confidently wrong.
            patch.lat = null;
            patch.lng = null;
            patch.place_id = null;
            patch.photo_ref = null;
            if (place) {
              patch.lat = place.lat;
              patch.lng = place.lng;
              patch.place_id = place.place_id || null;
              patch.photo_ref = place.photo_ref || null;
              patch.location = place.label || op.location;
            }
          }
        }
        if (op.cost != null) patch.cost = op.cost;
        // Notes the traveller rewrote while reviewing replace the stop's own.
        if (op.notes != null) patch.notes = op.notes_whole ? String(op.notes) : withNote(target, op.notes);
        if (op.booking_ref) patch.booking_ref = op.booking_ref;
        if (op.day) {
          patch.day = op.day;
          if (!op.details) Object.assign(patch, moveStay(target, op.day));
        }
        await api.saveActivity(patch); // eslint-disable-line no-await-in-loop
        mark(id, patch.day);
      }
      done += 1;
    }
  }

  /*
   * The stop one names as its group, if it can be one: on the same day, able
   * to hold stops (no stay, no journey) and not inside another itself. By id
   * from the listing, else by title — a stop added in this answer first, as
   * the editor is told, then one already there.
   */
  const same = (s) => String(s || '').normalize('NFKC').trim().toLowerCase();
  const homeFor = (inside, day, selfId) => {
    if (!inside || !day) return null;
    const holds = (h, hDay, hInside) => h && String(h.id) !== String(selfId) && hDay === day
      && canGroup(h) && !hInside;
    const known = byId.get(String(inside));
    if (known) return holds(known, dayOf.get(String(known.id)), holderOf.has(String(known.id))) ? known.id : null;
    const added = additions.find((a) => same(a.title) === same(inside) && holds(a, a.day, a.inside));
    if (added) return added.id;
    const there = activities.find((a) => same(a.title) === same(inside)
      && holds(a, dayOf.get(String(a.id)), holderOf.has(String(a.id))));
    return there ? there.id : null;
  };

  if (additions.length) {
    const homes = additions.map((a) => (canGroup(a) ? homeFor(a.inside, a.day, a.id) : null));
    await api.addActivities(additions.map(({ inside, ...a }, i) => (
      homes[i] ? { ...a, parent_id: homes[i] } : a
    )));
  }

  for (let k = 0; k < grouping.length; k += 1) {
    const op = grouping[k];
    const target = byId.get(String(op.activity_id));
    const id = String((target || {}).id);
    // A stop that holds others stays where it is: one level only.
    if (!target || !api.setActivityGroup || !canGroup(target) || (op.inside && kidsOf.has(id))) continue;
    const home = op.inside ? homeFor(op.inside, dayOf.get(id), id) : null;
    if (op.inside && !home) continue;
    await api.setActivityGroup(target.id, home); // eslint-disable-line no-await-in-loop
    mark(id, dayOf.get(id));
    done += 1;
  }
  return done;
}

/*
 * What an edit to a planned stop sets, each with the keys that travel with
 * it: a place brings its pin, notes say whether they replace the old ones.
 */
const STOP_FIELDS = {
  day: [], title: [], start_time: [], end_time: [], category: [], subtype: [], details: [],
  location: ['lat', 'lng', 'place_id', 'photo_ref', 'named_place'],
  cost: [], notes: ['notes_whole'], booking_ref: [],
};

/**
 * Edits to the same planned stop, made one edit. The editor can send the
 * venue in one edit and the seat notes in another, and side by side they
 * read as the stop twice. Joined only when they set different fields and no
 * other edit to that stop (or bulk edit) comes between, so applying the joined edit lands
 * exactly as the two would. Anything else is left as it came.
 */
export function joinStopEdits(ops) {
  const list = Array.isArray(ops) ? ops : [];
  const sets = (op) => Object.keys(STOP_FIELDS).filter((k) => op[k] != null);
  const out = [];
  const open = new Map(); // stop id -> where its edit is in `out`, while it can still take more
  for (const op of list) {
    const id = op && op.activity_id != null ? String(op.activity_id) : null;
    const at = id != null ? open.get(id) : undefined;
    if (op && op.kind === 'update_activity' && at !== undefined) {
      const was = out[at];
      const mine = sets(op);
      if (!mine.some((k) => was[k] != null)) {
        const next = { ...was };
        for (const k of mine) {
          next[k] = op[k];
          for (const c of STOP_FIELDS[k]) if (op[c] !== undefined) next[c] = op[c];
        }
        if (op.edited) next.edited = true;
        out[at] = next;
        continue;
      }
    }
    // A bulk edit can reach any stop: nothing joins across one.
    if (id != null) open.delete(id); else open.clear();
    out.push(op);
    if (op && op.kind === 'update_activity' && id != null) open.set(id, out.length - 1);
  }
  return out;
}
