/**
 * The travel check (lib/travelFit.js) for the trip editor's operations: the
 * command bar's and the Assistant's, which share one editor (lib/tripEdits.js).
 *
 * The check works on days of stops; the editor writes operations on a trip.
 * So the operations are carried out here, on a copy, to see the days as they
 * would be; the days are walked; and what had to move is written back into the
 * operation that placed it, before anyone is shown the proposal.
 */
import { fitTravel } from './travelFit.js';
import { expand, onlySet } from './tripChanges.js';
import { cleanLodging, moveStay, withoutListedCheckout } from './lodging.js';
import { canGroup } from './groups.js';
import { findRealFlightsForEdits, findRealFlights } from './realFlights.js';
import { findRealJourneysForEdits, findRealJourneys, JOURNEY_KINDS } from './realJourneys.js';
import { theirTime } from './timeSaid.js';

const hm = (t) => String(t || '').slice(0, 5);
const words = (v) => String(v == null ? '' : v).normalize('NFKC').trim().toLowerCase();
const point = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lng) ? p : null);
// Where an operation puts its stop: its own pin, or the spot lent for timing.
const spotOf = (op) => point(op) || point(op._near);

/*
 * An instruction the Assistant wrote carries times it chose itself, and the
 * editor reads them as given. Its rules have it say which are bookings or the
 * traveller's own, so only an instruction that says so is believed.
 */
const SAYS_FIXED = /\b(book(?:ed|ing)|reserv\w+|confirm\w+|ticket\w*|asked for)\b/i;

/** Whether an operation's time is one the travel check must leave alone. */
function givenTime(op, was, { heard, own, instruction, booked }) {
  if (was && was.booking_ref) return true;
  if (theirTime({ ...op, time_given: false }, heard)) return true;
  // Brought in from their calendar, at the hour it is there.
  if ((booked || []).some((e) => String((e && e.start) || '').slice(0, 16) === `${op.day || (was && was.day)}T${hm(op.start_time)}`)) return true;
  return op.time_given === true && (own || SAYS_FIXED.test(instruction));
}

// A stop as it would be once its edit is applied (lib/tripChanges.js applyChanges).
function edited(entry, op) {
  const out = { ...entry };
  if (op.title) out.title = op.title;
  if (op.start_time != null) out.start_time = op.start_time;
  if (op.end_time != null) out.end_time = op.end_time;
  if (op.category) out.category = op.category;
  if (op.subtype) out.subtype = op.subtype;
  if (op.details) out.details = { ...(out.details || {}), ...onlySet(op.details) };
  if (op.location != null && words(op.location) !== words(entry.location)) {
    out.location = op.location;
    out.lat = null;
    out.lng = null;
  }
  const spot = spotOf(op);
  if (spot) { out.lat = spot.lat; out.lng = spot.lng; }
  if (op.day) {
    if (!op.details) Object.assign(out, moveStay(entry, op.day));
    out.day = op.day;
  }
  return out;
}

const added = (op, trip) => ({
  id: null,
  day: op.day || trip.start_date,
  title: op.title || 'Untitled',
  start_time: op.start_time || null,
  end_time: op.end_time || null,
  category: op.category || 'sightseeing',
  subtype: op.category === 'transport' ? op.subtype || null : null,
  details: op.category === 'lodging' ? cleanLodging({ check_in_date: '', ...onlySet(op.details) }) : onlySet(op.details),
  location: op.location || '',
  lat: spotOf(op) ? spotOf(op).lat : null,
  lng: spotOf(op) ? spotOf(op).lng : null,
  booking_ref: op.booking_ref || '',
  notes: op.notes || '',
});

/**
 * The trip as the operations would leave it: one item per stop, saying which
 * operation gave it its time (`ref`), as the walk takes them.
 */
