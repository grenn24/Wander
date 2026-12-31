/**
 * The travel check (lib/travelFit.js) for new entries made in the browser: a
 * whole planned trip, the add line, the day's ideas. The server side of
 * fetchTravelFit (lib/entryChecks.js), behind /api/travel; the trip editor's
 * own is lib/travelEdits.js.
 *
 * It comes after the other checks, when a flight is a real one and every stop
 * has a place: only then is there a way to measure.
 */
import { fitTravel } from './travelFit.js';
import { isRealFlight } from './flights.js';
import { findRealFlights } from './realFlights.js';
import { findRealJourneys, withoutServiceNote, JOURNEY_KINDS } from './realJourneys.js';

/**
 * `{ groups, notes }`: the same groups in the same order, with every time a
 * model chose one the traveller can make.
 *
 *   groups    each new entry as a list: itself, or a flight's legs
 *   given     for each, whether its time is the traveller's (theirTime,
 *             lib/timeSaid.js), which is never moved
 *   existing  the trip's stops around them, and its stays
 *   said, currency, zone, userId   as the flight and journey checks take them
 *   match, matchJourneys, tools    the lookups, swappable for a test
 *
 * Each note is `{ index, kind, text }`, for the group it is about; one about
 * a stop already in the trip has index -1. Never throws.
 */
export async function fitEntries(groups, {
  given = [], existing = [], said = '', currency = '', zone = '', userId = '',
  match = findRealFlights, matchJourneys = findRealJourneys, tools = null,
} = {}) {
  const list = Array.isArray(groups) ? groups : [];
  try {
    const use = tools || await (await import('./travelTimes.js')).travelTools();
    const pin = use.pinned || ((a) => a);
    const items = list.map((legs, i) => ({
      key: `new-${i}`,
      legs: legs.map(pin),
      free: !given[i] && !!(legs[0] && legs[0].start_time),
      changed: true,
      real: isRealFlight(legs[0]),
    })).concat((Array.isArray(existing) ? existing : []).map((a) => ({
      key: `old-${a.id}`, legs: [pin(a)], free: false, changed: false,
    })));

    const later = async (item, time) => {
      const first = item.legs[0];
      const last = item.legs[item.legs.length - 1];
      const { code: ignored, ...details } = first.details || {};
      if (first.subtype === 'flight') {
        const out = await match([{
          ...first,
          title: last.title,
          start_time: time,
          end_time: null,
          details: { from: details.from, to: (last.details || {}).to, carrier: details.carrier },
          _not_before: time,
        }], { said, currency: currency || undefined, userId });
        return out.found && out.found[0] ? out.groups[0] : null;
      }
      if (!JOURNEY_KINDS.includes(first.subtype)) return undefined;
      const out = await matchJourneys([{
        ...first, start_time: time, end_time: null, details, notes: withoutServiceNote(first.notes),
      }], { said, currency, zone });
      return out.found && out.found[0] ? [out.entries[0]] : undefined;
    };

    const fit = await fitTravel(items, { minutes: use.minutes, abroad: use.abroad, later });
    return {
      // Times only, unless it is another service: the pins lent here for the
      // measuring are not the entry's own.
      groups: list.map((legs, i) => {
        const now = fit.items[i].legs;
        const was = items[i].legs;
        const swapped = now.length !== was.length
          || now.some((a, k) => (a.details || {}).code !== (was[k].details || {}).code)
          || (was[0].notes !== now[0].notes);
        if (swapped) {
          return now.map((a, k) => ({ ...a, id: k === 0 ? legs[0].id : undefined }));
        }
        return legs.map((a, k) => {
          const n = now[k];
          const moved = n.start_time !== was[k].start_time || n.end_time !== was[k].end_time;
          if (!moved) return a;
          const lands = (n.details || {}).arrival_date;
          return {
            ...a,
            start_time: n.start_time,
            end_time: n.end_time,
            ...(lands && lands !== (a.details || {}).arrival_date
              ? { details: { ...a.details, arrival_date: lands } } : {}),
          };
        });
      }),
      notes: fit.notes.map(({ key, kind, text }) => ({
        index: key.startsWith('new-') ? Number(key.slice(4)) : -1, kind, text,
      })),
    };
  } catch (e) {
    console.error('[travel] could not check the new entries\' times:', (e && e.message) || e);
    return { groups: list, notes: [] };
  }
}
