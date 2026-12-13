'use client';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark, Flag, Hand, Hash, Lightbulb, MapPin, PawPrint, Plane, Search, Smile, UtensilsCrossed, Volleyball, X,
} from 'lucide-react';
import { EMOJI_CHOICES, searchEmoji } from '@/lib/mapFilter';
import s from './EmojiPicker.module.css';

// The whole list is about 90 KB, so it loads when a picker first opens, not
// with the map. Every picker after that shares the one copy.
let loading = null;
function loadGroups() {
  if (!loading) {
    loading = import('@/lib/emojiData').then((m) => m.EMOJI_GROUPS).catch(() => {
      loading = null; // a chunk lost to a flaky connection is tried again next time
      return null;
    });
  }
  return loading;
}

// A tab for each section, drawn as a line icon in the app's own style rather
// than with one of the section's emoji.
const TAB_ICON = {
  trip: MapPin, smileys: Smile, people: Hand, nature: PawPrint, food: UtensilsCrossed, travel: Plane,
  activities: Volleyball, objects: Lightbulb, symbols: Hash, flags: Flag,
};

/**
 * Every emoji, for a category's pin: the trip picks first, then each group an
 * emoji keyboard has, under tabs that jump to it, and a search by name or
 * keyword. The first cell is "no emoji".
 *
 *   value     the emoji chosen, or '' for none
 *   onChoose  (emoji) => void; keep it stable, or every keystroke elsewhere in
 *             the form redraws all 1,870 cells
 */
function EmojiPicker({ value, onChoose }) {
  const [groups, setGroups] = useState(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState('trip');
  const scrollRef = useRef(null);

  useEffect(() => {
    let live = true;
    loadGroups().then((g) => { if (live && g) setGroups(g); });
    return () => { live = false; };
  }, []);

  const sections = useMemo(() => [
    { id: 'trip', label: 'For trips', emoji: EMOJI_CHOICES.map((e) => ({ emoji: e, name: '' })) },
    ...(groups || []).map((g) => ({
      id: g.id,
      label: g.label,
      emoji: g.emoji.map((entry) => {
        const [emoji, name] = entry.split('\t');
        return { emoji, name };
      }),
    })),
  ], [groups]);
  const found = useMemo(() => (query.trim() ? searchEmoji(groups, query) : null), [groups, query]);

  function jump(id) {
    const box = scrollRef.current;
    const el = box && box.querySelector(`[data-section="${id}"]`);
    if (!el) return;
    box.scrollTop = el.offsetTop; // the list is the sections' offset parent
    setActive(id);
  }

  // The tab follows the section at the top of the list as it scrolls.
  function onScroll() {
    const box = scrollRef.current;
    if (!box || found) return;
    let current = 'trip';
    for (const el of box.querySelectorAll('[data-section]')) {
      if (el.offsetTop <= box.scrollTop + 8) current = el.dataset.section;
      else break;
    }
    if (current !== active) setActive(current);
  }

  // One listener for every cell rather than 1,870 of them.
  function onPick(e) {
    const b = e.target.closest('button[data-e]');
    if (b) onChoose(b.dataset.e);
  }

  function cell({ emoji, name }) {
    return (
      <button key={emoji} type="button" className={s.pick} data-e={emoji}
        aria-pressed={value === emoji} aria-label={name || undefined} title={name || undefined}>
        {emoji}
      </button>
    );
  }

  return (
    <div className={s.picker}>
      <div className={s.search}>
        <Search size={14} aria-hidden="true" className={s.searchIcon} />
        <input className={`input ${s.searchIn}`} type="search" value={query} placeholder="Search emoji"
          aria-label="Search emoji" autoComplete="off" enterKeyHint="done"
          onChange={(e) => { setQuery(e.target.value); if (scrollRef.current) scrollRef.current.scrollTop = 0; }}
          onKeyDown={(e) => {
            // Enter takes the first match rather than sending the form.
            if (e.key === 'Enter') {
              e.preventDefault();
              if (found && found.length) onChoose(found[0].emoji);
            }
            // Escape clears a search before it closes anything.
            if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); }
          }} />
        {query ? (
          <button type="button" className={s.clear} aria-label="Clear search" onClick={() => setQuery('')}>
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {!found ? (
        <div className={s.tabs} role="tablist" aria-label="Emoji groups">
          {sections.map((sec) => {
            const Icon = TAB_ICON[sec.id];
            return (
              <button key={sec.id} type="button" role="tab" className={s.tab} aria-selected={active === sec.id}
                aria-label={sec.label} data-tip={sec.label} onClick={() => jump(sec.id)}>
                <Icon size={16} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      ) : null}
      <div ref={scrollRef} className={s.list} onScroll={onScroll} onClick={onPick}
        role="group" aria-label="Choose an emoji">
        {found ? (
          found.length ? (
            <div className={s.grid}>{found.map(cell)}</div>
          ) : (
            <p className={s.none}>{groups ? 'No emoji found.' : 'Loading…'}</p>
          )
        ) : sections.map((sec) => (
          <section key={sec.id} data-section={sec.id} className={s.section}>
            <h3 className={s.head}>{sec.label}</h3>
            <div className={s.grid}>
              {sec.id === 'trip' ? (
                <button type="button" className={s.pick} data-e="" aria-pressed={!value}
                  aria-label="No emoji" title="No emoji">
                  <Bookmark size={15} aria-hidden="true" />
                </button>
              ) : null}
              {sec.emoji.map(cell)}
            </div>
          </section>
        ))}
        {!found && !groups ? <p className={s.none}>Loading more emoji…</p> : null}
      </div>
    </div>
  );
}

export default memo(EmojiPicker);
