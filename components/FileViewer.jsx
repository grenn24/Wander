'use client';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { X, Download, Loader2, FileText, ZoomIn, ZoomOut } from 'lucide-react';
import { fileKind, fileSize, parseCsv, viewKind } from '@/lib/activityFiles';
import useBackClose from '@/lib/useBackClose';

/**
 * A file attached to an activity, opened over the editor: a PDF's pages, a
 * text file, a spreadsheet's rows. Never a new tab. Anything it cannot show is
 * the file's name and a Download button, and so is a file that fails to open.
 *
 * Wears the photo viewer's clothes (.lightbox, .lb-tools, .lb-count), and a
 * PDF zooms and moves the way a photo does: the − and + buttons, a pinch or
 * Ctrl and the wheel, a double-click, dragging, and + − 0 on the keyboard.
 * Pictures themselves still go to the photo viewer.
 *
 * Its layout is in globals.css with the photo viewer's, not in a stylesheet of
 * its own: this component is fetched only when a file is opened, a stylesheet
 * fetched with it could go missing, and the pages then spilled off the screen
 * with nothing to scroll.
 *
 * PDFs are drawn by pdf.js rather than left to the browser: Android's Chrome
 * cannot show a PDF inside a page at all, and a ticket is mostly read on a
 * phone. It is fetched only when a PDF is opened.
 *
 * Keys are taken in the capture phase and stopped there, as the photo viewer
 * does, so Escape closes the file and not the editor underneath.
 */

const TEXT_BYTES = 1024 * 1024;
const MAX_ROWS = 500;
const PAGE_WIDTH = 860;
const PAGE_GAP = 12;
// Zoom, as a share of the page fitted to the screen.
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const STOPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3, 4];
// The most pixels one page is drawn with. A page zoomed past it is stretched
// a little instead: Safari refuses a canvas bigger than 16M pixels, and a
// phone holding several near pages (and the copy being redrawn) runs out of
// canvas memory well before that, so a touch screen gets half.
const maxPixels = () => (window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 8 : 16) * 1024 * 1024;

