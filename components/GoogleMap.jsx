'use client';
import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Bookmark, Copy, Crosshair, MapPin, ZoomIn } from 'lucide-react';
import map3dStyles from './PhotorealisticMap.module.css';
import { haversine } from '@/lib/geo';
import { NEARBY_KINDS } from '@/lib/explore';
import { categoryIcon, CATEGORY_TINTS } from '@/lib/icons';
import MapAppearance, { useMapPreferences } from '@/components/MapAppearance';
import { mapColorScheme } from '@/lib/mapPreferences';
import { createMapPopup, placePopupMeta } from '@/lib/mapPopup';
import { createPin, createCluster } from '@/components/mapPin';
import { clusterUnits } from '@/lib/mapClusters';
import { centreBeside, centrePadding, coverPadding, FIT_MARGIN, framedStops } from '@/lib/map3dCamera';
import { createMapsLoader } from '@/lib/googleMapsLoader';
import { retryImport } from '@/lib/chunkRetry';
import loadStyles from './GoogleMap.module.css';
import Waiting, { Skel } from '@/components/Waiting';
import trainStyles from './TrainMap.module.css';
import { clearSpot } from '@/lib/trainMap';
import { RichTip } from '@/components/TrainBits';

/*
 * Markers are plain DOM, built outside React, but their icons should be the
 * same ones the rest of the app uses — not a second copy of the path data that
 * can drift from the first.
 *
 * So React renders one hidden copy of each category glyph and the marker
 * builder clones the node it needs. No react-dom/server in the bundle, no root
 * per marker to mount and tear down, and changing an icon in lib/icons changes
 * it here too.
 */
const MARKER_CATS = [
  'sightseeing', 'food', 'transport', 'lodging', 'activity', 'shopping', 'other',
];

// Must carry the NEXT_PUBLIC_ prefix: Next only exposes prefixed variables to
// the browser, and a map cannot be drawn without one there.
const KEY = process.env.NEXT_PUBLIC_MAPS_JAVASCRIPT_API_KEY || '';

// Advanced markers refuse to render without a Map ID. Google's demo id works
// out of the box; set NEXT_PUBLIC_MAPS_MAP_ID for a styled one.
const MAP_ID = process.env.NEXT_PUBLIC_MAPS_MAP_ID || 'DEMO_MAP_ID';
const PhotorealisticMap = dynamic(() => retryImport(() => import('./PhotorealisticMap')), { ssr: false });

export async function load3D() {
  await loadMaps();
  const [maps3d, marker] = await Promise.all([
    window.google.maps.importLibrary('maps3d'),
    window.google.maps.importLibrary('marker'),
  ]);
  return { ...maps3d, PinElement: marker.PinElement };
}

export function googleMapsAvailable() {
  return !!KEY && !KEY.startsWith('REPLACE_WITH');
}

/* Marker colour per category, read from the stylesheet so the map follows the
   theme rather than keeping its own copy of the palette. */
const CAT_VAR = CATEGORY_TINTS;

/**
 * Light or dark, to match the page.
 *
 * A full-bleed map in the app's dark theme cannot be a sheet of white paper.
 * Google fixes colorScheme at construction, so this is also what the caller
 * keys the map on: changing theme rebuilds it, which is the price of the
 * option not being settable afterwards.
 */
export function readScheme() {
  if (typeof document === 'undefined') return 'LIGHT';
  const set = document.documentElement.getAttribute('data-theme');
  if (set) return set === 'dark' ? 'DARK' : 'LIGHT';
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'DARK' : 'LIGHT';
}

/** The current scheme, and a re-render whenever it changes. */
export function useMapScheme() {
  const [scheme, setScheme] = useState('LIGHT');
  useEffect(() => {
    const read = () => setScheme(readScheme());
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', read);
    return () => { mo.disconnect(); mq.removeEventListener('change', read); };
  }, []);
  return scheme;
}

/**
 * A colour per day of the trip, walking the hue circle in order.
 *
 * Colour on a map should answer a question you cannot answer another way. The
 * order of the stops is already written on them as a number, and a number is
 * exact where a hue is a guess — but which day a pin belongs to has nowhere
 * else to live, and on a trip that crosses cities it is the first thing you
 * want to see. So the ramp runs across the trip: consecutive days are
 * neighbouring hues, and you read progress rather than identity.
 *
 * Stops short of a full circle so the last day cannot come back round and
 * impersonate the first.
 */
export function dayColor(index, total) {
  const n = Math.max(1, total || 1);
  const i = index < 0 ? 0 : index;
  return `hsl(${Math.round(((i % n) / n) * 306)} 70% 52%)`;
}

export function catColor(id) {
  if (typeof document === 'undefined') return '#2a78d6';
  const v = getComputedStyle(document.documentElement)
    .getPropertyValue(`--cat-${CAT_VAR[id] || 7}`).trim();
  return v || '#2a78d6';
}

export const loadMaps = createMapsLoader(KEY);

/**
 * The trip drawn on Google Maps: numbered, category-coloured stops in time
 * order, a dashed route per day, a separate layer for nearby results, and a
 * click anywhere to drop a new stop.
 */
/*
 * Where a map was last looking, kept in this browser so a reload opens there
 * rather than framing the whole trip again. `tag` is what the view was of (the
 * trip map's day): a view of another day is not where this one left off.
 */
function readView(remember) {
  if (!remember || remember.fresh || typeof window === 'undefined') return null;
  try {
    const v = JSON.parse(window.localStorage.getItem(remember.key) || 'null');
    if (!v || v.tag !== remember.tag || !v.center) return null;
    const { lat, lng } = v.center;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    if (!Number.isFinite(v.zoom)) return null;
    return {
      center: { lat, lng }, zoom: v.zoom, heading: Number.isFinite(v.heading) ? v.heading : 0,
      ...(Number.isFinite(v.range) ? { range: v.range } : {}),
      ...(Number.isFinite(v.tilt) ? { tilt: v.tilt } : {}),
    };
  } catch (e) {
    return null;
  }
}

function writeView(remember, camera) {
  if (!remember || !camera || !camera.center) return;
  try {
    window.localStorage.setItem(remember.key, JSON.stringify({ ...camera, tag: remember.tag }));
  } catch (e) { /* private window or full storage: it just won't be remembered */ }
}

export default function GoogleMap({
  showAppearance = true, allow3D = false, allowRoutes = false,
  // { key, tag }: remember where this map was looking (see readView). Off unless asked.
  rememberView = null,
  ...props
}) {
  const appScheme = useMapScheme();
  const [preferences, updatePreferences, preferencesReady] = useMapPreferences();
  // Read once, before either renderer mounts: both start from camera.current.
  const [seed] = useState(() => readView(rememberView));
  const camera = useRef(seed);
  const remember = useRef(rememberView);
  remember.current = rememberView;
  // Both renderers note the camera just before they report a settled view.
  const onViewport = (v) => {
    props.onViewport?.(v);
    writeView(remember.current, camera.current);
  };
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const scheme = mapColorScheme(preferences.theme, appScheme);
  // Navigation and pin editing retain their street-level gestures. The saved
  // explorer preference must not silently change those specialised maps.
  const type = preferences.type === '3d' && !allow3D ? 'roadmap' : preferences.type;
  function change(patch) { setNotice(''); updatePreferences(patch); }
  function fallback(message) {
    setNotice(message);
    updatePreferences({ type: 'roadmap' });
  }
  function failed(message) {
    setLoadError(message);
    props.onError?.(message);
  }
  function retry() {
    setLoadError('');
    props.onError?.('');
    setAttempt((value) => value + 1);
  }
  function loaded() {
    setLoadError('');
    if (loadError) props.onError?.('');
  }
  // Resolve the saved choice before mounting either billable renderer.
  if (!preferencesReady) {
    return (
      <Waiting className="map-el" style={{ position: 'relative' }} label="Drawing the map">
        <Skel className="skel-fill" />
      </Waiting>
    );
  }
  return (
    <>
      {type === '3d' ? <PhotorealisticMap {...props} onViewport={onViewport} camera={camera} loadLibrary={load3D}
        onFallback={fallback} />
        : <GoogleMapCanvas {...props} onViewport={onViewport} key={`${scheme}:${attempt}`} scheme={scheme}
          mapType={type} camera={camera} onError={failed} onReady={loaded} />}
      {type !== '3d' && loadError ? <div className={loadStyles.status}>
        <div className={loadStyles.card} role="alert">
          <p>The map couldn’t load. Check your connection and try again.</p>
          <button type="button" className="btn small" onClick={retry}>Retry map</button>
        </div>
      </div> : null}
      {showAppearance ? <MapAppearance preferences={{ ...preferences, type }} allow3D={allow3D} allowRoutes={allowRoutes}
        onChange={change} /> : null}
      {notice ? <div className={map3dStyles.notice} role="status">
        <span>{notice}</span><button type="button" className="btn small" onClick={() => setNotice('')}>Dismiss</button>
      </div> : null}
    </>
  );
}

