'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown, Crosshair, Loader2, MapPin, Scan, Search, X,
} from 'lucide-react';
import Popover from '@/components/Popover';
import useWheelScrollX from '@/components/useWheelScrollX';
import { categoryIcon } from '@/lib/icons';
import { NEARBY_KINDS } from '@/lib/geo';
import s from './MapExploreBar.module.css';
import m from './MapView.module.css';

/**
 * Looking for things on the trip map: a search box, what the search is
 * around, and the kinds of place as one row of chips — floating over the
 * top of the map, where a map app keeps it, rather than at the head of a
 * panel that also has to hold the plan.
 *
 *   near       { lat, lng, name, you } the search is around, or null for
 *              whatever the map is showing
 *   aroundOf   stops that can be searched around: [{ id, title, lat, lng, colour }]
 *   onAround   ({ type: 'you' | 'view' | 'stop', stop })
 *   locating   your position is being asked for
 */
export default function MapExploreBar({
  query, onQuery, onSubmit, searching, kind, onKind, showingFinds, onClear,
  near, aroundOf, onAround, locating, disabled,
}) {
  const [nearEl, setNearEl] = useState(null);
  const [nearOpen, setNearOpen] = useState(false);
  // Every kind in one row that slides sideways, under a fixed Clear.
  const kindsRef = useRef(null);
  useWheelScrollX(kindsRef);
  // The chosen kind is brought into view, wherever it sits in the row.
  useEffect(() => {
    const el = kindsRef.current && kindsRef.current.querySelector('[aria-pressed="true"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [kind]);

  const where = near ? (near.you ? 'you' : near.name) : null;
  const AroundIcon = near ? (near.you ? Crosshair : MapPin) : Scan;

  const pick = (choice) => { setNearOpen(false); onAround(choice); };

  return (
    <div className={`card mapexplore ${s.bar}`} role="search">
      <form className={`mapfind ${s.find}`} onSubmit={onSubmit}>
        <Search size={15} className="mapfind-ico" aria-hidden="true" />
        <input className="mapfind-in" value={query} disabled={disabled}
          placeholder={where ? `Search near ${where}` : 'Search this area'}
          aria-label={where ? `Search for places near ${where}` : 'Search for places on the map'}
          onChange={(e) => onQuery(e.target.value)} />
        {searching ? <Loader2 size={15} className="spin mapfind-busy" aria-label="Searching" /> : null}
        <button ref={setNearEl} type="button" className={`btn ghost sm ${s.around}`} aria-expanded={nearOpen}
          aria-label={`Searching ${where ? `near ${where}` : 'the map view'}. Change`}
          data-tip="What to search around" onClick={() => setNearOpen((o) => !o)}>
          {locating ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <AroundIcon size={14} aria-hidden="true" />}
          <span>{where ? `Near ${where}` : 'Map view'}</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      </form>
      <Popover anchorEl={nearEl} open={nearOpen} align="end" width={250} onClose={() => setNearOpen(false)}>
        <div className={`act-menu ${m.dayMenu} ${s.menu}`} role="group" aria-label="Search around">
          <button type="button" aria-current={near && near.you ? 'true' : undefined} onClick={() => pick({ type: 'you' })}>
            <Crosshair size={15} aria-hidden="true" /> Near you
          </button>
          <button type="button" aria-current={!near ? 'true' : undefined} onClick={() => pick({ type: 'view' })}>
            <Scan size={15} aria-hidden="true" /> What the map shows
          </button>
          {aroundOf.length ? <div className="menu-who">Near a stop</div> : null}
          {aroundOf.map((a) => (
            <button key={a.id} type="button" aria-current={near && !near.you && near.id === a.id ? 'true' : undefined}
              onClick={() => pick({ type: 'stop', stop: a })}>
              <i style={{ background: a.colour }} aria-hidden="true" />
              <b className={s.stopName}>{a.title}</b>
            </button>
          ))}
        </div>
      </Popover>

      <div className={s.kindsRow}>
        <div ref={kindsRef} className={`chiprow mapkinds ${s.kinds}`} role="group" aria-label="Kinds of place">
          {NEARBY_KINDS.map((k) => {
            const Icon = categoryIcon(k.category);
            return (
              <button key={k.id} type="button" className="btn sm" aria-pressed={kind === k.id} disabled={disabled}
                onClick={() => onKind(kind === k.id ? null : k.id)}>
                <Icon size={14} aria-hidden="true" /> {k.label}
              </button>
            );
          })}
        </div>
        {showingFinds ? (
          <button type="button" className={`btn sm ghost ${s.clear}`} onClick={onClear}>
            <X size={14} aria-hidden="true" /> Clear
          </button>
        ) : null}
      </div>
    </div>
  );
}
