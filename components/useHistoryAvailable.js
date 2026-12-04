'use client';
import { useEffect, useState } from 'react';
import { versionsMissing } from '@/lib/itineraryVersions';

/*
 * Whether this database keeps version history (supabase/migrations/
 * 20261204120000_itinerary_versions.sql). Asked once per page load with the
 * smallest read there is; a database without the table answers PGRST205 and
 * the itinerary then offers no History button, rather than one that fails.
 */
let known = null;

/** What the last answer was, for places that only need it at the moment they open. */
export function historyKnown() { return known; }

export default function useHistoryAvailable(supabase, tripId) {
  const [on, setOn] = useState(known === true);
  useEffect(() => {
    if (!supabase || !tripId || known === false) return undefined;
    if (known === true) { setOn(true); return undefined; }
    let alive = true;
    supabase.from('itinerary_versions').select('id').eq('trip_id', tripId).limit(1)
      .then(({ error }) => {
        if (error) { if (versionsMissing(error)) known = false; return; }
        known = true;
        if (alive) setOn(true);
      }, () => {});
    return () => { alive = false; };
  }, [supabase, tripId]);
  return on;
}
