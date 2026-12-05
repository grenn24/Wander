'use client';
import { useEffect, useState } from 'react';
import { storedClock } from '@/lib/clock';

/*
 * 12- or 24-hour time on a page with no account behind it (a guide): the
 * copy this device keeps (lib/clock.js). The page is drawn first as the
 * server drew it, in 12-hour time, so the two agree, and then the device's
 * way; anything drawn after that starts the device's way.
 */
let settled = false;

export default function useStoredClock() {
  const [clock, setClock] = useState(() => (settled ? storedClock() : '12h'));
  useEffect(() => {
    settled = true;
    setClock(storedClock());
  }, []);
  return clock;
}
