/*
 * A trip's version history, as the dialog reads it (components/VersionHistory.jsx).
 *
 * The versions are written by the database (supabase/migrations/
 * 20261205090000_trip_history.sql): each is the whole trip as it stood after
 * a round of editing (its details, stops, packing list, bookmarks and desk
 * notes), with a small summary against the one before it. This file turns two
 * of them into the lines a person reads, and nothing in it talks to the
 * network, so it is tested on its own.
 *
 * Versions written before the whole trip was recorded have only the stops and
 * the dates; their other sections are null, meaning "not recorded", and are
 * left out of what they changed and of what restoring them would do.
 */
import { fmtDayTiny, fmtRange, fmtTime, money } from './util.js';

/** The list's columns: everything but the snapshots themselves, which can be large. */
export const VERSION_LIST_COLUMNS = 'id, trip_id, author_id, author_name, kind, source, restored_from, name, closed, start_date, end_date, summary, created_at, updated_at';

/** No table, or no function, yet: a database the migration has not reached. */
export function versionsMissing(error) {
  return /42P01|PGRST205|PGRST202|42883/.test(`${error && error.code} ${error && error.message}`);
}

/** The parts of a trip, in the order the dialog lists them, under these headings. */
export const SECTIONS = [
  ['trip', 'Trip'],
  ['activities', 'Itinerary'],
  ['packing', 'Packing list'],
  ['bookmarks', 'Bookmarks'],
  ['desk', 'Planning desk'],
];

/*
 * What the app fills in by itself is no change (the same list the database
 * leaves out of its digest): where a place is on the map, its photo, the
 * calendar's event, the route preferred, where a journey arrives.
 */
const QUIET = new Set(['trip_id', 'created_at', 'updated_at', 'google_event_id', 'lat', 'lng', 'place_id', 'photo_ref', 'transit_pick']);

/** Where a note sits on the desk is no change either. */
const DESK_LAYOUT = new Set(['x', 'y', 'width', 'height', 'rotation', 'side']);

/** The fields a person changed, by the name they know them by. */
const FIELDS = [
  ['title', 'name'],
  ['time', 'time'],
  ['location', 'place'],
  ['category', 'type'],
  ['cost', 'cost'],
  ['booking_ref', 'booking'],
  ['notes', 'notes'],
  ['details', 'details'],
  ['parent_id', 'group'],
  ['sort_order', 'order'],
];

function quietDetails(d) {
  if (!d || typeof d !== 'object') return {};
  const { _arrive: _a, ...rest } = d;
  return rest;
}

const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
const num = (x) => (x == null || x === '' ? 0 : Number(x));
const text = (x) => (x == null ? '' : String(x));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const upper = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
const short = (t, n = 40) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);

/** Which of FIELDS differ between two copies of one stop. */
export function changedFields(before, after) {
  const out = [];
  const time = text(before.start_time) !== text(after.start_time) || text(before.end_time) !== text(after.end_time);
  for (const [key, label] of FIELDS) {
    if (key === 'time') { if (time) out.push(label); continue; }
    if (key === 'cost') { if (num(before.cost) !== num(after.cost)) out.push(label); continue; }
    if (key === 'details') { if (!same(quietDetails(before.details), quietDetails(after.details))) out.push(label); continue; }
    if (key === 'sort_order') { if (num(before.sort_order) !== num(after.sort_order)) out.push(label); continue; }
    if (key === 'parent_id') { if ((before.parent_id || null) !== (after.parent_id || null)) out.push(label); continue; }
    if (text(before[key]) !== text(after[key])) out.push(label);
  }
  // Anything else a later column adds still counts, under a plain name.
  if (!out.length) {
    const known = new Set(['id', 'day', 'start_time', 'end_time', ...FIELDS.map(([k]) => k)]);
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      if (QUIET.has(k) || known.has(k)) continue;
      if (!same(before[k], after[k])) { out.push('details'); break; }
    }
  }
  return out;
}