function project(ops, { activities, points, trip, given }) {
  const items = new Map();
  activities.forEach((a) => {
    const p = (points || {})[a.id] || {};
    const end = point(p.arrive);
    const details = a.details || {};
    items.set(String(a.id), {
      key: String(a.id),
      free: false,
      changed: false,
      legs: [{
        ...a,
        lat: point(p.at) ? p.at.lat : null,
        lng: point(p.at) ? p.at.lng : null,
        details: end ? { ...details, _arrive: { q: String(details.to || '').trim(), ...end } } : details,
      }],
    });
  });
  const edit = (item, op, extra) => {
    item.legs = [edited(item.legs[0], op)];
    Object.assign(item, { changed: true }, extra);
  };

  ops.forEach((op, i) => {
    if (op.kind === 'add_activity') {
      const of = op._flight ? op._flight.of : null;
      // The legs of a connection are one thing to catch.
      const before = of != null && op._flight.real ? [...items.values()].find((it) => it.flight === of) : null;
      const leg = { ...added(op, trip), _op: op };
      if (before) { before.legs = [...before.legs, leg]; return; }
      items.set(`op-${i}`, {
        key: `op-${i}`, legs: [leg], changed: true, ref: { op }, inside: op.inside || null,
        flight: of, real: !!(op._flight && op._flight.real),
        free: !!op.start_time && !given(op, null),
      });
      return;
    }
    if (op.kind === 'update_activity') {
      const item = items.get(String(op.activity_id));
      if (!item) return;
      const was = item.legs[0];
      const retimed = !!op.start_time && (hm(op.start_time) !== hm(was.start_time) || !!(op.day && op.day !== was.day));
      const placed = op.day || op.start_time != null || op.end_time != null || op.location != null || (op.details && Object.keys(onlySet(op.details)).length);
      if (!placed) return;
      const real = !!(op._flight && op._flight.real);
      edit(item, op, {
        ref: { op }, bulk: null, real, flight: real ? op._flight.of : null,
        free: retimed && !given(op, was),
      });
      item.legs[0]._op = op;
      return;
    }
    // One edit over many stops, in the single edits it stands for.
    expand(op, activities).forEach((e) => {
      const item = items.get(String(e.activity_id));
      if (!item) return;
      if (e.kind === 'delete_activity') { items.delete(String(e.activity_id)); return; }
      if (e.kind === 'move_activity') {
        [...items.values()].filter((it) => it === item || String(it.legs[0].parent_id || '') === item.key)
          .forEach((it) => edit(it, { day: e.day }, { free: false, bulk: op.kind === 'move_day' ? `op-${i}` : null }));
        return;
      }
      if (e.kind !== 'update_activity' || (!e.start_time && !e.end_time)) return;
      const was = item.legs[0];
      const one = op.kind === 'edit_many' ? op.items.find((it) => String(it.activity_id) === item.key) : null;
      const retimed = !!e.start_time && hm(e.start_time) !== hm(was.start_time);
      edit(item, { start_time: e.start_time, end_time: e.end_time }, one ? {
        ref: { op, one }, bulk: null, free: retimed && !given({ ...e, time_given: op.time_given }, was),
      } : { free: false, bulk: `op-${i}` });
    });
  });

  // A new stop inside another: by the id it names, else the title.
  items.forEach((item) => {
    if (!item.inside) return;
    const mine = item.legs[0];
    const holds = (it) => it !== item && it.legs[0].day === mine.day && canGroup(it.legs[0]);
    const home = [...items.values()].find((it) => it.key === String(item.inside) && holds(it))
      || [...items.values()].find((it) => words(it.legs[0].title) === words(item.inside) && holds(it));
    if (home && canGroup(mine)) item.legs = [{ ...mine, id: item.key, parent_id: home.key }];
  });
  return items;
}

/* An old time in the line a person approves, put right with the new one. */
function retimed(text, from, to) {
  if (!text || !from || !to || hm(from) === hm(to)) return text;
  const say = (t) => {
    const [h, m] = hm(t).split(':').map(Number);
    return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
  };
  const [h, m] = hm(from).split(':').map(Number);
  const mm = String(m).padStart(2, '0');
  const half = h < 12 ? 'a' : 'p';
  return String(text)
    .replace(new RegExp(`(?<![\\d:])${h % 12 || 12}${m ? `[:.]${mm}` : `(?:[:.]00)?`}\\s*${half}\\.?m\\b\\.?`, 'gi'), say(to))
    .replace(new RegExp(`(?<![\\d:])0?${h}:${mm}(?![\\d:])`, 'g'), hm(to));
}

