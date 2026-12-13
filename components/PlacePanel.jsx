'use client';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, ArrowLeft, ArrowUpDown, CalendarDays, Car, Check, ChevronDown, Circle, Clock, Compass, Copy,
  Footprints, Globe, Loader2, LocateFixed, MapPin, Navigation, PersonStanding, Phone, Plus, Search, SquarePen,
  TrainFront, X,
} from 'lucide-react';
import PlaceFacts, { Stars } from '@/components/PlaceFacts';
import PlacePhoto, { placePhotoURL } from '@/components/PlacePhoto';
import TrainPanel from '@/components/TrainPanel';
import { LineBadge } from '@/components/TrainBits';
import { trainDrawing } from '@/lib/trainMap';
import { linesOf, summaryOf } from '@/lib/trainView';
import { warmOn } from '@/lib/photoViewer';
import { GALLERY, galleryOf } from '@/lib/placeGallery';
import { categoryIcon } from '@/lib/icons';
import {
  routeBetween, decodePath, haversine, fmtKm, placeDetails, searchPlaces, suggestPlaces,
} from '@/lib/geo';
import {
  WEEKDAYS, describeOpen, dayHours, openOn, openState, placeNow, weekdayOf,
} from '@/lib/openingHours';
import { fmtDuration, fmtTime, money, sortActs, zonedNow } from '@/lib/util';
import Waiting, { Skel } from '@/components/Waiting';
import x from './MapExplorer.module.css';

/*
 * A place, the way a map app describes one: its pictures, what it is, whether
 * it is open, how to reach it and what people made of it — beside the map it
 * is on, so nothing about it needs a trip out to Google Maps.
 *
 * Everything comes from one Place Details call (lib/places), asked for when
 * the place is opened and never before. A stop in the plan says when it is
 * planned, and whether the place is open then.
 */

const photoUrl = (ref, w) => `/api/places/photo?ref=${encodeURIComponent(ref)}&w=${w}`;

const PRICE_WORDS = ['Free', 'Inexpensive', 'Moderate', 'Expensive', 'Very expensive'];

/** ¥1,000–2,000, or the level in words where Google has no range. */
function priceOf(d) {
  if (!d) return '';
  const r = d.priceRange;
  if (r && r.from != null && r.currency) {
    return r.to != null ? `${money(r.from, r.currency)}–${Number(r.to).toLocaleString()}` : `${money(r.from, r.currency)}+`;
  }
  return d.price != null ? PRICE_WORDS[d.price] || '' : '';
}