const clock = (a) => (a.start_time ? fmtTime(a.start_time) : 'no time');

/*
 * One line per stop that changed between two versions, as the dialog lists
 * them: { kind, id, title, day, text, chip }. kind is added, removed, moved,
 * edited or dates. In the order the itinerary reads, the dates first.
 */
export function versionChanges(before, after, { beforeDates = null, afterDates = null } = {}) {
  const was = new Map((before || []).map((a) => [String(a.id), a]));
  const now = new Map((after || []).map((a) => [String(a.id), a]));
  const lines = [];

  if (beforeDates && afterDates
    && (text(beforeDates.start) !== text(afterDates.start) || text(beforeDates.end) !== text(afterDates.end))) {
    lines.push({
      kind: 'dates', id: null, title: '', day: '',
      text: 'Changed trip dates',
      chip: `${fmtRange(beforeDates.start, beforeDates.end) || 'none'} → ${fmtRange(afterDates.start, afterDates.end) || 'none'}`,
    });
  }

  const rank = [];
  for (const [id, a] of now) {
    const b = was.get(id);
    if (!b) {
      rank.push({ kind: 'added', id, title: a.title, day: a.day, order: a.sort_order, text: `Added ${a.title}`, chip: fmtDayTiny(a.day) });
    } else if (text(a.day) !== text(b.day)) {
      rank.push({ kind: 'moved', id, title: a.title, day: a.day, order: a.sort_order, text: `Moved ${a.title}`, chip: `${fmtDayTiny(b.day)} → ${fmtDayTiny(a.day)}` });
    } else {
      const fields = changedFields(b, a);
      if (!fields.length) continue;
      let line;
      if (fields.length === 1 && fields[0] === 'name') {
        line = { text: `Renamed ${b.title} to ${a.title}`, chip: fmtDayTiny(a.day) };
      } else if (fields.length === 1 && fields[0] === 'time') {
        line = { text: `Changed time of ${a.title}`, chip: `${clock(b)} → ${clock(a)}` };
      } else if (fields.length === 1 && fields[0] === 'order') {
        line = { text: `Reordered ${a.title}`, chip: fmtDayTiny(a.day) };
      } else {
        line = { text: `Edited ${a.title}`, chip: fields.filter((f) => f !== 'order').join(', ') };
      }
      rank.push({ kind: 'edited', id, title: a.title, day: a.day, order: a.sort_order, fields, ...line });
    }
  }
  for (const [id, b] of was) {
    if (!now.has(id)) rank.push({ kind: 'removed', id, title: b.title, day: b.day, order: b.sort_order, text: `Removed ${b.title}`, chip: fmtDayTiny(b.day) });
  }
  rank.sort((x, y) => text(x.day).localeCompare(text(y.day)) || num(x.order) - num(y.order));
  return [...lines, ...rank.map(({ order: _o, ...line }) => line)];
}

/* ------------------------------------------------------------ the trip --- */

/** The trip's own fields, in the order a person sets them. Dates have their own line. */
const TRIP_FIELDS = ['name', 'destination', 'currency', 'budget', 'budget_member_ids', 'timezone', 'cover', 'notes'];
const TRIP_SKIP = new Set(['start_date', 'end_date', 'cover_ref', 'cover_path']);

const cover = (t) => (t && (t.cover_path || t.cover_ref)) || null;

/** Which trip fields differ, by TRIP_FIELDS name; 'details' for anything else. */
function tripFields(b, a) {
  const out = [];
  for (const f of TRIP_FIELDS) {
    if (f === 'cover') {
      if (text(b.cover_path) !== text(a.cover_path) || text(b.cover_ref) !== text(a.cover_ref)) out.push(f);
    } else if (f === 'budget') {
      if ((b.budget == null) !== (a.budget == null) || num(b.budget) !== num(a.budget)) out.push(f);
    } else if (!same(b[f] ?? (f === 'budget_member_ids' ? null : ''), a[f] ?? (f === 'budget_member_ids' ? null : ''))) {
      out.push(f);
    }
  }
  const known = new Set([...TRIP_FIELDS, ...TRIP_SKIP]);
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  for (const k of keys) {
    if (!known.has(k) && !same(b[k], a[k])) { out.push('details'); break; }
  }
  return out;
}

