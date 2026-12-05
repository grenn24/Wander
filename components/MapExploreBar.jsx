'use client';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import useWheelScrollX from '@/components/useWheelScrollX';
import PlaceSearch from '@/components/PlaceSearch';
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
 * somewhere else, and the results follow it there.
 *
 * Typing offers suggestions under the box (components/PlaceSearch): a place
 * by name opens it (onPickPlace), and a search runs it (onPickSearch).
 */
export default function MapExploreBar({
  query, onQuery, onSubmit, searching, kind, onKind, showingFinds, onClear,
  around, onPickPlace, onPickSearch, disabled,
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
      <PlaceSearch className={s.find} value={query} onChange={onQuery} onSubmit={onSubmit}
        busy={searching} disabled={disabled}
        placeholder="Search this area" label="Search for places in this part of the map"
        around={around} onPickPlace={onPickPlace} onPickSearch={onPickSearch} />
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
