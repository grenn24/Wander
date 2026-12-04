'use client';
import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import PlacePhoto from '@/components/PlacePhoto';
import Waiting, { Skel } from '@/components/Waiting';
import useWheelScrollX from '@/components/useWheelScrollX';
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
 *
 * `refreshing` is the map asking again after it moved: the cards it has stay,
 * dimmed, until the new ones come, rather than blinking out at every pan.
 */
export default function MapFindsStrip({
  title, finds, busy, refreshing = false, empty, picked, addLabel, onOpen, onHover, onAdd,
}) {
  const row = useRef(null);

  // A new set of results starts from its first card, not where the last set was scrolled to.
  useEffect(() => {
    if (row.current) row.current.scrollLeft = 0;
  }, [finds]);

  // The picked card comes into view, whether it was picked here or on the map.
  useEffect(() => {
    if (!picked || !row.current) return;
    const card = row.current.querySelector(`[data-id="${CSS.escape(String(picked))}"]`);
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [picked]);

  // The row is only there once something is found, so the wheel is wired then.
  useWheelScrollX(row, !busy && finds.length > 0);

  const step = (dir) => {
    const el = row.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <section className={`mapfinds-strip ${s.strip}`} aria-label={title} aria-busy={busy || refreshing}>
      <div className={`card ${s.head}`}>
        <span className={`small ${s.title}`}>{title}</span>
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
        <Waiting className={s.row} label="Looking around">
          {['78%', '60%', '70%', '54%'].map((w) => (
            <div key={w} className={`card ${s.card}`} aria-hidden="true">
              <span className={s.open}>
                <Skel className={s.shotWait} />
                <span className={s.text}>
                  <span className="nearby-name"><Skel className="skel-line" w={w} /></span>
                  <span className="tiny"><Skel className="skel-line" w="58%" /></span>
                  <span className="tiny"><Skel className="skel-line" w="40%" /></span>
                  <span className="tiny"><Skel className="skel-line" w="50%" /></span>
                </span>
              </span>
              <Skel className={s.add} w={74} h={30} style={{ display: 'block', borderRadius: 7 }} />
            </div>
          ))}
        </Waiting>
      ) : !finds.length ? (
        <p className={`card small muted ${s.note}`}>{empty}</p>
      ) : (
        <div className={`${s.row}${refreshing ? ` ${s.dim}` : ''}`} ref={row} onMouseLeave={() => onHover(null)}>
          {finds.map((pl) => {
            const now = pl.hours ? openState(pl.hours, pl.utcOffset) : null;
            const today = pl.utcOffset != null ? placeNow(pl.utcOffset).day : new Date().getDay();
            const facts = [
              pl.rating ? `★ ${Number(pl.rating).toFixed(1)}` : '',
              pl.km != null ? fmtKm(pl.km) : '',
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