/** An operation with the times its stop was moved to. */
function withTimes(op, leg) {
  const arrives = (leg.details || {}).arrival_date;
  return {
    ...op,
    start_time: hm(leg.start_time),
    ...(leg.end_time ? { end_time: hm(leg.end_time) } : {}),
    ...(arrives && arrives !== (op.details || {}).arrival_date
      ? { details: { ...(op.details || {}), arrival_date: arrives } } : {}),
    describe: retimed(retimed(op.describe, op.end_time, leg.end_time), op.start_time, leg.start_time),
  };
}

const plain = (op) => {
  const {
    _flight: a, _near: b, time_given: c, not_before: d, ...rest
  } = op;
  return rest;
};
const cleaned = (ops) => ops.map(plain);

/**
 * The editor's checked operations in, `{ ops, notes }` out, with every time
 * the editor chose one the traveller can make.
 *
 *   written     for each operation, the one the editor wrote before its
 *               flight or train was matched: another is looked up from it
 *   points      where the trip's stops are (stopPoints, lib/points.js)
 *   heard       the traveller's own words, and their emails'
 *   own         whether the instruction is theirs, not the Assistant's
 *   booked      their calendar's entries
 *   match, matchJourneys, tools   the lookups, swappable for a test
 *
 * Never throws: a proposal that cannot be checked is shown as it was.
 */
export async function fitEdits(ops, {
  written = ops, activities = [], points = {}, trip = {}, instruction = '', heard = '', own = true,
  booked = [], userId = '', match = findRealFlights, matchJourneys = findRealJourneys, tools = null,
} = {}) {
  const list = Array.isArray(ops) ? ops : [];
  const untouched = { ops: cleaned(list), notes: [] };
  try {
    const touches = list.some((op) => ['add_activity', 'update_activity', 'move_activity', 'move_day', 'shift_times', 'edit_many'].includes(op.kind));
    if (!touches) return untouched;
    const given = (op, was) => givenTime(op, was, {
      heard, own, instruction, booked,
    });
    const use = tools || await (await import('./travelTimes.js')).travelTools();

    const placed = await onMap(list, { activities, trip, use });
    const sources = new Map(placed.map((op, i) => [op, written[i] || op]));

    // The hotel as it was asked for. One in the trip with a checkout already keeps it.
    const wrote = (op) => {
      if (!op) return null;
      const was = op.kind === 'update_activity' ? activities.find((a) => String(a.id) === String(op.activity_id)) : null;
      return was && (was.details || {}).check_out_time ? null : sources.get(op);
    };
    const items = [...project(placed, {
      activities, points, trip,
      // A real flight's time is the timetable's; what was given is what was written.
      given: (op, was) => given({ ...op, start_time: (sources.get(op) || op).start_time || op.start_time }, was),
    }).values()].map((it) => ({
      ...it,
      legs: it.legs.map((a) => withoutListedCheckout(use.pinned ? use.pinned(a) : a, wrote(a._op))),
    }));

    const later = async (item, time) => {
      const op = item.ref && !item.ref.one ? sources.get(item.ref.op) : null;
      const first = item.legs[0];
      if (!op) return undefined;
      const next = {
        ...op, day: first.day, start_time: time, end_time: null, not_before: time,
        ...(op.details ? { details: { ...op.details, code: null } } : {}),
      };
      let hit = false;
      if (first.subtype === 'flight') {
        const out = await findRealFlightsForEdits([next], {
          activities, trip, said: heard, userId,
          match: async (...args) => { const r = await match(...args); hit = !!(r.found && r.found[0]); return r; },
        });
        return hit ? out.map((o) => (use.pinned || ((x) => x))({ ...asEntry(o, first, trip), _op: o })) : null;
      }
      if (!JOURNEY_KINDS.includes(first.subtype)) return undefined;
      const out = await findRealJourneysForEdits([next], {
        activities, trip, said: heard,
        match: async (...args) => { const r = await matchJourneys(...args); hit = !!(r.found && r.found[0]); return r; },
      });
      return hit ? out.map((o) => ({ ...asEntry(o, first, trip), _op: o })) : undefined;
    };

    const fit = await fitTravel(items, { minutes: use.minutes, abroad: use.abroad, later });

    // Back into the operations: a stop's own, or its line of an edit_many.
    const now = new Map();
    const drop = new Set();
    fit.items.forEach((it, k) => {
      const was = items[k];
      if (!it.ref || !it.free) return;
      if (it.ref.one) {
        const { op, one } = it.ref;
        if (hm(it.legs[0].start_time) === hm(one.start_time) && hm(it.legs[0].end_time) === hm(one.end_time || was.legs[0].end_time)) return;
        const base = now.get(op) ? now.get(op)[0] : op;
        now.set(op, [{
          ...base,
          items: base.items.map((x) => (String(x.activity_id) === String(one.activity_id)
            ? { ...x, start_time: hm(it.legs[0].start_time), end_time: hm(it.legs[0].end_time) || null } : x)),
        }]);
        return;
      }
      const mine = was.legs.map((a) => a._op);
      const same = it.legs.length === was.legs.length && it.legs.every((a, n) => a._op === mine[n]);
      if (same) {
        it.legs.forEach((a, n) => {
          if (hm(a.start_time) !== hm(was.legs[n].start_time) || hm(a.end_time) !== hm(was.legs[n].end_time)) {
            now.set(mine[n], [withTimes(mine[n], a)]);
          }
        });
        return;
      }
      // Another service altogether, in the first one's place.
      now.set(mine[0], it.legs.map((a) => a._op));
      mine.slice(1).forEach((op) => drop.add(op));
    });
    return {
      ops: cleaned(placed.flatMap((op) => (drop.has(op) ? [] : now.get(op) || [op]))),
      notes: fit.notes,
    };
  } catch (e) {
    console.error('[travel] could not check the edit\'s times:', (e && e.message) || e);
    return untouched;
  }
}