const orNone = (x) => (x == null || x === '' ? 'none' : String(x));
const budget = (n, currency) => (n == null ? 'none' : money(n, currency));

function tripLine(field, b, a) {
  const line = (t, chip = '') => ({ section: 'trip', kind: 'edited', field, id: `trip-${field}`, text: t, chip });
  switch (field) {
    case 'name': return line(`Renamed ${b.name} to ${a.name}`);
    case 'destination': return line('Changed the destination', `${orNone(b.destination)} → ${orNone(a.destination)}`);
    case 'currency': return line('Changed the currency', `${orNone(b.currency)} → ${orNone(a.currency)}`);
    case 'budget': return line('Changed the budget', `${budget(b.budget, b.currency)} → ${budget(a.budget, a.currency)}`);
    case 'budget_member_ids': return line('Changed who shares the budget');
    case 'timezone': return line('Changed the time zone', `${orNone(b.timezone)} → ${orNone(a.timezone)}`);
    case 'cover': return line(!cover(b) ? 'Added a cover' : !cover(a) ? 'Removed the cover' : 'Changed the cover');
    case 'notes': return line(!text(b.notes).trim() ? 'Added trip notes' : !text(a.notes).trim() ? 'Cleared trip notes' : 'Edited trip notes');
    default: return line('Edited trip details');
  }
}

/* ----------------------------------------------------------- the lists --- */

const LIST_NOISE = {
  packing: new Set(['created_at']),
  bookmarks: new Set(['created_at', 'created_by', 'updated_at', 'lat', 'lng', 'place_id', 'photo_ref']),
  categories: new Set(['created_at']),
};

const LIST_FIELDS = {
  packing: { label: 'name', qty: 'quantity', category: 'category', packed: 'packed', sort_order: 'order' },
  bookmarks: { name: 'name', note: 'note', address: 'address', category_id: 'category' },
  categories: { name: 'name', emoji: 'emoji', sort_order: 'order' },
  desk: { text: 'text', day: 'day', colour: 'colour', photo: 'picture', picture: 'picture', kind: 'type' },
};

