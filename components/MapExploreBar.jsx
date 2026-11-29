'use client';
import { useEffect, useRef } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import useWheelScrollX from '@/components/useWheelScrollX';
import { categoryIcon } from '@/lib/icons';
import { NEARBY_KINDS } from '@/lib/geo';
import s from './MapExploreBar.module.css';

/**
 * Looking for things on the trip map: a search box and the kinds of place
 * as one row of chips — floating over the
 * top of the map, where a map app keeps it, rather than at the head of a
 * panel that also has to hold the plan.
 *
 * Searches are always of what the map is showing: move the map to look
 * somewhere else, and "Search this area" over the results asks again.
 */
export default function MapExploreBar({
  query, onQuery, onSubmit, searching, kind, onKind, showingFinds, onClear,
  disabled,
}) {
  // Every kind in one row that slides sideways, under a fixed Clear.
  const kindsRef = useRef(null);
  useWheelScrollX(kindsRef);
  // The chosen kind is brought into view, wherever it sits in the row.
  useEffect(() => {
    const el = kindsRef.current && kindsRef.current.querySelector('[aria-pressed="true"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [kind]);

  return (
    <div className={`card mapexplore ${s.bar}`} role="search">
      <form className={`mapfind ${s.find}`} onSubmit={onSubmit}>
        <Search size={15} className="mapfind-ico" aria-hidden="true" />
        <input className="mapfind-in" value={query} disabled={disabled}
          placeholder="Search this area"
          aria-label="Search for places in this part of the map"
          onChange={(e) => onQuery(e.target.value)} />
        {searching ? <Loader2 size={15} className="spin mapfind-busy" aria-label="Searching" /> : null}
      </form>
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
