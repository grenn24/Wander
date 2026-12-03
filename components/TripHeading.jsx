'use client';
import { useMemo, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import Popover from '@/components/Popover';
import DateField from '@/components/DateField';
import { dayRange, fmtDay, fmtRange } from '@/lib/util';
import { droppedDays } from '@/lib/tripDates';

/*
 * A trip's name and dates, changed where they are shown.
 *
 * They are the two things people change most once a trip exists, and both
 * used to be three steps away: the gear, the Details tab, the field. What is
 * set once and rarely looked at (timezone, currency, travellers, offline)
 * stays in Trip settings, which still holds these two as well.
 *
 * On a cover the words let clicks through to the picture (TripHero), so both
 * controls take pointer events back for themselves (globals.css, .trip-name).
 */

/** The name as the page heading; a click turns it into a field. */
export function TripName({ name, onRename }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const button = useRef(null);
  // Enter and Escape end the edit, and then the field's blur would end it again.
  const ended = useRef(false);

  function begin() {
    setText(name || '');
    ended.current = false;
    setEditing(true);
  }

  // Back to the name after Enter or Escape, so the keyboard carries on from
  // there; a blur went somewhere on purpose and keeps its focus.
  function end(save, refocus = false) {
    if (ended.current) return;
    ended.current = true;
    setEditing(false);
    const next = text.trim();
    if (save && next && next !== name) onRename(next);
    if (refocus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }));
  }

  return (
    <h2>
      {editing ? (
        <input className="trip-name-input" value={text} autoFocus aria-label="Trip name"
          placeholder="Trip name"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => end(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); end(true, true); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false, true); }
          }} />
      ) : (
        <button ref={button} type="button" className="trip-name" data-tip="Rename"
          aria-label={`Rename ${name}`} onClick={begin}>{name}</button>
      )}
    </h2>
  );
}

function dayList(list) {
  const shown = list.slice(0, 3).map(fmtDay);
  const more = list.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more day${more === 1 ? '' : 's'}`;
  if (shown.length < 2) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/** The trip's dates as one of its facts; a click opens both dates to change. */
export function TripDates({ trip, days, activities, onChange }) {
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');

  function show() {
    setStart(trip.start_date || '');
    setEnd(trip.end_date || '');
    setOpen(true);
  }
  function close(refocus = false) {
    setOpen(false);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  }

  // As in Trip settings: pushing the start past the end carries the end along,
  // rather than leaving a range that ends before it begins.
  function pickStart(v) {
    setStart(v);
    if (v && end && end < v) setEnd(v);
  }

  const length = start && end && end >= start ? dayRange(start, end).length : 0;
  const changed = start !== (trip.start_date || '') || end !== (trip.end_date || '');
  const dropping = useMemo(
    () => droppedDays({ activities, days, start, end }),
    [activities, days, start, end],
  );

  function save() {
    if (!length || !changed) return;
    close(true);
    onChange({ start_date: start, end_date: end });
  }

  return (
    <>
      <button ref={trigger} type="button" className="trip-when" data-tip="Change dates"
        aria-haspopup="dialog" aria-expanded={open}
        aria-label={`Trip dates: ${fmtRange(trip.start_date, trip.end_date)}. Change dates`}
        onClick={() => (open ? close() : show())}>
        <CalendarDays size={14} aria-hidden="true" />
        {fmtRange(trip.start_date, trip.end_date)}
      </button>
      <Popover anchorEl={trigger.current} open={open} onClose={() => close()} align="start" width={344}
        className="pop-date">
        <div className="date-panel trip-when-panel" role="dialog" aria-label="Trip dates">
          <div className="row">
            <div className="field">
              <label className="label" htmlFor="trip-when-start">Start</label>
              <DateField id="trip-when-start" label="Trip start" value={start} onChange={pickStart} />
            </div>
            <div className="field">
              <label className="label" htmlFor="trip-when-end">End</label>
              <DateField id="trip-when-end" label="Trip end" value={end} min={start || undefined}
                onChange={setEnd} />
            </div>
          </div>
          <p className="tiny dim trip-when-note">
            {length ? `${length} day${length === 1 ? '' : 's'}` : 'Pick a start and an end.'}
          </p>
          {dropping.length ? (
            <p className="small trip-when-note" role="status">
              {dayList(dropping)} {dropping.length === 1 ? 'has' : 'have'} plans that would fall
              outside these dates. Nothing is deleted: those stops move to
              “Outside the trip dates” at the end of the itinerary.
            </p>
          ) : null}
          <div className="date-foot">
            <button className="btn ghost sm" type="button" onClick={() => close(true)}>Cancel</button>
            <button className="btn primary sm" type="button" disabled={!length || !changed}
              onClick={save}>Save dates</button>
          </div>
        </div>
      </Popover>
    </>
  );
}