function host(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/** A trip day as "Sun 13 Dec". */
function dayName(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "Day 2 · Sun 13 Dec · 12:30pm" for a stop. */
export function whenOf(a, days) {
  if (!a) return '';
  const n = days ? days.indexOf(a.day) : -1;
  return [n >= 0 ? `Day ${n + 1}` : '', dayName(a.day), a.start_time ? fmtTime(a.start_time) : ''].filter(Boolean).join(' · ');
}

/*
 * The top of a place's page: Back, and Close for a card of its own beside the
 * map's panel (components/MapView), where the list it came from is still there.
 */
function TopBar({ onBack, back, onClose }) {
  const backBtn = onBack ? (
    <button type="button" className={`btn ghost sm ${x.back}`} onClick={onBack}>
      <ArrowLeft size={15} aria-hidden="true" /> {back}
    </button>
  ) : null;
  if (!onClose) return backBtn;
  return (
    <div className={x.top}>
      {backBtn}
      <button type="button" className={`btn ghost sm icon-btn ${x.close}`} onClick={onClose}
        data-tip="Close" aria-label="Close">
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function PlacePanel({
  place, details, failed, days, inTrip, onBack, backLabel, onClose,
  onDirections, onNearby, onStreetView, street, onAdd, onOpenStop, onPhotos,
  // The trip map's Bookmark button (components/BookmarkButton), beside Add to trip.
  bookmark = null,
}) {
  const [week, setWeek] = useState(false);
  const [copied, setCopied] = useState(false);
  const [broken, setBroken] = useState({}); // pictures that would not load
  useEffect(() => { setWeek(false); setCopied(false); setBroken({}); }, [place.id]);

  const d = details || null;
  const loading = !!place.place_id && !d && !failed;
  const name = place.name || (d && d.name) || '';
  // What came with the place is drawn at once and kept (lib/placeGallery).
  const { photos, under, waiting } = galleryOf({ place, details: d, loading, broken });
  const shots = photos.slice(0, GALLERY);
  const lose = (ref) => setBroken((b) => ({ ...b, [ref]: true }));
  /*
   * A stop opens on the thumbnail the itinerary already drew of it, which is
   * in the browser's cache: a picture in the first frame, soft until the full
   * copy is in over it.
   */
  const soft = place.stop && place.photo_ref && !broken[place.photo_ref] && shots.length
    && (shots[0].ref === place.photo_ref || under) ? placePhotoURL(place.photo_ref) : '';
  const address = (d && d.address) || place.address || '';
  const type = (d && d.type_label) || place.type_label || '';
  const price = priceOf(d);
  const stop = place.stop || null;
  const located = place.lat != null && place.lng != null;

  // Open now, in the place's own time; and on the day it is planned for.
  const now = d && d.hours ? openState(d.hours, d.utcOffset) : null;
  const today = d && d.utcOffset != null ? placeNow(d.utcOffset).day : new Date().getDay();
  const visitDay = stop && stop.day ? weekdayOf(stop.day) : null;
  const atVisit = stop && d && d.hours ? openOn(d.hours, stop.day, stop.start_time) : null;
  const shut = d && (d.status === 'CLOSED_PERMANENTLY' || d.status === 'CLOSED_TEMPORARILY') ? d.status : '';

  function copy() {
    if (!address || !navigator.clipboard) return;
    navigator.clipboard.writeText(name && !address.startsWith(name) ? `${name}, ${address}` : address)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); })
      .catch(() => {});
  }

  return (
    <article className={x.panel} aria-label={name || 'Place'}>
      <TopBar onBack={onBack} back={backLabel || 'Back'} onClose={onClose} />

      {/*
        * Not lazy: these are the top of the card, on screen the moment it is,
        * and a lazy picture waits for layout to say so before it is even asked
        * for. The first is the one asked for first.
        *
        * The first button keeps its key, and the picture already in it keeps
        * its element, so a stop's lead is not dropped and fetched again when
        * Details' copy of it comes to sit over it.
        */}
      {shots.length || waiting ? (
        <div className={x.gallery} data-n={Math.min(shots.length + waiting, GALLERY)}>
          {shots.map((ph, i) => {
            const base = i === 0 && under ? under : ph.ref;
            const w = i === 0 ? 720 : 360;
            return (
              <button key={i === 0 ? 'lead' : ph.ref} type="button" className={x.shot}
                data-soft={i === 0 && soft ? '' : undefined}
                style={i === 0 && soft ? { '--soft': `url("${soft}")` } : undefined}
                aria-label={i === 0 ? `Photos of ${name}` : `Photo ${i + 1} of ${name}`}
                {...warmOn(ph)} onClick={() => onPhotos(photos, i, name)}>
                <img key={base} src={photoUrl(base, w)} alt="" fetchPriority={i === 0 ? 'high' : undefined}
                  onError={() => lose(base)} />
                {base !== ph.ref ? (
                  <img key={ph.ref} src={photoUrl(ph.ref, w)} alt="" fetchPriority="high"
                    onError={() => lose(ph.ref)} />
                ) : null}
              </button>
            );
          })}
          {Array.from({ length: waiting }, (_, i) => (
            <span key={`wait-${i}`} className={`skel ${x.shotWait}`} aria-hidden="true" />
          ))}
        </div>
      ) : null}

      <div className={x.head}>
        {name ? <h3>{name}</h3> : <Skel as="div" className={x.nameWait} />}
        {d && d.rating != null ? (
          <div className="facts-score">
            <span className="facts-num">{d.rating.toFixed(1)}</span>
            <Stars value={d.rating} />
            <span className="tiny dim">({(d.ratings || 0).toLocaleString()})</span>
          </div>
        ) : null}
        {type || price ? <div className="small muted">{[type, price].filter(Boolean).join(' · ')}</div>
          : loading ? <div className="small"><Skel className="skel-line" w="38%" /></div> : null}
        {stop ? <div className="small muted">{whenOf(stop, days)}</div> : null}
        {shut ? (
          <div className={`small ${x.closed}`}>
            <AlertTriangle size={14} aria-hidden="true" />
            {shut === 'CLOSED_PERMANENTLY' ? 'Permanently closed' : 'Temporarily closed'}
          </div>
        ) : now ? (
          <div className={`small ${now.open ? x.open : x.closed}`}>{describeOpen(now, today)}</div>
        ) : null}
      </div>

      <div className={`chiprow ${x.actions}`}>
        <button type="button" className="btn primary sm" onClick={onDirections} disabled={!located}>
          <Navigation size={14} aria-hidden="true" /> Directions
        </button>
        {stop ? (
          <button type="button" className="btn sm" onClick={() => onOpenStop(stop)}>
            <SquarePen size={14} aria-hidden="true" /> Open activity
          </button>
        ) : inTrip ? (
          <button type="button" className="btn sm" onClick={() => onOpenStop(inTrip)}
            data-tip={`In your trip · ${whenOf(inTrip, days)}`}>
            <Check size={14} aria-hidden="true" /> In your trip
          </button>
        ) : (
          <button type="button" className="btn sm" onClick={onAdd} disabled={!located}>
            <Plus size={14} aria-hidden="true" /> Add to trip
          </button>
        )}
        {bookmark}
        <button type="button" className="btn sm" onClick={onNearby} disabled={!located}>
          <Compass size={14} aria-hidden="true" /> Nearby
        </button>
        <button type="button" className="btn sm" onClick={onStreetView} disabled={!located || street === 'asking'}
          aria-pressed={street === 'open'}>
          {street === 'asking' ? <Loader2 size={14} className="spin" aria-hidden="true" />
            : <PersonStanding size={14} aria-hidden="true" />}
          {street === 'open' ? 'Back to map' : 'Street View'}
        </button>
      </div>
      {street === 'none' ? <p className="small muted" role="status">No Street View near this place.</p> : null}

      {d && d.summary ? <p className={`small ${x.summary}`}>{d.summary}</p> : null}

      <ul className={x.rows}>
        {address ? (
          <li>
            <MapPin size={16} aria-hidden="true" />
            <span className={x.rowText}>{address}</span>
            <button type="button" className="btn ghost sm icon-btn" onClick={copy}
              data-tip={copied ? 'Copied' : 'Copy address'} aria-label="Copy address">
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </li>
        ) : null}
        {d && d.hours ? (
          <li>
            <Clock size={16} aria-hidden="true" />
            <span className={x.rowText}>
              <button type="button" className={`linkbtn ${x.hoursToggle}`} aria-expanded={week}
                onClick={() => setWeek((v) => !v)}>
                {now ? describeOpen(now, today) : 'Opening hours'}
                <ChevronDown size={14} aria-hidden="true" className={week ? x.flip : undefined} />
              </button>
              {stop && atVisit != null ? (
                <span className={`small ${atVisit ? x.open : x.closed}`}>
                  {atVisit ? 'Open' : 'Closed'} at {fmtTime(stop.start_time)} on {dayName(stop.day)}
                </span>
              ) : null}
              {week ? (
                <span className={x.week}>
                  {[1, 2, 3, 4, 5, 6, 0].map((wd) => (
                    <span key={wd} className={x.weekRow} aria-current={wd === today ? 'date' : undefined}>
                      <span>
                        {WEEKDAYS[wd]}
                        {wd === visitDay ? <span className="tiny dim"> · your visit</span> : null}
                      </span>
                      <span className="mono">{dayHours(d.hours, wd)}</span>
                    </span>
                  ))}
                </span>
              ) : null}
            </span>
          </li>
        ) : null}
        {d && d.phone ? (
          <li>
            <Phone size={16} aria-hidden="true" />
            <a className={x.rowText} href={`tel:${d.dial || d.phone}`}>{d.phone}</a>
          </li>
        ) : null}
        {d && d.website ? (
          <li>
            <Globe size={16} aria-hidden="true" />
            <a className={x.rowText} href={d.website} target="_blank" rel="noreferrer">{host(d.website)}</a>
          </li>
        ) : null}
        {/* Hours, phone and website, as rows, until they come. */}
        {loading ? ['52%', '36%', '44%'].map((w) => (
          <li key={w} aria-hidden="true">
            <Skel w={16} h={16} style={{ flex: 'none', marginTop: 2, borderRadius: 5 }} />
            <span className={x.rowText}><span><Skel className="skel-line" w={w} /></span></span>
          </li>
        )) : null}
      </ul>

      {loading ? (
        <span className="sr-only" role="status">Getting the details{name ? ` of ${name}` : ''}</span>
      ) : failed && place.place_id ? (
        <p className="small muted">The details could not be loaded just now.</p>
      ) : null}

      {d && d.rating != null ? (
        <section className={x.reviews} aria-label="Reviews">
          <h4>Reviews</h4>
          <PlaceFacts details={d} score={false} contact={false} link={false} />
        </section>
      ) : null}
    </article>
  );
}

/* ---------------------------------------------------------- directions -- */

const WAYS = [
  { id: 'WALK', label: 'Walk', icon: Footprints },
  { id: 'TRANSIT', label: 'Transit', icon: TrainFront },
  { id: 'DRIVE', label: 'Drive', icon: Car },
];

const located = (a) => a && a.lat != null && a.lng != null
  && Number.isFinite(Number(a.lat)) && Number.isFinite(Number(a.lng));

// The trip's order: by day, then the day's own order (sortActs is within a day).
const byTrip = (a, b) => {
  const ad = a.day || '9999';
  const bd = b.day || '9999';
  return ad !== bd ? (ad < bd ? -1 : 1) : sortActs(a, b);
};

/*
 * The two ends of a route. Each is your position, a stop in the plan, or any
 * place found by name: { kind: 'here' | 'stop' | 'place', key, name, lat, lng }.
 */
const HERE = { kind: 'here', key: 'here', name: 'Your location' };
const stopEnd = (a) => ({
  kind: 'stop', key: `s:${a.id}`, id: a.id, name: a.title || 'Stop', lat: Number(a.lat), lng: Number(a.lng),
});
const placeEnd = (p, key) => ({
  kind: 'place', key: key || `p:${p.place_id || `${p.lat},${p.lng}`}`,
  name: p.name || p.label || 'Dropped pin', lat: Number(p.lat), lng: Number(p.lng), place_id: p.place_id || '',
});

/*
 * From and To, as a map app has them: two boxes that can each be typed into,
 * offering your position, the trip's stops and any place by name, with a
 * button to swap them. The list opens under the pair, in the panel's flow, so
 * nothing floats over the map on a phone.
 */
function RouteEnds({ from, to, onFrom, onTo, onSwap, stops, days, near }) {
  const [editing, setEditing] = useState(null); // 'from' | 'to' | null
  const [text, setText] = useState('');
  const [typed, setTyped] = useState(false);
  const [ideas, setIdeas] = useState([]);
  const [active, setActive] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [miss, setMiss] = useState('');
  const asks = useRef(0);
  const inputs = useRef({});
  const nearRef = useRef(near);
  nearRef.current = near;
  const listId = useId();

  const q = editing && typed ? text.trim() : '';
  const lq = q.toLowerCase();
  useEffect(() => {
    const id = ++asks.current;
    if (q.length < 3) { setIdeas([]); return undefined; }
    const timer = setTimeout(() => {
      suggestPlaces(q, nearRef.current)
        .then((list) => { if (id === asks.current) setIdeas(list); })
        .catch(() => { if (id === asks.current) setIdeas([]); });
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  const has = (str) => !lq || String(str || '').toLowerCase().includes(lq);
  const rows = !editing ? [] : [
    ...(has('your location') || has('current location') ? [{ type: 'here', id: 'here' }] : []),
    ...stops.filter((a) => has(a.title)).slice(0, lq ? 5 : 8).map((a) => ({ type: 'stop', id: `s:${a.id}`, a })),
    ...ideas.map((i) => ({ type: 'idea', id: `i:${i.kind}:${i.place_id || i.text}`, i })),
  ];

  function done(end) {
    const set = editing === 'to' ? onTo : onFrom;
    const box = inputs.current[editing];
    setBusy(false);
    setEditing(null);
    if (end) set(end);
    if (box) box.blur();
  }

  async function pick(row) {
    if (!row) return;
    setMiss('');
    if (row.type === 'here') { done(HERE); return; }
    if (row.type === 'stop') { done(stopEnd(row.a)); return; }
    const idea = row.i;
    setBusy(true);
    try {
      if (idea.kind === 'place') {
        const d = await placeDetails(idea.place_id);
        if (!d || d.lat == null) throw new Error('no place');
        done(placeEnd({ ...d, name: d.name || idea.main, place_id: idea.place_id }));
      } else {
        const [hit] = await searchPlaces(idea.text, nearRef.current);
        if (!hit) throw new Error('no place');
        done(placeEnd(hit));
      }
    } catch {
      setBusy(false);
      setMiss(`Could not find ${idea.main || idea.text}.`);
    }
  }

  function onKey(e) {
    if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault();
      setActive((i) => (i + 1 >= rows.length ? 0 : i + 1));
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? rows.length - 1 : i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      // Enter takes the row picked, or the first one, as a map app's box does.
      if (rows.length) pick(rows[active >= 0 ? active : 0]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      e.currentTarget.blur();
    }
  }

  const optId = (i) => `${listId}-${i}`;
  const field = (which) => {
    const end = which === 'from' ? from : to;
    const on = editing === which;
    const Icon = end && end.kind === 'here' ? LocateFixed : which === 'from' ? Circle : MapPin;
    return (
      <label className={x.end} data-end={which}>
        <Icon size={15} aria-hidden="true" className={x.endIco} />
        <input
          ref={(el) => { inputs.current[which] = el; }}
          className={`input ${x.endIn}`}
          value={on ? text : end ? end.name : ''}
          placeholder={which === 'from' ? 'Choose a start' : 'Choose a destination'}
          aria-label={which === 'from' ? 'Start from' : 'Go to'}
          role="combobox" aria-expanded={on && rows.length > 0} aria-controls={listId}
          aria-autocomplete="list" autoComplete="off" enterKeyHint="search"
          aria-activedescendant={on && active >= 0 && rows.length ? optId(active) : undefined}
          onFocus={(e) => {
            setEditing(which); setText(end ? end.name : ''); setTyped(false);
            setActive(-1); setMiss(''); setIdeas([]);
            const box = e.target;
            requestAnimationFrame(() => box.select());
          }}
          onChange={(e) => { setText(e.target.value); setTyped(true); setActive(-1); }}
          onKeyDown={onKey}
          onBlur={() => { if (!busy) setEditing(null); }} />
        {on && busy ? <Loader2 size={14} className={`spin ${x.endBusy}`} aria-label="Finding the place" /> : null}
      </label>
    );
  };

  return (
    <div className={x.ends}>
      <div className={x.endPair}>
        <div className={x.endFields}>
          {field('from')}
          {field('to')}
        </div>
        <button type="button" className={`btn ghost sm icon-btn ${x.swap}`} onClick={onSwap}
          data-tip="Swap start and destination" aria-label="Swap start and destination">
          <ArrowUpDown size={16} aria-hidden="true" />
        </button>
      </div>
      {miss ? <p className="small muted" role="status">{miss}</p> : null}
      {rows.length ? (
        <ul className={`geo-list ${x.endList}`} id={listId} role="listbox"
          aria-label={editing === 'to' ? 'Destinations' : 'Starting points'}>
          {rows.map((r, i) => (
            <li key={r.id} id={optId(i)} role="option" aria-selected={i === active}
              className={i === active ? 'is-active' : ''}
              onMouseEnter={() => setActive(i)}
              // Down, not click: the box keeps its focus until the pick is made.
              onMouseDown={(e) => { e.preventDefault(); pick(r); }}>
              {r.type === 'here' ? (
                <>
                  <LocateFixed size={14} aria-hidden="true" />
                  <span>Your location</span>
                </>
              ) : r.type === 'stop' ? (
                <>
                  <CalendarDays size={14} aria-hidden="true" />
                  <span className={x.endIdea}>
                    {r.a.title}
                    {whenOf(r.a, days) ? <span className="muted"> {whenOf(r.a, days)}</span> : null}
                  </span>
                </>
              ) : (
                <>
                  {r.i.kind === 'place' ? <MapPin size={14} aria-hidden="true" /> : <Search size={14} aria-hidden="true" />}
                  <span className={x.endIdea}>
                    {r.i.main}
                    {r.i.secondary ? <span className="muted"> {r.i.secondary}</span> : null}
                  </span>
                  {r.i.km != null ? <span className="small muted">{fmtKm(r.i.km)}</span> : null}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/*
 * The way to a place, drawn on the map beside it.
 *
 * It starts from where you are and goes to the place opened, as a map app
 * does, and both ends can be changed: to your position, a stop in the plan, or
 * any place found by name. Where your position cannot be had (location
 * refused, or not offered), it starts from a stop instead — the one before it
 * that day for a stop, the nearest one for anything else. `onRoute` tells the
 * map what to draw: { path, way, from, fromName, to, toName, here, ends,
 * train, onTrainShow, onTrainFocus, brief }, or null when this closes; `ends`
 * are the ends the map may have no pin for.
 *
 * Trains in Japan are shown as the itinerary shows a hop's (TrainPanel): the
 * ways to go leaving now, each with its times, fare, journey bar and lines,
 * opened to its steps. `train` is the one shown, drawn line by line as the
 * trip map draws it (lib/trainMap); a train picked or a leg tapped on the map
 * comes back through `onTrainShow` and `onTrainFocus`. `brief` is what the
 * sheet says put away (RouteBrief).
 */
export function PlaceRoute({
  place, activities, days, onRoute, onBack, onClose,
  // Where From and To go, in place of the map's search (components/MapView); in the panel without one.
  endsSlot = null,
}) {
  const dest = useMemo(() => placeEnd({ ...place, name: place.name }, 'dest'), [place]);
  const stops = useMemo(() => (activities || []).filter(located).slice().sort(byTrip), [activities]);
  // Stops a start could fall back to: not the place itself, nor on top of it.
  const origins = useMemo(() => stops
    .filter((a) => a.id !== (place.stop && place.stop.id))
    .filter((a) => haversine(Number(a.lat), Number(a.lng), dest.lat, dest.lng) * 1000 > 30), [stops, place.stop, dest]);

  // The stop to start from when your position cannot be had.
  const fallback = useMemo(() => {
    if (place.stop) {
      const before = origins.filter((a) => a.day === place.stop.day && sortActs(a, place.stop) < 0);
      if (before.length) return stopEnd(before[before.length - 1]);
    }
    let best = null;
    origins.forEach((a) => {
      const km = haversine(Number(a.lat), Number(a.lng), dest.lat, dest.lng);
      if (!best || km < best.km) best = { a, km };
    });
    return best ? stopEnd(best.a) : null;
  }, [origins, place.stop, dest]);

  const canLocate = typeof navigator !== 'undefined' && !!navigator.geolocation;
  const [from, setFromRaw] = useState(() => (canLocate || !fallback ? HERE : fallback));
  const [to, setTo] = useState(dest);
  // Once the start is chosen by hand, it is not changed for you.
  const picked = useRef(false);
  const setFrom = (end) => { picked.current = true; setFromRaw(end); };
  const swap = () => { picked.current = true; setFromRaw(to); setTo(from); };

  const [mine, setMine] = useState(null);
  const [where, setWhere] = useState('idle'); // idle | asking | got | refused | off
  const wantsHere = from.kind === 'here' || to.kind === 'here';

  // Your position, asked for only when an end is it.
  useEffect(() => {
    if (!wantsHere || mine || where !== 'idle') return;
    if (!canLocate) { setWhere('off'); return; }
    setWhere('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => { setMine({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setWhere('got'); },
      (e) => {
        setWhere(e && e.code === 1 ? 'refused' : 'off');
        // No position: start from the plan instead, unless you chose to be here.
        if (!picked.current && fallback) setFromRaw((f) => (f.kind === 'here' ? fallback : f));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsHere, mine, where]);

  const at = (end) => (end.kind === 'here' ? mine : { lat: end.lat, lng: end.lng });
  const start = at(from);
  const end = at(to);
  const apart = start && end ? haversine(start.lat, start.lng, end.lat, end.lng) : null;
  const same = from.key === to.key || (apart != null && apart * 1000 < 30);
  const nameOf = (e) => (e.kind === 'here' ? 'your location' : e.name);

  // Walk or ride, by how far apart the ends are, until a way is chosen.
  const [chosen, setChosen] = useState(null);
  const mode = chosen || (apart != null && apart <= 1.2 ? 'WALK' : 'TRANSIT');
  const pair = `${from.key}>${to.key}`;
  const key = `${pair}:${mode}`;
  const [legs, setLegs] = useState({}); // `${from}>${to}:${mode}` -> result | { failed: true }

  const startKey = start ? `${start.lat},${start.lng}` : '';
  const endKey = end ? `${end.lat},${end.lng}` : '';
  /*
   * Transit is asked for leaving now, as the directions screen asks it: in
   * greater Tokyo the answer is the timetable's next trains, not a typical
   * journey. Google ignores it, answering from now anyway.
   */
  useEffect(() => {
    if (!start || !end || same || legs[key]) return undefined;
    let alive = true;
    routeBetween(start, end, mode, { now: mode === 'TRANSIT' })
      .then((r) => { if (alive) setLegs((v) => ({ ...v, [key]: r })); })
      .catch(() => { if (alive) setLegs((v) => ({ ...v, [key]: { failed: true } })); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, startKey, endKey]);

  const leg = same ? null : legs[key];
  // Trains in Japan: the ways to compare, the one the map draws, and a step of it lit.
  const trains = mode === 'TRANSIT' && leg && leg.found && Array.isArray(leg.options) && leg.options.length
    ? leg.options : null;
  const [shownTrain, setShownTrain] = useState(null);
  const train = trains ? trains.find((o) => o.id === shownTrain) || trains[0] : null;
  const [trainFocus, setTrainFocus] = useState(null); // { id, leg }
  const focusTrain = useCallback((id, at) => setTrainFocus(id ? { id, leg: at } : null), []);
  // Another route, or another way of going, starts with its fastest train and nothing lit.
  useEffect(() => { setShownTrain(null); setTrainFocus(null); }, [key]);
  const focus = trainFocus && train && trainFocus.id === train.id ? trainFocus : null;
  const toName = to.kind === 'here' ? 'Your location' : to.name;
  const trainDrawn = useMemo(() => {
    if (!trains || !train) return null;
    const drawn = trainDrawing(trains, train.id, { to: toName, focus });
    return drawn && drawn.segments.length ? drawn : null;
  }, [trains, train, toName, focus]);
  const path = useMemo(() => {
    if (!leg || !leg.found) return null;
    if (train) return train.legs.flatMap((l) => (l.polyline ? decodePath(l.polyline) : []));
    return leg.polyline ? decodePath(leg.polyline) : null;
  }, [leg, train]);

  const lines = (leg && leg.lines) || [];
  const estimate = train ? train.source === 'model' : !!leg && (leg.source === 'model' || leg.source === 'walk');
  const way = WAYS.find((w) => w.id === mode);
  const hereEnd = from.kind === 'here' ? 'start' : 'destination';
  // What there is to say instead of a route, in the panel and on the sheet put away.
  const note = wantsHere && where === 'asking' ? 'Finding where you are'
    : wantsHere && !mine && where !== 'idle' ? (where === 'refused'
      ? `Location is turned off for this site. Choose another ${hereEnd}.`
      : `Your location is not available. Choose another ${hereEnd}.`)
      : !start || !end ? ''
        : same ? 'The start and destination are the same place.'
          : !leg ? 'Working out the route'
            : leg.failed ? 'Could not work out a route just now.'
              : !leg.found ? (mode === 'TRANSIT' && leg.source === 'timetable'
                ? 'No more trains from here today.'
                : `No ${way.label.toLowerCase()} route from ${nameOf(from)} to ${nameOf(to)}.`)
                : '';
  const minutes = train ? Math.round(train.seconds / 60) : leg && leg.found ? Math.round(leg.seconds / 60) : null;
  // The sheet put away: the way, how long, and the lines of the train shown.
  const brief = {
    mode,
    found: !note && minutes != null,
    busy: note === 'Working out the route' || note === 'Finding where you are',
    note: note || '',
    minutes,
    estimate,
    km: leg && leg.found ? leg.metres / 1000 : null,
    lines: train ? linesOf(train) : [],
    detail: train ? summaryOf(train, 'now') : !note && leg && leg.found && lines.length ? lines.map((l) => l.name).join(', ') : '',
    toName,
  };
  const briefKey = JSON.stringify([brief.found, brief.note, brief.minutes, brief.estimate, brief.km, brief.detail, train && train.id]);

  // What the map draws, and nothing once this closes.
  useEffect(() => {
    onRoute(start && end ? {
      path: path && path.length > 1 ? path : null,
      // How it is drawn: a walk dotted, as Google Maps draws one.
      way: mode,
      from: start,
      fromName: nameOf(from),
      to: end,
      toName: nameOf(to),
      here: wantsHere ? mine : null,
      ends: [
        from.kind !== 'here' ? { id: 'route-from', name: from.name, lat: start.lat, lng: start.lng } : null,
        to.kind !== 'here' ? { id: 'route-to', name: to.name, lat: end.lat, lng: end.lng } : null,
      ].filter(Boolean),
      train: trainDrawn,
      onTrainShow: setShownTrain,
      onTrainFocus: focusTrain,
      brief,
    } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, startKey, endKey, pair, mode, mine, trainDrawn, briefKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => onRoute(null), []);

  const near = { lat: (start || dest).lat, lng: (start || dest).lng, radius: 20000 };
  const ends = (
    <RouteEnds from={from} to={to} onFrom={setFrom} onTo={setTo} onSwap={swap}
      stops={stops} days={days} near={near} />
  );
  // The trains' clock, for when each leaves and the departures from now.
  const clock = trains ? zonedNow(leg.timeZone) : null;

  return (
    <article className={x.panel} aria-label={`Directions to ${to.name}`}>
      {/* Closing leaves the directions for the place's page, as a map app's cross does. */}
      <div className={x.routeTop}>
        <h3>Directions</h3>
        <button type="button" className={`btn ghost sm icon-btn ${x.close}`} onClick={onClose || onBack}
          data-tip="Close directions" aria-label="Close directions">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      {endsSlot ? createPortal(ends, endsSlot) : ends}

      <div className={`chiprow ${x.ways}`} role="group" aria-label="How to travel">
        {WAYS.map((w) => {
          const got = same ? null : legs[`${pair}:${w.id}`];
          return (
            <button key={w.id} type="button" className="btn sm" aria-pressed={mode === w.id}
              onClick={() => setChosen(w.id)}>
              <w.icon size={14} aria-hidden="true" />
              {w.label}
              {got && got.found ? (
                <b className="rv-when mono">{got.source === 'model' || got.source === 'walk' ? '~' : ''}{fmtDuration(Math.round(got.seconds / 60))}</b>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className={x.result}>
        {note ? (
          <p className="rv-note">
            {note === 'Finding where you are' ? <LocateFixed size={14} aria-hidden="true" />
              : note === 'Working out the route' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : null}
            {note}
          </p>
        ) : !start || !end || !leg || !leg.found ? null : trains ? (
          /* The itinerary's own train cards: times, fare, journey bar, lines, and steps with departures. */
          <div className={x.trains}>
            <TrainPanel options={trains} mode="now" to={toName} stickHead={false}
              note={leg.source === 'model' ? 'Estimated from how often trains run' : 'Leaving now'}
              ends={{ from: start, to: end }} date={clock.date} leaveAt={clock.minute} live timeZone={leg.timeZone}
              shownId={train.id} onShow={setShownTrain} preferMissing={!!leg.preferMissing}
              focus={focus} onFocus={focusTrain} />
          </div>
        ) : (
          <>
            <p className="rv-said">
              <b className="mono">{estimate ? 'About ' : ''}{fmtDuration(minutes) || 'Under a minute'}</b>
              <span className="dim">· {fmtKm(leg.metres / 1000)}</span>
              {leg.source === 'model' ? (
                <span className="rv-from" data-tip="No timetable here, so the time is worked out from how often trains run on these lines">estimated</span>
              ) : leg.source === 'walk' ? <span className="rv-from">quicker on foot</span> : null}
            </p>
            {/* Transit Google answers (outside Japan): each line, and when it leaves where there is a time. */}
            {lines.length ? (
              <span className="rv-lines">
                {lines.map((l) => (
                  <span className="rv-line" key={l.name + (l.from || '')}
                    data-tip={l.departs ? (l.through ? `Same train, on from ${l.from}` : `From ${l.from} at ${fmtTime(l.departs)}`) : undefined}>
                    {l.name}
                    {l.departs && !l.through ? <span className="mono"> {fmtTime(l.departs)}</span> : null}
                  </span>
                ))}
              </span>
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}

/*
 * The way there in one line, for the sheet put away while finding it, as a
 * map app's collapsed directions are: how you are going and how long it takes,
 * then the lines of the train shown in their colours, or where it goes. `brief`
 * is PlaceRoute's (onRoute). The words only; the button round it is the page's.
 */
export function RouteBrief({ brief }) {
  const way = WAYS.find((w) => w.id === (brief && brief.mode)) || WAYS[1];
  const Icon = brief && brief.busy ? Loader2 : way.icon;
  return (
    <span className={x.brief}>
      <span className={x.briefIcon} aria-hidden="true">
        <Icon size={17} className={brief && brief.busy ? 'spin' : undefined} />
      </span>
      <span className={x.briefText}>
        {brief && brief.found ? (
          <span className={x.briefTop}>
            <b className="mono">{brief.estimate ? '~' : ''}{fmtDuration(brief.minutes) || '1 min'}</b>
            {brief.km != null ? <span className="dim">· {fmtKm(brief.km)}</span> : null}
          </span>
        ) : (
          <span className={x.briefTop}>{brief && brief.note ? brief.note : 'Directions'}</span>
        )}
        {brief && brief.found && brief.lines.length ? (
          <span className={x.briefLines}>
            {brief.lines.map((l) => <LineBadge key={l.id} line={l} size="sm" />)}
            {brief.detail ? <span className={x.briefDetail}>{brief.detail}</span> : null}
          </span>
        ) : brief && brief.found ? (
          <span className={x.briefDetail}>{brief.detail || `${way.label} to ${brief.toName}`}</span>
        ) : null}
      </span>
    </span>
  );
}

/* A place open in the sheet, said in one line for the sheet put away: what it is and its name. */
export function PlaceBrief({ place }) {
  const Icon = categoryIcon((place && place.category) || 'other');
  return (
    <span className={x.brief}>
      <span className={x.briefIcon} aria-hidden="true"><Icon size={17} /></span>
      <span className={x.briefText}>
        <span className={x.briefTop}>{(place && place.name) || 'Place'}</span>
        {place && (place.type_label || place.address) ? (
          <span className={x.briefDetail}>{place.type_label || place.address}</span>
        ) : null}
      </span>
    </span>
  );
}

/* -------------------------------------------------------------- nearby -- */

/** A row for a found place: its picture, name and what it is, as the Map tab lists them. */
/* The rows FoundRow will draw, while a search for them is out. */
export function FoundRowsWaiting({ label }) {
  return (
    <Waiting className={x.foundList} label={label}>
      {['72%', '54%', '80%', '62%'].map((w) => (
        <div key={w} className="nearby" aria-hidden="true">
          <Skel w={38} h={38} style={{ flex: 'none', borderRadius: 10 }} />
          <span className={x.foundText}>
            <span className="nearby-name"><Skel className="skel-line" w={w} /></span>
            <span className="tiny"><Skel className="skel-line" w="42%" /></span>
          </span>
        </div>
      ))}
    </Waiting>
  );
}

export function FoundRow({ place, onOpen, current }) {
  return (
    <button type="button" className={`nearby ${x.found}${current ? ' is-focus' : ''}`} onClick={() => onOpen(place)}>
      <PlacePhoto photoRef={place.photo_ref} category={place.category || 'other'} size={38} alt="" />
      <span className={x.foundText}>
        <span className="nearby-name">{place.name}</span>
        <span className="tiny dim">
          {[place.type_label, place.rating ? `★ ${Number(place.rating).toFixed(1)}` : '', place.km != null ? fmtKm(place.km) : ''].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>
  );
}
