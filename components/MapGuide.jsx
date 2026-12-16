'use client';
import { useEffect, useId, useState } from 'react';
import {
  ChevronDown, CircleHelp, Layers, ListFilter, LocateFixed, Minus, MousePointerClick, Move, Plus, Scan,
  UtensilsCrossed, MapPin,
} from 'lucide-react';
import Popover from '@/components/Popover';
import { dayColor } from '@/components/GoogleMap';
import { inkOn } from '@/components/mapPin';
import { categoryTint } from '@/lib/icons';
import s from './MapGuide.module.css';

const SEEN = 'wander:map-guide-seen';

function seenBefore() {
  try { return window.localStorage.getItem(SEEN) === '1'; } catch { return true; }
}

/*
 * What the trip map's pins, lines and buttons are, and what can be done to it
 * with a hand: the questions a map with no furniture leaves open. A double
 * click drops a pin here, not zooms; a ring of colours is several stops in
 * one; a shop on Google's own map can be opened like a result. None of that
 * can be guessed, so it is written down, one press away, beside the map's
 * other controls.
 *
 * The pins are drawn as the map draws them (components/mapPin, globals.css
 * .gmk-*), in this trip's own day colours, so the key matches what is on
 * screen rather than describing it.
 *
 * Until it has been opened once on this device, the button says so: it is the
 * one control a newcomer should find first. Read at once, as the map's
 * appearance is (MapAppearance): the map is only drawn after the trip has
 * loaded, so there is no server copy of the button to disagree with.
 *
 *   days         how many days the trip has, for the colours
 *   is3D         the photorealistic map, which turns and tilts and drops no pins
 *   routesOn     whether Map appearance is drawing real routes between stops
 *   bookmarksOn  whether this trip can keep bookmarks
 */
export default function MapGuide({
  days = 1, is3D = false, routesOn = false, bookmarksOn = false, className = '',
}) {
  const [anchor, setAnchor] = useState(null);
  const [open, setOpen] = useState(false);
  // Two columns where there is room for them, so the whole guide is seen at once; one on a phone.
  const [wide, setWide] = useState(false);
  const [fresh, setFresh] = useState(() => (typeof window === 'undefined' ? false : !seenBefore()));
  const id = useId();

  useEffect(() => {
    if (!open || !fresh) return;
    setFresh(false);
    try { window.localStorage.setItem(SEEN, '1'); } catch { /* Shown as new again next time; no harm. */ }
  }, [open, fresh]);

  const n = Math.max(1, days);
  const first = dayColor(0, n);
  const ring = [0, 1, 2].map((i) => dayColor(Math.min(i, n - 1), n));

  // `wide`: only where the screen has the buttons and keys it names (a computer, not a phone).
  const row = (mark, title, text, wide = false) => (
    <li className={s.row} data-wide={wide ? '' : undefined}>
      <span className={s.mark} aria-hidden="true">{mark}</span>
      <span className={s.words}><strong>{title}</strong>{text ? <span>{text}</span> : null}</span>
    </li>
  );

  return (
    <>
      <button ref={setAnchor} type="button" className={`${s.trigger} ${className}`}
        aria-haspopup="dialog" aria-expanded={open} data-fresh={fresh ? '' : undefined}
        aria-label="Map guide: what the pins and buttons do"
        onClick={() => {
          setWide(window.matchMedia('(min-width: 1001px)').matches);
          setOpen((o) => !o);
        }}>
        <CircleHelp size={16} aria-hidden="true" />
        <span className={s.label}>Map guide</span>
        {fresh ? <span className={s.dot} aria-hidden="true" /> : null}
        <ChevronDown size={14} className={s.chev} aria-hidden="true" />
      </button>
      <Popover anchorEl={anchor} open={open} align="start" width={wide ? 660 : 344} onClose={() => setOpen(false)}>
        <div className={`date-panel ${s.panel}`} role="dialog" aria-labelledby={`${id}-title`}
          data-wide={wide ? '' : undefined}>
          <h3 id={`${id}-title`} className={s.title}>How this map works</h3>
          <div className={s.cols}>
            <div className={s.col}>
              <section aria-labelledby={`${id}-pins`}>
                <h4 id={`${id}-pins`} className={s.head}>On the map</h4>
                <ul className={s.list}>
                  {row(<span className={s.stop} style={{ background: first, color: inkOn(first) }}>1</span>,
                    'Your stops', 'Numbered in order. Each day has its own colour.')}
                  {row(<span className={s.line} style={{ borderColor: first }} />,
                    'The way between them', routesOn
                      ? 'Solid where Google found the route, dashed where it is a guess.'
                      : 'Dashed, in order. Map appearance → Routes draws the real way.')}
                  {row(<span className={s.cluster}
                    style={{ '--ring': `conic-gradient(${ring[0]} 0 120deg, ${ring[1]} 0 240deg, ${ring[2]} 0)` }}>3</span>,
                    'Stops close together', 'Click to zoom in and pull them apart.')}
                  {row(<span className={s.place} style={{ background: categoryTint('food') }}>
                    <UtensilsCrossed size={11} /></span>,
                    'Places you look up', 'From the search box or the chips at the top.')}
                  {bookmarksOn ? row(<span className={s.saved}>🍜</span>,
                    'Bookmarks', 'Places you have saved, with their emoji.') : null}
                  {row(<span className={s.here} />, 'You', 'Once you press My location.')}
                </ul>
              </section>
            </div>
            <div className={s.col}>
              <section aria-labelledby={`${id}-hands`}>
                <h4 id={`${id}-hands`} className={s.head}>Moving around</h4>
                <ul className={s.list}>
                  {row(<Move size={16} />, 'Drag to move, scroll or pinch to zoom',
                    is3D ? 'Hold Ctrl and drag to turn and tilt.' : null)}
                  {row(<MousePointerClick size={16} />, 'Click a pin, or any shop or sight',
                    'For photos, hours, reviews and the way there.')}
                  {is3D ? null : row(<MapPin size={16} />, 'Double-click to drop a pin',
                    'Then add that spot to a day.')}
                </ul>
              </section>
              <section aria-labelledby={`${id}-tools`}>
                <h4 id={`${id}-tools`} className={s.head}>The buttons</h4>
                <ul className={`${s.list} ${s.tools}`}>
                  {row(<Layers size={16} />, 'Map appearance', 'dark, satellite, 3D, routes')}
                  {row(<ListFilter size={16} />, 'Filter', 'hide kinds of stop or bookmarks')}
                  {row(<Scan size={16} />, 'Show the stops', 'back to the plan when lost')}
                  {is3D ? null : row(<LocateFixed size={16} />, 'My location', 'and follow you')}
                  {row(<span className={s.pair}><Plus size={13} /><Minus size={13} /></span>, 'Zoom', 'a step at a time', true)}
                </ul>
              </section>
            </div>
          </div>

          <p className={s.keys}>
            <kbd>+</kbd> <kbd>−</kbd> zoom <span aria-hidden="true">·</span> <kbd>Esc</kbd> close a place
          </p>
        </div>
      </Popover>
    </>
  );
}