function GoogleMapCanvas({
  scheme, mapType, camera,
  stops, places, focused, focusedPlace,
  // Two different questions, so two different answers: a stop is coloured by
  // the day it belongs to, a suggestion by what kind of place it is.
  stopColour, placeColour = catColor,
  // A route to draw over everything else: the way from one place to another,
  // as opposed to the dashed line that merely joins a day's stops in order.
  path,
  // Whether `path` is drawn, or only framed: off where the same route is
  // drawn another way, a train line by line in routeLines.
  pathDrawn = true,
  // How a drawn route looks: 'walk' a line of dots, as Google Maps draws a
  // walk; anything else a solid line, outlined so it holds on any map.
  pathStyle = null,
  // What a drawn route is framed with besides its own line: [{ lat, lng }].
  // Without it, every stop on the map, which suits a map of a few.
  pathFrame = null,
  // Where to aim when there are no stops to aim at: a map showing the whole
  // world says less about a place than a map showing the street it is on,
  // even with nothing drawn on top.
  look,
  // Where the reader is standing. A route with only one end on it is half a
  // route — you cannot tell which way along the line you are meant to go.
  here,
  // Whether a route is framed with `here` in view. Off where the dot is only
  // the reader, not one end of the route (the trip map, between two stops).
  frameHere = true,
  /*
   * Follow mode: the map stays under you rather than you looking for yourself
   * on it, and turns to face the way you are facing. Both are the caller's to
   * switch on, because the caller is the one that can ask the phone.
   *
   * `onFollowBreak` fires the moment the map is dragged. Following is a thing
   * the map is doing *for* you, and a hand on the map is the plainest possible
   * statement that you would rather do it yourself.
   */
  follow = false,
  heading = null,
  onFollowBreak,
  // Told once, when the map knows: whether it is the kind of map that can turn
  // at all. Only a vector Map ID can, and the caller should not offer to point
  // the map at north-east if the answer is always going to be north.
  onRotatable,
  onFocus, onPlaceFocus, onPlaceAdd, onDropPin, onViewport, onError, onReady,
  // What a stop should say when its marker is clicked, and what to do about
  // it. The words belong to the page — it knows the trip's currency and how it
  // writes a date — so the map asks rather than deciding.
  describeStop, onStopOpen, onPhoto,
  /*
   * The real way between stops, when the map's Routes setting asks for it:
   * [{ from, to, colour, path, estimate, tip, open }], one per hop; a train
   * carries its tooltip (`tip`) and its hop (`open`). Without it each day's
   * stops are joined by one dashed straight line, as they always were.
   */
  routeLines = null,
  // A faint train option clicked on the map: show that one instead (its id).
  onTrainShow,
  // A hop's train clicked on the map: open its train options (the hop's key).
  onTrainOpen,
  // A leg of the train shown clicked on the map: (optionId, legIndex) to light
  // it, (null) to let the lit one go, as tapping its step in the list does.
  onTrainFocus,
  /*
   * How far the controls laid over the map reach in from each edge, asked at
   * the moment of a fit: () => ({ top, right, bottom, left }) in pixels. The
   * stops are framed in the part that can be seen rather than under a panel.
   */
  covered,
  /*
   * A promise that those controls have stopped moving, while they are still
   * on their way (a sheet sliding up), or null: () => Promise | null. The map
   * is aimed again once they are there.
   */
  coverMoving,
  /*
   * Cooperative by default: a map that swallows the wheel is a trap on a page
   * you are trying to scroll. A map that owns its whole column has no such
   * problem and should just respond, so the caller decides.
   */
  gestures = 'cooperative',
  /*
   * Frame the places as well as the stops. Off on the trip map, where places
   * are suggestions around the plan and the plan is what you came to see; on
   * for a map in an answer (the Ask page), where the places are the answer.
   * Set when the map is made: a place arriving later does not move the view.
   */
  fitPlaces = false,
  /*
   * Which stops the view is framed on: (stop) => boolean. Every stop is still
   * drawn; only the aim leaves the others out. The trip map leaves out the
   * journeys there and back, whose pins sit at home — a flight from Changi
   * framed a week in Tokyo as half of Asia. When nothing passes, all frame.
   */
  frameStop = null,
  /*
   * Points framed with the stops though no pin stands there: [{ lat, lng }].
   * A journey alone on the map is framed from where it departs to where it
   * arrives, not on its departure pin with the ride running off the edge.
   */
  frameWith = null,
  /*
   * A number that, each time it changes, has the stops drawn with it shown
   * where the map is already looking rather than framed: a card closing
   * brings back what it hid without throwing the view away.
   */
  keepView = 0,
  /*
   * For a map with a place panel beside it (components/MapExplorer), all off
   * unless asked for, so every other map behaves as it did:
   *   cards         false: a marker click only selects (onFocus/onPlaceFocus);
   *                 the panel says what the callout would have. 'stops':
   *                 stops keep their callout, places only select
   *   onPoiClick    Google's own points of interest become clickable:
   *                 ({ placeId, lat, lng }) instead of Google's callout
   *   streetView    { lat, lng }: Street View looking at that point, in the map
   *   onStreetView  'open' | 'none' (no imagery there) | 'closed'
   *   fitTo         { key, points }: framed once per key (results to look at)
   *   showPoint     { key, lat, lng }: brought into what can be seen once per
   *                 key, no closer than the map already is (a pin dropped on
   *                 a phone, which the sheet its card opens in would cover)
   *   placeActionLabel, stopActionLabel   the callouts' button, when it is not
   *                 "Add to trip" or "Open activity"
   */
  cards = true,
  /*
   * For a map with its results listed beside it (the trip Map tab):
   *   hoverPlace  the place whose card is under the pointer, lifted on the map
   *   hoverStop   the same for a stop: its row in the list under the pointer
   *   placeNames  names written beside the first few places, apart enough to
   *               be read, so results can be told apart without pointing at each
   */
  hoverPlace = null,
  hoverStop = null,
  placeNames = false,
  onPoiClick,
  streetView = null,
  onStreetView,
  fitTo = null,
  showPoint = null,
  placeActionLabel,
  stopActionLabel,
  /*
   * A ref the page's own buttons over the map work it through (the trip
   * map's zoom, arrow keys, compass and "Show the day's stops"): filled with
   * { zoomBy, panBy, fitStops, resetNorth } once the map is built, and
   * emptied when it goes.
   */
  control = null,
  /*
   * How a pin is dropped (onDropPin). 'dblclick', the default: a double click
   * drops it, and so cannot zoom (the activity editor's map, whose one job is
   * placing a pin). 'hold': as Google Maps does it — a double click zooms, a
   * right click opens a menu at the point with Drop a pin here in it, and a
   * finger held still on a phone drops the pin (the trip map).
   */
  pinGesture = 'dblclick',
}) {
  const elRef = useRef(null);
  const mapRef = useRef(null);
  const libs = useRef(null);
  // Counts each time the map is aimed or taken by hand (onceSettled).
  const aimTurn = useRef(0);
  const stopMarks = useRef([]);
  // The stops as the map gathers them: one unit per pin, or per fan of pins sharing a spot.
  const stopUnits = useRef([]);
  const clusterMarks = useRef([]);
  const grouping = useRef('');
  const placeMarks = useRef([]);
  const lines = useRef([]);
  // A hop's train options: the marks along the shown one, and the tooltip under the pointer.
  const trainMarks = useRef([]);
  const [trainTip, setTrainTip] = useState(null); // { x, y, tip }
  // The train's leg last lit from its list ('option:leg'), to frame it once when it changes.
  const litLeg = useRef(null);
  const route = useRef([]);
  const mine = useRef(null);
  const info = useRef(null);
  // Which marker the open callout belongs to, so a click can tell "dismiss
  // this" from "do something new".
  const shownFor = useRef(null);
  const glyphs = useRef(null);
  /*
   * The fit we still owe the map.
   *
   * fitBounds is a no-op while the map has not measured its container, and the
   * map is built inside a promise — so on a container whose height comes from
   * the layout rather than a fixed value, the first fit can land too early and
   * leave the whole world on screen with every marker stacked in one pixel.
   * Holding the intent and applying it once the element has a size fixes that
   * without guessing at a delay.
   */
  const owedFit = useRef(null);
  // Lends the map's projection, to turn a point on the screen into a place (pinGesture 'hold').
  const projector = useRef(null);
  // The menu a right click opens (pinGesture 'hold'): { x, y, w, h, lat, lng, copied }.
  const [menu, setMenu] = useState(null);
  const menuRef = useRef(null);
  // Said once: whether this map is one that can turn.
  const told = useRef(false);
  // Whether the map has ever been aimed. The first fit is ours to make; after
  // that the view belongs to whoever is looking at it.
  const fitted = useRef(false);
  // Which stops were drawn last, to tell a different stop to look at from the same one moved.
  const drawnIds = useRef('');
  // The last keepView already honoured.
  const keptView = useRef(keepView);
  const initialCamera = useRef(camera.current);
  const restoreCamera = useRef(camera.current);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Latest props, so drawing never closes over a stale render.
  const latest = useRef(null);
  latest.current = {
    stops, places, focused, focusedPlace, stopColour, placeColour, path, pathDrawn, pathStyle, pathFrame, here, frameHere,
    look, follow, onFollowBreak, onRotatable,
    onFocus, onPlaceFocus, onPlaceAdd, onViewport, onDropPin,
    describeStop, onStopOpen, onPhoto, routeLines, covered, coverMoving, onTrainShow, onTrainOpen, onTrainFocus, fitPlaces, frameStop, frameWith, keepView,
    cards, placeNames, onPoiClick, onStreetView, placeActionLabel, stopActionLabel, hoverStop, pinGesture,
  };

  useEffect(() => {
    let dead = false;
    loadMaps().then((L) => {
      if (dead || !elRef.current || mapRef.current) return;
      libs.current = L;
      // Built where it was last looking, if anywhere: a zoom set later is rounded to a whole one.
      const was = initialCamera.current;
      mapRef.current = new L.Map(elRef.current, {
        center: was ? was.center : { lat: 35.68, lng: 139.76 },
        zoom: was ? was.zoom : 4,
        isFractionalZoomEnabled: true,
        mapId: MAP_ID,
        colorScheme: scheme,
        mapTypeId: mapType,
        // Where a double click drops a pin it cannot also zoom: one gesture,
        // two answers, and you get whichever the map felt like. Where pins
        // are dropped as Google does it (pinGesture 'hold'), it zooms.
        disableDoubleClickZoom: latest.current.pinGesture !== 'hold' && !!latest.current.onDropPin,
        // No furniture at all. Scroll, pinch and double-tap are how anyone
        // actually zooms a map, and a pair of grey buttons in the corner of a
        // full-bleed map is a widget sitting on a photograph.
        disableDefaultUI: true,
        zoomControl: false,
        // Google's own shops and sights, only where something answers a click on them.
        clickableIcons: !!latest.current.onPoiClick,
        gestureHandling: gestures,
      });
      /*
       * A single click puts the open callout away, and otherwise does nothing.
       * Looking at a map is mostly clicking on it — to dismiss something, to
       * take the focus off a field, or by simply missing a marker — and every
       * one of those used to leave a new point behind.
       */
      mapRef.current.addListener('click', (e) => {
        // One of Google's places: ours to describe, not Google's callout.
        const poi = latest.current.onPoiClick;
        if (e && e.placeId && poi) {
          e.stop();
          if (shownFor.current) closeInfo();
          poi({ placeId: e.placeId, lat: e.latLng ? e.latLng.lat() : null, lng: e.latLng ? e.latLng.lng() : null });
          return;
        }
        if (shownFor.current) closeInfo();
      });
      /*
       * Dropping a pin is a decision, so it takes the gesture nobody makes by
       * accident. Through latest, not the closure: this listener is attached
       * once, so a handler captured here would be the first render's for the
       * map's whole life.
       */
      mapRef.current.addListener('dblclick', (e) => {
        const drop = latest.current.onDropPin;
        if (latest.current.pinGesture === 'hold') return;
        if (e.latLng && drop) drop(e.latLng.lat(), e.latLng.lng());
      });
      /*
       * A point on the screen as a place on the map, for a right click or a
       * finger held down (pinGesture 'hold'), which Google's own events do
       * not report on every device. An overlay that draws nothing is how the
       * API lends its projection.
       */
      if (latest.current.pinGesture === 'hold' && window.google?.maps?.OverlayView) {
        const probe = new window.google.maps.OverlayView();
        probe.onAdd = () => {};
        probe.draw = () => {};
        probe.onRemove = () => {};
        probe.setMap(mapRef.current);
        projector.current = probe;
      }
      /*
       * A drag is a hand on the map, which outranks anything the map was doing
       * on your behalf. Only a drag: zooming is still a question about where
       * you are, so it leaves following alone.
       */
      mapRef.current.addListener('dragstart', () => {
        aimTurn.current += 1; // and anything still to be looked at again (onceSettled)
        const brk = latest.current.onFollowBreak;
        if (latest.current.follow && brk) brk();
      });
      /*
       * "Nearby" means near what you are looking at, so the map has to say
       * where that is. `idle` fires once panning and zooming have settled
       * rather than on every frame of the gesture.
       */
      mapRef.current.addListener('idle', () => {
        applyFit();
        regroup();
        soon(untangle);
        const current = mapRef.current;
        const center = current.getCenter();
        // Not while a fit is still owed: that is the map's placeholder view, not one anyone chose.
        if (center && !owedFit.current) camera.current = {
          center: { lat: center.lat(), lng: center.lng() },
          zoom: current.getZoom(), heading: current.getHeading() || 0,
        };
        const report = latest.current.onViewport;
        if (!report) return;
        const map = mapRef.current;
        const c = map.getCenter();
        const b = map.getBounds();
        // Centre to corner: the radius that covers what is on screen.
        const corner = b && b.getNorthEast();
        const km = corner ? haversine(c.lat(), c.lng(), corner.lat(), corner.lng()) : 1;
        report({
          lat: c.lat(),
          lng: c.lng(),
          radius: Math.round(Math.min(50000, Math.max(300, km * 1000))),
          bounds: b ? b.toJSON() : null,
          spanKm: km,
        });
      });
      /*
       * Can this map turn? Only a vector one can — a raster map takes a
       * heading, reports it back for a moment, and then draws north-up anyway.
       *
       * Asked on the first idle rather than at construction: until the map has
       * drawn something it answers UNINITIALIZED, and answering the question
       * from the option you just set is how you get a confident wrong answer.
       */
      mapRef.current.addListener('idle', () => {
        const say = latest.current.onRotatable;
        if (!say || told.current) return;
        const map = mapRef.current;
        const R = window.google.maps.RenderingType;
        if (!R || typeof map.getRenderingType !== 'function') { told.current = true; say(false); return; }
        const kind = map.getRenderingType();
        if (kind === R.UNINITIALIZED) return; // ask again next time
        told.current = true;
        say(kind === R.VECTOR && typeof map.setHeading === 'function');
      });
      setReady(true);
      onReady?.();
    }).catch((e) => {
      if (dead) return;
      setFailed(true);
      if (onError) onError(e.message);
    });
    return () => {
      dead = true;
      if (info.current) info.current.close();
      stopMarks.current.forEach((mark) => { mark.map = null; });
      clusterMarks.current.forEach((mark) => { mark.map = null; });
      placeMarks.current.forEach((mark) => { mark.map = null; });
      lines.current.forEach((line) => line.setMap(null));
      route.current.forEach((line) => line.setMap(null));
      if (mine.current) mine.current.map = null;
      if (mapRef.current) window.google.maps.event.clearInstanceListeners(mapRef.current);
      mapRef.current = null;
      // Torn down and built again (a hot reload): not ready until the new map is,
      // so everything is drawn on it once it is. The effects check the map too,
      // as they can run once more before this render lands.
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ready && mapRef.current) {
      told.current = false;
      mapRef.current.setMapTypeId(mapType);
    }
  }, [ready, mapType]);

  useEffect(() => {
    if (ready && mapRef.current) drawStops();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, stops, look]);

  useEffect(() => {
    if (ready && mapRef.current) drawLines();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routeLines]);

  /*
   * Selection is a change of state, not a redraw.
   *
   * Rebuilding every marker to move a ring also destroys the one the open
   * callout is anchored to — and since clicking a marker is what changes the
   * selection, the card closed in the same frame it opened. Suggestions were
   * given this treatment when the same thing happened to them; stops were left
   * redrawing on every click.
   */
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    stopMarks.current.forEach((m) => {
      if (m.__pin) m.__pin.set({ active: m.__id === focused });
      m.zIndex = m.__id === focused ? 500 : null;
    });
    regroup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focused, stops]);

  useEffect(() => {
    if (ready && mapRef.current) drawPlaces();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, places]);

  useEffect(() => {
    if (ready && mapRef.current) drawPath();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, path, pathDrawn, pathStyle]);

  useEffect(() => {
    if (ready && mapRef.current) drawHere();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, here]);

  /*
   * Highlighting is a class change, not a redraw. Rebuilding the markers to
   * move a ring would also destroy whichever one the open info window is
   * anchored to, closing it the instant it appeared.
   */
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    placeMarks.current.forEach((m) => {
      if (m.__el) m.__el.classList.toggle('is-on', m.__id === focusedPlace);
    });
  }, [ready, focusedPlace, places]);

  // A place pointed at from a list beside the map (its card hovered): lifted, not panned to.
  // Only the marks it touches: a map that never points at one is left as it was.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    placeMarks.current.forEach((m) => {
      const on = m.__id === hoverPlace;
      if (!on && !(m.__el && m.__el.classList.contains('is-hover'))) return;
      if (m.__el) m.__el.classList.toggle('is-hover', on);
      m.zIndex = on ? 900 : null;
    });
  }, [ready, hoverPlace, places]);

  // A stop's row pointed at: its pin lifts as it does under the pointer, over its neighbours.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    stopMarks.current.forEach((m) => {
      const on = m.__id === hoverStop;
      if (!on && !m.__hover) return;
      m.__hover = on;
      if (m.__pin) m.__pin.set({ hover: on });
      m.zIndex = on ? 1000 : latest.current.focused === m.__id ? 500 : null;
    });
    // Gathered into a cluster at this zoom: the cluster stands in for it.
    clusterMarks.current.forEach((c) => {
      const on = !!hoverStop && c.__ids.includes(hoverStop);
      c.__face.set({ hover: on });
      c.zIndex = on ? 1000 : 400;
    });
  }, [ready, hoverStop, stops]);

  // Picking a suggestion from the list beside the map is the way through a
  // cluster of them: twenty restaurants on one street are indistinguishable as
  // pins, but the list can say which one you meant.
  useEffect(() => {
    if (!ready || !mapRef.current || !focusedPlace) return;
    const at = (places || []).find((p) => p.id === focusedPlace);
    if (!at) return;
    panInView(at, 15);
    const mark = placeMarks.current.find((m) => m.__id === at.id);
    if (mark && latest.current.cards === true) openPlaceInfo(at, mark);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focusedPlace]);

  /*
   * The buttons laid over the map by the page. Zoom steps exactly one level
   * from wherever the map is, as Google's own buttons do: a scroll can leave
   * it between levels, and rounding from there made one press twice another.
   * Fitting frames the stops as their first drawing did (the same stops, the
   * same points with them, no closer than the streets round them), so getting
   * lost on the map is one press from the plan again.
   */
  useEffect(() => {
    if (!ready || !control) return undefined;
    const api = {
      zoomBy(step) {
        const map = mapRef.current;
        const zoom = map && map.getZoom();
        if (zoom == null) return;
        map.setZoom(Math.max(2, Math.min(21, zoom + step)));
      },
      // So many pixels of the screen, as a drag or an arrow key on Google's map moves it.
      panBy(dx, dy) {
        const map = mapRef.current;
        if (map) map.panBy(dx, dy);
      },
      // North up. This map never turns (raster, see HANDOVER), so there is nothing to undo.
      resetNorth() {
        const map = mapRef.current;
        if (map && map.getHeading && map.getHeading()) map.setHeading(0);
      },
      fitStops() {
        const L = libs.current;
        const map = mapRef.current;
        if (!L || !map) return false;
        const points = [
          ...framedStops(latest.current.stops || [], latest.current.frameStop),
          ...(latest.current.frameWith || []),
        ].filter((p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
        if (!points.length) return false;
        const bounds = new L.LatLngBounds();
        points.forEach((p) => bounds.extend({ lat: Number(p.lat), lng: Number(p.lng) }));
        owedFit.current = null;
        frame(bounds, 16);
        fitted.current = true;
        return true;
      },
    };
    control.current = api;
    return () => { if (control.current === api) control.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, control]);

  /*
   * Dropping a pin the way Google Maps does (pinGesture 'hold'). A right
   * click opens a small menu at the point: its coordinates to copy, Drop a
   * pin here, Zoom in here and Centre the map here. On a phone, a finger held
   * still for half a second drops the pin straight away, with a tick of
   * vibration where the phone has one. A finger that moves is a drag, and a
   * second finger is a pinch: neither is a hold.
   */
  useEffect(() => {
    if (!ready || pinGesture !== 'hold') return undefined;
    const el = elRef.current;
    const map = mapRef.current;
    if (!el || !map) return undefined;
    const HOLD_MS = 500;
    const SLOP = 10;
    let timer = 0;
    let start = null;
    let fingers = 0;
    let held = 0; // when a hold last dropped a pin
    let lastType = 'mouse';
    const pointAt = (clientX, clientY) => {
      const box = el.getBoundingClientRect();
      const g = window.google && window.google.maps;
      const projection = projector.current && projector.current.getProjection();
      const x = clientX - box.left;
      const y = clientY - box.top;
      const at = projection && g ? projection.fromContainerPixelToLatLng(new g.Point(x, y)) : null;
      if (!at) return null;
      /*
       * The edges the menu turns in from are those of the map that can be
       * seen: the panel down the right covers the map, and a menu running
       * under it, or over it, would be cut off from the spot it is about.
       */
      const cover = (latest.current.covered && latest.current.covered()) || {};
      const w = box.width - Math.max(0, Number(cover.right) || 0);
      const h = box.height - Math.max(0, Number(cover.bottom) || 0);
      return { x, y, w: x < w ? w : box.width, h: y < h ? h : box.height, lat: at.lat(), lng: at.lng() };
    };
    const stop = () => { clearTimeout(timer); start = null; };
    const down = (e) => {
      lastType = e.pointerType;
      if (e.pointerType !== 'touch') return;
      fingers += 1;
      stop();
      if (fingers > 1) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      timer = setTimeout(() => {
        const p = start && pointAt(start.x, start.y);
        start = null;
        const drop = latest.current.onDropPin;
        if (!p || !drop) return;
        held = Date.now();
        setMenu(null);
        try { navigator.vibrate?.(12); } catch { /* No vibration here; the pin says it. */ }
        drop(p.lat, p.lng);
      }, HOLD_MS);
    };
    const move = (e) => {
      if (!start || e.pointerId !== start.id) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLOP) stop();
    };
    const up = (e) => {
      if (e.pointerType !== 'touch') return;
      fingers = Math.max(0, fingers - 1);
      if (!start || e.pointerId === start.id) stop();
    };
    const context = (e) => {
      // The browser's own menu has nothing to offer on a map.
      e.preventDefault();
      // A phone says contextmenu for a long press too: the hold has answered it.
      if (lastType === 'touch' || Date.now() - held < 1000) return;
      const p = pointAt(e.clientX, e.clientY);
      if (p && latest.current.onDropPin) setMenu(p);
    };
    el.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    el.addEventListener('contextmenu', context, true);
    // A map that moves has left the point the menu was about.
    const moved = [
      map.addListener('dragstart', () => { stop(); setMenu(null); }),
      map.addListener('zoom_changed', () => setMenu(null)),
    ];
    return () => {
      stop();
      el.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      el.removeEventListener('contextmenu', context, true);
      moved.forEach((l) => l.remove());
    };
  }, [ready, pinGesture]);

  // The menu goes at a press anywhere else, Escape, or the window losing focus; arrows walk it.
  useEffect(() => {
    if (!menu) return undefined;
    const box = menuRef.current;
    if (box && !box.contains(document.activeElement)) box.focus({ preventScroll: true });
    const away = (e) => { if (!menuRef.current || !menuRef.current.contains(e.target)) setMenu(null); };
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setMenu(null); return; }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...(menuRef.current ? menuRef.current.querySelectorAll('button') : [])];
      if (!items.length) return;
      e.preventDefault();
      e.stopPropagation();
      const at = items.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at <= 0 ? items.length : at) - 1;
      items[next].focus();
    };
    const blur = () => setMenu(null);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', blur);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', blur);
    };
  }, [menu]);

  function menuAct(what) {
    const map = mapRef.current;
    const at = menu;
    if (!map || !at) return;
    const point = { lat: at.lat, lng: at.lng };
    if (what === 'copy') {
      const text = `${at.lat.toFixed(6)}, ${at.lng.toFixed(6)}`;
      Promise.resolve(navigator.clipboard && navigator.clipboard.writeText(text)).catch(() => {});
      setMenu({ ...at, copied: true });
      setTimeout(() => setMenu((m) => (m && m.copied && m.lat === at.lat && m.lng === at.lng ? null : m)), 900);
      return;
    }
    setMenu(null);
    if (what === 'drop') latest.current.onDropPin?.(at.lat, at.lng);
    else if (what === 'centre') map.panTo(point);
    else if (what === 'zoom') {
      map.panTo(point);
      map.setZoom(Math.min(21, (map.getZoom() ?? 14) + 1));
    }
  }

  /*
   * Results to look at, framed once each: a search, or what is nearby. The
   * key says when it is a new set, so a re-render does not pull the view back.
   */
  useEffect(() => {
    if (!ready || !mapRef.current || !fitTo || !(fitTo.points || []).length) return;
    const bounds = new libs.current.LatLngBounds();
    fitTo.points.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    owedFit.current = { bounds, most: 16 };
    applyFit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, fitTo && fitTo.key]);

  /*
   * Street View, in the map's own frame, from the nearest panorama outdoors
   * and turned to face the place. Google's close button on it hands the map
   * back, and says so.
   */
  useEffect(() => {
    if (!ready || !mapRef.current) return undefined;
    const map = mapRef.current;
    const pano = map.getStreetView();
    if (!streetView) {
      if (pano.getVisible()) pano.setVisible(false);
      return undefined;
    }
    let alive = true;
    const shut = pano.addListener('visible_changed', () => {
      if (!pano.getVisible()) latest.current.onStreetView?.('closed');
    });
    /*
     * Google's own imagery, nearest first: anyone's "outdoor" panorama lets a
     * business's 360° photo of its dining room win — next door's, at a
     * ramen shop in Harajuku — where Google's is the street outside. (A
     * museum's nearest can still be Google's walk through its galleries.)
     * Anyone's outdoor panorama only where Google has none.
     */
    window.google.maps.importLibrary('streetView').then(({ StreetViewService, StreetViewSource, StreetViewPreference }) => {
      const svc = new StreetViewService();
      const ask = (source) => svc.getPanorama({
        location: streetView, radius: 100, preference: StreetViewPreference.NEAREST, sources: [source],
      });
      return ask(StreetViewSource.GOOGLE).catch(() => ask(StreetViewSource.OUTDOOR));
    }).then(({ data }) => {
      if (!alive) return;
      const at = data.location.latLng;
      pano.setOptions({
        addressControl: false, fullscreenControl: false, motionTrackingControl: false,
        enableCloseButton: true, zoomControl: false, panControl: false,
      });
      // By its id: given a position, the panorama searches again on its own
      // and lands back on the dining room.
      pano.setPano(data.location.pano);
      pano.setPov({ heading: bearing({ lat: at.lat(), lng: at.lng() }, streetView), pitch: 4 });
      pano.setVisible(true);
      latest.current.onStreetView?.('open');
    }).catch(() => {
      if (alive) latest.current.onStreetView?.('none');
    });
    return () => { alive = false; shut.remove(); };
  }, [ready, streetView]);

  // A point to keep in sight, at the zoom the map is at (see showPoint).
  useEffect(() => {
    if (!ready || !mapRef.current || !showPoint) return;
    panInView(showPoint, mapRef.current.getZoom() ?? 14);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, showPoint && showPoint.key]);

  // Pan to a stop chosen from the list beside the map. One framed with its ride is framed already.
  useEffect(() => {
    if (!ready || !mapRef.current || !focused || (latest.current.frameWith || []).length) return;
    const at = stops.find((s) => s.id === focused);
    if (!at) return;
    panInView(at, 14);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, focused]);

  /*
   * Go to a point, at least `least` close, with it in the middle of what the
   * controls over the map leave to be seen (`covered`) rather than of the whole
   * map: a panel and a card beside it down the right would otherwise have it
   * under the card.
   */
  function panInView(at, least) {
    const map = mapRef.current;
    const el = elRef.current;
    const zoom = Math.max(map.getZoom() ?? least, least);
    const cover = latest.current.covered ? latest.current.covered() : null;
    const pad = el && cover ? centrePadding(el.clientWidth, el.clientHeight, cover) : null;
    const point = { lat: Number(at.lat), lng: Number(at.lng) };
    map.panTo(pad ? centreBeside(point, zoom, pad) : point);
    if (map.getZoom() < least) map.setZoom(least);
    onceSettled(() => panInView(at, least));
  }

  /*
   * Aim again, the same way, once what is over the map has stopped moving —
   * unless a hand has taken the map in the meantime, or it has been aimed
   * somewhere else. On a phone the sheet slides up as a card opens in it, and
   * `covered` measured it a moment in, when it was still not much more than
   * its handle: the place just opened was put where the sheet then came to
   * rest over it.
   */
  function onceSettled(again) {
    const turn = ++aimTurn.current;
    const moving = latest.current.coverMoving ? latest.current.coverMoving() : null;
    if (!moving) return;
    moving.then(() => {
      if (aimTurn.current === turn && mapRef.current && elRef.current) again();
    });
  }

  /* Close enough to see which side of the street you are on. */
  const FOLLOW_ZOOM = 17;

  // Switching it on aims the map at you and moves in.
  useEffect(() => {
    if (!ready || !mapRef.current || !follow) return;
    const map = mapRef.current;
    const at = latest.current.here;
    if (!at) return;
    map.panTo(at);
    if (map.getZoom() < FOLLOW_ZOOM) map.setZoom(FOLLOW_ZOOM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, follow]);

  // ...and it stays aimed at you as you walk.
  useEffect(() => {
    if (!ready || !mapRef.current || !follow || !here) return;
    mapRef.current.panTo(here);
  }, [ready, follow, here]);

  /*
   * Turning the map to face the way you are facing, which is the whole point
   * of holding a map up in the street. Only while following, and back to north
   * the moment it stops — a map left at a stale angle is worse than one that
   * never turned.
   *
   * Raster maps ignore setHeading entirely, so this quietly does nothing
   * rather than needing to know which kind of map it was given.
   */
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    if (typeof map.setHeading !== 'function') return;
    map.setHeading(follow && heading != null ? heading : 0);
  }, [ready, follow, heading]);

  // Restore after the initial marker/route/focus effects too: changing only
  // appearance must not zoom back to a selected stop or the whole route.
  useEffect(() => {
    if (!ready || !mapRef.current || !restoreCamera.current) return;
    const saved = restoreCamera.current;
    restoreCamera.current = null;
    if (latest.current.follow) return;
    owedFit.current = null;
    initialCamera.current = null;
    mapRef.current.setCenter(saved.center);
    mapRef.current.setZoom(saved.zoom);
    mapRef.current.setHeading(saved.heading);
  }, [ready]);

  /** Apply an owed fit, but only once the map is big enough to have an opinion. */
  function applyFit() {
    const map = mapRef.current;
    const el = elRef.current;
    const want = owedFit.current;
    if (!map || !want || !el || !el.clientHeight || !el.clientWidth) return;
    owedFit.current = null;
    if (initialCamera.current && !latest.current.follow) {
      map.setCenter(initialCamera.current.center);
      map.setZoom(initialCamera.current.zoom);
      map.setHeading(initialCamera.current.heading);
      initialCamera.current = null;
      fitted.current = true;
      return;
    }
    if (want.center) {
      if (!fitted.current) {
        map.setCenter(want.center);
        map.setZoom(14);
      } else {
        // Already aimed once. Move only if the point has left the screen, and
        // never zoom back out — nudging a pin while zoomed in should not throw
        // the view away and start again.
        const b = map.getBounds();
        if (!b || !b.contains(want.center)) map.setCenter(want.center);
      }
      fitted.current = true;
    } else {
      frame(want.bounds, want.most);
      fitted.current = true;
    }
  }

  /*
   * Fit to `bounds` in the part of the map that can be seen, and no closer
   * than `most`.
   *
   * A vector map fits at any zoom, not just whole ones, so a fit puts the
   * outermost stops exactly at the margin — and the margin was measured from
   * the edges of the whole map, most of which the stops panel and the day
   * chips cover. Two stops at an airport, 900 m apart east to west, went in to
   * the aprons with one under the panel and the other at the edge.
   */
  function frame(bounds, most = Infinity) {
    const map = mapRef.current;
    const el = elRef.current;
    const cover = latest.current.covered ? latest.current.covered() : null;
    const pad = coverPadding(el.clientWidth, el.clientHeight, cover);
    map.fitBounds(bounds, pad || FIT_MARGIN);
    onceSettled(() => frame(bounds, most));
    const zoom = map.getZoom();
    if (zoom == null || zoom <= most) return;
    /*
     * Backed out, and the middle of the stops kept in the middle of what can
     * be seen — however little that is: one stop opened on a phone, with the
     * sheet up, goes in the strip above the sheet rather than behind it.
     */
    const middle = bounds.getCenter();
    const even = { top: FIT_MARGIN, right: FIT_MARGIN, bottom: FIT_MARGIN, left: FIT_MARGIN };
    const room = pad || (cover && centrePadding(el.clientWidth, el.clientHeight, cover)) || even;
    map.setCenter(centreBeside({ lat: middle.lat(), lng: middle.lng() }, most, room));
    map.setZoom(most);
  }

  /** A pulsing dot for the reader, distinct from anything in the plan. */
  function drawHere() {
    const L = libs.current;
    const map = mapRef.current;
    if (mine.current) { mine.current.map = null; mine.current = null; }
    const at = latest.current.here;
    if (!at) return;
    const el = document.createElement('div');
    el.className = 'gmk-here';
    el.setAttribute('aria-label', 'Where you are');
    mine.current = new L.AdvancedMarkerElement({
      map, position: { lat: at.lat, lng: at.lng }, content: el,
    });
  }

  /*
   * The route itself, fitted to on arrival. One route alone on the map, so it
   * is drawn in a blue nothing else on the map wears — not the green of the
   * transport pins — and outlined in white, which holds on the dark map and
   * the satellite alike: a walk as a line of dots, a drive as a solid line.
   */
  function drawPath() {
    const L = libs.current;
    const map = mapRef.current;
    route.current.forEach((line) => line.setMap(null));
    route.current = [];
    const pts = latest.current.path;
    if (!pts || pts.length < 2) return;

    if (latest.current.pathDrawn !== false) {
      const g = window.google && window.google.maps;
      if (latest.current.pathStyle === 'walk' && g) {
        route.current.push(new L.Polyline({
          path: pts, map, strokeOpacity: 0, strokeWeight: 8,
          icons: [{
            icon: {
              path: g.SymbolPath.CIRCLE, fillColor: ROUTE_BLUE, fillOpacity: 1,
              strokeColor: '#ffffff', strokeOpacity: 0.95, strokeWeight: 1.5, scale: 3.4,
            },
            offset: '0', repeat: '12px',
          }],
        }));
      } else {
        route.current.push(
          new L.Polyline({ path: pts, map, strokeColor: '#ffffff', strokeOpacity: 0.95, strokeWeight: 9, clickable: false }),
          new L.Polyline({ path: pts, map, strokeColor: ROUTE_BLUE, strokeOpacity: 1, strokeWeight: 5, clickable: false }),
        );
      }
    }

    // Same rule as the stops: a redrawn line is not a reason to pull the view
    // off someone who has asked the map to follow them.
    if (latest.current.follow) return;

    const bounds = new L.LatLngBounds();
    pts.forEach((p) => bounds.extend(p));
    // Both ends in view, even when the drawn line stops short of one of them.
    if (latest.current.here && latest.current.frameHere) bounds.extend(latest.current.here);
    (latest.current.pathFrame || latest.current.stops || []).forEach((a) => bounds.extend({ lat: a.lat, lng: a.lng }));
    owedFit.current = { bounds };
    fitted.current = false; // a new route is a new thing to look at
    applyFit();
  }

  function drawStops() {
    const L = libs.current;
    const map = mapRef.current;
    const {
      stops: list, focused: sel, stopColour: colour,
    } = latest.current;

    stopMarks.current.forEach((m) => { m.map = null; });
    stopMarks.current = [];
    clusterMarks.current.forEach((m) => { m.map = null; });
    clusterMarks.current = [];
    grouping.current = '';

    const bounds = new L.LatLngBounds();

    /*
     * Stops that share a spot, fanned out so that neither hides the other.
     *
     * A flight out and a flight back leave from the same terminal; a hotel is
     * the check-in, the check-out and the night in between. All of those
     * geocode to one point, and one pin was simply drawn on top of the others
     * — the map said there was one thing at Changi when there were two, and
     * the one underneath could not be clicked at all.
     *
     * The offset is in screen pixels rather than in degrees, so it holds at
     * every zoom without recomputing, and the marker stays anchored to its
     * real coordinate: what moves is only how it is drawn, with a short
     * leader back to the spot they all share.
     */
    const NEAR_M = 30;
    const spots = [];
    list.forEach((a) => {
      const at = spots.find((g) => haversine(g.lat, g.lng, a.lat, a.lng) * 1000 <= NEAR_M);
      if (at) at.items.push(a);
      else spots.push({ lat: a.lat, lng: a.lng, items: [a] });
    });

    const fanned = new Map();
    // Small enough that a city's worth of stops leaves the map to be seen.
    const PIN = 22;
    stopUnits.current = spots.map((g) => {
      const k = g.items.length;
      // Enough room for k pins around the circle without them touching again.
      const r = k < 2 ? 0 : Math.max(17, Math.round(5 * k));
      g.items.forEach((a, i) => {
        if (k < 2) return;
        const ang = (-90 + (360 / k) * i) * (Math.PI / 180);
        fanned.set(a.id, { dx: Math.cos(ang) * r, dy: Math.sin(ang) * r, r });
      });
      return { lat: g.lat, lng: g.lng, ids: g.items.map((a) => a.id), radius: PIN / 2 + r };
    });

    list.forEach((a, i) => {
      const fan = fanned.get(a.id);
      let mark = null;
      /*
       * The map's one pin (components/mapPin), numbered in its day's colour —
       * the same circle the globe and the journal draw. Its name is on the pin
       * itself, not the marker's `title`, which would draw the operating
       * system's tooltip. A pin under the pointer comes up over its neighbours.
       */
      const face = createPin({
        label: a.pinLabel ?? i + 1,
        colour: colour(a),
        size: PIN,
        name: a.title,
        // Google stands a marker above its point; a lone pin moves down onto it,
        // a fanned one's wrapper does the moving so the leader starts at its middle.
        lift: !fan,
        onHover: (on) => {
          if (mark) mark.zIndex = on ? 1000 : latest.current.focused === a.id ? 500 : null;
        },
      });
      if (sel === a.id) face.set({ active: true });

      /* The nudge goes on a wrapper, which carries the leader back to the spot. */
      let content = face.el;
      if (fan) {
        content = document.createElement('div');
        content.className = 'gmk-fan';
        content.style.setProperty('--dx', `${Math.round(fan.dx)}px`);
        content.style.setProperty('--dy', `${Math.round(fan.dy + PIN / 2)}px`);
        content.style.setProperty('--len', `${fan.r}px`);
        content.style.setProperty(
          '--ang',
          `${Math.round((Math.atan2(-fan.dy, -fan.dx) * 180) / Math.PI)}deg`,
        );
        content.appendChild(face.el);
      }

      mark = new L.AdvancedMarkerElement({
        map, position: { lat: a.lat, lng: a.lng }, content, zIndex: sel === a.id ? 500 : null,
      });
      mark.__id = a.id;
      mark.__pin = face;
      mark.__n = a.pinLabel ?? i + 1;
      mark.__colour = colour(a);
      mark.__at = { lat: a.lat, lng: a.lng };
      mark.addListener('click', () => {
        // Beside a place panel, the panel is the card.
        // The handler as it is now, not as it was when the pins were drawn: it can change without them (MapView's card goes beside the panel or in it).
        if (latest.current.cards === false) { latest.current.onFocus?.(a.id); return; }
        // Clicking the marker whose card is already up closes it, the same way
        // clicking the map does.
        if (shownFor.current === mark) { closeInfo(); return; }
        const said = latest.current.describeStop
          ? latest.current.describeStop(a) : { meta: a.location || '' };
        openInfo(mark, {
          title: a.title,
          meta: said.meta,
          photoRef: a.photo_ref,
          photos: said.photos,
          placeId: a.place_id,
          action: latest.current.stopActionLabel || 'Open activity',
          onAction: () => {
            info.current.close();
            if (latest.current.onStopOpen) latest.current.onStopOpen(a);
          },
        });
        latest.current.onFocus?.(a.id);
      });

      stopMarks.current.push(mark);
    });
    const aimed = framedStops(list, latest.current.frameStop);
    aimed.forEach((a) => bounds.extend({ lat: a.lat, lng: a.lng }));

    drawLines();

    /*
     * While following, the view belongs to where you are standing and to
     * nothing else.
     *
     * This is drawn again on every render that changes the stops — and on a
     * route screen that is every position fix and every turn of the compass.
     * Each one used to re-aim at the single stop on the map, which is the
     * destination: hold the phone still and it stayed put, move and the map
     * leapt to the far end of the journey.
     */
    const ids = list.map((a) => a.id).join('|');
    const different = ids !== drawnIds.current;
    drawnIds.current = ids;
    const extra = [...(latest.current.fitPlaces ? (latest.current.places || []) : []), ...(latest.current.frameWith || [])];
    extra.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));
    const framed = aimed.length + extra.length;
    const only = framed === 1 ? (aimed[0] || extra[0]) : null;
    const keep = latest.current.keepView !== keptView.current && fitted.current;
    keptView.current = latest.current.keepView;
    if (latest.current.follow) {
      // nothing to aim at: you are the centre until you say otherwise
    } else if (keep) {
      // Brought back where the map is looking (see keepView).
      owedFit.current = null;
    } else if (only && different && fitted.current) {
      /*
       * A different stop to look at — the first one picked from the list, a
       * day with one stop — is gone to as two would be, not just kept on the
       * screen at whatever zoom showed the whole trip.
       */
      const at = { lat: only.lat, lng: only.lng };
      owedFit.current = { bounds: new L.LatLngBounds(at, at), most: 16 };
    } else if (only) {
      owedFit.current = { center: { lat: only.lat, lng: only.lng } };
    } else if (framed > 1 && !bounds.isEmpty()) {
      // Stops close together are shown with the streets around them, not fitted to the aprons between them.
      owedFit.current = { bounds, most: 16 };
    } else if (!framed && latest.current.look) {
      owedFit.current = { center: latest.current.look };
    }
    applyFit();
    regroup();
  }

  /*
   * The lines between stops.
   *
   * Each day's stops joined by one dashed straight line in the day's colour,
   * as they always were — unless the Routes setting has asked Google for the
   * real way. Then each hop is its route, solid in its day's colour, and a hop
   * Google could not route that way (trains in Japan) stays a dashed straight
   * line, so an estimate never looks like a road.
   */
  function drawLines() {
    const L = libs.current;
    const map = mapRef.current;
    if (!L || !map) return;
    lines.current.forEach((l) => l.setMap(null));
    lines.current = [];
    trainMarks.current.forEach((mk) => { mk.map = null; });
    trainMarks.current = [];
    setTrainTip(null);
    // Geodesic for a flight: the shortest way over the globe, curved as Google draws one.
    const dashed = (path, colour, geodesic = false) => new L.Polyline({
      path,
      geodesic,
      strokeOpacity: 0,
      icons: [{
        icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.65, scale: 3 },
        offset: '0',
        repeat: '11px',
      }],
      strokeColor: colour,
      map,
    });
    const hops = latest.current.routeLines;
    if (!(hops && hops.some((h) => h.train))) litLeg.current = null;
    if (hops) {
      hops.forEach((h) => {
        if (h.train) { drawTrain(h.train); return; }
        if (!(h.path && h.path.length > 1 && !h.estimate)) { lines.current.push(dashed([h.from, h.to], h.colour, !!h.geodesic)); return; }
        const line = new L.Polyline({ path: h.path, strokeColor: h.colour, strokeOpacity: 0.9, strokeWeight: 4, map });
        // A train says which lines it rides when pointed at, and opens its options when clicked.
        if (h.tip) {
          hoverTip(line, h.tip, { strokeWeight: 6 }, { strokeWeight: 4 });
          line.addListener('click', () => {
            setTrainTip(null);
            if (latest.current.onTrainOpen) latest.current.onTrainOpen(h.open);
          });
        }
        lines.current.push(line);
      });
      return;
    }
    // The line belongs to its day, so it wears the day's colour rather than a
    // fixed one that agreed with nothing on the map.
    const { stops: list, stopColour: colour } = latest.current;
    const byDay = {};
    list.forEach((a) => {
      const seen = byDay[a.day] || (byDay[a.day] = { line: colour(a), path: [] });
      seen.path.push({ lat: a.lat, lng: a.lng });
    });
    Object.keys(byDay).forEach((d) => {
      if (byDay[d].path.length > 1) lines.current.push(dashed(byDay[d].path, byDay[d].line));
    });
  }

  /*
   * A hop's train options (lib/trainMap): the option shown, train by train in
   * its line's colour and each walk dotted; the others faint underneath,
   * brightening under the pointer and shown when clicked; and the marks along
   * the way. Every piece says what it is when pointed at.
   *
   * A leg tapped in the list (train.focus) is lit as Google Maps lights a
   * step: heavier, outlined in white, over everything else, which goes faint;
   * and the view goes to it, and back to the whole way when it is let go.
   */
  // A line's tooltip follows the pointer along it, and the line can change while pointed at;
  // `hit` is what the pointer is on, where that is wider than the line drawn.
  function hoverTip(line, tip, on, off, hit = line) {
    const tipAt = (event) => {
      const box = elRef.current && elRef.current.getBoundingClientRect();
      const dom = event && event.domEvent;
      if (!box || !dom || dom.clientX == null) return;
      setTrainTip({ x: dom.clientX - box.left, y: dom.clientY - box.top, tip });
    };
    hit.addListener('mouseover', (e) => { if (on) line.setOptions(on); tipAt(e); });
    hit.addListener('mousemove', tipAt);
    hit.addListener('mouseout', () => { if (off) line.setOptions(off); setTrainTip(null); });
  }

  function drawTrain(train) {
    const L = libs.current;
    const map = mapRef.current;
    const g = window.google && window.google.maps;
    const faintOpacity = train.focus ? 0.2 : 0.45;
    train.faint.forEach((f) => {
      const line = new L.Polyline({
        path: f.path, map, zIndex: 1, clickable: true,
        strokeColor: '#8d8377', strokeOpacity: faintOpacity, strokeWeight: 5,
      });
      hoverTip(line, f.tip, { strokeOpacity: 0.9 }, { strokeOpacity: faintOpacity });
      line.addListener('click', () => {
        setTrainTip(null);
        if (latest.current.onTrainShow) latest.current.onTrainShow(f.id);
      });
      lines.current.push(line);
    });
    train.segments.forEach((sg) => {
      const opacity = sg.dim ? 0.35 : 1;
      if (sg.lit && sg.kind === 'ride') {
        lines.current.push(new L.Polyline({
          path: sg.path, map, zIndex: 6, clickable: false, strokeColor: '#ffffff', strokeOpacity: 0.95, strokeWeight: 12,
        }));
      }
      const line = sg.kind === 'ride'
        ? new L.Polyline({
          path: sg.path, map, zIndex: sg.lit ? 7 : 3, strokeColor: sg.colour, strokeOpacity: opacity, strokeWeight: sg.lit ? 8 : 6,
        })
        : new L.Polyline({
          path: sg.path, map, zIndex: sg.lit ? 7 : 2, strokeColor: sg.colour, strokeOpacity: 0, strokeWeight: 6,
          icons: [{
            icon: {
              path: g ? g.SymbolPath.CIRCLE : 'M 0,-1 0,1', fillColor: sg.colour, fillOpacity: opacity,
              strokeColor: '#ffffff', strokeOpacity: sg.lit ? 0.95 : 0, strokeWeight: 1.5, scale: sg.lit ? 3.2 : 2.4,
            },
            offset: '0', repeat: sg.lit ? '11px' : '9px',
          }],
        });
      /*
       * A dimmed leg brightens under the pointer, and any leg clicked is lit
       * (the lit one let go), so the map changes legs as well as the list.
       * Pointed at and clicked through a wider, unseen line over it: a line a
       * few pixels wide is a hard thing to hit, faint, or with a finger.
       */
      const hit = new L.Polyline({ path: sg.path, map, zIndex: 8, strokeColor: '#000000', strokeOpacity: 0.01, strokeWeight: 22 });
      lines.current.push(hit);
      if (sg.dim && sg.kind === 'ride') hoverTip(line, sg.tip, { strokeOpacity: 0.8 }, { strokeOpacity: opacity }, hit);
      else hoverTip(line, sg.tip, null, null, hit);
      hit.addListener('click', () => {
        setTrainTip(null);
        const pick = latest.current.onTrainFocus;
        if (pick) pick(sg.lit ? null : train.shownId, sg.lit ? null : sg.leg);
      });
      lines.current.push(line);
    });
    train.marks.forEach((mk) => {
      const content = trainMark(mk);
      if (mk.dim) content.style.opacity = '0.4';
      const mark = new L.AdvancedMarkerElement({
        map, position: mk.at, content, zIndex: (mk.kind === 'station' ? 4 : 5) + (train.focus && !mk.dim ? 2 : 0),
      });
      mark.__kind = mk.kind;
      trainMarks.current.push(mark);
    });
    frameLit(train);
    soon(untangle);
  }

  // The view to a leg when it is lit, and back to the whole way when it is let go; not on any other redraw.
  function frameLit(train) {
    const key = train.focus ? `${train.shownId}:${train.focus.leg}` : null;
    const was = litLeg.current;
    litLeg.current = key;
    if (key === was || latest.current.follow) return;
    const L = libs.current;
    const bounds = new L.LatLngBounds();
    if (key) train.focus.path.forEach((p) => bounds.extend(p));
    else if (was) train.segments.forEach((sg) => sg.path.forEach((p) => bounds.extend(p)));
    else return;
    // A stop or two along a line is a few hundred metres: framed with the streets around it.
    frame(bounds, 16);
  }

  /*
   * A route's marks kept clear of the stops' pins and of each other. After
   * every zoom or pan, and whenever they are drawn, a mark that lands on a pin
   * or on a mark that matters more moves beside it, the nearest way that is
   * clear; where none is, a walking time steps aside altogether. Boarding
   * badges first, then exits, then walking times; a station's dot stays on
   * its station. Done on the marks as drawn on screen, so it holds at any zoom.
   */
  function untangle() {
    const ORDER = { board: 0, exit: 1, walk: 2 };
    const marks = trainMarks.current.filter((m) => m.map && m.content && m.__kind in ORDER)
      .sort((a, b) => ORDER[a.__kind] - ORDER[b.__kind]);
    if (!marks.length) return;
    marks.forEach((m) => { m.content.style.translate = ''; m.content.style.visibility = ''; });
    const taken = stopMarks.current.filter((m) => m.map && m.content)
      .map((m) => m.content.getBoundingClientRect()).filter((r) => r.width);
    marks.forEach((m) => {
      const r = m.content.getBoundingClientRect();
      if (!r.width) return;
      const shift = clearSpot(r, taken);
      if (!shift) {
        if (m.__kind === 'walk') { m.content.style.visibility = 'hidden'; return; }
        taken.push(r);
        return;
      }
      const [dx, dy] = shift;
      if (dx || dy) m.content.style.translate = `${dx}px ${dy}px`;
      taken.push({ left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy });
    });
  }

  /*
   * Stops that would pile up at this zoom, gathered into one marker each.
   *
   * Worked out again whenever the zoom settles, and whenever the chosen stop
   * changes: the stop you picked, from the list or on the map, always keeps
   * its own pin, so it never disappears into a cluster while its card is open.
   * A fan of stops sharing a spot is one unit here, so it gathers with its
   * neighbours when zoomed out and fans out again when not.
   *
   * Tapping a cluster zooms to its stops. Those still close enough to touch at
   * that zoom stay gathered, and another tap takes you closer.
   */
  function regroup() {
    const L = libs.current;
    const map = mapRef.current;
    const zoom = map && map.getZoom();
    if (!L || !map || zoom == null) return;
    const chosen = latest.current.focused;
    const units = stopUnits.current.map((u, key) => ({
      key, lat: u.lat, lng: u.lng, radius: u.radius, weight: u.ids.length, alone: u.ids.includes(chosen),
    }));
    const groups = clusterUnits(units, zoom);
    const signature = groups.map((g) => g.keys.join('.')).join('|');
    if (signature === grouping.current) return;
    grouping.current = signature;

    clusterMarks.current.forEach((m) => { m.map = null; });
    clusterMarks.current = [];
    const byId = new Map(stopMarks.current.map((m) => [m.__id, m]));
    groups.forEach((g) => {
      const marks = g.keys.flatMap((k) => stopUnits.current[k].ids).map((id) => byId.get(id)).filter(Boolean);
      if (g.keys.length < 2) {
        marks.forEach((m) => { if (!m.map) m.map = map; });
        return;
      }
      marks.forEach((m) => { m.map = null; });
      // A card open on a stop that has just been gathered has nothing left to point at.
      if (marks.includes(shownFor.current)) closeInfo();
      const numbers = marks.map((m) => m.__n).sort((p, q) => p - q);
      const listed = numbers.length > 6
        ? `${numbers.slice(0, 5).join(', ')} and ${numbers.length - 5} more`
        : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
      const face = createCluster({
        size: 26,
        count: marks.length,
        colours: [...new Set(marks.map((m) => m.__colour))],
        name: `Stops ${listed}. Zoom in`,
        lift: true,
      });
      const named = marks.some((m) => m.__id === latest.current.hoverStop);
      if (named) face.set({ hover: true });
      const cluster = new L.AdvancedMarkerElement({
        map, position: { lat: g.lat, lng: g.lng }, content: face.el, zIndex: named ? 1000 : 400, gmpClickable: true,
      });
      cluster.__ids = marks.map((m) => m.__id);
      cluster.__face = face;
      cluster.addListener('click', () => {
        const box = new L.LatLngBounds();
        marks.forEach((m) => box.extend(m.__at));
        // Closer than a fit of the trip goes, to part them; but stops a few dozen metres apart would otherwise fit at a zoom that shows single rooms.
        frame(box, 18);
      });
      clusterMarks.current.push(cluster);
    });
  }

  /**
   * One card for every marker.
   *
   * Suggestions used to get a photograph and a button while a stop already in
   * the plan got two lines of grey text — the same click on the same map
   * answering in two different registers. Built as DOM rather than an HTML
   * string so the picture and the buttons can carry real listeners; a string
   * would have to be re-found after the window opened.
   */
  function openInfo(anchor, card) {
    const map = mapRef.current;
    const el = createMapPopup(card, {
      onClose: closeInfo,
      onPhoto: (photo) => latest.current.onPhoto?.(photo),
    });

    /*
     * A new window each time, rather than one kept for the life of the map.
     *
     * The long-lived one reported itself open, on the right map, anchored to a
     * marker that was on screen — and rendered nothing at all. It is built
     * during the map's own construction, and in development React builds the
     * map twice; the window that survives is not the one the map kept. Making
     * it at the moment it is opened removes the question entirely, and one
     * small object per click is not a cost worth reasoning about.
     */
    /*
     * Built at the moment it opens rather than kept for the life of the map:
     * one small object per click, and no question about which map generation
     * it belongs to.
     */
    if (info.current) info.current.close();
    info.current = new libs.current.InfoWindow({ maxWidth: 268 });
    info.current.setContent(el);
    info.current.open({ map, anchor });
    shownFor.current = anchor;
  }

  function closeInfo() {
    if (info.current) info.current.close();
    shownFor.current = null;
  }

  /** A suggestion: not in the plan yet, so the action is to put it there. */
  function openPlaceInfo(p, anchor) {
    openInfo(anchor, {
      title: p.name,
      meta: placePopupMeta(p),
      photoRef: p.photo_ref,
      photos: p.photos,
      placeId: (p.place_id || String(p.id || '').replace(/^g-/, '')) || null,
      action: latest.current.onPlaceAdd ? (latest.current.placeActionLabel || 'Add to trip') : null,
      onAction: latest.current.onPlaceAdd
        ? () => { info.current.close(); latest.current.onPlaceAdd(p); }
        : null,
    });
  }

  function drawPlaces() {
    const L = libs.current;
    const map = mapRef.current;
    const { places: list, focusedPlace: sel, placeColour: colour } = latest.current;

    placeMarks.current.forEach((m) => { m.map = null; });
    placeMarks.current = [];

    /*
     * Names for the best few, in the order they came: twenty names in one
     * market are a smear, so one that would sit on a name already written is
     * left to its tooltip and its card. Not a bookmark's: it is one of the
     * trip's own places, and like a stop it says its name when pointed at.
     */
    const named = [];
    if (latest.current.placeNames) {
      list.forEach((p) => {
        if (named.length >= 8 || !p.name || p.saved) return;
        if (named.some((q) => haversine(q.lat, q.lng, p.lat, p.lng) * 1000 < 120)) return;
        named.push(p);
      });
    }
    const namedIds = new Set(named.map((p) => p.id));

    list.forEach((p) => {
      const el = document.createElement('div');
      // A ringed point of interest, not a numbered teardrop: a suggestion is a
      // different kind of thing from a stop that is already in the plan, and
      // the map should not make you read a label to tell them apart.
      const cat = p.category || catForKind(p.kind);
      el.className = `gmk-place${p.saved ? ' gmk-saved' : ''}${sel === p.id ? ' is-on' : ''}`;
      if (!p.saved) el.style.setProperty('--mk', colour(cat));

      /*
       * What kind of place it is, readable without clicking it. A bookmark
       * (p.saved) says which of the trip's categories it is in, by that
       * category's emoji, or is a bookmark and nothing more.
       */
      if (p.saved && p.saved.emoji) {
        const mark = document.createElement('span');
        mark.className = 'gmk-emoji';
        mark.textContent = p.saved.emoji;
        el.appendChild(mark);
      } else {
        const glyph = glyphs.current
          && glyphs.current.querySelector(`[data-cat="${p.saved ? 'bookmark' : cat}"] svg`);
        if (glyph) el.appendChild(glyph.cloneNode(true));
      }

      el.dataset.tip = p.name;
      el.setAttribute('aria-label', p.name);
      if (namedIds.has(p.id)) {
        const name = document.createElement('span');
        name.className = 'gmk-place-name';
        name.textContent = p.name;
        el.appendChild(name);
        delete el.dataset.tip;
      }

      const mark = new L.AdvancedMarkerElement({
        map, position: { lat: p.lat, lng: p.lng }, content: el,
      });
      mark.__id = p.id;
      mark.__el = el;
      // Under the pointer it comes up over its neighbours, as a stop's pin does.
      el.addEventListener('pointerenter', () => { mark.zIndex = 1000; });
      el.addEventListener('pointerleave', () => { mark.zIndex = el.classList.contains('is-hover') ? 900 : null; });
      mark.addListener('click', () => {
        if (latest.current.cards !== true) { latest.current.onPlaceFocus?.(p.id); return; }
        if (shownFor.current === mark) { closeInfo(); return; }
        openPlaceInfo(p, mark);
        if (latest.current.onPlaceFocus) latest.current.onPlaceFocus(p.id);
      });
      placeMarks.current.push(mark);
    });
  }

  return (
    <>
      <div className="gmk-glyphs" ref={glyphs} aria-hidden="true">
        {MARKER_CATS.map((c) => {
          const Glyph = categoryIcon(c);
          return <span key={c} data-cat={c}><Glyph size={12} strokeWidth={2.75} /></span>;
        })}
        <span data-cat="bookmark"><Bookmark size={12} strokeWidth={2.75} fill="currentColor" /></span>
      </div>
      <div className="map-el" ref={elRef} />
      {trainTip ? (
        <div className={trainStyles.tip} style={{ left: trainTip.x, top: trainTip.y }}>
          <RichTip tip={trainTip.tip} />
        </div>
      ) : null}
      {menu ? (
        /* Where the right click was, turned back in from an edge it would run past. */
        <div ref={menuRef} className={`map-menu ${loadStyles.menu}`} role="menu" tabIndex={-1}
          aria-label="This spot on the map"
          style={{
            left: menu.x + MENU_W + 8 > menu.w ? Math.max(8, menu.x - MENU_W) : menu.x,
            top: menu.y + MENU_H + 8 > menu.h ? Math.max(8, menu.y - MENU_H) : menu.y,
          }}
          onContextMenu={(e) => e.preventDefault()}>
          <button type="button" role="menuitem" className={loadStyles.coords} onClick={() => menuAct('copy')}>
            <span>{menu.copied ? 'Copied' : `${menu.lat.toFixed(5)}, ${menu.lng.toFixed(5)}`}</span>
            <Copy size={14} aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" onClick={() => menuAct('drop')}>
            <MapPin size={16} aria-hidden="true" /><span>Drop a pin here</span>
          </button>
          <button type="button" role="menuitem" onClick={() => menuAct('zoom')}>
            <ZoomIn size={16} aria-hidden="true" /><span>Zoom in here</span><kbd>Double-click</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => menuAct('centre')}>
            <Crosshair size={16} aria-hidden="true" /><span>Centre the map here</span>
          </button>
        </div>
      ) : null}
      {/* The map's own shape until Google's script has built it; its tiles
          then come in on the canvas's grey. */}
      {!ready && !failed ? (
        <Waiting className={loadStyles.status} label="Drawing the map">
          <Skel className="skel-fill" />
        </Waiting>
      ) : null}
    </>
  );
}