function deskFields(b, a) {
  const pb = (b && b.payload) || {};
  const pa = (a && a.payload) || {};
  const out = [];
  for (const k of new Set([...Object.keys(pb), ...Object.keys(pa)])) {
    if (DESK_LAYOUT.has(k) || same(pb[k], pa[k])) continue;
    const label = LIST_FIELDS.desk[k] || 'details';
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

function listFields(section, b, a) {
  if (section === 'desk') return deskFields(b, a);
  const names = LIST_FIELDS[section];
  const noise = LIST_NOISE[section];
  const out = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (k === 'id' || noise.has(k) || same(b[k] ?? null, a[k] ?? null)) continue;
    const label = names[k] || 'details';
    if (!out.includes(label)) out.push(label);
  }
  return out;
}

/** A list entry by name: a packing item's label, a note's first words in quotes. */
export function entryTitle(section, e) {
  if (!e) return '';
  if (section === 'packing') return text(e.label);
  if (section === 'bookmarks') return text(e.name);
  if (section === 'categories') return [e.emoji, e.name].filter(Boolean).join(' ');
  if (section === 'desk') {
    const p = e.payload || {};
    const words = text(p.text).replace(/\s+/g, ' ').trim();
    if (words) return `note “${short(words)}”`;
    return p.picture || p.photo ? 'a picture' : 'a note';
  }
  return text(e.title);
}

function listLines(section, before, after, { categories = [] } = {}) {
  const was = new Map((before || []).map((e) => [String(e.id), e]));
  const now = new Map((after || []).map((e) => [String(e.id), e]));
  const heading = section === 'categories' ? 'bookmarks' : section;
  const catName = (id) => {
    const c = categories.find((x) => String(x.id) === String(id));
    return c ? entryTitle('categories', c) : 'no category';
  };
  const lines = [];
  const push = (kind, id, t, chip = '') => lines.push({ section: heading, list: section, kind, id, text: t, chip });
  const title = (e) => entryTitle(section, e);
  const day = (e) => (e && e.payload && e.payload.day ? fmtDayTiny(e.payload.day) : '');

  for (const [id, a] of now) {
    const b = was.get(id);
    if (!b) {
      if (section === 'packing') push('added', id, `Added ${title(a)}`, num(a.qty) > 1 ? `×${a.qty}` : '');
      else if (section === 'bookmarks') push('added', id, `Bookmarked ${title(a)}`, a.category_id ? catName(a.category_id) : '');
      else if (section === 'categories') push('added', id, `Added category ${title(a)}`);
      else push('added', id, `Added ${title(a)}`, day(a));
      continue;
    }
    const fields = listFields(section, b, a);
    if (!fields.length) continue;
    const only = fields.length === 1 ? fields[0] : null;
    if (section === 'packing' && only === 'packed') {
      push(a.packed ? 'packed' : 'unpacked', id, `${a.packed ? 'Packed' : 'Unpacked'} ${title(a)}`);
    } else if (only === 'name') {
      push('edited', id, `Renamed ${section === 'categories' ? 'category ' : ''}${title(b)} to ${title(a)}`);
    } else if (only === 'order') {
      push('edited', id, `Reordered ${section === 'categories' ? 'category ' : ''}${title(a)}`);
    } else if (section === 'packing' && only === 'quantity') {
      push('edited', id, `Changed how many ${title(a)}`, `${num(b.qty)} → ${num(a.qty)}`);
    } else if (section === 'bookmarks' && only === 'category') {
      push('moved', id, `Moved ${title(a)}`, `${catName(b.category_id)} → ${catName(a.category_id)}`);
    } else if (section === 'desk' && only === 'day') {
      push('moved', id, `Moved ${title(a)}`, `${day(b) || 'no day'} → ${day(a) || 'no day'}`);
    } else {
      const shown = fields.filter((f) => f !== 'order');
      push('edited', id, `Edited ${section === 'categories' ? 'category ' : ''}${title(a)}`, shown.join(', '));
    }
  }
  for (const [id, b] of was) {
    if (now.has(id)) continue;
    if (section === 'categories') push('removed', id, `Removed category ${title(b)}`);
    else if (section === 'bookmarks') push('removed', id, `Removed bookmark ${title(b)}`);
    else push('removed', id, `Removed ${title(b)}`, section === 'desk' ? day(b) : '');
  }
  return lines;
}

const isList = (x) => Array.isArray(x);

/*
 * Every line that changed between two versions (rows as the table holds them,
 * or anything shaped like one), each with its section: trip, activities,
 * packing, bookmarks or desk. In SECTIONS order; within the trip the dates
 * first, within the itinerary in the order it reads, within a list in its
 * own order with what was removed last.
 */
export function tripChanges(before, after) {
  const b = before || {};
  const a = after || {};
  const lines = [];
  const bd = { start: b.trip ? b.trip.start_date : b.start_date, end: b.trip ? b.trip.end_date : b.end_date };
  const ad = { start: a.trip ? a.trip.start_date : a.start_date, end: a.trip ? a.trip.end_date : a.end_date };
  if (text(bd.start) !== text(ad.start) || text(bd.end) !== text(ad.end)) {
    lines.push({
      section: 'trip', kind: 'dates', field: 'dates', id: 'trip-dates', text: 'Changed trip dates',
      chip: `${fmtRange(bd.start, bd.end) || 'none'} → ${fmtRange(ad.start, ad.end) || 'none'}`,
    });
  }
  if (b.trip && a.trip) {
    for (const f of tripFields(b.trip, a.trip)) lines.push(tripLine(f, b.trip, a.trip));
  }
  for (const l of versionChanges(b.activities, a.activities)) lines.push({ ...l, section: 'activities' });
  if (isList(b.packing) && isList(a.packing)) lines.push(...listLines('packing', b.packing, a.packing));
  if (isList(b.categories) && isList(a.categories)) {
    lines.push(...listLines('categories', b.categories, a.categories));
  }
  if (isList(b.bookmarks) && isList(a.bookmarks)) {
    const categories = [...(a.categories || []), ...(b.categories || [])];
    lines.push(...listLines('bookmarks', b.bookmarks, a.bookmarks, { categories }));
  }
  if (isList(b.desk) && isList(a.desk)) lines.push(...listLines('desk', b.desk, a.desk));
  return lines;
}

/** The lines under their sections' headings, in SECTIONS order, empty ones left out. */
export function groupChanges(lines) {
  return SECTIONS
    .map(([key, label]) => ({ key, label, lines: (lines || []).filter((l) => (l.section || 'activities') === key) }))
    .filter((g) => g.lines.length);
}

/** What a version holds, for the first one, which has nothing to compare with. */
export function versionCounts(row) {
  const r = row || {};
  const parts = [plural((r.activities || []).length, 'stop')];
  if (isList(r.packing) && r.packing.length) parts.push(plural(r.packing.length, 'packing item'));
  if (isList(r.bookmarks) && r.bookmarks.length) parts.push(plural(r.bookmarks.length, 'bookmark'));
  if (isList(r.desk) && r.desk.length) parts.push(plural(r.desk.length, 'desk note'));
  return parts.join(' · ');
}

/* ------------------------------------------------------------ summary --- */

const VERB = { added: 'Added', removed: 'Removed', moved: 'Moved', edited: 'Edited' };

const TRIP_SUMMARY = {
  name: (s) => (s.trip_name ? `Renamed the trip to ${s.trip_name}` : 'Renamed the trip'),
  destination: () => 'Changed the destination',
  currency: () => 'Changed the currency',
  budget: () => 'Changed the budget',
  budget_member_ids: () => 'Changed who shares the budget',
  timezone: () => 'Changed the time zone',
  cover: () => 'Changed the cover',
  notes: () => 'Edited trip notes',
};

const LIST_SUMMARY = {
  packing: {
    noun: ['packing item', 'packing items'],
    one: {
      added: (t) => `Added ${t} to packing`, removed: (t) => `Removed ${t} from packing`,
      edited: (t) => `Edited ${t} in packing`, packed: (t) => `Packed ${t}`, unpacked: (t) => `Unpacked ${t}`,
    },
  },
  bookmarks: {
    noun: ['bookmark', 'bookmarks'],
    one: { added: (t) => `Bookmarked ${t}`, removed: (t) => `Removed bookmark ${t}`, edited: (t) => `Edited bookmark ${t}` },
  },
  categories: {
    noun: ['bookmark category', 'bookmark categories'],
    one: { added: (t) => `Added category ${t}`, removed: (t) => `Removed category ${t}`, edited: (t) => `Edited category ${t}` },
  },
  desk: {
    noun: ['desk note', 'desk notes'],
    one: {
      added: (t) => (t ? `Added desk note “${short(t, 32)}”` : 'Added a desk note'),
      removed: (t) => (t ? `Removed desk note “${short(t, 32)}”` : 'Removed a desk note'),
      edited: (t) => (t ? `Edited desk note “${short(t, 32)}”` : 'Edited a desk note'),
    },
  },
};

const LIST_COUNTS = ['added', 'removed', 'edited', 'packed', 'unpacked'];

/** "3 stops added, 1 moved": the first count with its noun, the rest without. */
function countPhrase(counts, [one, many]) {
  if (!counts.length) return '';
  const [[k0, n0], ...rest] = counts;
  return [`${n0} ${n0 === 1 ? one : many} ${k0}`, ...rest.map(([k, n]) => `${n} ${k}`)].join(', ');
}

/**
 * A version's one-line summary: the change itself when there is one, else
 * a short phrase for each part of the trip it changed.
 */
export function summaryLine(summary) {
  const s = summary || {};
  const parts = []; // { n, one, many }

  const stopCounts = ['added', 'removed', 'moved', 'edited']
    .map((k) => [k, Number(s[k]) || 0]).filter(([, n]) => n > 0);
  const stopTotal = stopCounts.reduce((t, [, n]) => t + n, 0);
  if (stopTotal) {
    const item = Array.isArray(s.items) ? s.items[0] : null;
    parts.push({
      n: stopTotal,
      one: item && VERB[item.change] ? `${VERB[item.change]} ${item.title}` : null,
      many: countPhrase(stopCounts, ['stop', 'stops']),
    });
  }
  if (s.dates) parts.push({ n: 1, one: 'New dates', many: 'New dates' });

  const fields = Array.isArray(s.trip) ? s.trip : [];
  if (fields.length === 1) {
    const say = TRIP_SUMMARY[fields[0]];
    const line = say ? say(s) : 'Edited trip details';
    parts.push({ n: 1, one: line, many: line });
  } else if (fields.length > 1) {
    parts.push({ n: fields.length, one: null, many: 'Edited trip details' });
  }

  for (const key of ['packing', 'categories', 'bookmarks', 'desk']) {
    const part = s[key];
    if (!part || typeof part !== 'object') continue;
    const counts = LIST_COUNTS.map((k) => [k, Number(part[k]) || 0]).filter(([, n]) => n > 0);
    const n = counts.reduce((t, [, c]) => t + c, 0);
    if (!n) continue;
    const item = Array.isArray(part.items) ? part.items[0] : null;
    const say = item && LIST_SUMMARY[key].one[item.change];
    parts.push({ n, one: say ? say(item.title || '') : null, many: upper(countPhrase(counts, LIST_SUMMARY[key].noun)) });
  }

  if (!parts.length) return 'No changes';
  return parts.map((p) => (p.n === 1 && p.one ? p.one : p.many)).join(' · ');
}

/* ------------------------------------------------------------ the list --- */

/**
 * "2:05pm", or with the day when it is not today: "3 Dec, 2:05pm". `withDay`
 * false is for a row already under its day's heading.
 */
export function versionTime(iso, now = new Date(), { withDay = true } = {}) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const hm = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP])M/i, (_, x) => `${x.toLowerCase()}m`);
  return !withDay || sameDay(at, now) ? hm : `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${hm}`;
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** The list under its day headings: Today, Yesterday, then dates. */
export function groupVersions(versions, now = new Date()) {
  const groups = [];
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  for (const v of versions || []) {
    const at = new Date(v.updated_at || v.created_at);
    const label = sameDay(at, now) ? 'Today'
      : sameDay(at, yesterday) ? 'Yesterday'
        : at.toLocaleDateString(undefined, {
          weekday: 'short', day: 'numeric', month: 'short',
          ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
        });
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(v);
    else groups.push({ label, items: [v] });
  }
  return groups;
}

