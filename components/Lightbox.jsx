'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sourceOf, zoomWidth, ZOOM_WIDTH } from '@/lib/guideFormat';
import { THUMB, sized, fullWidth, photoSrc as src, warmPhoto } from '@/lib/photoViewer';
import {
  X, ChevronLeft, ChevronRight, Loader2, ZoomIn, ZoomOut, Check, Download,
} from 'lucide-react';
import useBackClose from '@/lib/useBackClose';
import s from './Lightbox.module.css';

/**
 * A photo, full size, over everything else — and closer, if you want it.
 *
 * Rendered into <body> rather than where it is used: the editor it opens from
 * sits inside a backdrop that sets backdrop-filter, and that makes the backdrop
 * the containing block for anything fixed inside it — a viewer left in place
 * would be trapped in the modal it is meant to cover.
 *
 * Keys are taken in the capture phase and stopped there, so Escape closes the
 * photo without also closing the editor underneath it. Both listen on the
 * document, and without this they would both answer the same press.
 */

const MAX = 6;
const STEP = 1.6;

/*
 * How long the small copy stays out of sight while the full one may still
 * arrive. A photo warmed on hover usually lands inside this, and is then the
 * first thing drawn — no soft copy that sharpens a moment later. Past it, the
 * small copy stands in rather than leave the frame empty.
 */
const GRACE = 250;

/** Whatever identifies this picture: a Google reference, a library link, or a data URL. */
const idOf = (p) => (p && (p.ref || p.url || p.raw)) || '';

/*
 * What a photo may carry beyond where to find it, all optional:
 *   caption — text that stands in for the plain "2 of 9";
 *   badge   — a short label set apart in front of it ("Default cover");
 *   download — a link that downloads it (a file attached to an activity);
 * and `strip` on the viewer lays every photo out as thumbnails to jump between.
 * A photo with none of these, and a viewer without `strip`, is drawn exactly as it always was.
 */