/*
 * The marks along a train option, as plain elements for the map's markers:
 * a dot at a station, the line's badge where it is boarded, the exit in the
 * yellow of the signs, and a walk's minutes with the walking icon.
 */
const FOOTPRINTS = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M4 16v-2.4C4 11.5 3 10.5 3 8c0-2.7 1.5-6 4.5-6C9.4 2 10 3.8 10 5.5c0 3.1-2 5.7-2 8.7V16a2 2 0 1 1-4 0Z"/>'
  + '<path d="M20 20v-2.4c0-2.1 1-3.1 1-5.6 0-2.7-1.5-6-4.5-6C14.6 6 14 7.8 14 9.5c0 3.1 2 5.7 2 8.7V20a2 2 0 1 0 4 0Z"/></svg>';

// After the next layout, when markers just added have their places on screen.
// A route alone on the map: Google Maps' own blue, which no pin here wears.
const ROUTE_BLUE = '#3b82f6';

const soon = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));

// The right-click menu's size (GoogleMap.module.css .menu), to turn it in from an edge.
const MENU_W = 248;
const MENU_H = 196;

/** The compass bearing from one point to another, for Street View to face it. */
function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r)
    - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return ((Math.atan2(y, x) / r) + 360) % 360;
}

function trainMark(mk) {
  const el = document.createElement('div');
  if (mk.kind === 'station') {
    el.className = trainStyles.station;
  } else if (mk.kind === 'board') {
    const l = mk.line;
    el.className = trainStyles.board;
    el.dataset.shape = l.shape === 'square' ? 'square' : 'round';
    el.style.setProperty('--ring', l.colour || (l.operator && l.operator.colour) || '#8d8377');
    el.textContent = l.code || '';
    el.title = l.name;
    if (!l.code) el.dataset.blank = '';
  } else if (mk.kind === 'exit') {
    el.className = trainStyles.exit;
    el.textContent = mk.label;
  } else {
    el.className = trainStyles.walk;
    const text = document.createElement('span');
    text.textContent = mk.label;
    el.appendChild(text);
    el.insertAdjacentHTML('beforeend', FOOTPRINTS);
  }
  return el;
}

/** Nearby kinds are not categories; this is the bridge for marker colour. */
function catForKind(kind) {
  return NEARBY_KINDS.find((k) => k.id === kind)?.category || 'other';
}