export default function FileViewer({ file, url, saveUrl, onClose }) {
  const [mounted, setMounted] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(false);
  const closeRef = useRef(null);
  // The open PDF's zoom controls ({ step, fit }), for the buttons and keys.
  const pdf = useRef(null);
  const zoomNow = useRef(1);
  zoomNow.current = zoom;
  const kind = failed ? 'none' : viewKind(file);
  // Back, as Escape: out of the zoom, then out of the file.
  useBackClose(true, () => {
    if (pdf.current && Math.abs(zoomNow.current - 1) > 0.001) pdf.current.fit(); else onClose();
  });

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    const onKey = (e) => {
      // The editor's save keys do nothing while a file is open over it.
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.stopPropagation(); return; }
      const zoomer = pdf.current;
      // With or without Ctrl: Ctrl and + would otherwise zoom the whole app.
      if (zoomer && (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')) {
        e.stopPropagation(); e.preventDefault();
        if (e.key === '0') zoomer.fit(); else zoomer.step(e.key === '-' ? -1 : 1);
        return;
      }
      if (e.key !== 'Escape') return;
      e.stopPropagation(); e.preventDefault();
      // Out of the zoom first, then out of the file, as the photo viewer does.
      if (zoomer && Math.abs(zoomNow.current - 1) > 0.001) zoomer.fit(); else onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Focus to Close while it is open, and back to the file's name after.
  useEffect(() => {
    if (!mounted) return undefined;
    const before = document.activeElement;
    if (closeRef.current) closeRef.current.focus({ preventScroll: true });
    return () => {
      if (before && before.focus) { try { before.focus({ preventScroll: true }); } catch { /* gone */ } }
    };
  }, [mounted]);

  if (!mounted) return null;
  const outside = (e) => { if (e.target === e.currentTarget) onClose(); };
  const zooming = kind === 'pdf';

  return createPortal((
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={file.name} onMouseDown={outside}>
      <div className="lb-tools">
        {zooming ? (
          <>
            <button type="button" data-tip="Zoom out  −" aria-label="Zoom out"
              disabled={!ready || zoom <= MIN_ZOOM + 0.001}
              onClick={() => pdf.current && pdf.current.step(-1)}><ZoomOut size={17} /></button>
            <span className="lb-pct" aria-live="polite">{Math.round(zoom * 100)}%</span>
            <button type="button" data-tip="Zoom in  +" aria-label="Zoom in"
              disabled={!ready || zoom >= MAX_ZOOM - 0.001}
              onClick={() => pdf.current && pdf.current.step(1)}><ZoomIn size={17} /></button>
          </>
        ) : null}
        {saveUrl ? (
          <a href={saveUrl} data-tip="Download" aria-label={`Download ${file.name}`}>
            <Download size={17} />
          </a>
        ) : null}
        <button ref={closeRef} type="button" data-tip="Close  Esc" aria-label="Close file"
          onClick={onClose}><X size={18} /></button>
      </div>

      <div className="lb-doc" onMouseDown={outside}>
        {!url && kind !== 'none' ? <Loader2 size={22} className="spin lb-wait" aria-label="Opening the file" />
          : kind === 'pdf' ? (
            <PdfPages url={url} name={file.name} zoom={zoom} setZoom={setZoom} control={pdf}
              onReady={setReady} onFail={() => setFailed(true)} />
          )
            : kind === 'text' || kind === 'csv' ? <TextFile url={url} csv={kind === 'csv'} onFail={() => setFailed(true)} />
              : kind === 'heic' ? (
                <img className="lb-picture" src={url} alt={file.name} onError={() => setFailed(true)} />
              ) : (
                <div className="card lb-save">
                  <FileText size={28} aria-hidden="true" />
                  <h3>{file.name}</h3>
                  <p className="small muted">{fileKind(file)} · {fileSize(file.size)}</p>
                  {saveUrl ? (
                    <a className="btn primary" href={saveUrl}>
                      <Download size={15} aria-hidden="true" /> Download
                    </a>
                  ) : <Loader2 size={18} className="spin" aria-label="Opening the file" />}
                </div>
              )}
      </div>

      {/* The Download card already names the file. */}
      {kind !== 'none' ? <div className="lb-count">{file.name} · {fileKind(file)} · {fileSize(file.size)}</div> : null}
    </div>
  ), document.body);
}

/* ---------------------------------------------------------------- PDF --- */
/*
 * The pages one under another in a box that scrolls both ways. Zoom is the
 * width of that column (1 = fitted to the screen), so the browser's own
 * scrolling does the moving about, on a phone too. Whatever is under the
 * pointer, or between the fingers, stays there while the zoom changes.
 */
function PdfPages({ url, name, zoom, setZoom, control, onReady, onFail }) {
  const [doc, setDoc] = useState(null);
  const [ratio, setRatio] = useState(Math.SQRT2); // the first page's, for all until each is read
  const [fit, setFit] = useState(0); // the column's width at 100%
  const [drawWidth, setDrawWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const scroller = useRef(null);
  const column = useRef(null);
  const drag = useRef(null);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    let alive = true;
    let task = null;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
        // The bytes, fetched here: given a link, pdf.js asks for ranges of it,
        // which the storage server need not allow from this page.
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (!alive) return;
        // Its fonts and character maps, served from public/ by
        // scripts/pdfjs-assets.mjs: without them a PDF that does not embed its
        // fonts, as Japanese bookings often don't, shows blank lines.
        const base = `${window.location.origin}/pdfjs/${pdfjs.version}/`;
        task = pdfjs.getDocument({
          data,
          cMapUrl: `${base}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}standard_fonts/`,
          wasmUrl: `${base}wasm/`,
          iccUrl: `${base}iccs/`,
        });
        const loaded = await task.promise;
        const first = (await loaded.getPage(1)).getViewport({ scale: 1 });
        if (!alive) return;
        setRatio(first.height / first.width);
        setDoc(loaded);
      } catch (e) {
        // A broken or password-protected PDF is offered as a download.
        if (alive) fail.current();
      }
    })();
    return () => { alive = false; if (task) task.destroy(); };
  }, [url]);

  // 100% is the page across the screen, up to a comfortable reading width.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const read = () => {
      const cs = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setFit(Math.max(0, Math.min(PAGE_WIDTH, Math.floor(room))));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  // Pages are drawn at a new size once the zoom has settled, not on every step
  // of a pinch; until then the last drawing is stretched to fit.
  useEffect(() => {
    if (!fit) return undefined;
    const w = Math.round(fit * zoom);
    if (!drawWidth) { setDrawWidth(w); return undefined; }
    const t = setTimeout(() => setDrawWidth(w), 160);
    return () => clearTimeout(t);
  }, [fit, zoom, drawWidth]);

  /*
   * Zoom to `next`, keeping a point where it is on the screen: the pointer, the
   * middle of the fingers, or else the middle of the screen. `at` is that point
   * on the pages at 100%, given by a pinch that set it when the fingers landed.
   * Rendered at once (flushSync) so the scroll can be put right before the
   * browser paints the new size.
   */
  const zoomAt = useCallback((next, cx, cy, at) => {
    const sc = scroller.current;
    const col = column.current;
    if (!sc || !col) return;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const old = zoomNow.current;
    if (Math.abs(z - old) < 0.0001 && !at) return;
    const box = sc.getBoundingClientRect();
    const ax = (cx == null ? box.left + sc.clientWidth / 2 : cx) - box.left;
    const ay = (cy == null ? box.top + sc.clientHeight / 2 : cy) - box.top;
    const p = at || {
      x: (sc.scrollLeft + ax - col.offsetLeft) / old,
      y: (sc.scrollTop + ay - col.offsetTop) / old,
    };
    if (Math.abs(z - old) >= 0.0001) {
      zoomNow.current = z;
      flushSync(() => setZoom(z));
    }
    sc.scrollLeft = col.offsetLeft + p.x * z - ax;
    sc.scrollTop = col.offsetTop + p.y * z - ay;
  }, [setZoom]);

  // The buttons and keys, for the viewer around this.
  useEffect(() => {
    if (!doc) return undefined;
    control.current = {
      step(dir) {
        const z = zoomNow.current;
        const next = dir > 0 ? STOPS.find((v) => v > z + 0.01) : [...STOPS].reverse().find((v) => v < z - 0.01);
        if (next) zoomAt(next);
      },
      fit() { zoomAt(1); },
    };
    onReady(true);
    return () => { control.current = null; onReady(false); };
  }, [doc, zoomAt, control, onReady]);

  /*
   * Ctrl and the wheel (and a pinch on a trackpad, which arrives as one) zoom;
   * the wheel alone scrolls. A pinch on a phone zooms the pages and not the
   * app: touch-action keeps the browser's own pinch out of it, and these take
   * the two fingers. Safari on a Mac sends its pinch as gesture events.
   * Bound by hand, because React's wheel and touch listeners are passive and
   * may not call preventDefault.
   */
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || !doc) return undefined;
    let pinch = null;
    let gesture = null;
    let frame = 0;
    let last = null;
    const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(zoomNow.current * Math.exp(-Math.max(-25, Math.min(25, dy)) * 0.01), e.clientX, e.clientY);
    };
    const onTouchStart = (e) => {
      if (e.touches.length !== 2) return;
      const m = mid(e.touches);
      const box = sc.getBoundingClientRect();
      const col = column.current;
      const z = zoomNow.current;
      pinch = {
        gap: gap(e.touches),
        zoom: z,
        at: {
          x: (sc.scrollLeft + m.x - box.left - col.offsetLeft) / z,
          y: (sc.scrollTop + m.y - box.top - col.offsetTop) / z,
        },
      };
    };
    const onTouchMove = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      last = { gap: gap(e.touches), mid: mid(e.touches) };
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pinch || !last || !pinch.gap) return;
        zoomAt(pinch.zoom * (last.gap / pinch.gap), last.mid.x, last.mid.y, pinch.at);
      });
    };
    const onTouchEnd = (e) => { if (e.touches.length < 2) { pinch = null; last = null; } };
    const onGestureStart = (e) => { e.preventDefault(); if (!pinch) gesture = { zoom: zoomNow.current }; };
    const onGestureChange = (e) => {
      e.preventDefault();
      if (pinch || !gesture) return;
      zoomAt(gesture.zoom * e.scale, e.clientX, e.clientY);
    };
    const onGestureEnd = (e) => { e.preventDefault(); gesture = null; };

    sc.addEventListener('wheel', onWheel, { passive: false });
    sc.addEventListener('touchstart', onTouchStart, { passive: true });
    sc.addEventListener('touchmove', onTouchMove, { passive: false });
    sc.addEventListener('touchend', onTouchEnd);
    sc.addEventListener('touchcancel', onTouchEnd);
    sc.addEventListener('gesturestart', onGestureStart);
    sc.addEventListener('gesturechange', onGestureChange);
    sc.addEventListener('gestureend', onGestureEnd);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      sc.removeEventListener('wheel', onWheel);
      sc.removeEventListener('touchstart', onTouchStart);
      sc.removeEventListener('touchmove', onTouchMove);
      sc.removeEventListener('touchend', onTouchEnd);
      sc.removeEventListener('touchcancel', onTouchEnd);
      sc.removeEventListener('gesturestart', onGestureStart);
      sc.removeEventListener('gesturechange', onGestureChange);
      sc.removeEventListener('gestureend', onGestureEnd);
    };
  }, [doc, zoomAt]);

  // Dragging with the mouse moves the pages, as dragging a zoomed photo does.
  // A finger already scrolls them.
  function onPointerDown(e) {
    const sc = scroller.current;
    if (e.pointerType !== 'mouse' || e.button !== 0 || !sc) return;
    const box = sc.getBoundingClientRect();
    // Not on the scrollbars, which drag the other way.
    if (e.clientX - box.left >= sc.clientWidth || e.clientY - box.top >= sc.clientHeight) return;
    drag.current = { x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop };
    sc.setPointerCapture(e.pointerId);
    setDragging(true);
  }
  function onPointerMove(e) {
    const d = drag.current;
    const sc = scroller.current;
    if (!d || !sc) return;
    sc.scrollLeft = d.left - (e.clientX - d.x);
    sc.scrollTop = d.top - (e.clientY - d.y);
  }
  function onPointerUp() {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
  }

  if (!doc) return <Loader2 size={22} className="spin lb-wait" aria-label="Opening the file" />;
  return (
    // Focusable, so the arrow keys and Page Down scroll it once it is clicked or tabbed to.
    <div className={`lb-pages${dragging ? ' is-dragging' : ''}`} ref={scroller} tabIndex={0}
      role="document" aria-label={name}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onLostPointerCapture={onPointerUp}
      onDoubleClick={(e) => zoomAt(Math.abs(zoomNow.current - 1) < 0.01 ? 2 : 1, e.clientX, e.clientY)}>
      <div className="lb-column" ref={column} style={{ width: fit * zoom, gap: PAGE_GAP * zoom }}>
        {Array.from({ length: doc.numPages }, (_, i) => (
          <PdfPage key={i} doc={doc} n={i + 1} width={drawWidth} ratio={ratio} root={scroller} />
        ))}
      </div>
    </div>
  );
}