export default function Lightbox({ photos, index, alt = '', onIndex, onClose, strip = false }) {
  const [mounted, setMounted] = useState(false);
  const stripRef = useRef(null);
  // Which photo's full copy has arrived, and which has waited long enough for
  // its small copy to be shown. By photo rather than a flag reset on each
  // step, so a new photo never inherits the last one's "arrived".
  const [loadedId, setLoadedId] = useState(null);
  const [thumbId, setThumbId] = useState(null);
  // The full copy last on screen, and at which place in the list.
  const [shown, setShown] = useState({ index: -1, src: '' });
  // The photo that has been zoomed past its pixels, and whether its bigger copy has arrived.
  const [sharpFor, setSharpFor] = useState('');
  const [sharpOn, setSharpOn] = useState(false);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const imgRef = useRef(null);
  const frameRef = useRef(null);
  // Live pointers, for dragging with one and pinching with two.
  const touches = useRef(new Map());
  const drag = useRef(null);
  const pinch = useRef(null);
  // Set while a drag is in progress, so letting go over the backdrop does not
  // read as a click on it and close the photo.
  const moved = useRef(false);
  // At most one gesture update per painted frame.
  const frame = useRef(0);
  // The current scale, readable from a listener that was bound once.
  const liveScale = useRef(1);

  const many = photos.length > 1;
  const zoomed = view.scale > 1.001;
  liveScale.current = view.scale;
  // Back, as Escape: out of the zoom, then out of the photo.
  useBackClose(true, () => { if (zoomed) setView({ scale: 1, x: 0, y: 0 }); else onClose(); });
  const wide = fullWidth();
  const shot = photos[index] || {};
  const id = idOf(shot);
  const full = src(shot, wide);
  const loaded = loadedId === id;
  const thumbOn = thumbId === id;

  /*
   * The photo under the current place in the list can change while it is on
   * screen: the map opens on the reference a stop saved, and when the place's
   * details land, Google has renamed the same picture. The sharp copy already
   * showing stays up until the new one is ready, rather than dropping back to
   * a blank and a soft copy for a picture that has not changed.
   */
  useEffect(() => {
    if (loaded) setShown({ index, src: full });
  }, [loaded, index, full]);
  const carry = !loaded && shown.index === index && shown.src && shown.src !== full ? shown.src : '';
  // The soft copy only ever shows when nothing better is on screen.
  const soft = thumbOn && !carry;

  /*
   * A full copy the browser already holds — warmed on hover, fetched ahead as
   * a neighbour, or seen before — is complete the moment its <img> is made.
   * Marking it here, before the first paint, is what puts it on screen in the
   * same frame as the click; waiting for onLoad showed the small copy first.
   */
  const fullRef = useCallback((el) => {
    imgRef.current = el;
    if (el && el.complete && el.naturalWidth) setLoadedId(id);
  }, [id]);

  useEffect(() => {
    if (loaded) return undefined;
    const t = setTimeout(() => setThumbId(id), GRACE);
    return () => clearTimeout(t);
  }, [id, loaded]);

  useEffect(() => { setMounted(true); }, []);
  // Keep the thumbnail for this photo in view, wherever the strip has been scrolled to.
  useEffect(() => {
    const current = stripRef.current && stripRef.current.querySelector('[aria-current="true"]');
    if (current && current.scrollIntoView) current.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [index, mounted, photos.length]);
  // A new photo starts where the last one did, not wherever you had dragged to.
  useEffect(() => {
    setSharpFor(''); setSharpOn(false);
    setView({ scale: 1, x: 0, y: 0 });
  }, [index]);

  /*
   * Zoom is a CSS transform, so it only enlarges the pixels the copy already
   * has: a photograph fetched at 3200 across, shown 1100 points wide and zoomed
   * to 325%, is stretched well past its own detail and goes soft. Once the zoom
   * needs more pixels than the copy on show holds, fetch the larger one — only
   * then, because it can be several times the size, and most photographs are
   * never zoomed. The copy on show stays underneath until the larger one has
   * arrived, so nothing blinks.
   */
  useEffect(() => {
    const el = imgRef.current;
    const here = photos[index];
    if (!el || !loaded || !here || !here.raw || sharpFor === idOf(here)) return;
    const shown = Math.min(el.offsetWidth, el.offsetHeight * (el.naturalWidth / (el.naturalHeight || 1)));
    const need = shown * view.scale * (window.devicePixelRatio || 1);
    if (zoomWidth(here, need, el.naturalWidth)) setSharpFor(idOf(here));
  }, [view.scale, loaded, index, photos, sharpFor]);

  /*
   * Keep the picture over its own footprint.
   *
   * offsetWidth is the layout size and ignores the transform, so the overflow
   * at a given scale is exactly half the extra width. Panning past that would
   * drag the image off into the dark, which is only ever an accident.
   */
  const clamp = useCallback((x, y, scale) => {
    const el = imgRef.current;
    if (!el || scale <= 1) return { x: 0, y: 0 };
    const mx = (el.offsetWidth * (scale - 1)) / 2;
    const my = (el.offsetHeight * (scale - 1)) / 2;
    return {
      x: Math.max(-mx, Math.min(mx, x)),
      y: Math.max(-my, Math.min(my, y)),
    };
  }, []);

  /**
   * Zoom about a point, so whatever is under the cursor stays under it. Without
   * this the picture slides away from what you were trying to look at.
   */
  const zoomTo = useCallback((next, originX, originY) => {
    setView((v) => {
      const scale = Math.max(1, Math.min(MAX, next));
      if (scale === v.scale) return v;
      if (scale === 1) return { scale: 1, x: 0, y: 0 };
      const el = imgRef.current;
      let { x, y } = v;
      if (el && originX != null) {
        const box = el.getBoundingClientRect();
        // Where the point sits relative to the middle of what is on screen.
        const dx = originX - (box.left + box.width / 2);
        const dy = originY - (box.top + box.height / 2);
        const k = scale / v.scale;
        x = v.x - dx * (k - 1);
        y = v.y - dy * (k - 1);
      }
      return { scale, ...clamp(x, y, scale) };
    });
  }, [clamp]);

  /**
   * Multiply the current scale, read from a ref rather than from the closure —
   * so a listener bound once still zooms from wherever the picture is now.
   */
  const zoomBy = useCallback((by, originX, originY) => {
    zoomTo(liveScale.current * by, originX, originY);
  }, [zoomTo]);

  const step = useCallback((by) => {
    onIndex((index + by + photos.length) % photos.length);
  }, [index, photos.length, onIndex]);

  /*
   * Fetch the pictures on either side while this one is being looked at.
   *
   * Clicking next used to start a request to Google through our own server and
   * then wait for it — half a second of nothing, every time. The neighbours
   * are almost always where you are going, so they arrive during the pause you
   * were taking anyway, and the click becomes instant.
   */
  useEffect(() => {
    if (!mounted || photos.length < 2) return;
    [1, -1].forEach((by) => {
      const at = (index + by + photos.length) % photos.length;
      // An attached picture is already here; warmPhoto leaves those alone.
      if (at !== index) warmPhoto(photos[at]);
    });
  }, [mounted, index, photos]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation(); e.preventDefault();
        // Escape backs out of the zoom first, then out of the photo — the same
        // order you got into them.
        if (zoomed) setView({ scale: 1, x: 0, y: 0 }); else onClose();
      } else if (e.key === 'ArrowRight' && many) { e.stopPropagation(); step(1); }
      else if (e.key === 'ArrowLeft' && many) { e.stopPropagation(); step(-1); }
      else if (e.key === '+' || e.key === '=') { e.stopPropagation(); zoomTo(view.scale * STEP); }
      else if (e.key === '-') { e.stopPropagation(); zoomTo(view.scale / STEP); }
      else if (e.key === '0') { e.stopPropagation(); setView({ scale: 1, x: 0, y: 0 }); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose, step, many, zoomed, zoomTo, view.scale]);

  /*
   * The wheel is bound by hand because React's onWheel is passive, and a
   * passive listener may not call preventDefault — so the page behind would
   * scroll while the picture zoomed.
   */
  useEffect(() => {
    const el = frameRef.current;
    if (!el || !mounted) return undefined;
    // Reads the scale out of the updater rather than out of the closure, so
    // this binds once instead of once per zoom step.
    const onWheel = (e) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.14 : 1 / 1.14, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mounted, zoomBy]);

  function onPointerDown(e) {
    e.currentTarget.setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      pinch.current = { gap: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale };
      drag.current = null;
    } else if (zoomed) {
      drag.current = { x: e.clientX - view.x, y: e.clientY - view.y };
    }
  }

  /*
   * Pointer events arrive faster than a screen refreshes, and every one of them
   * used to be a React render. Coalescing to one per frame is the difference
   * between sixty renders a second and sixteen — the browser was already going
   * to paint once per frame either way.
   */
  function onPointerMove(e) {
    if (!touches.current.has(e.pointerId)) return;
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch.current && !drag.current) return;
    moved.current = true;
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (pinch.current && touches.current.size === 2) {
        const [a, b] = [...touches.current.values()];
        const gap = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.current.gap > 0) {
          zoomTo(pinch.current.scale * (gap / pinch.current.gap),
            (a.x + b.x) / 2, (a.y + b.y) / 2);
        }
      } else if (drag.current) {
        const p = [...touches.current.values()][0];
        if (!p) return;
        const x = p.x - drag.current.x;
        const y = p.y - drag.current.y;
        setView((v) => ({ scale: v.scale, ...clamp(x, y, v.scale) }));
      }
    });
  }

  function onPointerUp(e) {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    if (!touches.current.size) {
      drag.current = null;
      if (frame.current) { cancelAnimationFrame(frame.current); frame.current = 0; }
    }
  }

  if (!mounted) return null;

  return createPortal((
    <div className={`lightbox${zoomed ? ' is-zoomed' : ''}${strip && many ? ` ${s.withStrip}` : ''}`}
      role="dialog" aria-modal="true" aria-label={alt || 'Photo'}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget && !moved.current) onClose(); }}>

      <div className="lb-tools">
        <button type="button" data-tip="Zoom out  −" aria-label="Zoom out" disabled={!zoomed}
          onClick={() => zoomTo(view.scale / STEP)}><ZoomOut size={17} /></button>
        <span className="lb-pct" aria-live="polite">{Math.round(view.scale * 100)}%</span>
        <button type="button" data-tip="Zoom in  +" aria-label="Zoom in" disabled={view.scale >= MAX}
          onClick={() => zoomTo(view.scale * STEP)}><ZoomIn size={17} /></button>
        {shot.download ? (
          <a href={shot.download} data-tip="Download" aria-label="Download photo"><Download size={17} /></a>
        ) : null}
        <button type="button" data-tip="Close  Esc" aria-label="Close photo"
          onClick={onClose}><X size={18} /></button>
      </div>

      {many ? (
        <button className="lb-step lb-prev" type="button" data-tip="Previous  ←" aria-label="Previous photo"
          onClick={() => step(-1)}><ChevronLeft size={22} /></button>
      ) : null}

      <figure className="lb-frame" ref={frameRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(e) => zoomTo(zoomed ? 1 : 2.5, e.clientX, e.clientY)}>
        {/*
          * Two copies of the same picture, one on top of the other.
          *
          * The big one is drawn at once if the browser already has it. If
          * not, the frame stays dark for a beat in case it lands, and only
          * then does the small one — usually cached, the strip drew it — stand
          * in, with the big one fading in over it once it arrives. A fade only
          * then: with nothing under it, a fade would just be a slower reveal.
          *
          * Keyed on the reference so React builds a new element per photo: a
          * reused <img> keeps the old picture on screen until the new source
          * decodes, which is most of what "slow to switch" was.
          */}
        {loaded || !soft ? null : <Loader2 size={22} className="spin lb-wait" aria-label="Opening the photo" />}
        <div className="lb-stack">
          {carry ? (
            <img key={`c-${carry}`} aria-hidden="true" src={carry} alt="" draggable={false}
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }} />
          ) : null}
          <img className="lb-thumb" key={`t-${id}`} aria-hidden="true"
            src={src(shot, THUMB)} alt="" draggable={false}
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              visibility: soft ? undefined : 'hidden',
            }} />
          <img ref={fullRef} className={`lb-full${loaded ? ' is-on' : ''}`}
            key={id}
            src={full} alt={alt} draggable={false}
            style={{
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              transition: soft ? undefined : 'none',
            }}
            onLoad={() => setLoadedId(id)} onError={() => setLoadedId(id)} />
          {shot.raw && sharpFor === idOf(shot) ? (
            <img className={`lb-full${sharpOn ? ' is-on' : ''}`} key={`z-${idOf(shot)}`}
              src={sized(shot, ZOOM_WIDTH)} alt="" aria-hidden="true" draggable={false}
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
              onLoad={() => setSharpOn(true)} />
          ) : null}
        </div>
        {/*
          * A place photograph on Google belongs to whoever went and stood
          * there. Naming them is the courtesy, and it is also the only caption
          * these pictures have — so it takes the line, and the how-to-zoom
          * hint steps aside for it.
          */}
        <figcaption className={`lb-count${shot.caption || shot.badge ? ` ${s.rich}` : ''}`}>
          {shot.badge ? <><span className={s.badge}>{shot.badge}</span>{' '}</> : null}
          {shot.caption || (many ? `${index + 1} of ${photos.length}` : '')}
          {(many || shot.caption) && shot.author ? ' · ' : ''}
          {shot.author ? (
            <>
              Photo by
              {' '}
              {shot.authorUri
                ? <a href={shot.authorUri} target="_blank" rel="noreferrer">{shot.author}</a>
                : shot.author}
              {shot.provider ? (
                <>
                  {' '}on{' '}
                  <a href={shot.pageUrl || sourceOf(shot).url}
                    target="_blank" rel="noreferrer">{sourceOf(shot).name}</a>
                  {shot.licence ? ` (${shot.licence})` : ''}
                </>
              ) : null}
            </>
          ) : (
            <span className={s.hint}>{many || shot.caption ? ' · ' : ''}{zoomed ? 'Drag to move' : 'Double-click to zoom'}</span>
          )}
        </figcaption>
      </figure>

      {many ? (
        <button className="lb-step lb-next" type="button" data-tip="Next  →" aria-label="Next photo"
          onClick={() => step(1)}><ChevronRight size={22} /></button>
      ) : null}

      {strip && many ? (
        <div className={s.strip} ref={stripRef} role="group" aria-label="All photos">
          {photos.map((p, i) => (
            <button key={idOf(p) || i} type="button" className={s.thumb}
              aria-current={i === index} aria-label={p.caption || `Photo ${i + 1} of ${photos.length}`}
              data-tip={p.badge ? `${p.badge}` : undefined}
              onClick={() => onIndex(i)}>
              <img src={src(p, 160)} alt="" loading="lazy" draggable={false} />
              {p.badge ? <span className={s.mark} aria-hidden="true"><Check size={10} strokeWidth={3.5} /></span> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  ), document.body);
}