const created = (v) => v.kind === 'start' && !!(v.summary && v.summary.created);

/** Who made it, as the list names them. Empty for a starting point nobody made. */
export function versionAuthor(version, userId) {
  if (version.kind === 'start' && !(created(version) && version.author_id)) return '';
  if (!version.author_id) return 'Wander';
  if (userId && version.author_id === userId) return 'You';
  return version.author_name || 'Someone on this trip';
}

/** The headline of a row: its name, what it restored, or what changed. */
export function versionHeadline(version, byId, now = new Date()) {
  if (version.name) return version.name;
  if (version.kind === 'start') return created(version) ? 'Created the trip' : 'Starting point';
  if (version.kind === 'restore') {
    const from = byId && byId.get(String(version.restored_from));
    if (!from) return 'Restored an earlier version';
    return `Restored ${from.name || versionTime(from.updated_at || from.created_at, now)}`;
  }
  return summaryLine(version.summary);
}

/* ------------------------------------------------------------- restore --- */

/*
 * The trip as restoring `target` would leave it, given the trip as it is now
 * (`current`, the latest version): every section the target recorded, and
 * the rest as they are now. As the database's restore_itinerary_version does.
 */
export function restoreTarget(current, target) {
  const c = current || {};
  const t = target || {};
  const out = { ...c, activities: t.activities || [] };
  const dates = { start_date: t.trip ? t.trip.start_date : t.start_date, end_date: t.trip ? t.trip.end_date : t.end_date };
  out.start_date = dates.start_date;
  out.end_date = dates.end_date;
  if (c.trip) out.trip = { ...c.trip, ...(t.trip || dates) };
  for (const k of ['packing', 'desk']) if (isList(c[k]) && isList(t[k])) out[k] = t[k];
  if (isList(c.bookmarks) && isList(t.bookmarks) && isList(t.categories)) {
    out.bookmarks = t.bookmarks;
    out.categories = t.categories;
  }
  return out;
}

