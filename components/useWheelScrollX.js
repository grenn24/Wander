'use client';
import { useEffect } from 'react';

/*
 * A row that scrolls sideways, moved by a mouse wheel too. A wheel only turns
 * up and down, so on a row with more to the side than it shows, that moves it
 * along; a trackpad's own sideways swipe is left alone, and so is a row with
 * nothing hidden, so the page under it still scrolls.
 */
export default function useWheelScrollX(ref, ready = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return undefined;
    const wheel = (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [ref, ready]);
}
