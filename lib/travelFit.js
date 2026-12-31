/**
 * Whether there is time to get there: the fifth shared check on what a model
 * writes, after real flights, journeys, stays and exact places.
 *
 * A model that plans a day picks times, and picks them without knowing how
 * long the way between two places takes. Asked for a flight to Oslo on a
 * morning with a 9am checkout, it wrote one at 9:30, with the airport 50
 * minutes away. Every other check made that flight more real; none asked
 * whether anyone could be on it.
 *
 * So every way of making entries ends here. Each day a change touches is
 * walked in order, and each stop needs the time to reach it: the stop before
 * it over, the real journey between them (the way the itinerary itself shows,
 * lib/travelTimes.js), and before a flight the time an airport takes. A stop
 * too early for that is put right:
 *
 *   - one the model timed is moved to when it can be reached, and what it
 *     timed after it moves along. A real flight or train is never slid to a
 *     time it does not run: the next one is looked up (`later`);
 *   - one in the way of something fixed (a booking, a stop already planned)
 *     goes earlier, shorter, or after it instead;
 *   - what the traveller timed, booked or already had is never moved. Where
 *     that leaves too little time, it is said.
 *
 * Pure but for the two lookups it is given, so the tests can drive it.
 */
import { haversine, activityEnd, pinOf } from './points.js';
import { estimateMinutes, suggestMode, WALKABLE_KM } from './travel.js';
import { itineraryEntries, stayName } from './lodging.js';
import { groupDay } from './groups.js';
import { fmtDuration, fmtTime, usualEnd } from './util.js';
import { nextDate } from '../public/trip-time.js';

/* Minutes at the terminal, on top of the journey to and from it. */
export const BEFORE_FLIGHT = { international: 120, domestic: 90 };
export const AFTER_FLIGHT = { international: 45, domestic: 30 };
const BEFORE_RIDE = { train: 10, bus: 10, ferry: 20 };

/**
 * The same rule in words, for every prompt that sets a time: the planner, the
 * trip editor, the add line, the day's ideas and the Assistant. The check
 * below holds them to it; a model that knows the rule plans a better day than
 * one whose day is put right afterwards.
 */
export const TRAVEL_RULE = `Every time you set leaves time to get there. Before you give a stop or a
journey a start, work out where the traveller is before it, when they are free
to leave, and how long the way takes door to door:
- Between two stops: the end of the first plus the journey. A short hop is a
  walk; across a city count 30 to 60 minutes by train or bus with the walk and
  the wait, not the driving time.
- On a checkout day the way starts at the hotel, at the checkout time.
- Before a flight: the journey to the airport, then 2 hours there for an
  international flight or 90 minutes for a domestic one. Checking out at 09:00
  with the airport 50 minutes away, the first international flight they can
  take leaves at 11:50, so never put one at 09:30.
- After landing: 45 minutes to leave the airport (30 from a domestic flight),
  then the journey into the city.
- Before a train, bus or ferry: the journey to the station or pier, and 10 to
  20 minutes there.
Times the traveller gave, and bookings, stand as they are; fit the rest around
them. The app checks every gap against the real route and moves a time you
chose that cannot be reached.`;

const SLACK = 5; // A gap this many minutes short is not worth moving anything for.
const MOST = 240; // How far an ordinary stop may be moved before it is no longer the same plan.
const DAY = 24 * 60;

const mins = (t) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const clock = (n) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const up = (n) => Math.ceil(n / 5) * 5;
const down = (n) => Math.floor(n / 5) * 5;

const isFlight = (a) => a.category === 'transport' && a.subtype === 'flight';
const isRide = (a) => a.category === 'transport' && !!BEFORE_RIDE[a.subtype];
const isJourney = (a) => a.category === 'transport';
const isStay = (a) => a.category === 'lodging';
const kmBetween = (a, b) => (a && b ? haversine(a.lat, a.lng, b.lat, b.lng) : null);
const nameOf = (a) => (isStay(a) ? stayName(a) : String(a.title || 'the stop before'));

/** The day a flight lands on: what it says, or the next when it lands before it left. */
const landsOn = (a) => {
  if (!isFlight(a)) return a.day;
  if (a.details && a.details.arrival_date) return a.details.arrival_date;
  const [s, e] = [mins(a.start_time), mins(a.end_time)];
  return s != null && e != null && e < s ? nextDate(a.day) : a.day;
};

