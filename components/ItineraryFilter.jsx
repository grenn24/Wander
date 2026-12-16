'use client';
import { useId, useState } from 'react';
import { ChevronDown, ListFilter } from 'lucide-react';
import Popover from '@/components/Popover';
import { categoryIcon } from '@/lib/icons';
import { transportIcon } from '@/lib/transport';
import { toggleKind } from '@/lib/itineraryFilter';
import s from './ItineraryFilter.module.css';

/*
 * The itinerary narrowed to some kinds of activity (lib/itineraryFilter).
 *
 * One button over the days, and the kinds in a menu under it: laid out as a
 * row of chips they were a second toolbar across the top of every trip, for
 * something used now and then. The button says what it is showing when it is
 * showing less than everything, and the line beside it says how much less.
 *
 *   kinds     the trip's kinds, with counts (tripKinds)
 *   only      the kinds picked; empty is everything. onChange with the new list
 *   total     the trip's activities; shown and days, what the filter leaves
 */
export default function ItineraryFilter({ kinds, only, onChange, total, shown, days }) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const filtering = only.length > 0;
  const names = kinds.filter((k) => only.includes(k.key)).map((k) => k.label);
  const label = !filtering ? 'Filter' : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;

  return (
    <div className={s.bar}>
      <button ref={setAnchor} type="button" className={`btn sm ${s.trigger}`}
        aria-haspopup="dialog" aria-expanded={open} data-active={filtering ? '' : undefined}
        aria-label={filtering ? `Filter activities, showing ${names.join(' and ')}` : 'Filter activities'}
        onClick={() => setOpen(!open)}>
        <ListFilter size={15} aria-hidden="true" />
        <span className={s.label}>{label}</span>
        <ChevronDown size={14} aria-hidden="true" className={s.chev} />
      </button>

      {/* Always in the page, so a screen reader hears it change. */}
      <span className={`small muted ${s.note}`} role="status">
        {filtering ? (
          <>
            Showing {shown} of {total} {total === 1 ? 'activity' : 'activities'}
            {days ? `, on ${days} day${days === 1 ? '' : 's'}` : ''}.{' '}
            <button type="button" className="linkbtn" onClick={() => onChange([])}>Show everything</button>
          </>
        ) : null}
      </span>

      <Popover anchorEl={anchor} open={open} align="start" width={280} onClose={() => setOpen(false)}>
        <div className={`date-panel ${s.panel}`} role="dialog" aria-labelledby={`${id}-head`}>
          <div className={s.head}>
            <span id={`${id}-head`} className={s.headName}>Show only</span>
            <span className="small muted">{filtering ? `${shown} of ${total}` : 'Everything'}</span>
          </div>
          <ul className="set-checks">
            {kinds.map((k) => {
              const Icon = (k.mode && transportIcon(k.mode)) || categoryIcon(k.category);
              return (
                <li key={k.key}>
                  <label className="set-check">
                    <input type="checkbox" checked={only.includes(k.key)}
                      onChange={() => onChange(toggleKind(only, k.key))} />
                    <span className={s.row}>
                      <span className={s.mark} aria-hidden="true"><Icon size={15} /></span>
                      <span className={s.rowName}>{k.label}</span>
                      <span className="small muted">{k.count}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <div className={s.foot}>
            <button type="button" className="btn ghost sm" disabled={!filtering} onClick={() => onChange([])}>
              Show everything
            </button>
            <button type="button" className="btn sm" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      </Popover>
    </div>
  );
}