const RESTORE_TRIP = {
  dates: 'resets the dates',
  name: 'renames the trip',
  destination: 'resets the destination',
  currency: 'resets the currency',
  budget: 'resets the budget',
  budget_member_ids: 'resets who shares the budget',
  timezone: 'resets the time zone',
  cover: 'changes the cover',
  notes: 'resets the trip notes',
};

const RESTORE_NOUN = {
  packing: ['packing item', 'packing items'],
  bookmarks: ['bookmark', 'bookmarks'],
  categories: ['bookmark category', 'bookmark categories'],
  desk: ['desk note', 'desk notes'],
};

/** "a, b and c". */
function listed(parts) {
  if (parts.length < 2) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * What bringing `target` back would do to the trip as it is now (`current`),
 * in a few words. Both are versions as the table holds them. `stops` says
 * whether the itinerary changes, so the app knows whether to show it.
 */
export function restoreEffect(current, target) {
  const lines = tripChanges(current, restoreTarget(current, target));
  const parts = [];

  const stops = lines.filter((l) => l.section === 'activities');
  const n = (k) => stops.filter((l) => l.kind === k).length;
  const stop = (k) => plural(k, 'stop');
  if (n('added')) parts.push(`brings back ${stop(n('added'))}`);
  if (n('removed')) parts.push(`removes ${stop(n('removed'))}`);
  if (n('moved') + n('edited')) parts.push(`changes ${stop(n('moved') + n('edited'))}`);

  const trip = lines.filter((l) => l.section === 'trip');
  const dates = trip.find((l) => l.kind === 'dates');
  const fields = trip.filter((l) => l.kind !== 'dates');
  if (dates) parts.push(RESTORE_TRIP.dates);
  if (fields.length === 1) parts.push(RESTORE_TRIP[fields[0].field] || 'resets the trip details');
  else if (fields.length > 1) parts.push('resets the trip details');

  for (const list of ['packing', 'categories', 'bookmarks', 'desk']) {
    const mine = lines.filter((l) => l.list === list);
    if (!mine.length) continue;
    const [one, many] = RESTORE_NOUN[list];
    const count = `${mine.length} ${mine.length === 1 ? one : many}`;
    if (mine.every((l) => l.kind === 'added')) parts.push(`brings back ${count}`);
    else if (mine.every((l) => l.kind === 'removed')) parts.push(`removes ${count}`);
    else parts.push(`changes ${count}`);
  }

  const body = parts.length ? `${listed(parts)}.` : 'no visible change.';
  return { lines, text: upper(body), stops: stops.length > 0 };
}

/*
 * The stops to light up on the itinerary after a restore: what came back or
 * changed, and the earliest day touched to fall back on.
 */
export function restoredTouches(current, target) {
  const all = versionChanges((current || {}).activities, (target || {}).activities);
  return {
    ids: all.filter((l) => l.id && l.kind !== 'removed').map((l) => l.id),
    day: all.map((l) => l.day).filter(Boolean).sort()[0] || '',
  };
}
