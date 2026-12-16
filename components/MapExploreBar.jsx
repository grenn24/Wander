'use client';
import { useEffect, useRef, useState } from 'react';
import {
  Bath, ChevronLeft, ChevronRight, Coffee, Hotel, Landmark, ShoppingBag, Ticket, TrainFront, Trees, UtensilsCrossed, X,
} from 'lucide-react';
import useWheelScrollX from '@/components/useWheelScrollX';
import PlaceSearch from '@/components/PlaceSearch';
import { categoryIcon, categoryTint } from '@/lib/icons';
import { NEARBY_KINDS } from '@/lib/geo';
import s from './MapExploreBar.module.css';

/*
 * Each kind its own picture. By type alone, Food & drink and Cafés, Sights and
 * Parks, Activities and Spas were the same icon side by side. The colour stays
 * the type's, as the pins they bring up are drawn.
 */
const KIND_ICONS = {
  food: UtensilsCrossed, sights: Landmark, hotels: Hotel, cafes: Coffee, activities: Ticket,
  parks: Trees, spas: Bath, transit: TrainFront, shops: ShoppingBag,
};
const kindIcon = (k) => KIND_ICONS[k.id] || categoryIcon(k.category);
const phone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1000px)').matches;

/**
 * Looking for things on the trip map: one search box floating over the top of
 * the map, as a map app's is, and the kinds of place as chips under it.
 *
 * On a wide screen the chips are always there. On a phone they wait until the
 * box is pressed, so what is over the map when nobody is searching is one slim
 * bar: the card that held the box and a row of chips together took a sixth of
 * the screen. A kind being shown is said in the box itself, with the way to
 * clear it, so the chips need not stay up to say it.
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
  const barRef = useRef(null);
  const kindsRef = useRef(null);
  useWheelScrollX(kindsRef);

  /*
   * Open: the box has been pressed and the kinds are showing under it (on a
   * phone; a wide screen always shows them). Held in state rather than read
   * off the focus, because a tap on a chip in Safari does not focus the chip:
   * the box would lose focus, the chips would go, and the tap would land on
   * the map. A press anywhere else puts them away.
   */
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => {
      const path = event.composedPath ? event.composedPath() : [event.target];
      if (barRef.current && !path.includes(barRef.current)) setOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  /*
   * Whether the row of kinds runs on past either end. Cut off by the edge, the
   * last chip read as all there was ("Ac…"); an arrow at each end that has
   * more says there is more, and slides the row along for anyone without a
   * sideways wheel.
   */
  const [more, setMore] = useState({ back: false, on: false });
  useEffect(() => {
    const row = kindsRef.current;
    if (!row) return undefined;
    const measure = () => {
      const back = row.scrollLeft > 2;
      const on = row.scrollLeft + row.clientWidth < row.scrollWidth - 2;
      setMore((m) => (m.back === back && m.on === on ? m : { back, on }));
    };
    measure();
    row.addEventListener('scroll', measure, { passive: true });
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (watch) watch.observe(row);
    return () => { row.removeEventListener('scroll', measure); if (watch) watch.disconnect(); };
  }, []);
  function slide(by) {
    const row = kindsRef.current;
    if (!row) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    row.scrollBy({ left: by * Math.max(120, row.clientWidth * 0.6), behavior: smooth ? 'smooth' : 'auto' });
  }

  // The chosen kind is brought into view, wherever it sits in the row.
  useEffect(() => {
    const el = kindsRef.current && kindsRef.current.querySelector('[aria-pressed="true"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [kind, open]);

  /*
   * Done looking: the chips go, and on a phone the keyboard with them, so what
   * was found is not under it. A wide screen keeps the box focused for the
   * next words.
   */
  function done({ keepFocus = !phone() } = {}) {
    setOpen(false);
    const box = barRef.current && barRef.current.querySelector('input');
    if (!keepFocus && box && document.activeElement === box) box.blur();
  }

  const active = NEARBY_KINDS.find((k) => k.id === kind) || null;
  const ActiveIcon = active ? kindIcon(active) : null;
  const canClear = !searching && (showingFinds || query.length > 0);

  return (
    <div ref={barRef} className={`mapexplore ${s.bar}`} role="search"
      data-open={open ? '' : undefined} data-kind={active ? active.id : undefined}
      onKeyDown={(e) => {
        // The box's own Escape closes its suggestions first (PlaceSearch).
        if (e.key === 'Escape' && open) { e.stopPropagation(); done({ keepFocus: false }); }
      }}>
      <PlaceSearch className={s.find} value={query} onChange={onQuery}
        onSubmit={(e) => { onSubmit(e); done(); }}
        onFocus={() => setOpen(true)}
        busy={searching} disabled={disabled}
        placeholder={active ? `${active.label} in this area` : 'Search this area'}
        label="Search for places in this part of the map"
        around={around}
        onPickPlace={(idea) => { onPickPlace(idea); done(); }}
        onPickSearch={(words) => { onPickSearch(words); done(); }}
        lead={ActiveIcon
          ? <ActiveIcon size={17} className="mapfind-ico" style={{ color: categoryTint(active.category) }} aria-hidden="true" />
          : null}
        end={canClear ? (
          <button type="button" className={s.clear} aria-label={showingFinds ? 'Clear what was found' : 'Clear the search'}
            data-tip="Clear"
            onClick={() => { if (showingFinds) onClear(); else onQuery(''); }}>
            <X size={16} aria-hidden="true" />
          </button>
        ) : null} />
      <div className={s.kindsWrap} data-back={more.back ? '' : undefined} data-on={more.on ? '' : undefined}>
      <div ref={kindsRef} className={`mapkinds ${s.kinds}`} role="group" aria-label="Kinds of place">
        {NEARBY_KINDS.map((k) => {
          const Icon = kindIcon(k);
          return (
            <button key={k.id} type="button" className={s.kind} aria-pressed={kind === k.id} disabled={disabled}
              style={{ '--tint': categoryTint(k.category) }}
              onClick={() => {
                const next = kind === k.id ? null : k.id;
                onKind(next);
                // A kind picked is something to look at on the map; one let go is still looking.
                if (next) done({ keepFocus: false });
              }}>
              <Icon size={15} aria-hidden="true" /> {k.label}
            </button>
          );
        })}
      </div>
      {/* For a pointer: a keyboard reaches every chip by Tab, and a finger swipes. */}
      {more.back ? (
        <button type="button" className={s.more} data-end="back" tabIndex={-1} aria-label="Earlier kinds of place"
          onClick={() => slide(-1)}><ChevronLeft size={16} aria-hidden="true" /></button>
      ) : null}
      {more.on ? (
        <button type="button" className={s.more} data-end="on" tabIndex={-1} aria-label="More kinds of place"
          data-tip="More kinds of place" onClick={() => slide(1)}><ChevronRight size={16} aria-hidden="true" /></button>
      ) : null}
      </div>
    </div>
  );
}
