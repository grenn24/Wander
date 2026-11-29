'use client';
import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Plus, Search } from 'lucide-react';
import PlacePhoto from '@/components/PlacePhoto';
import { fmtKm } from '@/lib/geo';
import { describeOpen, openState, placeNow } from '@/lib/openingHours';
import x from './MapExplorer.module.css';
import s from './MapFindsStrip.module.css';

/**
 * What a search found, as a row of cards along the foot of the map: a
 * picture, the name, how it is rated, how far, and whether it is open now.
 * A card opens the place in the panel; hovering one picks its pin out on the
 * map; Add puts it on the day being looked at.
 *
 * The cards sit over the map rather than in the panel, so the plan stays in
 * the panel and what was found stays beside the pins it belongs to.
 */
export default function MapFindsStrip({
  title, finds, busy, empty, picked, near, addLabel, onOpen, onHover, onAdd, redo = null,
}) {
  const row = useRef(null);

  // The picked card comes into view, whether it was picked here or on the map.
  useEffect(() => {
    if (!picked || !row.current) return;
    const card = row.current.querySelector(`[data-id="${CSS.escape(String(picked))}"]`);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [picked]);

  // A mouse wheel only turns up and down; on this row, that moves it along.
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    const wheel = (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  const step = (dir) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <section className={`mapfinds-strip ${s.strip}`} aria-label={title}>
      <div className={`card ${s.head}`}>
        <span className={`small ${s.title}`}>{title}</span>
        {redo ? (
          <button type="button" className="btn sm" onClick={redo}>
            <Search size={14} aria-hidden="true" /> Search this area
          </button>
        ) : null}
        {finds.length > 2 && !busy ? (
          <span className={s.steps}>
            <button type="button" className="btn ghost sm icon-btn" aria-label="Earlier results" onClick={() => step(-1)}>
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="btn ghost sm icon-btn" aria-label="More results" onClick={() => step(1)}>
              <ChevronRight size={15} />
            </button>
          </span>
        ) : null}
      </div>
      {busy ? (
        <p className={`card small muted ${s.note}`}><Loader2 size={14} className="spin" aria-hidden="true" /> Looking around</p>
      ) : !finds.length ? (
        <p className={`card small muted ${s.note}`}>{empty}</p>
      ) : (
        <div className={s.row} ref={row} onMouseLeave={() => onHover(null)}>
          {finds.map((pl) => {
            const now = pl.hours ? openState(pl.hours, pl.utcOffset) : null;
            const today = pl.utcOffset != null ? placeNow(pl.utcOffset).day : new Date().getDay();
            const facts = [
              pl.rating ? `★ ${Number(pl.rating).toFixed(1)}` : '',
              pl.km != null ? (near ? `${fmtKm(pl.km)} away` : fmtKm(pl.km)) : '',
            ].filter(Boolean).join(' · ');
            return (
              <article key={pl.id} data-id={pl.id} className={`card ${s.card}${picked === pl.id ? ` is-focus ${s.on}` : ''}`}
                onMouseEnter={() => onHover(pl.id)}>
                <button type="button" className={s.open} onClick={() => onOpen(pl)}
                  onFocus={() => onHover(pl.id)} onBlur={() => onHover(null)}
                  aria-label={`${pl.name}. See photos, hours and reviews`}>
                  <PlacePhoto photoRef={pl.photo_ref} category={pl.category || 'other'} size={120} rounded={0} alt="" />
                  <span className={s.text}>
                    <span className="nearby-name">{pl.name}</span>
                    {pl.detail && pl.detail !== pl.location ? <span className="tiny dim">{pl.detail}</span> : null}
                    {facts ? <span className="tiny dim">{facts}</span> : null}
                    {now ? <span className={`tiny ${now.open ? x.open : x.closed}`}>{describeOpen(now, today)}</span> : null}
                  </span>
                </button>
                <button type="button" className={`btn ghost sm ${s.add}`} onClick={() => onAdd(pl)}>
                  <Plus size={14} aria-hidden="true" /> {addLabel}
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
