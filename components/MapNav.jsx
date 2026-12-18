'use client';
import { Loader2, LocateFixed, Minus, Plus, Scan } from 'lucide-react';
import s from './MapNav.module.css';

/**
 * The controls every map has, for the trip map: Show the stops (the way back
 * to the plan after wandering off it), where you are, and zoom a step at a
 * time. Two groups, each one joined column: what to look at, then how close.
 * Their tips come out to the left (data-tip-side), not over each other, and
 * say the key that does the same.
 *
 * Where it stands is the page's (className); a phone leaves the zoom to two
 * fingers.
 *
 *   fitLabel   what Show the stops frames ("Show the day's stops"), or null
 *              when there is nothing on the map to frame
 *   onFit, onZoom(step)
 *   locate     { tracking, state, onPress } for where you are, or null where
 *              the map draws no dot (3D)
 *   heading    which way the map faces, in degrees (0 is north up), and
 *   onNorth    turning it back: the compass shows only while it is turned
 */
export default function MapNav({
  fitLabel, onFit, onZoom, locate = null, heading = 0, onNorth = null, className = '',
}) {
  return (
    <div className={`${s.nav} ${className}`} role="group" aria-label="Move the map" data-map-keys="">
      {/*
        * Google's compass: only once the map has been turned (the 3D map; the
        * flat one never turns), its needle pointing where north is, and a
        * press turns north back to the top.
        */}
      {heading && onNorth ? (
        <div className={`${s.group} ${s.compass}`}>
          <button type="button" className={s.btn} onClick={onNorth}
            aria-label={`Facing ${heading}° from north. Turn north up`} data-tip="Turn north up" data-tip-side="left">
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${-heading}deg)` }}>
              <path d="M12 2.5 15.5 12h-7z" fill="#e0453a" />
              <path d="M12 21.5 8.5 12h7z" fill="currentColor" opacity=".5" />
            </svg>
          </button>
        </div>
      ) : null}
      <div className={s.group}>
        <button type="button" className={s.btn} onClick={onFit} disabled={!fitLabel}
          aria-label={fitLabel || 'Show the stops'} data-tip={fitLabel || 'No stops on the map'} data-tip-side="left">
          <Scan size={18} aria-hidden="true" />
        </button>
        {locate ? (
          <button type="button" className={`${s.btn}${locate.tracking ? ` ${s.on}` : ''}`}
            onClick={locate.onPress} aria-pressed={locate.tracking} aria-label="Show my location" data-tip-side="left"
            data-tip={locate.tracking ? 'Following you' : locate.state === 'refused' ? 'Allow location first' : 'Show my location'}>
            {locate.state === 'asking' ? <Loader2 size={18} className="spin" aria-hidden="true" />
              : <LocateFixed size={18} aria-hidden="true" />}
          </button>
        ) : null}
      </div>
      <div className={`${s.group} ${s.zoom}`}>
        <button type="button" className={s.btn} onClick={() => onZoom(1)}
          aria-label="Zoom in" data-tip="Zoom in" data-tip-key="+" data-tip-side="left">
          <Plus size={18} aria-hidden="true" />
        </button>
        <button type="button" className={s.btn} onClick={() => onZoom(-1)}
          aria-label="Zoom out" data-tip="Zoom out" data-tip-key="−" data-tip-side="left">
          <Minus size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
