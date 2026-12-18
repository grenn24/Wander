'use client';
import { useEffect } from 'react';

// How far one press of an arrow moves the map, in pixels of the screen; a held key repeats and runs on.
const STEP = 120;
const ARROWS = {
  ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP],
};

/**
 * The keys Google Maps answers, for the trip map, from anywhere on the page
 * rather than only once the map has been clicked: the arrows move it, + and −
 * zoom (= and - too, unshifted).
 *
 * Not while typing, not with a modifier (Ctrl and + is the browser's own
 * zoom), not under a dialog or in a menu, and not while Google's own map, flat
 * or 3D, has the focus itself: it answers these keys there already, and both
 * would be two steps. The arrows work only where nothing else would take
 * them: with the focus on nothing, or on the map's own buttons and canvas
 * ([data-map-keys]) — not on a list of stops that an arrow scrolls.
 *
 *   control   GoogleMap's control ref ({ zoomBy, panBy })
 *   flat      whether the flat map is the one showing: its focus is anywhere
 *             in the canvas, the 3D map's only in its own element
 */
export default function useMapKeys(control, { flat = true } = {}) {
  useEffect(() => {
    const key = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const zoom = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' || e.key === '−' ? -1 : 0;
      const pan = ARROWS[e.key];
      if (!zoom && !pan) return;
      const t = e.target instanceof Element ? e.target : null;
      if (t && t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (t && t.closest(flat ? '.mapcanvas' : 'gmp-map-3d')) return;
      if (pan && t && t !== document.body && !t.closest('[data-map-keys]')) return;
      const map = control.current;
      if (!map) return;
      e.preventDefault();
      if (zoom) map.zoomBy(zoom);
      else map.panBy(pan[0], pan[1]);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [control, flat]);
}
