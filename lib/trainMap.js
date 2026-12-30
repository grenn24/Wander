/*
 * What the map draws for a hop's train options (lib/trainOptions): the
 * option being shown leg by leg — each train in its line's colour, each walk
 * dotted — the other options faint behind it, and the marks along the way:
 * a dot at each station got off at, the line's badge where it is boarded,
 * the exit, and how long each walk takes. Each piece carries its tooltip.
 * Plain data, so it is tested with node; components/GoogleMap draws it.
 */

import { decodePath } from './polyline.js';
import { thinPath, activityEnd, haversine } from './geo.js';
import { legTip, optionTip } from './trainView.js';

const pathOf = (leg) => (leg.polyline ? decodePath(leg.polyline) : []);

function middle(path) {
  if (path.length === 1) return path[0];
  const a = path[Math.floor((path.length - 1) / 2)];
  const b = path[Math.ceil((path.length - 1) / 2)];
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

/**
 *   options  a hop's options
 *   shownId  the one to draw; the first where it is not among them
 *   to       where the hop ends, for the tooltips
 *   walk     the colour walks are drawn in (the day's)
 *   focus    { id, leg }: one leg of an option picked in the list (its index in
 *            option.legs), drawn over the rest, which go faint, as Google Maps
 *            lights the step you tap; ignored unless that option is the one shown
 *
 * Returns { shownId, segments: [{ path, colour, kind, tip, leg, lit?, dim? }],
 * faint: [{ id, path, tip }], marks: [{ at, kind: 'station'|'board'|'exit'|'walk',
 * line?, label?, leg, dim? }], focus: { leg, path } | null }.
 */
export function trainDrawing(options, shownId, { to = '', walk = '#8d8377', focus = null } = {}) {
  if (!options || !options.length) return null;
  const shown = options.find((o) => o.id === shownId) || options[0];
  const segments = [];
  const marks = [];
  shown.legs.forEach((leg, i) => {
    const path = pathOf(leg);
    if (path.length < 2) return;
    if (leg.kind === 'ride') {
      const colour = leg.line.colour || (leg.line.operator && leg.line.operator.colour) || walk;
      segments.push({ path, colour, kind: 'ride', tip: legTip(shown, i, { to }), leg: i });
      if (!leg.through) marks.push({ at: path[0], kind: 'board', line: leg.line, leg: i });
      marks.push({ at: path[path.length - 1], kind: 'station', leg: i });
    } else if (leg.kind === 'walk') {
      segments.push({ path, colour: walk, kind: 'walk', tip: legTip(shown, i, { to }), leg: i });
      // A walk out of an exit goes station, exit, destination: the exit marked, the minutes beyond it.
      const out = leg.exit && path.length > 2 ? 1 : 0;
      marks.push({ at: middle(path.slice(out)), kind: 'walk', label: `${leg.minutes} min`, leg: i });
      if (leg.exit) marks.push({ at: path[out], kind: 'exit', label: leg.exit, leg: i });
    }
  });
  // The leg picked, where it is one of the shown option's and has a line to draw.
  const lit = focus && focus.id === shown.id ? segments.find((sg) => sg.leg === focus.leg) : null;
  if (lit) {
    segments.forEach((sg) => { if (sg === lit) sg.lit = true; else sg.dim = true; });
    // The picked leg's own marks stay as they are: its badge, the station it ends at, its exit and minutes.
    marks.forEach((mk) => { if (mk.leg !== lit.leg) mk.dim = true; });
  }
  const faint = options.filter((o) => o !== shown).map((o) => ({
    id: o.id,
    path: o.legs.flatMap(pathOf),
    tip: optionTip(o, { to, fare: o.fare }),
  })).filter((f) => f.path.length > 1);
  return { shownId: shown.id, segments, faint, marks, focus: lit ? { leg: lit.leg, path: lit.path } : null };
}

const trainsOf = (leg) => (leg && leg.options.find((o) => o.mode === 'TRANSIT' && o.trains)) || null;

/**
 * The lines the trip map draws, one for each hop. While a hop's train
 * options are open, that hop alone, its option shown train by train, without
 * the others: nothing else on the map competes with it. Otherwise each hop
 * the way the Routes setting draws it; a train among them carries what it
 * rides (`tip`) and its hop (`open`), to say so when pointed at and to open
 * its options when clicked. Every line names the stop it belongs to (`stop`),
 * which opens when it is clicked: a ride (`ride`) its journey, a hop the stop it
 * leads to. Where the two share a track or a road, the ride is the one clicked.
 *
 *   hops      [{ key, from, to, toTitle, day, stopId?, toId? }]
 *   legs      the hops' ways, from components/useLegs: { byKey }
 *   open      the hop whose train options are open, or null
 *   shown     the option shown for each hop, by key
 *   focus     { id, leg }: a leg of the open hop's shown option picked in its list
 *   colourOf  a hop's day colour
 *   trains    whether trains say what they are and open (the trip's hops, not picked stops)
 *
 * Returns [{ from, to, colour, path, estimate, stop, ride?, tip?, open? }] or, for the open
 * hop, [{ from, to, colour, train }] (trainDrawing's, with no faint options).
 */
export function hopLines(hops, legs, { open = null, shown = {}, focus = null, colourOf = () => '#8d8377', trains = false } = {}) {
  if (trains && open) {
    const h = hops.find((x) => x.key === open);
    const way = h && trainsOf(legs.byKey[h.key]);
    const colour = h && colourOf(h);
    const train = way && trainDrawing(way.trains, shown[h.key], { to: h.toTitle, walk: colour, focus });
    if (train) return [{ from: h.from, to: h.to, colour, train: { ...train, faint: [] } }];
  }
  return hops.map((h) => {
    const leg = legs.byKey[h.key];
    const way = leg && leg.options.find((o) => o.mode === leg.drawn);
    // A modelled train time is an estimate, but its line follows the real track, so it is drawn.
    const real = !!(way && way.polyline && (!way.estimate || way.source === 'model'));
    const first = trains && real && way.mode === 'TRANSIT' && way.trains ? way.trains[0] : null;
    return {
      from: h.from, to: h.to, colour: colourOf(h), stop: h.stopId ?? h.toId ?? h.key,
      ...(h.stopId != null ? { ride: true } : {}),
      // Thinned: a drive across a city comes back with hundreds of points a
      // few metres apart, and every one of them is carried in every frame.
      path: real ? thinPath(decodePath(way.polyline), 15) : null, estimate: !real,
      ...(first ? { tip: optionTip(first, { to: h.toTitle, fare: first.fare }), open: h.key } : {}),
      // A flight's: the shortest way over the globe, not a ruler line on the map.
      ...(h.geodesic ? { geodesic: true } : {}),
    };
  });
}

/*
 * How a journey's own ride is routed: a train on its tracks, a bus or a car
 * on the road it drives, a ferry straight across the water. A transfer, or a
 * journey with no kind, goes the way any hop would. A flight is an arc over
 * the globe: without it, a day that starts with one has its first pin alone
 * on another continent.
 */
const RIDE_WAYS = { train: 'TRANSIT', bus: 'DRIVE', car: 'DRIVE', ferry: 'straight', flight: 'arc' };

/**
 * The rides the map draws besides the hops: each journey's own way from where
 * it departs (its pin) to where it arrives (its arrival pin, lib/geo
 * activityEnd). A hop runs from one stop's end to the next stop's start, so
 * without these the bus itself, from the station to the park, was never drawn.
 *
 * Shaped as hops (components/useLegs, hopLines), with no pair of stops to keep
 * a chosen way under: { key, stopId, day, from, to, km, toTitle } and `only`, the one
 * way to ask for, or `straight`, nothing to ask for at all (a flight's
 * `geodesic` too). A journey whose arrival is not found yet, or that arrives
 * where it set off, has no ride.
 */
export function rideHops(stops) {
  return (Array.isArray(stops) ? stops : []).flatMap((a) => {
    if (!a || a.category !== 'transport' || a.lat == null || a.lng == null) return [];
    const from = { lat: Number(a.lat), lng: Number(a.lng) };
    const to = activityEnd(a);
    if (!to || !Number.isFinite(from.lat) || !Number.isFinite(from.lng)) return [];
    const km = haversine(from.lat, from.lng, to.lat, to.lng);
    if (!(km >= 0.05)) return [];
    const way = RIDE_WAYS[a.subtype] || null;
    return [{
      key: `ride:${a.id}`, stopId: a.id, day: a.day, from, to, km,
      toTitle: String((a.details && a.details.to) || ''),
      ...(way === 'arc' ? { straight: true, geodesic: true }
        : way === 'straight' ? { straight: true } : way ? { only: way } : {}),
    }];
  });
}

const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where a mark on screen can go clear of what is already there: [dx, dy] in
 * pixels, [0, 0] where it is clear already, the nearest way round otherwise
 * (above, below, beside, then further), or null where nothing near is clear.
 *
 *   rect   the mark's box { left, right, top, bottom }
 *   taken  the boxes it must not cover: the stops' pins, the marks placed before it
 */
export function clearSpot(rect, taken, gap = 4) {
  const up = rect.bottom - rect.top + gap;
  const side = (rect.right - rect.left) / 2 + gap + 10;
  const tries = [[0, 0], [0, -up], [0, up], [side, 0], [-side, 0], [side, -up], [-side, -up], [side, up], [-side, up],
    [0, -2 * up], [0, 2 * up], [2 * side, 0], [-2 * side, 0]];
  return tries.find(([dx, dy]) => {
    const moved = { left: rect.left + dx, right: rect.right + dx, top: rect.top + dy, bottom: rect.bottom + dy };
    return !taken.some((t) => overlaps(moved, t));
  }) || null;
}
