'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, Search } from 'lucide-react';
import { fmtKm, suggestPlaces } from '@/lib/geo';
import s from './PlaceSearch.module.css';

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
 * A map's search box (the app's .mapfind) that offers suggestions under it as
 * it is typed into, as a map app's does: a place by name, which onPickPlace
 * opens, or a search, which onPickSearch runs. Enter with nothing picked is
 * the form's own submit, as before.
 *
 *   around()  what the map is showing ({ lat, lng, radius }), read when asking
 *   lead      what stands at the box's start in place of the magnifier
 *   end       what stands at its end while nothing is being looked up (a Clear)
 */
export default function PlaceSearch({
  className = '', role, value, onChange, onSubmit, busy, disabled, placeholder, label,
  around, onPickPlace, onPickSearch, onFocus, lead, end,
}) {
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
  const aroundRef = useRef(around);
  aroundRef.current = around;
  useEffect(() => {
    const q = value.trim();
    const id = ++asks.current;
    if (!typing || q.length < 3) { setIdeas([]); setActive(-1); return undefined; }
    const timer = setTimeout(() => {
      const at = aroundRef.current ? aroundRef.current() : null;
      suggestPlaces(q, at && at.lat != null ? at : null)
        .then((list) => { if (id === asks.current) { setIdeas(list); setActive(-1); } })
        // Quietly none: Enter still searches.
        .catch(() => { if (id === asks.current) setIdeas([]); });
    }, 250);
    return () => clearTimeout(timer);
  }, [value, typing]);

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
      /*
       * Closing the list is all this Escape does. A dialog the box sits in
       * (the Assistant's map, useModalChrome) listens on the document too,
       * and would otherwise step back or close as well.
       */
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      setTyping(false);
    }
  }

  return (
    <form className={`mapfind ac ${className}`} role={role}
      onSubmit={(e) => { setTyping(false); onSubmit(e); }}>
      {lead || <Search size={15} className="mapfind-ico" aria-hidden="true" />}
      <input className="mapfind-in" value={value} disabled={disabled}
        placeholder={placeholder} aria-label={label}
        role="combobox" aria-expanded={shown.length > 0} aria-controls={listId}
        aria-autocomplete="list" autoComplete="off"
        aria-activedescendant={active >= 0 && shown.length ? optId(active) : undefined}
        onChange={(e) => { setTyping(true); onChange(e.target.value); }}
        onKeyDown={onKey}
        onFocus={onFocus}
        onBlur={() => setTyping(false)} />
      {busy ? <Loader2 size={15} className="spin mapfind-busy" aria-label="Searching" /> : end || null}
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
  );
}
