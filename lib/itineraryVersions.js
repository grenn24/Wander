/*
 * A trip's version history, as the dialog reads it (components/VersionHistory.jsx).
 *
 * The versions are written by the database (supabase/migrations/
 * 20261204120000_itinerary_versions.sql): each is the itinerary as it stood
 * after a round of editing, with a small summary against the one before it.
 * This file turns two of them into the lines a person reads, and nothing in
 * it talks to the network, so it is tested on its own.
 */
import { fmtDayTiny, fmtRange, fmtTime } from './util.js';

/** The list's columns: everything but the stops themselves, which can be large. */
export const VERSION_LIST_COLUMNS = 'id, trip_id, author_id, author_name, kind, source, restored_from, name, closed, start_date, end_date, summary, created_at, updated_at';

/** No table, or no function, yet: a database the migration has not reached. */
export function versionsMissing(error) {
  return /42P01|PGRST205|PGRST202|42883/.test(`${error && error.code} ${error && error.message}`);
}

/*
 * What the app fills in by itself is no change (the same list the database
 * leaves out of its digest): where a place is on the map, its photo, the
 * calendar's event, the route preferred, where a journey arrives.
 */
const QUIET = new Set(['trip_id', 'created_at', 'updated_at', 'google_event_id', 'lat', 'lng', 'place_id', 'photo_ref', 'transit_pick']);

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

const VERB = { added: 'Added', removed: 'Removed', moved: 'Moved', edited: 'Edited' };

/** A version's one-line summary: the change itself when there is one, else the counts. */
export function summaryLine(summary) {
  const s = summary || {};
  const counts = ['added', 'removed', 'moved', 'edited']
    .map((k) => [k, Number(s[k]) || 0]).filter(([, n]) => n > 0);
  const total = counts.reduce((t, [, n]) => t + n, 0);
  const items = Array.isArray(s.items) ? s.items : [];
  if (total === 1 && items[0] && VERB[items[0].change]) {
    return `${VERB[items[0].change]} ${items[0].title}${s.dates ? ' · new dates' : ''}`;
  }
  const parts = counts.map(([k, n]) => `${n} ${k}`);
  if (s.dates) parts.unshift('New dates');
  return parts.length ? parts.join(' · ') : 'No changes';
}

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

/** Who made it, as the list names them. */
export function versionAuthor(version, userId) {
  if (version.kind === 'start') return '';
  if (!version.author_id) return 'Wander';
  if (userId && version.author_id === userId) return 'You';
  return version.author_name || 'Someone on this trip';
}

/** The headline of a row: its name, what it restored, or what changed. */
export function versionHeadline(version, byId, now = new Date()) {
  if (version.name) return version.name;
  if (version.kind === 'start') return 'Starting point';
  if (version.kind === 'restore') {
    const from = byId && byId.get(String(version.restored_from));
    if (!from) return 'Restored an earlier version';
    return `Restored ${from.name || versionTime(from.updated_at || from.created_at, now)}`;
  }
  return summaryLine(version.summary);
}

/** What bringing `target` back would do to the itinerary as it is now, in a few words. */
export function restoreEffect(current, target, dates = {}) {
  const lines = versionChanges(current, target, dates);
  const n = (k) => lines.filter((l) => l.kind === k).length;
  const stops = (k) => `${k} ${k === 1 ? 'stop' : 'stops'}`;
  const parts = [];
  if (n('added')) parts.push(`brings back ${stops(n('added'))}`);
  if (n('removed')) parts.push(`removes ${stops(n('removed'))}`);
  if (n('moved') + n('edited')) parts.push(`changes ${stops(n('moved') + n('edited'))}`);
  if (n('dates')) parts.push('resets the dates');
  const body = parts.length ? `${parts.join(', ')}.` : 'no visible change.';
  return { lines, text: body.charAt(0).toUpperCase() + body.slice(1) };
}

/*
 * The stops to light up on the itinerary after a restore: what came back or
 * changed, and the earliest day touched to fall back on.
 */
export function restoredTouches(current, target, dates = {}) {
  const lines = versionChanges(current, target, dates).filter((l) => l.id && l.kind !== 'removed');
  return {
    ids: lines.map((l) => l.id),
    day: versionChanges(current, target, dates).map((l) => l.day).filter(Boolean).sort()[0] || '',
  };
}
