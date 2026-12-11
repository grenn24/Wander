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
import s from './ChangeList.module.css';

const ICONS = {
  add_activity: Plus,
  update_activity: Pencil,
  move_activity: CalendarDays,
  delete_activity: Trash2,
  update_trip: Settings,
  shift_times: Clock,
  clear_day: Trash2,
  move_day: CalendarDays,
  edit_many: Pencil,
};

const DESTRUCTIVE = new Set(['delete_activity', 'clear_day']);

const set = (v) => v != null && v !== '';
const range = (a, b) => (a ? `${fmtTime(a)}${b ? `–${fmtTime(b)}` : ''}` : '');

/**
 * One operation as a row of the day it lands on: the time, the stop, and
 * what the change gives it — the place, the flight, the price — or, for an
 * edit, what it was before. Operations the row cannot draw (a bulk edit, the
 * trip's own details) keep the editor's own line.
 */
function rowOf(op, i, { byId, activities, trip, dayLabel }) {
  const t = op.activity_id != null ? byId.get(String(op.activity_id)) : null;
  const Icon = op.kind === 'group_activity' ? (op.inside ? Group : Ungroup)
    : ICONS[op.kind] || Pencil;
  const row = {
    key: `${op.kind}-${i}`, i, Icon, destructive: DESTRUCTIVE.has(op.kind),
    day: op.day || (t && t.day) || null, was: [], meta: {},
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
    if (op.day && op.day !== t.day) out.was.push(`from ${dayLabel(t.day)}`);
    if (op.kind === 'move_activity') return out;

    // The database keeps seconds (11:30:00); the editor writes 11:30.
    const hm = (x) => (x ? String(x).slice(0, 5) : '');
    // An empty time is one cleared while reviewing (lib/proposalEdits.js).
    const start = op.start_time != null ? op.start_time : t.start_time;
    const end = op.end_time != null ? op.end_time : t.end_time;
    if (hm(start) !== hm(t.start_time) || hm(end) !== hm(t.end_time)) {
      out.was.push(t.start_time ? `was ${range(t.start_time, t.end_time)}` : 'was untimed');
    }
    out.start = start;
    out.end = end;
    if (set(op.title) && op.title !== t.title) {
      out.title = op.title;
      out.was.push(`was “${t.title}”`);
    }
    const category = op.category || t.category;
    const details = op.details ? { ...(t.details || {}), ...onlySet(op.details) } : null;
    out.meta = {
      cat: op.category && op.category !== t.category ? categoryOf(op.category) : null,
      leg: category === 'transport' && (details || op.subtype)
        ? transportLine(op.subtype || t.subtype, details || t.details) : '',
      place: set(op.location) ? shortPlace(op.location) : '',
      ref: op.booking_ref,
      cost: op.cost != null ? money(op.cost, currency) : '',
    };
    out.note = op.notes;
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
                <li key={r.key} className={`${s.row}${r.destructive ? ' is-destructive' : ''}`}>
                  <r.Icon size={14} aria-hidden="true" />
                  {r.text ? (
                    <div className={s.body}>
                      <div>{r.text}</div>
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
                        <div className={`act-title ${s.title}`}>
                          {r.destructive ? <del>{r.title}</del> : r.title}
                        </div>
                        <Meta r={r} />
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
    m.cat ? <span key="cat" className={`cattag cat-${m.cat.id}`}>{m.cat.label}</span> : null,
    // Beside a flight's own "Gate 14", a bare "SGD 120" reads as part of it.
    m.leg ? <span key="leg" className="act-leg mono">{m.cost ? `${m.leg} · ${m.cost}` : m.leg}</span> : null,
    m.place ? <span key="place" className="act-place"><MapPin size={11} aria-hidden="true" />{m.place}</span> : null,
    m.ref ? <span key="ref" className="act-ref mono">{m.ref}</span> : null,
    m.cost && !m.leg ? <span key="cost" className="act-cost">{m.cost}</span> : null,
    ...r.was.map((w) => <span key={w} className={s.was}>{w}</span>),
  ].filter(Boolean);
  return bits.length ? <div className="act-meta">{bits}</div> : null;
}
