'use client';
import { useState } from 'react';
import { categoryIcon } from '@/lib/icons';

/**
 * Where a place photo is drawn from at a size. Exported so a picture can be
 * asked for again in exactly the copy a list already drew — the place card
 * (components/PlacePanel) opens on the itinerary's thumbnail of a stop — and
 * so be in the browser's cache already.
 */
export const placePhotoURL = (ref, size = 44) => `/api/places/photo?ref=${encodeURIComponent(ref)}&w=${size * 2}`;

/**
 * A photo of a stop, fetched through our own route so the Places key stays on
 * the server. Falls back to the category glyph — which is also what every stop
 * looks like when no Places key is configured, so the layout never shifts.
 *
 * A caller with a picture of its own — a trip cover kept in our bucket — hands
 * over `src` instead of a Places reference and gets the same frame and the
 * same fallback.
 */
export default function PlacePhoto(props) {
  // A failure belongs to one image request. Changing the place or requested
  // size starts fresh, including when returning to a previously failed photo.
  return <PhotoContent key={`${props.src || props.photoRef || ''}:${props.size ?? 44}`} {...props} />;
}

function PhotoContent({
  src, photoRef, category = 'other', icon, size = 44, alt = '', rounded = 10,
}) {
  const [failed, setFailed] = useState(false);
  // A caller that knows better than the category — a flight, say — can say so.
  const Icon = icon || categoryIcon(category);
  const style = { width: size, height: size, borderRadius: rounded };
  const url = src || (photoRef ? placePhotoURL(photoRef, size) : '');

  if (!url || failed) {
    return (
      <span className={`photo photo-fallback catico cat-${category}`} style={style} aria-hidden="true">
        <Icon size={Math.round(size * 0.42)} />
      </span>
    );
  }

  return (
    <span className="photo" style={style}>
      <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />
    </span>
  );
}
