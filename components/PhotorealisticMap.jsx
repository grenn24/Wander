'use client';
import { useEffect, useRef, useState } from 'react';
import { haversine, greatCircle, NEARBY_KINDS } from '@/lib/geo';
import { fit3DCamera, framedStops, rangeToZoom, validMapPoint, viewport3D, zoomToRange } from '@/lib/map3dCamera';
import { move3DCamera } from '@/lib/map3dMotion';
import { createMapPopup, placePopupMeta } from '@/lib/mapPopup';
import { createPin, createCluster } from '@/components/mapPin';
import { clusterScreen, projectToScreen, screenDrift } from '@/lib/mapClusters';
import styles from './PhotorealisticMap.module.css';

const EMPTY = [];
const DEFAULT_COLOUR = () => '#cd806a';
// The page's accent, for a bookmark's ring: markers here carry inline styles only.
const accentColour = () => (typeof document === 'undefined' ? '#a34f35'
  : getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#a34f35');

export default function PhotorealisticMap({ loadLibrary, camera, onFallback,
  stops = EMPTY, places = EMPTY, focused, focusedPlace, look,
  stopColour = DEFAULT_COLOUR, placeColour = DEFAULT_COLOUR,
  onFocus, onPlaceFocus, onStopOpen, onPlaceAdd, onViewport, describeStop, onPhoto,
  routeLines = null, covered, frameStop = null, frameWith = null, keepView = 0, gestures = 'cooperative',
  // As on the flat map: false, a click only selects and a panel beside the map is the card; 'stops', stops keep theirs.
  cards = true,
  // As on the flat map: a ref the page's buttons work the camera through ({ zoomBy, panBy, fitStops, resetNorth }).
  control = null,
  // Told which way the camera faces, in whole degrees, as it turns: for a compass to show it.
  onHeading = null }) {
  const host = useRef(null);
  const popupHost = useRef(null);
  const mapRef = useRef(null);
  const markers = useRef(new Map());
  // Stops as the map gathers them (one unit per pin, or per fan sharing a spot), and the clusters drawn.
  const stopUnits = useRef([]);
  const clusters = useRef([]);
  const grouping = useRef('');
  const libraryRef = useRef(null);
  // The height of the ground under the view, as last reported where the map could tell.
  const groundRef = useRef(0);
  const restored = useRef(!!camera.current);
  const initialSelection = useRef(true);
  const lastFocus = useRef({ focused, focusedPlace });
  const selectedRef = useRef(null);
  const motion = useRef(null);
  const aimed = useRef(false);
  // The last keepView already honoured (GoogleMap's keepView: stops brought back where the camera is).
  const keptView = useRef(keepView);
  const latest = useRef(null);
  latest.current = { onFallback, onViewport, onFocus, onPlaceFocus, stopColour, placeColour, stops, places, look, describeStop, onStopOpen, onPlaceAdd, onPhoto, covered, frameStop, frameWith, onHeading };
  const [library, setLibrary] = useState(null);
  const [selection, setSelection] = useState(null);
  // Whether the chosen point gets this map's own card, or only its pin lit.
  const carded = !!selection && (cards === true || (cards === 'stops' && selection.kind === 'stop'));
  libraryRef.current = library;
  latest.current.regroup = regroup;

  /*
   * Stops that would pile up in this view, gathered into one marker each, as
   * on the flat map (see lib/mapClusters). The 3D map has no zoom to measure
   * by, so each stop is placed on the screen through the map's own camera.
   * Worked out again once the camera comes to rest, and when the chosen stop
   * changes: that one always keeps its own pin. Tapping a cluster flies to
   * its stops; any still touching there stay gathered for another tap.
   */
  function regroup() {
    const L = libraryRef.current;
    const map = mapRef.current;
    const box = host.current;
    const c = map && map.center;
    if (!L || !map || !box || !c || !Number.isFinite(c.lat)) return;
    const cam = {
      lat: c.lat, lng: c.lng, altitude: Number(c.altitude) || 0,
      range: Number(map.range) || 0, tilt: Number(map.tilt) || 0, heading: Number(map.heading) || 0,
    };
    const width = box.clientWidth;
    const height = box.clientHeight;
    const fov = Number(map.getAttribute('fov')) || 35;
    /*
     * Stops sit on the ground, and the map's centre is only on the ground
     * after its own flights: after a scroll or a drag it can be kilometres up
     * or down (see projectToScreen). Its height is taken as the ground's only
     * while it looks like ground; otherwise the last that did, or sea level.
     */
    if (cam.range > 50 && cam.altitude > -100 && cam.altitude < 5000) groundRef.current = cam.altitude;
    const ground = groundRef.current;
    /*
     * Checked against what is drawn: every stop pin and cluster already on the
     * map says where the worked-out view puts it and where it really is, and
     * the shift they agree on is taken off everything (see screenDrift).
     */
    const frame = box.getBoundingClientRect();
    const drawnAt = (el) => {
      const r = el.getBoundingClientRect();
      return r.width ? { x: r.x + r.width / 2 - frame.x, y: r.y + r.height / 2 - frame.y } : null;
    };
    const samples = [];
    markers.current.forEach((entry) => {
      if (entry.kind !== 'stop' || !entry.marker.parentNode) return;
      const expected = projectToScreen(cam, { lat: entry.point.lat, lng: entry.point.lng, altitude: ground }, width, height, fov);
      const actual = drawnAt(entry.pin.el);
      // A fanned pin is drawn off its spot by its fan's offset.
      if (expected && actual) samples.push({ expected, actual: { x: actual.x - entry.fan[0], y: actual.y - entry.fan[1] } });
    });
    clusters.current.forEach((cluster) => {
      const expected = projectToScreen(cam, { ...cluster.__at, altitude: ground }, width, height, fov);
      const actual = drawnAt(cluster.__face);
      if (expected && actual) samples.push({ expected, actual });
    });
    const drift = screenDrift(samples);
    const onScreen = (lat, lng) => {
      const at = projectToScreen(cam, { lat, lng, altitude: ground }, width, height, fov);
      return at && { x: at.x + drift.dx, y: at.y + drift.dy };
    };
    const chosen = selectedRef.current;
    const units = [];
    stopUnits.current.forEach((u, key) => {
      const at = onScreen(u.lat, u.lng);
      // Behind the camera: nothing to overlap, so its pins stay as they are.
      if (at) units.push({ key, x: at.x, y: at.y, lat: u.lat, lng: u.lng, radius: u.radius, weight: u.keys.length, alone: u.keys.includes(chosen) });
    });
    /*
     * Each cluster judged where it will be drawn: the middle of its stops on
     * the ground. A phone gathers them at a wider gap — every marker is an
     * element the 3D renderer carries through every frame it draws, and a
     * trip's worth of them is felt on a phone as a map that will not keep up.
     */
    const groups = clusterScreen(units, width < 1000 ? 16 : 6, onScreen);
    /*
     * Nothing far outside the view. A trip is spread across a city, and a
     * marker off the screen is still an element the renderer carries through
     * every frame it draws. A wide margin either side, so a pan does not run
     * into empty map before the camera rests and this is worked out again;
     * and only for a trip with enough stops for it to be worth the trouble.
     */
    const cull = stopUnits.current.length > 12;
    const near = (at) => !!at && at.x > -width * 0.6 && at.x < width * 1.6
      && at.y > -height * 0.6 && at.y < height * 1.6;
    const inView = new Set();
    if (cull) units.forEach((u) => { if (near(u)) stopUnits.current[u.key].keys.forEach((k) => inView.add(k)); });
    const signature = `${groups.map((g) => g.keys.join('.')).join('|')}#${cull ? [...inView].sort().join(',') : ''}`;
    if (signature === grouping.current) return;
    grouping.current = signature;

    clusters.current.forEach((m) => m.remove());
    clusters.current = [];
    const gathered = new Set();
    groups.forEach((g) => {
      if (g.keys.length < 2) return;
      const entries = g.keys.flatMap((k) => stopUnits.current[k].keys)
        .map((key) => markers.current.get(key)).filter(Boolean);
      entries.forEach((entry) => gathered.add(entry));
      // Its stops are away, so it is too, and they stay gathered behind it.
      if (cull && !near(g)) return;
      const numbers = entries.map((entry) => entry.n).sort((a, b) => a - b);
      const listed = numbers.length > 6
        ? `${numbers.slice(0, 5).join(', ')} and ${numbers.length - 5} more`
        : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
      const face = createCluster({
        count: entries.length,
        colours: [...new Set(entries.map((entry) => entry.colour))],
        name: `Stops ${listed}. Zoom in`,
      });
      // Room to grow under a pointer, and for the circle stacked behind it: the 3D map clips a marker to its box.
      const room = document.createElement('div');
      room.style.padding = '10px';
      room.append(face.el);
      const cluster = new L.MarkerInteractiveElement({
        position: { lat: g.lat, lng: g.lng }, altitudeMode: 'CLAMP_TO_GROUND', collisionBehavior: 'REQUIRED',
        anchorLeft: '-50%', anchorTop: '-50%',
      });
      cluster.append(room);
      cluster.__at = { lat: g.lat, lng: g.lng };
      cluster.__face = face.el;
      cluster.addEventListener('gmp-click', (event) => {
        event.stopPropagation();
        const points = entries.map((entry) => entry.point);
        const framed = fit3DCamera(points, null, width / Math.max(1, height));
        let next = { ...framed, center: { ...framed.center, altitude: ground }, heading: map.heading || 0 };
        /*
         * Framing the stops is not always enough to part them: stops a few
         * dozen metres apart still touch from the nearest a framing goes, and
         * the tap would fly nowhere. So the view is tried before flying, and
         * brought closer only until the cluster breaks — not until every stop
         * does, which would leave the rest of them off the screen. What still
         * touches there takes another tap, as on the flat map.
         */
        const own = g.keys.map((k) => stopUnits.current[k]);
        for (let i = 0; i < 12 && next.range > 150; i += 1) {
          const view = { ...next.center, range: next.range, tilt: next.tilt, heading: next.heading };
          const placed = [];
          own.forEach((u, key) => {
            const spot = projectToScreen(view, { lat: u.lat, lng: u.lng, altitude: ground }, width, height, fov);
            if (spot) placed.push({ key, x: spot.x, y: spot.y, lat: u.lat, lng: u.lng, radius: u.radius, weight: u.keys.length });
          });
          // With room to spare: where the camera settles is never exactly where it was sent.
          const there = (lat, lng) => projectToScreen(view, { lat, lng, altitude: ground }, width, height, fov);
          if (clusterScreen(placed, 16, there).length > 1) break;
          next = { ...next, range: Math.max(150, next.range * 0.7) };
        }
        // And always somewhat closer than now, so a tap is never a flight to the same view. "Now" is
        // how far the eye is from the ground along the view, whichever way the map describes it.
        const now = cam.range + (cam.altitude - ground) / Math.max(0.1, Math.cos((cam.tilt * Math.PI) / 180));
        moveTo({ ...next, range: Math.max(150, Math.min(next.range, now * 0.85)) });
      });
      map.append(cluster);
      clusters.current.push(cluster);
    });
    // Gathered pins leave the map; the rest come back, those that had been gathered included.
    markers.current.forEach((entry, key) => {
      if (entry.kind !== 'stop') return;
      // The open stop keeps its pin wherever it is: its card is anchored to it.
      const hide = key !== selectedRef.current
        && (gathered.has(entry) || (cull && !inView.has(key)));
      if (hide && entry.marker.parentNode) entry.marker.remove();
      else if (!hide && !entry.marker.parentNode) map.append(entry.marker);
    });
  }

  function moveTo(target, onComplete, animate = true) {
    motion.current?.();
    const map = mapRef.current;
    if (!map) return;
    motion.current = move3DCamera(map, target, {
      reducedMotion: !animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      onComplete,
    });
  }

  function closeSelection() {
    selectedRef.current = null;
    setSelection(null);
    motion.current?.();
  }

  function selectPoint(point, kind, toggle = false) {
    const key = `${kind}:${point.id}`;
    if (selectedRef.current === key) {
      if (toggle) closeSelection();
      return;
    }
    selectedRef.current = key;
    setSelection({ key, kind, id: point.id });
    const map = mapRef.current;
    moveTo({ center: { lat: point.lat, lng: point.lng }, range: Math.min(map.range, 2200),
      heading: map.heading || 0, tilt: map.tilt });
  }

  // The map's size and how much of it the controls over it cover, for framing the stops in what can be seen.
  function framing() {
    const width = host.current.clientWidth;
    const height = host.current.clientHeight;
    return { ...(latest.current.covered ? latest.current.covered() : null), width, height };
  }

  function fit(animate = true) {
    const map = mapRef.current;
    if (!map) return;
    const next = fit3DCamera([...framedStops(latest.current.stops, latest.current.frameStop), ...(latest.current.frameWith || [])], latest.current.look,
      host.current.clientWidth / Math.max(1, host.current.clientHeight), framing());
    closeSelection();
    moveTo(next, undefined, animate);
  }

  /*
   * The page's buttons over the map (GoogleMap's `control`). There is no zoom
   * here, only how far the camera stands from what it looks at: a step in
   * halves that, a step out doubles it, keeping its heading and tilt. Fitting
   * is the framing the map opened with.
   */
  useEffect(() => {
    if (!control) return undefined;
    const api = {
      zoomBy(step) {
        const map = mapRef.current;
        const c = map && map.center;
        if (!map || !validMapPoint(c)) return;
        const range = Math.max(150, Math.min(15000000, (Number(map.range) || 5000) * 0.5 ** step));
        moveTo({ center: { lat: c.lat, lng: c.lng, altitude: Number(c.altitude) || 0 }, range,
          heading: map.heading || 0, tilt: map.tilt });
      },
      /*
       * Moved by so many pixels of the screen, as a drag would: the ground
       * under the middle of the view measured from the camera's distance and
       * field of view, turned by the way it faces. Near enough for a key
       * press; a tilted view stretches what is far off, as it does by hand.
       */
      panBy(dx, dy) {
        const map = mapRef.current;
        const c = map && map.center;
        if (!map || !validMapPoint(c) || !host.current) return;
        const fov = Number(map.getAttribute('fov')) || 35;
        const range = Number(map.range) || 5000;
        const perPx = (2 * range * Math.tan((fov * Math.PI) / 360)) / Math.max(1, host.current.clientHeight);
        const turn = ((Number(map.heading) || 0) * Math.PI) / 180;
        const right = dx * perPx;
        const up = -dy * perPx;
        const east = right * Math.cos(turn) + up * Math.sin(turn);
        const north = up * Math.cos(turn) - right * Math.sin(turn);
        const lat = Math.max(-85, Math.min(85, c.lat + north / 111320));
        const lng = c.lng + east / (111320 * Math.max(0.05, Math.cos((c.lat * Math.PI) / 180)));
        moveTo({ center: { lat, lng, altitude: Number(c.altitude) || 0 }, range,
          heading: map.heading || 0, tilt: map.tilt }, undefined, false);
      },
      fitStops() {
        if (!mapRef.current || !host.current) return false;
        fit();
        return true;
      },
      // North up again, as Google's compass does, from wherever the camera stands and however it tilts.
      resetNorth() {
        const map = mapRef.current;
        const c = map && map.center;
        if (!map || !validMapPoint(c)) return;
        moveTo({ center: { lat: c.lat, lng: c.lng, altitude: Number(c.altitude) || 0 },
          range: Number(map.range) || 5000, heading: 0, tilt: map.tilt });
      },
    };
    control.current = api;
    return () => { if (control.current === api) control.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control]);

  useEffect(() => {
    let dead = false, map, timer, reportTimer, groupTimer;
    const listeners = [];
    function listen(target, name, handler) {
      target.addEventListener(name, handler);
      listeners.push(() => target.removeEventListener(name, handler));
    }
    function fail() {
      if (dead) return;
      clearTimeout(timer);
      latest.current.onFallback('3D could not load here. Showing the road map instead.');
    }
    function remember() {
      if (!map || !validMapPoint(map.center)) return;
      const center = { lat: map.center.lat, lng: map.center.lng };
      camera.current = { center, heading: map.heading || 0,
        zoom: rangeToZoom(map.range, center.lat, host.current?.clientHeight || 600),
        range: map.range, tilt: map.tilt };
    }
    function report() {
      if (dead || !map) return;
      remember();
      const view = viewport3D(map.center, map.range);
      if (view) latest.current.onViewport?.(view);
    }
    // Do not leave a blank map indefinitely on
    // unsupported GPUs, rejected keys, or interrupted mobile connections.
    timer = setTimeout(fail, 45000);
    loadLibrary().then((L) => {
      if (dead || !host.current) return;
      const saved = camera.current;
      const initial = saved ? { center: saved.center, heading: saved.heading || 0, tilt: saved.tilt ?? 60,
        range: zoomToRange(saved.zoom, saved.center.lat, host.current.clientHeight) }
        : fit3DCamera([...framedStops(latest.current.stops, latest.current.frameStop), ...(latest.current.frameWith || [])], latest.current.look,
          host.current.clientWidth / Math.max(1, host.current.clientHeight), framing());
      map = new L.Map3DElement({ ...initial, mode: 'HYBRID', defaultUIHidden: true,
        gestureHandling: gestures.toUpperCase() });
      map.setAttribute('aria-label', 'Photorealistic 3D trip map');
      mapRef.current = map;
      listen(map, 'gmp-error', fail);
      listen(map, 'gmp-steadychange', (event) => {
        if (!event.isSteady) return;
        clearTimeout(timer);
        clearTimeout(reportTimer);
        clearTimeout(groupTimer);
        report();
        latest.current.regroup?.();
      });
      /*
       * Steady is not the only sign 3D is working. Fly somewhere before the
       * first view has finished loading — to a stop, into a cluster — and
       * steady comes long after the wait above, and a map that was plainly
       * working switched to the road map (and stayed switched). A flight that
       * finished, or a tap the map could place, needs a working renderer too.
       */
      listen(map, 'gmp-animationend', () => clearTimeout(timer));
      listen(map, 'gmp-click', () => clearTimeout(timer));
      /*
       * A moving camera says so many times a second, and the two things that
       * answer are the expensive ones: gathering the pins reads where every
       * one of them is drawn, and telling the page where the map is redraws
       * the trip beside it. Both wait for the camera to come to rest —
       * steady above does them — and the timers here are only in case steady
       * is slow to arrive, which it can be while tiles are still coming in.
       * On a phone this is the difference between a map that follows a finger
       * and one that catches up with it.
       */
      /*
       * Which way it faces, for the page's compass: in whole degrees, and
       * only when that changes, so a turn redraws the compass and not the
       * page sixty times a second for nothing.
       */
      let facing = null;
      const face = () => {
        const deg = ((Math.round(Number(map.heading) || 0) % 360) + 360) % 360;
        if (deg === facing) return;
        facing = deg;
        latest.current.onHeading?.(deg);
      };
      face();
      listen(map, 'gmp-headingchange', face);
      ['gmp-centerchange', 'gmp-rangechange', 'gmp-headingchange', 'gmp-tiltchange'].forEach((name) => listen(map, name, () => {
        remember();
        clearTimeout(reportTimer);
        reportTimer = setTimeout(report, 700);
        clearTimeout(groupTimer);
        groupTimer = setTimeout(() => latest.current.regroup?.(), 400);
      }));
      listen(map, 'gmp-click', (event) => {
        event.preventDefault();
        // Marker and popover events are not clicks on the bare map.
        if (event.composedPath().some((node) => ['GMP-MARKER-INTERACTIVE', 'GMP-POPOVER'].includes(node.tagName))) return;
        closeSelection();
      });
      host.current.append(map);
      setLibrary(L);
    }).catch(fail);
    return () => {
      remember();
      dead = true;
      clearTimeout(timer);
      clearTimeout(reportTimer);
      clearTimeout(groupTimer);
      listeners.forEach((remove) => remove());
      motion.current?.();
      map?.remove();
      mapRef.current = null;
    };
  }, [loadLibrary, camera, gestures]);

  // Data updates rebuild the overlays, not the expensive 3D renderer. Selection
  // is separate, so tapping a pin does not destroy the pin's open popover.
  useEffect(() => {
    if (!library || !mapRef.current) return;
    const map = mapRef.current;
    const overlays = [];
    markers.current.clear();
    const fans = new Map();
    const groups = [];
    stops.filter(validMapPoint).forEach((stop) => {
      const group = groups.find((items) => haversine(items[0].lat, items[0].lng, stop.lat, stop.lng) < 0.03);
      if (group) group.push(stop); else groups.push([stop]);
    });
    groups.filter((items) => items.length > 1).forEach((items) => items.forEach((stop, i) => {
      const angle = i * Math.PI * 2 / items.length;
      const radius = Math.max(24, items.length * 8);
      fans.set(stop.id, [Math.cos(angle) * radius, Math.sin(angle) * radius]);
    }));
    // A pin reaches 13 px from its spot; a fan, its circle's radius further.
    stopUnits.current = groups.map((items) => ({
      lat: items[0].lat, lng: items[0].lng, keys: items.map((stop) => `stop:${stop.id}`),
      radius: 13 + (items.length > 1 ? Math.max(24, items.length * 8) : 0),
    }));
    clusters.current.forEach((m) => m.remove());
    clusters.current = [];
    grouping.current = '';
    function addMarker(point, index, kind) {
      if (!validMapPoint(point)) return;
      const key = `${kind}:${point.id}`;
      const category = point.category || NEARBY_KINDS.find((entry) => entry.id === point.kind)?.category || 'other';
      const colour = kind === 'stop' ? latest.current.stopColour(point) : latest.current.placeColour(category);
      /*
       * The map's one pin (components/mapPin): a stop numbered in its day's
       * colour, a suggestion a smaller plain circle in its category's. Its name
       * is the app's tooltip rather than the system's.
       *
       * The 3D map draws only inside a marker's own box, so the pin has room
       * around it to grow under a pointer. The box is centred on the place; a
       * stop sharing its spot with others is moved by the anchor, box and all,
       * so it neither gets clipped nor lays an invisible box over its neighbours.
       */
      // A bookmark is white with its category's emoji, or the bookmark mark, as on the flat map.
      const saved = kind === 'place' && point.saved ? point.saved : null;
      const size = kind === 'stop' ? 26 : saved ? 24 : 20;
      const pin = createPin({
        label: kind === 'stop' ? point.pinLabel ?? index + 1 : saved ? saved.emoji || '' : '',
        colour: saved ? '#ffffff' : colour,
        edge: saved ? accentColour() : undefined,
        glyph: saved ? 'bookmark' : null,
        size,
        name: kind === 'stop' ? `${point.pinLabel ?? index + 1}. ${point.title}` : point.name,
      });
      const pad = Math.round(size * 0.45);
      const room = document.createElement('div');
      room.style.padding = `${pad}px`;
      room.append(pin.el);
      const fan = (kind === 'stop' && fans.get(point.id)) || [0, 0];
      const half = size / 2 + pad;
      const marker = new library.MarkerInteractiveElement({ position: { lat: point.lat, lng: point.lng },
        altitudeMode: 'CLAMP_TO_GROUND', collisionBehavior: 'REQUIRED',
        anchorLeft: `${Math.round(fan[0] - half)}px`, anchorTop: `${Math.round(fan[1] - half)}px` });
      marker.append(room);
      marker.addEventListener('gmp-click', (event) => {
        event.stopPropagation();
        selectPoint(point, kind, true);
        if (kind === 'stop') latest.current.onFocus?.(point.id);
        else latest.current.onPlaceFocus?.(point.id);
      });
      map.append(marker);
      overlays.push(marker);
      markers.current.set(key, { marker, pin, kind, point, n: point.pinLabel ?? index + 1, colour, fan });
    }
    stops.forEach((point, i) => addMarker(point, i, 'stop'));
    places.forEach((point, i) => addMarker(point, i, 'place'));
    regroup();
    return () => {
      overlays.forEach((overlay) => overlay.remove());
      markers.current.clear();
      clusters.current.forEach((m) => m.remove());
      clusters.current = [];
      grouping.current = '';
    };
  }, [library, stops, places]);

  /*
   * The lines between stops: each day's stops joined straight, or, with the
   * Routes setting on, each hop's real route from Google, drawn heavier. A hop
   * Google could not route that way stays a thin straight line, so an estimate
   * never looks like a road.
   */
  useEffect(() => {
    if (!library || !mapRef.current) return undefined;
    const map = mapRef.current;
    const drawn = [];
    const draw = (path, colour, real) => {
      const line = new library.Polyline3DElement({ altitudeMode: 'CLAMP_TO_GROUND',
        strokeColor: colour, strokeWidth: real ? 5 : 3, drawsOccludedSegments: true,
        path: path.map(({ lat, lng }) => ({ lat, lng })) });
      map.append(line);
      drawn.push(line);
    };
    if (routeLines) {
      routeLines.forEach((h) => {
        const real = h.path && h.path.length > 1 && !h.estimate;
        // A flight over the globe's curve: two ends alone would cut through it.
        draw(real ? h.path : h.geodesic ? greatCircle(h.from, h.to) : [h.from, h.to], h.colour, real);
      });
    } else {
      const days = new Map();
      stops.filter(validMapPoint).forEach((point) => {
        if (!days.has(point.day)) days.set(point.day, []);
        days.get(point.day).push(point);
      });
      days.forEach((points) => {
        if (points.length > 1) draw(points, latest.current.stopColour(points[0]), false);
      });
    }
    return () => drawn.forEach((line) => line.remove());
  }, [library, stops, routeLines]);

  const extent = JSON.stringify(stops.map(({ id, lat, lng }) => [id, lat, lng]));
  useEffect(() => {
    if (!library) return;
    if (restored.current) { restored.current = false; aimed.current = true; return; }
    const keep = keepView !== keptView.current && aimed.current;
    keptView.current = keepView;
    if (keep) return;
    fit(aimed.current);
    aimed.current = true;
  }, [library, extent, look?.lat, look?.lng]);

  useEffect(() => {
    if (!library) return;
    const previous = lastFocus.current;
    lastFocus.current = { focused, focusedPlace };
    if (initialSelection.current) { initialSelection.current = false; return; }
    const kind = focused && focused !== previous.focused ? 'stop' : 'place';
    const id = kind === 'stop' ? focused : focusedPlace !== previous.focusedPlace ? focusedPlace : null;
    if (!id) return;
    const point = (kind === 'place' ? places : stops).find((p) => p.id === id);
    if (!validMapPoint(point)) return;
    selectPoint(point, kind);
  }, [library, focused, focusedPlace]);

  useEffect(() => {
    if (!library) return;
    regroup();
    markers.current.forEach(({ marker, pin }, key) => {
      const on = key === selection?.key;
      pin.set({ active: on });
      // Markers are drawn in the order they were added: the chosen one goes last, over its neighbours.
      if (on && marker.parentNode && marker.parentNode.lastElementChild !== marker) marker.parentNode.append(marker);
    });
    const isStop = selection?.kind === 'stop';
    const item = (isStop ? stops : places).find((point) => point.id === selection?.id);
    if (!selection || !item || !popupHost.current || !carded) return;
    const detail = isStop ? latest.current.describeStop?.(item) : null;
    const action = isStop ? latest.current.onStopOpen : latest.current.onPlaceAdd;
    const content = createMapPopup({
      title: isStop ? item.title : item.name,
      meta: isStop ? detail?.meta || item.location : placePopupMeta(item),
      photoRef: item.photo_ref,
      photos: detail?.photos || item.photos,
      placeId: item.place_id || (!isStop ? String(item.id || '').replace(/^g-/, '') : null),
      action: action ? isStop ? 'Open activity' : 'Add to trip' : null,
      onAction: action ? () => {
        closeSelection();
        if (isStop) latest.current.onStopOpen?.(item);
        else latest.current.onPlaceAdd?.(item);
      } : null,
    }, {
      onClose: closeSelection,
      onPhoto: (photo) => latest.current.onPhoto?.(photo),
    });
    // Keep the card in our DOM so camera flights and replacement SDK markers
    // cannot hide it or detach its anchor. Selection opens it immediately.
    popupHost.current.append(content);
    return () => content.remove();
  }, [library, selection, stops, places, carded]);

  return <div className={styles.root} onKeyDown={(event) => {
    if (event.key === 'Escape') closeSelection();
  }}>
    <div ref={host} className={styles.canvas} />
    <div ref={popupHost} className={styles.popup} role="region" aria-label="Selected map place" hidden={!carded} />
  </div>;
}
