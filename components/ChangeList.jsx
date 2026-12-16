'use client';
import {
  CalendarDays, Clock, Group, MapPin, Pencil, Plus, Settings, Trash2, Ungroup,
} from 'lucide-react';
import { useTrip } from '@/components/TripProvider';
import { expand, onlySet } from '@/lib/tripChanges';
import {
  categoryOf, fmtDay, fmtDayTiny, fmtTime, money, shortPlace,
} from '@/lib/util';
import { transportLine } from '@/lib/transport';
import { clockText } from '@/lib/clock';
import { RowActions } from '@/components/ReviewRow';
import CatTag from '@/components/CatTag';
import s from './ChangeList.module.css';

/*
 * Each change says what it does in a word, coloured by what it does to the
 * trip: something new, something changed, moved, or taken away.
 */
const VERBS = {
  add_activity: ['New', 'add', Plus],
  update_activity: ['Update', 'edit', Pencil],
  move_activity: ['Move', 'move', CalendarDays],
  delete_activity: ['Remove', 'remove', Trash2],
  update_trip: ['Trip details', 'edit', Settings],
  shift_times: ['Retime', 'edit', Clock],
  clear_day: ['Clear day', 'remove', Trash2],
  move_day: ['Move day', 'move', CalendarDays],
  edit_many: ['Update', 'edit', Pencil],
};

const DESTRUCTIVE = new Set(['delete_activity', 'clear_day']);

const set = (v) => v != null && v !== '';
const words = (v) => String(v == null ? '' : v).trim();
const same = (a, b) => words(a).toLowerCase() === words(b).toLowerCase();
const range = (a, b) => (a ? `${fmtTime(a)}${b ? `–${fmtTime(b)}` : ''}` : '');
// The database keeps seconds (11:30:00); the editor writes 11:30.
const hm = (x) => (x ? String(x).slice(0, 5) : '');

/*
 * A place being changed is read in full: the street is the point of the edit
 * ("the venue"), so only the country and postcode go, not the list's trim.
 */
function placeLine(v) {
  const parts = String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length <= 2) return parts.join(', ');
  return parts.slice(0, -1).map((x) => x.replace(/\s+[\d-]{4,}$/, '')).filter(Boolean).join(', ');
}

function verbOf(op) {
  if (op.kind === 'group_activity') return op.inside ? ['Group', 'edit', Group] : ['Ungroup', 'edit', Ungroup];
  return VERBS[op.kind] || ['Change', 'edit', Pencil];
}

/**
 * What an edit to a planned stop changes, field by field: the new value, and
 * what it replaces when there was one. Notes say whether they replace the
 * stop's own or go under them, as applying them will (lib/tripChanges.js).
 */
