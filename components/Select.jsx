'use client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import Popover from '@/components/Popover';

/**
 * A select that follows the app's material instead of the platform's.
 *
 * Keeps the keyboard behaviour people expect from the native control: arrows
 * and Home/End move, Enter or Space commits, Escape cancels back to the value
 * you started with, and typing jumps to a matching option.
 *
 * options: [{ value, label, hint?, icon? }]
 *
 * `searchable` puts a filter box at the top of the open list, for lists too
 * long to scroll (every time zone on Earth). Typing on the closed control opens
 * it with those letters already in the box, so it is one control, not a search
 * field and a select that have to be used in turn.
 *
 * The open list is as wide as the control, unless `menuWidth` says otherwise:
 * a control drawn as a small chip (the packing list's group) would otherwise
 * open a list too narrow for its own options.
 */
export default function Select({
  value, onChange, options, label, id, disabled = false, align = 'start', className = '',
  searchable = false, searchPlaceholder = 'Search', menuWidth,
}) {
  const auto = useId();
  const listId = `${id || auto}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState('');
  const btnRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);
  const typed = useRef({ str: '', at: 0 });

  const current = options.find((o) => o.value === value) || options[0];
  const q = query.trim().toLowerCase();
  // An option with no value is the "Choose…" prompt; it has no place in a search.
  // Matches at the start of a word come first: "tok" is Tokyo before Vostok.
  const wordStart = (label) => label.toLowerCase().split(/[\s/_(,-]+/).some((w) => w.startsWith(q));
  const shown = searchable && q
    ? options.filter((o) => o.value !== '' && o.label.toLowerCase().includes(q))
      .map((o, i) => ({ o, i, rank: wordStart(o.label) ? 0 : 1 }))
      .sort((a, b) => a.rank - b.rank || a.i - b.i)
      .map(({ o }) => o)
    : options;
  const index = Math.max(0, shown.findIndex((o) => o.value === value));

  const close = useCallback((restore) => {
    setOpen(false);
    if (restore != null) onChange(restore);
    if (btnRef.current) btnRef.current.focus();
  }, [onChange]);

  // Placement, flipping and dismissal all belong to the popover layer now.
  useEffect(() => {
    if (open) setActive(index);
  }, [open, index]);

  useEffect(() => {
    if (!open) { setQuery(''); return undefined; }
    if (!searchable) return undefined;
    // The popover is hidden while it measures, and a hidden box cannot take
    // focus, so autoFocus alone would leave focus behind. Try until it lands.
    let timer;
    let tries = 0;
    const land = () => {
      const box = searchRef.current;
      if (box) {
        box.focus({ preventScroll: true });
        if (document.activeElement === box) {
          box.setSelectionRange(box.value.length, box.value.length);
          return;
        }
      }
      // First retry as a microtask: the popover's measuring re-render happens
      // in this same task, so the box is usually visible by then. Timers are
      // the fallback (and are slowed in background tabs).
      if (tries++ === 0) queueMicrotask(land);
      else if (tries < 20) timer = setTimeout(land, 15);
    };
    land();
    return () => clearTimeout(timer);
  }, [open, searchable]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[active];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  function commit(i) {
    const opt = shown[i];
    if (!opt) return;
    onChange(opt.value);
    close();
  }

  function onKeyDown(e) {
    if (disabled) return;

    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      } else if (searchable && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setQuery(e.key);
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') { setOpen(false); return; }
    // In the search box a space is part of what is typed ("New York").
    if (e.key === 'Enter' || (e.key === ' ' && !searchable)) { e.preventDefault(); commit(active); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(shown.length - 1, a + 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); return; }
    if (searchable) {
      // Still on the button (the box has not taken focus yet): keep the letters.
      if (e.target !== searchRef.current && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setQuery((s) => s + e.key);
        if (searchRef.current) searchRef.current.focus();
      }
      return;
    }
    if (e.key === 'Home') { e.preventDefault(); setActive(0); return; }
    if (e.key === 'End') { e.preventDefault(); setActive(options.length - 1); return; }

    // Type-ahead: consecutive letters build a prefix, a pause starts over.
    if (e.key.length === 1) {
      const now = Date.now();
      typed.current.str = now - typed.current.at > 700 ? e.key : typed.current.str + e.key;
      typed.current.at = now;
      const hit = options.findIndex(
        (o) => o.label.toLowerCase().startsWith(typed.current.str.toLowerCase()),
      );
      if (hit >= 0) setActive(hit);
    }
  }

  return (
    <div className={`sel${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <button
        ref={btnRef}
        type="button"
        id={id}
        className="sel-btn"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onKeyDown}
      >
        {current && current.icon ? <span className="sel-ico">{current.icon}</span> : null}
        <span className="sel-value">{current ? current.label : ''}</span>
        <ChevronDown size={15} className="sel-chev" aria-hidden="true" />
      </button>

      <Popover
        anchorEl={btnRef.current}
        open={open}
        onClose={() => setOpen(false)}
        align={align}
        match={!menuWidth}
        width={menuWidth}
        className="pop-sel"
      >
        {searchable ? (
          <div className="sel-list sel-searchable">
            <input
              ref={searchRef}
              className="input"
              value={query}
              placeholder={searchPlaceholder}
              aria-label={`Search ${label ? label.toLowerCase() : 'options'}`}
              aria-controls={listId}
              aria-activedescendant={shown.length ? `${listId}-${active}` : undefined}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
            />
            {renderList()}
            {shown.length ? null : <p className="small muted sel-none">No match for “{query.trim()}”</p>}
          </div>
        ) : renderList()}
      </Popover>
    </div>
  );

  function renderList() {
    return (
        <ul
          className={searchable ? undefined : 'sel-list'}
          id={listId}
          role="listbox"
          ref={listRef}
          tabIndex={-1}
          aria-activedescendant={`${listId}-${active}`}
        >
          {shown.map((o, i) => (
            <li
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.value === value}
              className={`sel-opt${i === active ? ' is-active' : ''}${o.value === value ? ' is-chosen' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => { e.preventDefault(); commit(i); }}
            >
              {o.icon ? <span className="sel-ico">{o.icon}</span> : null}
              <span className="sel-opt-label">
                {o.label}
                {o.hint ? <span className="sel-hint">{o.hint}</span> : null}
              </span>
              {o.value === value ? <Check size={14} className="sel-check" /> : null}
            </li>
          ))}
        </ul>
    );
  }
}