/** Give a canvas's pixels back now: Safari holds them until its size is zero. */
function release(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/*
 * One page, drawn when it comes within a screen of view and given back when it
 * goes further than that, so a long PDF zoomed in on a phone holds a few pages
 * in memory, not all of them. A new drawing is made off screen and swapped in
 * when it is done, so a page never goes blank while it sharpens.
 */
const PdfPage = memo(function PdfPage({ doc, n, width, ratio, root }) {
  const holder = useRef(null);
  const drawn = useRef(0);
  const [own, setOwn] = useState(0); // this page's shape, once read
  const [near, setNear] = useState(n <= 2);

  useEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => setNear(e.isIntersecting),
      { root: root.current, rootMargin: '100% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    if (!near || !width) {
      if (el.firstChild) { release(el.firstChild); el.replaceChildren(); }
      drawn.current = 0;
      return undefined;
    }
    if (drawn.current === width) return undefined;
    let alive = true;
    let task = null;
    let canvas = null;
    doc.getPage(n).then((page) => {
      if (!alive) return undefined;
      const base = page.getViewport({ scale: 1 });
      setOwn(base.height / base.width);
      let scale = (width / base.width) * Math.min(2, window.devicePixelRatio || 1);
      const pixels = base.width * base.height * scale * scale;
      const most = maxPixels();
      if (pixels > most) scale *= Math.sqrt(most / pixels);
      const viewport = page.getViewport({ scale });
      canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      return task.promise.then(() => {
        if (!alive) return;
        const old = el.firstChild;
        el.replaceChildren(canvas);
        canvas = null;
        release(old);
        drawn.current = width;
      });
    }).catch(() => { /* cancelled by a zoom, a scroll or a close */ }).finally(() => {
      if (canvas) release(canvas);
    });
    return () => { alive = false; if (task) task.cancel(); };
  }, [doc, n, width, near]);

  // Give the pixels back when the viewer closes, too.
  useEffect(() => () => { const el = holder.current; if (el) release(el.firstChild); }, []);

  return (
    <div ref={holder} className="lb-page" role="img" aria-label={`Page ${n} of ${doc.numPages}`}
      style={{ aspectRatio: `1 / ${own || ratio}` }} />
  );
});

/* --------------------------------------------------------- text, CSV --- */
function TextFile({ url, csv, onFail }) {
  const [text, setText] = useState(null);
  const [cut, setCut] = useState(false);
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    let alive = true;
    fetch(url).then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      const over = buf.byteLength > TEXT_BYTES;
      const read = new TextDecoder().decode(over ? buf.slice(0, TEXT_BYTES) : buf);
      if (alive) { setText(read); setCut(over); }
    }).catch(() => { if (alive) fail.current(); });
    return () => { alive = false; };
  }, [url]);

  if (text == null) return <Loader2 size={22} className="spin lb-wait" aria-label="Opening the file" />;
  const table = csv ? parseCsv(text, MAX_ROWS) : null;
  return (
    <div className="card lb-paper">
      {table ? (
        <div className="lb-wide">
          <table className="data">
            <thead><tr>{(table.rows[0] || []).map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>
              {table.rows.slice(1).map((r, i) => (
                <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <pre className="mono lb-text">{text}</pre>}
      {cut || (table && table.more) ? (
        <p className="small muted">{table && table.more ? `First ${MAX_ROWS} rows` : 'First 1 MB'}. Download for the rest.</p>
      ) : null}
    </div>
  );
}