/**
 * Items in, `{ items, notes }` out.
 *
 *   items    [{ key, legs, free, changed, real, bulk }]: `legs` is the entry,
 *            or a connecting flight's entries in order; `free` a time a model
 *            chose, which may move; `changed` an entry this answer made or
 *            edited (two that were there already are left alone); `real` a
 *            flight found in a timetable, which cannot simply be slid; `bulk`
 *            the one edit several entries were moved by.
 *   minutes  async (from, to) => minutes between two points
 *   abroad   (entry) => whether a flight crosses a border
 *   later    async (item, "HH:MM") => the entries of the next real service at
 *            or after that time, null when there is none, undefined to slide
 *            the one there is
 *
 * Items come back in the same order, moved ones with new `legs`. Each note is
 * `{ key, kind: 'moved' | 'tight', text }`, a line a person can read.
 */
export async function fitTravel(items, { minutes, abroad = () => true, later = async () => undefined }) {
  const list = (Array.isArray(items) ? items : []).map((it) => ({
    ...it, legs: it.legs.map((a, k) => ({ ...a, id: a.id == null ? `${it.key}#${k}` : a.id })),
  }));
  const notes = [];
  const note = (item, kind, text) => {
    const at = notes.findIndex((n) => n.key === item.key);
    if (at >= 0) notes.splice(at, 1);
    notes.push({ key: item.key, kind, text });
  };

  const daysOf = (it) => [...new Set([
    ...itineraryEntries([it.legs[0]]).map((v) => v.day), landsOn(it.legs[it.legs.length - 1]),
  ])].filter(Boolean);
  const days = [...new Set(list.filter((it) => it.changed).flatMap(daysOf))].sort();

  /* -------------------------------------------------- a day, as units --- */

  // Everything timed on the day, each group's own stops held by it.
  function unitsOn(day) {
    const views = list.flatMap((item) => itineraryEntries([item.legs[0]])
      .filter((v) => v.day === day).map((v) => ({ ...v, _item: item })));
    const unit = (a) => ({ item: a._item, a, kids: [], moves: 0, from: mins(a.start_time) });
    const units = [];
    let lost = false;
    groupDay(views).tops.forEach(({ a, kids }) => {
      const inner = kids.filter((k) => mins(k.start_time) != null).map(unit);
      if (mins(a.start_time) == null) {
        // A journey with no time is somewhere in the day, and nobody knows where.
        if (isJourney(a)) lost = true;
        units.push(...inner);
      } else units.push({ ...unit(a), kids: inner });
    });
    // At the same hour: out of the hotel first, into one last, and of two stops the longer.
    const turn = (u) => (u.a._phase === 'check_out' ? 0 : isStay(u.a) ? 2 : 1);
    units.sort((x, y) => x.from - y.from || turn(x) - turn(y) || (endOf(y) ?? 0) - (endOf(x) ?? 0));
    // Lunch at the park they are in all day is in the park, group or no group.
    const tops = [];
    units.forEach((u) => {
      const holder = tops.find((h) => holds(h, u));
      if (holder) holder.kids.push(u); else tops.push(u);
    });
    return { units: tops, lost };
  }

  // A stop that starts and ends within a longer one, at or beside the same place.
  function holds(h, u) {
    if (isJourney(h.a) || isStay(h.a) || isJourney(u.a) || isStay(u.a) || u.kids.length) return false;
    if (u.from < h.from || endOf(u) > endOf(h)) return false;
    const km = kmBetween(pinOf(h.a), pinOf(u.a));
    return km == null || km < WALKABLE_KM;
  }

  const startOf = (u) => mins(u.item.legs[0].start_time);
  /** When it is over, in the day's own minutes; past midnight is over 1440. */
  function endOf(u) {
    const last = u.item.legs[u.item.legs.length - 1];
    const start = startOf(u);
    const end = mins(last.end_time);
    if (isJourney(last)) {
      if (end == null) return null;
      if (landsOn(last) > u.a.day || (!isFlight(last) && end < start)) return end + DAY;
      return end;
    }
    if (end == null) return mins(usualEnd(clock(start), last.category)) ?? Math.min(start + 60, DAY - 1);
    return end < start ? end + DAY : end;
  }

  // Where the traveller is, and from when, once a unit is over.
  function after(u) {
    const last = u.item.legs[u.item.legs.length - 1];
    const end = endOf(u);
    return {
      item: u.item,
      unit: u,
      a: last,
      name: nameOf(last),
      from: startOf(u),
      place: activityEnd(last),
      free: end == null || end >= DAY ? null : end,
      exit: isFlight(last) ? AFTER_FLIGHT[abroad(last) ? 'international' : 'domestic'] : 0,
    };
  }

  /*
   * A checkout is when the way starts; a check-in puts them at the hotel. One
   * whose hour has passed, or whose hotel is a flight away by now, is neither,
   * and nor is a check-in they are still on the way to: landing at 14:30 for a
   * room at 15:00, the next stop is reached from the airport. A checkout they
   * have to come back for starts when they are back. `way` is minutes there.
   */
  function atStay(at, u, way) {
    // The view's hour, not the booking's: a stay's row holds its check-in.
    const time = u.from;
    const place = pinOf(u.a);
    if (time == null || (at && at.free != null && at.free > time)) return at;
    if (at && (kmBetween(at.place, place) || 0) > 100) return at;
    const there = at && at.free != null ? at.free + at.exit + way : time;
    const late = there > time + SLACK;
    if (late && u.a._phase !== 'check_out') return at;
    return {
      item: u.item, unit: u, a: u.a, name: nameOf(u.a), from: time, place, free: late ? there : time, exit: 0,
    };
  }

  const roughly = (from, to) => {
    const km = kmBetween(from, to);
    return km != null && km >= 0.15 ? estimateMinutes(km, suggestMode(km)) : 0;
  };

  // The same, asking the real way where the estimate says it is close.
  async function toStay(at, u) {
    const rough = at ? roughly(at.place, pinOf(u.a)) : 0;
    const close = rough && at.free != null && at.free <= u.from && at.free + at.exit + rough * 2 + 15 > u.from
      && (kmBetween(at.place, pinOf(u.a)) || 0) <= 100;
    const way = close ? await minutes(at.place, pinOf(u.a)).catch(() => rough) : rough;
    return atStay(at, u, Number.isFinite(way) ? way : rough);
  }

  /*
   * Across the date line a flight can land before it left, on the same day's
   * clock (17:00 out of Tokyo, 10:00 into Los Angeles). That day has two
   * mornings, so it is two stretches: up to the flight on the side it leaves,
   * and from the landing on the side it lands. Which side a stop is on is
   * told by where it is; one with no place is on neither.
   */
  function stretches(day) {
    const { units, lost } = unitsOn(day);
    const whole = [{ units, lost, from: () => opening(day) }];
    const k = units.findIndex((u) => {
      const last = u.item.legs[u.item.legs.length - 1];
      return isFlight(last) && (landsOn(last) < u.a.day
        || (landsOn(last) === u.a.day && mins(last.end_time) != null && mins(last.end_time) < startOf(u)));
    });
    if (k < 0) return whole;
    const u = units[k];
    const last = u.item.legs[u.item.legs.length - 1];
    const [out, back] = [pinOf(u.item.legs[0]), activityEnd(last)];
    if (!out || !back) return [];
    const there = (x) => { const p = pinOf(x.a); return p ? kmBetween(p, back) < kmBetween(p, out) : null; };
    return [
      { units: [...units.slice(0, k).filter((x) => there(x) === false), u], lost, from: () => opening(day) },
      ...(landsOn(last) === day ? [{
        units: units.filter((x) => x !== u && there(x) === true),
        lost,
        from: () => { const at = after(u); return { ...at, unit: null, from: at.free ?? 0 }; },
      }] : []),
    ];
  }

  // Landed today from yesterday: the day starts at that airport.
  function opening(day) {
    const item = list.find((it) => {
      const last = it.legs[it.legs.length - 1];
      return isFlight(last) && it.legs[0].day < day && landsOn(last) === day && mins(last.end_time) != null;
    });
    if (!item) return null;
    const last = item.legs[item.legs.length - 1];
    return {
      item, unit: null, a: last, name: nameOf(last), from: 0, place: activityEnd(last), free: mins(last.end_time),
      exit: AFTER_FLIGHT[abroad(last) ? 'international' : 'domestic'],
    };
  }

  /* ----------------------------------------------------- the way there --- */

  const leadOf = (a) => (isFlight(a) ? BEFORE_FLIGHT[abroad(a) ? 'international' : 'domestic']
    : isRide(a) ? BEFORE_RIDE[a.subtype] : 0);

  /**
   * What reaching `u` from `at` takes, or null when nothing says it takes any:
   * nobody knows when they are free, or one flight connects to the next.
   */
  async function wayTo(at, u, lost, exact = false) {
    if (!at || at.free == null || at.item === u.item) return null;
    const start = startOf(u);
    if (isFlight(at.a) && isFlight(u.a) && start >= at.free) return null;
    const to = pinOf(u.item.legs[0]);
    const km = kmBetween(at.place, to);
    if (km != null && km > 50 && lost) return null;
    const lead = leadOf(u.a);
    const base = at.free + at.exit + lead;
    let way = 0;
    if (km != null && km >= 0.15) {
      const rough = estimateMinutes(km, suggestMode(km));
      // Asked of the route service only where it could matter.
      way = !exact && start >= base + rough * 2 + 15 ? rough : await minutes(at.place, to).catch(() => rough);
      if (!Number.isFinite(way)) way = rough;
    }
    return { earliest: base + way, way, lead, exit: at.exit, at };
  }

  // The last thing in a longer stop is where they come from, but it is the
  // longer one that is named to a stop that starts before that last thing.
  const fromName = (at, u) => (at.within && at.inner > startOf(u) ? at.within : at.name);

  // "50m from Harbour Hotel, plus 2h at the airport"
  function why(gap, u) {
    const bits = [];
    if (gap.way) bits.push(`${fmtDuration(gap.way)} from ${fromName(gap.at, u)}`);
    if (gap.exit) bits.push(`${fmtDuration(gap.exit)} to leave the airport`);
    if (gap.lead) {
      bits.push(isFlight(u.a) ? `${fmtDuration(gap.lead)} at the airport`
        : `${fmtDuration(gap.lead)} at the ${u.a.subtype === 'ferry' ? 'pier' : u.a.subtype === 'bus' ? 'stop' : 'station'}`);
    }
    return bits.length ? bits.join(', plus ') : `after ${fromName(gap.at, u)}`;
  }
  const titleOf = (u) => nameOf(u.item.legs[u.item.legs.length - 1]);
  const at12 = (n) => fmtTime(clock(n % DAY));

  // What is wrong with a time that has to stay: no time to get there, or what
  // it was planned after has been moved past it.
  const tight = (gap, u) => (gap.at.from > startOf(u)
    ? `${titleOf(u)} at ${at12(startOf(u))} is before ${gap.at.name}, now at ${at12(gap.at.from)}.`
    : `${titleOf(u)} at ${at12(startOf(u))} is too tight: ${why(gap, u)}.`);

  /* ---------------------------------------------------- putting right --- */

  // New clock times on an item: everything it holds by the same amount.
  function slide(item, by) {
    item.legs = item.legs.map((a) => {
      const s = mins(a.start_time);
      const e = mins(a.end_time);
      const lands = e == null ? null : e + by;
      return {
        ...a,
        ...(s == null ? {} : { start_time: clock(s + by) }),
        ...(lands == null ? {} : { end_time: clock(lands % DAY) }),
        // Pushed past midnight, it lands the next day.
        ...(lands != null && lands >= DAY && isFlight(a)
          ? { details: { ...a.details, arrival_date: nextDate(landsOn(a)) } } : {}),
      };
    });
  }
  const setTimes = (item, start, end) => {
    item.legs = [{ ...item.legs[0], start_time: clock(start), end_time: clock(end) }];
  };

  /**
   * Move `u` to when it can be reached. Resolves to the queue to carry on
   * with, or null when it cannot be moved.
   */
  async function moveLater(u, gap, queue) {
    const start = startOf(u);
    const target = up(gap.earliest);
    const journey = isJourney(u.a);
    const end = endOf(u);
    if (!journey && target - u.from > MOST) return null;

    let legs;
    if (isRide(u.a) || (isFlight(u.a) && u.item.real)) {
      legs = target < DAY ? await later(u.item, clock(target)) : null;
      if (legs === null) return null;
      if (legs && (!legs.length || legs[0].day !== u.a.day || mins(legs[0].start_time) < target - SLACK)) return null;
    }
    const newStart = legs ? mins(legs[0].start_time) : target;
    const newEnd = legs ? endOf({ ...u, item: { ...u.item, legs } }) : (end == null ? null : end + target - start);
    if (newStart >= DAY || (!journey && newEnd >= DAY)) return null;

    /*
     * Something fixed starts before this would be over: that comes first and
     * this after it, or this is cut short to end in time for it. A journey
     * cannot wait for a stop at the place it is going to.
     */
    const until = newEnd == null ? newStart + 1 : newEnd;
    const wall = queue.find((q) => !q.item.free && !isStay(q.a) && startOf(q) < until);
    if (wall) {
      if (!journey && !u.kids.length && !legs) {
        const way = await wayTo({ ...after(u), free: target, from: target }, wall, false, true);
        const latest = down(startOf(wall) - (way ? way.earliest - target : 0));
        if (latest - target >= Math.max(30, (end - start) / 2)) {
          setTimes(u.item, target, latest);
          note(u.item, 'moved', `${titleOf(u)} moved to ${at12(target)}: ${why(gap, u)}.`);
          return [u, ...queue];
        }
      }
      const spot = pinOf(wall.item.legs[0]);
      const ends = activityEnd(u.item.legs[u.item.legs.length - 1]);
      const sets = pinOf(u.item.legs[0]);
      if (journey && spot && ends && sets && kmBetween(spot, ends) < kmBetween(spot, sets)) return null;
      const first = queue.filter((q) => q === wall || (!q.item.free && startOf(q) < startOf(wall)));
      const next = await placeAfter(u, wall, queue.filter((q) => !first.includes(q)));
      return next && [...first, ...next];
    }

    if (legs) {
      u.item.legs = legs.map((a, k) => ({ ...a, id: a.id == null ? `${u.item.key}#${k}` : a.id }));
    } else {
      slide(u.item, target - start);
      // What a stop holds goes with it.
      const along = u.kids.filter((k) => k.item.free);
      along.forEach((k) => slide(k.item, target - start));
      note(u.item, 'moved', `${titleOf(u)} moved to ${at12(newStart)}: ${why(gap, u)}.`);
      along.forEach((k) => note(k.item, 'moved', `${titleOf(k)} moved to ${at12(startOf(k))} with ${titleOf(u)}.`));
      return [u, ...queue];
    }
    note(u.item, 'moved', `${titleOf(u)} moved to ${at12(newStart)}: ${why(gap, u)}.`);
    return [u, ...queue];
  }

  /**
   * `u` moved to after something fixed, or null when it does not fit there
   * either: too far, or too late to be the same plan. Only then does the order
   * change, or a morning's museum would be called late for the evening.
   */
  async function placeAfter(u, wall, rest) {
    const gap = await wayTo(after(wall), u, false);
    return gap ? moveLater(u, gap, rest) : null;
  }

  // The model's own stop before something fixed: earlier, or shorter, to end in time.
  function pullEarlier(p, gap, u) {
    const start = startOf(p);
    const end = endOf(p);
    if (isJourney(p.a) || p.kids.length || end == null) return false;
    const latest = down(startOf(u) - (gap.earliest - gap.at.free));
    const floor = Math.max(up(p.earliest ?? 0), start - 90, Math.min(start, 6 * 60));
    const length = end - start;
    if (latest - length >= floor) setTimes(p.item, latest - length, latest);
    else if (latest - floor >= Math.max(30, length / 2)) setTimes(p.item, floor, latest);
    else return false;
    const way = gap.way ? `${fmtDuration(gap.way)} to ${titleOf(u)}` : `before ${titleOf(u)}`;
    note(p.item, 'moved', `${titleOf(p)} moved to ${at12(startOf(p))}–${at12(endOf(p))}: ${way}`
      + `${gap.lead ? `, plus ${fmtDuration(gap.lead)} ${isFlight(u.a) ? 'at the airport' : 'to board'}` : ''}.`);
    return true;
  }

  // The stops inside a stop, one after another within its own stretch.
  async function walkInside(u) {
    let at = null;
    for (const k of u.kids) {
      const gap = at ? await wayTo(at, k, false) : null; // eslint-disable-line no-await-in-loop
      const floor = gap ? gap.earliest : startOf(u);
      const by = up(floor) - startOf(k);
      if (startOf(k) < floor - SLACK) {
        if (k.item.free && (endOf(k) ?? 0) + by < DAY) {
          slide(k.item, by);
          note(k.item, 'moved', `${titleOf(k)} moved to ${at12(startOf(k))}: ${gap ? why(gap, k) : `with ${titleOf(u)}`}.`);
        } else if (gap && (k.item.changed || at.item.changed)) {
          note(k.item, 'tight', tight(gap, k));
        }
      }
      at = after(k);
    }
    if (!at || at.free == null) return after(u);
    const whole = endOf(u);
    if (u.item.free && at.free > whole) setTimes(u.item, startOf(u), at.free);
    return {
      ...at,
      item: at.item.changed ? at.item : u.item,
      from: startOf(u),
      free: Math.max(at.free, endOf(u) ?? 0),
      within: nameOf(u.a),
      inner: at.from,
    };
  }

  /* --------------------------------------------------------- the walk --- */

  async function walk({ units, lost, from }) {
    let at = from();
    let queue = units;
    let last = null; // the unit `at` stands after, when the model timed it
    let steps = 0;
    while (queue.length && steps < 400) {
      steps += 1;
      const [u, ...rest] = queue;
      queue = rest;
      if (isStay(u.a)) {
        const next = await toStay(at, u); // eslint-disable-line no-await-in-loop
        if (next !== at) { at = next; last = null; }
        continue;
      }
      // Something to do on the train, with no place of its own, is on the train.
      if (at && isJourney(at.a) && at.free != null && !isJourney(u.a) && !pinOf(u.a)
        && startOf(u) >= at.from && (endOf(u) ?? 0) <= at.free) continue;
      const both = at && at.item.bulk != null && at.item.bulk === u.item.bulk;
      const ours = at && (u.item.changed || at.item.changed) && !both;
      const gap = ours ? await wayTo(at, u, lost) : null; // eslint-disable-line no-await-in-loop
      if (gap && startOf(u) < gap.earliest - SLACK) {
        if (u.item.free && u.moves < 6) {
          u.moves += 1;
          const next = await moveLater(u, gap, queue); // eslint-disable-line no-await-in-loop
          if (next) { queue = next; continue; }
        } else if (last && last.item.free && last.item === at.item) {
          if (pullEarlier(last, gap, u)) {
            at = after(last);
          } else if (!isJourney(last.a) && !last.kids.length && last.moves < 6
            && !(isJourney(u.a) && (kmBetween(pinOf(u.item.legs[0]), activityEnd(u.item.legs[u.item.legs.length - 1])) || 0) > 50)) {
            // No room before it: after it instead, if it fits there.
            last.moves += 1;
            const next = await placeAfter(last, u, queue); // eslint-disable-line no-await-in-loop
            if (next) {
              queue = [u, ...next];
              at = last.before;
              last = at && at.unit && !isStay(at.a) ? at.unit : null;
              continue;
            }
          }
        }
        // Still short: nothing here may move, so it is said.
        const left = await wayTo(at, u, lost); // eslint-disable-line no-await-in-loop
        if (left && startOf(u) < left.earliest - SLACK) {
          const none = u.item.free && isFlight(u.a) && u.item.real ? ' No later flight found that day.' : '';
          note(u.item, 'tight', `${tight(left, u)}${none}`);
        }
      }
      u.before = at;
      u.earliest = gap ? gap.earliest : (at && at.free != null ? at.free + at.exit : null);
      at = u.kids.length ? await walkInside(u) : after(u); // eslint-disable-line no-await-in-loop
      last = u;
    }
  }

  // Every way the days are likely to need, asked for at once; the walk after
  // it goes in order and mostly finds them answered.
  await Promise.all(days.flatMap(stretches).flatMap(({ units, lost, from }) => {
    let at = from();
    return units.map((u) => {
      const was = at;
      at = isStay(u.a) ? atStay(at, u, at ? roughly(at.place, pinOf(u.a)) : 0) : after(u);
      return !isStay(u.a) && was && (u.item.changed || was.item.changed) ? wayTo(was, u, lost).catch(() => null) : null;
    });
  }));
  for (let i = 0; i < days.length; i += 1) {
    // Each from the one before it: a flight that moved lands later.
    for (const stretch of stretches(days[i])) await walk(stretch); // eslint-disable-line no-await-in-loop
    // A flight moved past midnight lands on a day not counted before.
    list.filter((it) => it.changed).flatMap(daysOf).filter((d) => d > days[i] && !days.includes(d))
      .forEach((d) => days.push(d));
  }

  return { items: list, notes };
}

/** Notes as one line for a summary or a message: the first few, then how many more. */
export function notesLine(notes, most = 2) {
  // What is still wrong first: it is the one to act on.
  const list = [...notes.filter((n) => n.kind === 'tight'), ...notes.filter((n) => n.kind !== 'tight')];
  const more = list.length - most;
  return [
    ...list.slice(0, most).map((n) => n.text),
    more > 0 ? `${more} more ${more === 1 ? 'time' : 'times'} adjusted for travel.` : '',
  ].filter(Boolean).join(' ');
}
