import { TriangleAlert } from 'lucide-react';
import { walkMinutes } from '@/lib/geo';
import s from './LegLine.module.css';

/**
 * Shared wording and thresholds keep the itinerary and map in agreement. No
 * mode icon before it, as with the travel pills: the words say the way. A hop
 * too long to guess at is said as a warning, as a hop too tight to make is.
 */
export default function TravelEstimate({ km }) {
  return (
    <div className="map-leg-detail">
      {km > 60 ? (
        <span className={s.tight}>
          <TriangleAlert size={12} aria-hidden="true" />
          Long transfer · check travel time
        </span>
      ) : (
        <span>{km > 5 ? 'Consider public transport or a taxi' : `About ${Math.max(1, walkMinutes(km))} min walk`}</span>
      )}
    </div>
  );
}