function fieldsOf(op, t, { currency, dayLabel }) {
  const out = [];
  if (op.day && op.day !== t.day) {
    out.push({ k: 'day', label: 'Day', value: dayLabel(op.day), was: dayLabel(t.day) });
  }
  if (op.kind === 'move_activity') return out;

  // An empty time is one cleared while reviewing (lib/proposalEdits.js).
  const start = op.start_time != null ? op.start_time : t.start_time;
  const end = op.end_time != null ? op.end_time : t.end_time;
  if (hm(start) !== hm(t.start_time) || hm(end) !== hm(t.end_time)) {
    out.push({
      k: 'time', label: 'Time', value: range(start, end) || 'No set time',
      was: range(t.start_time, t.end_time) || 'no set time',
    });
  }
  if (set(op.title) && op.title !== t.title) {
    out.push({ k: 'title', label: 'Name', value: op.title, was: t.title });
  }
  if (op.category && op.category !== t.category) {
    const c = categoryOf(op.category);
    out.push({
      k: 'cat', label: 'Type', value: <CatTag id={c.id}>{c.label}</CatTag>,
      was: t.category ? categoryOf(t.category).label : '',
    });
  }
  const category = op.category || t.category;
  if (op.details || op.subtype) {
    const details = op.details ? { ...(t.details || {}), ...onlySet(op.details) } : t.details;
    if (category === 'transport') {
      const leg = transportLine(op.subtype || t.subtype, details);
      const had = transportLine(t.subtype, t.details);
      if (leg && leg !== had) out.push({ k: 'leg', label: 'Travel', value: leg, was: had, mono: true });
    } else {
      const bits = Object.entries(onlySet(op.details)).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`);
      if (bits.length) out.push({ k: 'details', label: 'Details', value: bits.join(' · ') });
    }
  }
  if (set(op.location) && !same(op.location, t.location)) {
    out.push({
      k: 'place', label: 'Place', value: placeLine(op.location), was: placeLine(t.location),
    });
  }
  if (set(op.booking_ref) && !same(op.booking_ref, t.booking_ref)) {
    out.push({
      k: 'ref', label: 'Booking', value: op.booking_ref, was: t.booking_ref || '', mono: true,
    });
  }
  if (op.cost != null && Number(op.cost || 0) !== Number(t.cost || 0)) {
    out.push({
      k: 'cost', label: 'Cost', value: money(op.cost, currency),
      was: Number(t.cost) > 0 ? money(t.cost, currency) : '',
    });
  }
  if (op.notes != null) {
    const had = words(t.notes);
    const line = words(op.notes);
    const whole = op.notes_whole || t.category === 'lodging';
    if (!line) {
      if (had) out.push({ k: 'notes', label: 'Notes', value: 'Cleared', was: '', long: true });
    } else if (!had) {
      out.push({ k: 'notes', label: 'Notes', value: line, long: true });
    } else if (whole) {
      if (line !== had) {
        out.push({
          k: 'notes', label: 'Notes', value: line, long: true, aside: 'Replaces the current notes',
        });
      }
    } else if (!had.includes(line)) {
      // An edit_many line arrives with the old notes above it: show only what it adds.
      const added = line.startsWith(had) ? words(line.slice(had.length)) : line;
      out.push({
        k: 'notes', label: 'Notes', value: added, long: true, aside: 'Added below the current notes',
      });
    }
  }
  return out;
}

/**
 * One operation as a row of the day it lands on: what it does, the time, the
 * stop, and what the change gives it — the place, the flight, the price — or,
 * for an edit, each field it changes and what that field was before.
 * Operations the row cannot draw (a bulk edit, the trip's own details) keep
 * the editor's own line.
 */
function rowOf(op, i, { byId, activities, trip, dayLabel }) {
  const t = op.activity_id != null ? byId.get(String(op.activity_id)) : null;
  const row = {
    key: `${op.kind}-${i}`, i, verb: verbOf(op), destructive: DESTRUCTIVE.has(op.kind),
    day: op.day || (t && t.day) || null, meta: {},
  };
  const currency = trip && trip.currency;

  if (op.kind === 'add_activity') {
    const leg = op.category === 'transport' ? transportLine(op.subtype, op.details) : '';
    return {
      ...row,
      day: op.day || (trip && trip.start_date) || null,
      start: op.start_time, end: op.end_time,
      title: op.title || 'Untitled',
      meta: {
        cat: categoryOf(op.category || 'sightseeing'),
        leg,
        place: leg ? '' : shortPlace(op.location || ''),
        ref: op.booking_ref,
        cost: Number(op.cost) > 0 ? money(op.cost, currency) : '',
      },
      note: op.notes,
    };
  }

  if (t && (op.kind === 'update_activity' || op.kind === 'move_activity' || op.kind === 'delete_activity')) {
    const out = {
      ...row, start: t.start_time, end: t.end_time, title: t.title || 'Untitled',
    };
    if (op.kind === 'delete_activity') {
      out.meta = { place: t.category === 'transport' ? '' : shortPlace(t.location || '') };
      return out;
    }
    out.fields = fieldsOf(op, t, { currency, dayLabel });
    if (op.kind === 'update_activity') {
      if (op.start_time != null) out.start = op.start_time;
      if (op.end_time != null) out.end = op.end_time;
      if (set(op.title)) out.title = op.title;
    }
    return out;
  }

  // A bulk line stands for many edits: name the stops it reaches, or "clear
  // day 4" reads like a single small change.
  const names = [...new Set(expand(op, activities)
    .map((x) => byId.get(String(x.activity_id)))
    .filter(Boolean).map((a) => a.title))];
  return {
    ...row,
    day: op.kind === 'update_trip' ? null : row.day,
    text: clockText(op.describe),
    reach: names.length > 1 ? `${names.length} stops: ${names.join(' · ')}` : names[0] || '',
  };
}

/**
 * A proposal, as a person checks it before applying: by day, like the
 * itinerary, each stop with its time, place, flight and price. Apply still
 * runs the operations in the order they came.
 *
 * In the Assistant's review each row can be fixed first: `onEdit(i)` for the
 * operations `editable` allows (opened in the stop editor), `onDrop(i)` to
 * leave one out. `busy` while the proposal is being applied.
 */
export default function ChangeList({
  ops, activities, capped = true, editable = null, onEdit = null, onDrop = null, busy = false,
}) {
  const { trip, days = [] } = useTrip() || {};
  const byId = new Map((activities || []).map((a) => [String(a.id), a]));
  const dayLabel = (iso) => {
    const n = days.indexOf(iso);
    return n >= 0 ? `Day ${n + 1}` : fmtDayTiny(iso);
  };
  const rows = (ops || []).map((op, i) => rowOf(op, i, {
    byId, activities: activities || [], trip, dayLabel,
  }));
  const acts = (r) => (onEdit || onDrop ? (
    <RowActions label={r.title || r.text || 'this change'} disabled={busy}
      onEdit={onEdit && editable && editable(ops[r.i]) ? () => onEdit(r.i) : null}
      onDrop={onDrop ? () => onDrop(r.i) : null} />
  ) : null);

  // Whole-trip lines first, then each day in date order, each day by time.
  const groups = new Map();
  for (const r of rows) {
    const k = r.day || '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const order = [...groups.keys()].sort();
  const byTime = (a, b) => {
    if (a.start && b.start && a.start !== b.start) return a.start < b.start ? -1 : 1;
    if (!!a.start !== !!b.start) return a.start ? -1 : 1;
    return a.i - b.i;
  };

  return (
    <div className={`${s.list}${capped ? ` ${s.capped}` : ''}`}>
      <Tally rows={rows} />
      {order.map((d) => {
        const n = days.indexOf(d);
        return (
          <section key={d || 'trip'} className={s.day}>
            {d ? (
              <div className={s.head}>
                {n >= 0 ? <span className="day-num">Day {n + 1}</span> : null}
                <span className="day-date">{fmtDay(d)}</span>
              </div>
            ) : null}
            <ul className="cmd-ops">
              {groups.get(d).sort(byTime).map((r) => (
                <li key={r.key} className={`${s.row} ${s[r.verb[1]]}${r.destructive ? ' is-destructive' : ''}`}>
                  {r.text ? (
                    <div className={s.body}>
                      <div className={s.line}><Verb verb={r.verb} /><span>{r.text}</span></div>
                      {r.reach ? <div className={`act-meta ${s.reach}`}>{r.reach}</div> : null}
                    </div>
                  ) : (
                    <>
                      <div className={s.when}>
                        {r.start ? <span className="act-t mono">{fmtTime(r.start)}</span>
                          : <span className="act-t dim">—</span>}
                        {r.start && r.end ? <span className="act-t2 mono">{fmtTime(r.end)}</span> : null}
                      </div>
                      <div className={s.body}>
                        <div className={s.line}>
                          <Verb verb={r.verb} />
                          <span className={`act-title ${s.title}`}>
                            {r.destructive ? <del>{r.title}</del> : r.title}
                          </span>
                        </div>
                        {r.fields ? <Fields fields={r.fields} /> : <Meta r={r} />}
                        {r.note ? <div className={`small muted ${s.note}`}>{r.note}</div> : null}
                      </div>
                    </>
                  )}
                  {acts(r)}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Meta({ r }) {
  const m = r.meta || {};
  const bits = [
    m.cat ? <CatTag key="cat" id={m.cat.id}>{m.cat.label}</CatTag> : null,
    // Beside a flight's own "Gate 14", a bare "SGD 120" reads as part of it.
    m.leg ? <span key="leg" className="act-leg mono">{m.cost ? `${m.leg} · ${m.cost}` : m.leg}</span> : null,
    m.place ? <span key="place" className="act-place"><MapPin size={11} aria-hidden="true" />{m.place}</span> : null,
    m.ref ? <span key="ref" className="act-ref mono">{m.ref}</span> : null,
    m.cost && !m.leg ? <span key="cost" className="act-cost">{m.cost}</span> : null,
  ].filter(Boolean);
  return bits.length ? <div className="act-meta">{bits}</div> : null;
}

function Verb({ verb }) {
  const [label, tone, Icon] = verb;
  return (
    <span className={`${s.verb} ${s[tone]}`}>
      <Icon size={12} aria-hidden="true" />{label}
    </span>
  );
}

/*
 * How many of each kind the proposal holds, in the rows' own colours, so the
 * shape of it reads before any row does: "2 new · 3 updated · 1 removed".
 */
const TALLY = [
  ['add', 'new', 'new', Plus],
  ['edit', 'updated', 'updated', Pencil],
  ['move', 'moved', 'moved', CalendarDays],
  ['remove', 'removed', 'removed', Trash2],
];
function Tally({ rows }) {
  if (rows.length < 2) return null;
  const n = (tone) => rows.filter((r) => r.verb[1] === tone).length;
  const bits = TALLY.filter(([tone]) => n(tone) > 0);
  return (
    <p className={s.tally}>
      {bits.map(([tone, one, many, Icon]) => (
        <span key={tone} className={`${s.count} ${s[tone]}`}>
          <Icon size={12} aria-hidden="true" />{n(tone)} {n(tone) === 1 ? one : many}
        </span>
      ))}
    </p>
  );
}

/** An edit's changes, a line a field: the new value, and what it replaces. */
function Fields({ fields }) {
  if (!fields.length) return <div className="act-meta">No visible change</div>;
  return (
    <dl className={s.fields}>
      {fields.map((f) => (
        <div key={f.k} className={s.field}>
          <dt>{f.label}</dt>
          <dd>
            <span className={`${f.mono ? 'mono ' : ''}${f.long ? s.long : s.value}`}>{f.value}</span>
            {f.was ? <span className={s.was}>was <span className={f.mono ? 'mono' : ''}>{f.was}</span></span> : null}
            {f.aside ? <span className={s.aside}>{f.aside}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}
