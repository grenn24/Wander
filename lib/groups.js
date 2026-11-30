import { sortActs } from './util.js';
import { hasStayDates } from './lodging.js';

/*
 * Stops inside a stop: the shops of an afternoon in Ginza, the stalls of a
 * market. An activity's `parent_id` names the one it sits inside, one level
 * deep and on the same day.
 *
 * A stay is split into a check-in and a checkout entry and a journey runs
 * between two places, so neither holds stops nor sits inside one. A parent
 * that is gone, on another day or itself inside something leaves the stop
 * standing on its own: nothing here can lose a stop, only fold it away.
 */
export function canGroup(a) {
  return !!a && !a._phase && a.category !== 'lodging' && a.category !== 'transport' && !hasStayDates(a);
}

/**
 * One day's entries as the itinerary shows them: the stops in time order, and
 * each group's inner stops straight after it, in their own time order. Untimed
 * shops would otherwise sort after a 4pm dinner and land outside their Ginza.
 *
 * Returns `tops` ([{ a, kids }]) for drawing and `flat` for walking the day in
 * order, which is what the ways between stops are measured along.
 */
export function groupDay(list) {
  const sorted = list.slice().sort(sortActs);
  const byId = new Map(sorted.map((a) => [String(a.id), a]));
  const parentOf = (a) => {
    if (!a.parent_id || !canGroup(a)) return null;
    const p = byId.get(String(a.parent_id));
    if (!p || p === a || !canGroup(p)) return null;
    // One level: a parent that is itself inside something cannot hold stops.
    if (p.parent_id && byId.has(String(p.parent_id))) return null;
    return p;
  };
  const kids = new Map();
  const tops = [];
  sorted.forEach((a) => {
    const p = parentOf(a);
    if (p) {
      const k = String(p.id);
      if (!kids.has(k)) kids.set(k, []);
      kids.get(k).push(a);
    } else tops.push(a);
  });
  const grouped = tops.map((a) => ({ a, kids: kids.get(String(a.id)) || [] }));
  return { tops: grouped, flat: grouped.flatMap((g) => [g.a, ...g.kids]) };
}

/** The id of the stop this one is shown inside, or null. */
export function groupOf(activities, id) {
  const a = activities.find((x) => String(x.id) === String(id));
  if (!a || !a.parent_id) return null;
  const { tops } = groupDay(activities.filter((x) => x.day === a.day));
  const g = tops.find((t) => t.kids.includes(a));
  return g ? String(g.a.id) : null;
}