// A looked-up operation as the stop it makes, over the one it is for.
function asEntry(op, first, trip) {
  return op.kind === 'add_activity' ? { ...added(op, trip), id: null } : edited(first, op);
}

/**
 * New and moved stops with somewhere to measure from. A place the editor
 * wrote has only words until Apply looks it up; the check needs it now, so it
 * is looked up now, and a sure match is kept so Apply need not ask again. An
 * unsure one lends its spot for the timing and stays for Apply, which may ask
 * the traveller which branch they meant.
 */
async function onMap(ops, { activities, trip, use }) {
  if (!use.find) return ops;
  const byId = new Map(activities.map((a) => [String(a.id), a]));
  const busy = new Map();
  const count = (day) => busy.set(day, (busy.get(day) || 0) + 1);
  activities.forEach((a) => count(a.day));
  ops.filter((op) => op.kind === 'add_activity').forEach((op) => count(op.day || trip.start_date));
  const wanted = [];
  ops.forEach((op, i) => {
    if (point(op) || !words(op.location)) return;
    const was = op.kind === 'update_activity' ? byId.get(String(op.activity_id)) : null;
    if (op.kind !== 'add_activity' && !(was && words(op.location) !== words(was.location))) return;
    const category = op.category || (was && was.category);
    if (category === 'transport' && (op.subtype || (was && was.subtype)) === 'flight') return;
    const day = op.day || (was && was.day) || trip.start_date;
    // Alone on its day, or with no time, there is no way to it to measure.
    if (busy.get(day) < 2 || !(op.start_time || (was && was.start_time) || category === 'lodging')) return;
    wanted.push({
      id: String(i), query: op.location, title: op.title || (was && was.title) || '', category, day,
    });
  });
  if (!wanted.length) return ops;
  const hits = new Map((await use.find(wanted, trip.destination || '')).map((r) => [Number(r.id), r]));
  return ops.map((op, i) => {
    const hit = hits.get(i);
    if (!hit || !hit.found || !point(hit)) return op;
    return {
      ...op,
      ...(hit.confidence === 'high' ? {
        lat: hit.lat, lng: hit.lng, place_id: hit.place_id || null, photo_ref: hit.photo_ref || null, location: hit.label || op.location,
      } : { _near: { lat: hit.lat, lng: hit.lng } }),
    };
  });
}
