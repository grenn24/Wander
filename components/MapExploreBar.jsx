'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, Search, X } from 'lucide-react';
import useWheelScrollX from '@/components/useWheelScrollX';
import { categoryIcon } from '@/lib/icons';
import { NEARBY_KINDS, fmtKm, suggestPlaces } from '@/lib/geo';
import s from './MapExploreBar.module.css';

/** A suggestion's words, with the stretches that matched what was typed in bold. */
function Matched({ text, matches }) {
  if (!matches || !matches.length) return text;
  const out = [];
  let at = 0;
  matches.forEach(([a, b], i) => {
    if (b <= at) return;
    if (a > at) out.push(text.slice(at, a));
    out.push(<b key={i}>{text.slice(Math.max(a, at), b)}</b>);
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return out;
}

/**
 * Looking for things on the trip map: a search box and the kinds of place
 * as one row of chips — floating over the
 * top of the map, where a map app keeps it, rather than at the head of a
 * panel that also has to hold the plan.
 *
 * Searches are always of what the map is showing: move the map to look
 * somewhere else, and the results follow it there.
 *
 * Typing offers suggestions under the box, as a map app's search does: a
 * place by name opens it (onPickPlace), and a search runs it (onPickSearch).
 */
export default function MapExploreBar({
  query, onQuery, onSubmit, searching, kind, onKind, showingFinds, onClear,
  near, onPickPlace, onPickSearch, disabled,
}) {
  // Every kind in one row that slides sideways, under a fixed Clear.
  const kindsRef = useRef(null);
  useWheelScrollX(kindsRef);
  // The chosen kind is brought into view, wherever it sits in the row.
  useEffect(() => {
    const el = kindsRef.current && kindsRef.current.querySelector('[aria-pressed="true"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [kind]);

  /*
   * Suggestions answer typing, and nothing else: the box being filled in by
   * a pick, emptied by a kind or Clear, or left behind by a click elsewhere
   * does not ask. An answer that lands after Enter or a pick is dropped, so
   * it cannot put the list back.
   */
  const [typing, setTyping] = useState(false);
  const [ideas, setIdeas] = useState([]);
  const [active, setActive] = useState(-1);
  const asks = useRef(0);
  const nearRef = useRef(near);
  nearRef.current = near;
  useEffect(() => {
    const q = query.trim();
    const id = ++asks.current;
    if (!typing || q.length < 3) { setIdeas([]); setActive(-1); return undefined; }
    const timer = setTimeout(() => {
      suggestPlaces(q, nearRef.current)
        .then((list) => { if (id === asks.current) { setIdeas(list); setActive(-1); } })
        // Quietly none: Enter still searches.
        .catch(() => { if (id === asks.current) setIdeas([]); });
    }, 250);
    return () => clearTimeout(timer);
  }, [query, typing]);

  const shown = typing ? ideas : [];
  const listId = useId();
  const optId = (i) => `${listId}-${i}`;

  function pick(idea) {
    setTyping(false);
    if (idea.kind === 'place') onPickPlace(idea);
    else onPickSearch(idea.text);
  }

  function onKey(e) {
    if (!shown.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1 >= shown.length ? -1 : i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i < 0 ? shown.length - 1 : i - 1));
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setTyping(false);
    }
  }

  return (
    <div className={`card mapexplore ${s.bar} ${shown.length ? s.listing : ''}`} role="search">
      <form className={`mapfind ac ${s.find}`} onSubmit={(e) => { setTyping(false); onSubmit(e); }}>
        <Search size={15} className="mapfind-ico" aria-hidden="true" />
        <input className="mapfind-in" value={query} disabled={disabled}
          placeholder="Search this area"
          aria-label="Search for places in this part of the map"
          role="combobox" aria-expanded={shown.length > 0} aria-controls={listId}
          aria-autocomplete="list" autoComplete="off"
          aria-activedescendant={active >= 0 && shown.length ? optId(active) : undefined}
          onChange={(e) => { setTyping(true); onQuery(e.target.value); }}
          onKeyDown={onKey}
          onBlur={() => setTyping(false)} />
        {searching ? <Loader2 size={15} className="spin mapfind-busy" aria-label="Searching" /> : null}
        {shown.length ? (
          <ul className="geo-list" id={listId} role="listbox" aria-label="Suggestions">
            {shown.map((idea, i) => (
              <li key={`${idea.kind}:${idea.place_id || idea.text}`} id={optId(i)} role="option"
                aria-selected={i === active}
                className={i === active ? 'is-active' : ''}
                onMouseEnter={() => setActive(i)}
                // Down, not click: the box keeps its focus, so the list is still there to be clicked.
                onMouseDown={(e) => { e.preventDefault(); pick(idea); }}>
                {idea.kind === 'place'
                  ? <MapPin size={14} aria-hidden="true" />
                  : <Search size={14} aria-hidden="true" />}
                <span className={s.idea}>
                  <Matched text={idea.main} matches={idea.matches} />
                  {idea.secondary ? <span className="muted"> {idea.secondary}</span> : null}
                </span>
                {idea.km != null ? <span className={`small muted ${s.km}`}>{fmtKm(idea.km)}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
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
