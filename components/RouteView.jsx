'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X, Loader2, Footprints, TrainFront, Car, LocateFixed, Navigation,
  ExternalLink, MapPin,
} from 'lucide-react';
import GoogleMap, { googleMapsAvailable, catColor } from '@/components/GoogleMap';
import { routeBetween, decodePath, fmtKm } from '@/lib/geo';
import TrainPanel from '@/components/TrainPanel';
import { trainDrawing } from '@/lib/trainMap';
import useSheetDrag from '@/components/useSheetDrag';
import { clockMinutes, fmtDuration, fmtTime, zonedNow } from '@/lib/util';

/**
 * The way there, on this app's own map.
 *
 * Handing straight over to Google Maps answered the question but took the trip
 * with it: you left, and coming back meant finding your way to the right day
 * of the right trip again. The thing actually being asked is usually "how far
 * is this and how long will it take" — which is a picture and two numbers, and
 * both belong here.
 *
 * What does not belong here is turn-by-turn. That needs your position ten
 * times a second and a voice, and it is what a navigation app is; the hand-off
 * stays, as a deliberate last step rather than the first one.
 */

const WAYS = [
  { id: 'WALK', label: 'Walk', icon: Footprints },
  { id: 'TRANSIT', label: 'Transit', icon: TrainFront },
  { id: 'DRIVE', label: 'Drive', icon: Car },
];

const TRAIN_SIZES = ['some', 'all'];

/**
 * `fallback` is where the route starts from when the phone will not say: the
 * activity you are in the middle of. It is a worse answer than your actual
 * position and a far better one than nothing, because at the moment you ask
 * for directions you are usually still at the last place.
 *
 * A hop of the plan, opened from between two stops in the itinerary, is the
 * same screen with its start fixed instead:
 *
 *   start      { lat, lng, title, category }: the stop before, both pins drawn
 *   toCategory the colour of the stop being gone to
 *   firstMode  the way shown first, the one the itinerary draws for this hop
 *   plan       { day, fromEnd, toStart }: trains for the day of the trip, not now
 *   prefer     the lines saved for this hop, asked for first
 *   onUse      saves the train for this hop, as the itinerary's train sheet does
 */
export default function RouteView({
  to, title, fallback, fallbackName, onClose,
  start = null, toCategory = 'sightseeing', firstMode = 'WALK', plan = null, prefer = null,
  onUse = null,
}) {
  const [mode, setMode] = useState(firstMode);
  const [mine, setMine] = useState(null); // the phone's answer, if it gives one
  // With a fixed start there is nothing to ask the phone until its button is pressed.
  const [where, setWhere] = useState(start ? 'idle' : 'asking'); // idle | asking | got | refused | off
  const [follow, setFollow] = useState(false); // map staying under you
  const [heading, setHeading] = useState(null); // which way you are facing
  const [turns, setTurns] = useState(false); // whether this map can face it
  const [legs, setLegs] = useState({}); // mode -> result
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  /*
   * The trains under the map take part of the screen, and their grip pulls
   * them up over most of the map for a long list, and back.
   */
  const trainsRef = useRef(null);
  const [trainsSize, setTrainsSize] = useState('some');
  /*
   * On a phone the trains share the screen's height with the map, so they
   * open folded to a line each and the map stays the thing you look at; a
   * tap opens one. On a wide screen they have a column of their own beside
   * the map, with room for the shown route's steps from the start.
   */
  const [narrow] = useState(() => typeof window !== 'undefined'
    && !!window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
  const trainsDrag = useSheetDrag({
    ref: trainsRef, sizes: TRAIN_SIZES, size: trainsSize, onSize: setTrainsSize,
  });

  /*
   * Where you are, asked for the moment this opens — which is the one moment
   * the request explains itself, because the screen it appears over is a
   * screen about getting somewhere.
   *
   * Asked again on demand, because the first ask can be dismissed by accident
   * and a browser that has been told no once will never prompt again on its
   * own. The button is the only way back from that, so there is a button.
   */
  const ask = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setWhere('off');
      return;
    }
    setWhere('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMine({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setWhere('got');
      },
      (e) => setWhere(e && e.code === 1 ? 'refused' : 'off'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  }, []);

  useEffect(() => { if (!start) ask(); }, [ask, start]);

  /*
   * The compass, which on iOS may only be asked for from inside the gesture
   * that wants it — so this is called from the click handler and nowhere else.
   * Everywhere else the events simply arrive, and the ones that never arrive
   * cost nothing.
   */
  function askCompass() {
    if (!turns) return; // nothing would come of it
    const D = typeof DeviceOrientationEvent !== 'undefined' ? DeviceOrientationEvent : null;
    if (D && typeof D.requestPermission === 'function') {
      D.requestPermission().catch(() => {});
    }
  }

  function locate() {
    askCompass();
    setFollow(true);
    ask();
  }

  /*
   * While following, the position is watched rather than asked for once: the
   * point of the blue state is that the map keeps up with you, and a single
   * fix goes stale the moment you start walking.
   */
  useEffect(() => {
    if (!follow || typeof navigator === 'undefined' || !navigator.geolocation) return undefined;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setMine({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setWhere('got');
      },
      (e) => { setWhere(e && e.code === 1 ? 'refused' : 'off'); setFollow(false); },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [follow]);

  /*
   * Which way the phone is pointing. iOS reports true north directly;
   * everywhere else it is the absolute alpha angle, counted the other way
   * round. Either is then corrected for a phone held sideways, because the
   * sensor answers about the device and the map is drawn on the screen.
   *
   * Ignored below a couple of degrees: a hand is never quite still, and a map
   * that trembles is harder to read than one that lags.
   */
  useEffect(() => {
    if (!follow || !turns) { setHeading(null); return undefined; }
    const on = (e) => {
      let h = null;
      if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
      else if (e.absolute && typeof e.alpha === 'number') h = 360 - e.alpha;
      if (h == null || !Number.isFinite(h)) return;
      const screen = (window.screen && window.screen.orientation
        && window.screen.orientation.angle) || 0;
      const at = (h + screen + 360) % 360;
      setHeading((was) => {
        if (was == null) return at;
        const off = Math.abs((((at - was) % 360) + 540) % 360 - 180);
        return off >= 2 ? at : was;
      });
    };
    const type = 'ondeviceorientationabsolute' in window
      ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(type, on);
    return () => window.removeEventListener(type, on);
  }, [follow, turns]);

  // Your position if the phone gave one, the place you are standing in
  // otherwise, and nothing at all if neither.
  // A hop of the plan starts at its stop wherever you happen to be standing.
  const from = start || mine || (where !== 'asking' && fallback ? fallback : null);
  const guessed = !start && !mine && !!from;

  /*
   * Transit is asked for from now: in greater Tokyo the answer comes from the
   * timetable, and the train to catch is the next one, not a typical one.
   * Google ignores it, answering from now anyway. A hop of the plan is asked
   * as the itinerary asks it — a usual day, the saved lines first — so the two
   * agree on which train it is.
   */
  useEffect(() => {
    if (!from || legs[mode]) return undefined;
    let alive = true;
    setBusy(true); setErr('');
    routeBetween(from, to, mode, plan
      ? { prefer: mode === 'TRANSIT' ? prefer : null }
      : { now: mode === 'TRANSIT' })
      .then((r) => { if (alive) setLegs((v) => ({ ...v, [mode]: r })); })
      .catch(() => { if (alive) setErr('Could not work out a route just now.'); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [from, to, mode, legs, plan, prefer]);

  const leg = legs[mode];
  const nowhere = where !== 'asking' && !from;
  // Trains in Japan, leaving now: the ways to compare, and which the map draws.
  const trains = mode === 'TRANSIT' && leg && leg.found && Array.isArray(leg.options) && leg.options.length
    ? leg.options : null;
  const [shownTrain, setShownTrain] = useState(null);
  const shown = trains ? (trains.find((o) => o.id === shownTrain) || trains[0]) : null;
  // A step of the shown train tapped in the list, lit on the map: { id, leg }.
  const [trainFocus, setTrainFocus] = useState(null);
  useEffect(() => { setTrainFocus(null); }, [mode]);
  const focus = trainFocus && shown && trainFocus.id === shown.id ? trainFocus : null;
  const startLat = start ? start.lat : null;
  const startLng = start ? start.lng : null;
  const startTitle = start ? start.title : '';
  const startCategory = start ? start.category : '';
  const dest = useMemo(() => {
    const end = {
      id: 'to', lat: to.lat, lng: to.lng, day: 'to', title: to.title || title, category: toCategory,
    };
    if (startLat == null) return [end];
    return [{
      id: 'from', lat: startLat, lng: startLng, day: 'to', title: startTitle, category: startCategory || 'sightseeing',
    }, end];
  }, [to.lat, to.lng, to.title, title, toCategory, startLat, startLng, startTitle, startCategory]);
  const path = useMemo(() => {
    // The train shown: each of its legs' lines, end to end.
    if (shown) return shown.legs.flatMap((l) => (l.polyline ? decodePath(l.polyline) : []));
    return leg && leg.polyline ? decodePath(leg.polyline) : null;
  }, [leg, shown]);
  /*
   * The train shown, drawn as the trip map draws it (lib/trainMap): each train
   * in its line's colour, each walk dotted, a badge where a line is boarded,
   * a dot where it is left, the exit and the minutes walked; the other
   * options faint behind it, and shown when clicked. The plain line above is
   * then only what the view is framed on.
   *
   * Between two stops of the plan, nothing else: without it the map joined
   * them with a dashed straight line under whichever route was drawn.
   */
  const toName = to.title || title;
  const trainDrawn = useMemo(() => {
    if (!trains || !shown) return null;
    const train = trainDrawing(trains, shown.id, { to: toName, focus });
    return train && train.segments.length ? train : null;
  }, [trains, shown, toName, focus]);
  const hopLines = useMemo(() => {
    if (trainDrawn) return [{ colour: '#8d8377', train: trainDrawn }];
    return start ? [] : null;
  }, [trainDrawn, start]);

  const maps = `https://www.google.com/maps/dir/?api=1&destination=${to.lat},${to.lng}`
    + `${start ? `&origin=${start.lat},${start.lng}` : ''}`
    + `&travelmode=${mode.toLowerCase()}`;

  /*
   * The trains of a hop of the plan, for its day: leaving when the stop before
   * ends, or in time for the one after — what the itinerary's train sheet does.
   */
  const trainTimes = (() => {
    if (!trains) return null;
    const today = zonedNow(leg.timeZone);
    if (!plan) return { date: today.date, leaveAt: today.minute, live: true };
    const live = plan.day === today.date;
    const end = clockMinutes(plan.fromEnd);
    const begin = clockMinutes(plan.toStart);
    const leaveAt = live ? today.minute : end != null ? end
      : begin != null ? Math.max(0, begin - Math.round(trains[0].seconds / 60)) : 600;
    return { date: plan.day || today.date, leaveAt, live };
  })();

  // Esc closes it, as the close button says, unless whatever opened it already does.
  useEffect(() => {
    if (!start) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [start, onClose]);

  return createPortal((
    <div className={`rv${trains ? ' has-trains' : ''}`}>
      <header className="rv-top">
        <span className="rv-title">{title}</span>
        <button className="btn ghost sm icon-btn" type="button"
          data-tip="Close  Esc" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>

      <div className="rv-ways" role="group" aria-label="How to travel">
        {WAYS.map((w) => {
          const got = legs[w.id];
          return (
            <button key={w.id} type="button" className="btn sm" aria-pressed={mode === w.id}
              onClick={() => setMode(w.id)}>
              <w.icon size={14} aria-hidden="true" />
              {w.label}
              {got && got.found ? (
                <b className="rv-when mono">{got.source === 'model' || got.source === 'walk' ? '~' : ''}{fmtDuration(Math.round(got.seconds / 60))}</b>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* No origin at all means no route to draw — say that once, plainly,
          rather than showing an empty map with a spinner over it. */}
      <div className="rv-map">
        {nowhere ? (
          <p className="rv-nowhere">
            <MapPin size={20} aria-hidden="true" />
            Nothing to measure from — turn location on, or give the activity you
            are at now a place of its own.
          </p>
        ) : googleMapsAvailable() ? (
          <GoogleMap
            /* A fresh array every render is a redraw every render, and this
               screen re-renders on every position fix. */
            stops={dest}
            places={[]}
            focused={null}
            focusedPlace={null}
            stopColour={(s) => catColor(s.category)}
            path={path}
            pathDrawn={!trainDrawn}
            pathStyle={mode === 'WALK' ? 'walk' : null}
            routeLines={hopLines}
            onTrainShow={setShownTrain}
            onTrainFocus={(id, at) => setTrainFocus(id ? { id, leg: at } : null)}
            here={mine}
            follow={follow}
            heading={heading}
            onFollowBreak={() => setFollow(false)}
            onRotatable={setTurns}
            gestures="greedy"
          />
        ) : null}

        {/* Bottom right of the map, where every map keeps this button — the
            words live in the tooltip, because a control this well known does
            not need them and the map has better uses for the space.

            Always there, in both of its states: lit while the map is yours to
            stand in the middle of, plain the moment you take the map back. */}
        <button className={`rv-locate${follow ? ' is-on' : ''}`} type="button"
          onClick={locate} aria-pressed={follow}
          data-tip={follow ? 'Following you'
            : where === 'refused' ? 'Allow location first' : 'Use my location'}
          aria-label="Use my location">
          {where === 'asking' && !mine ? <Loader2 size={17} className="spin" />
            : follow && heading != null ? <Navigation size={17} />
              : <LocateFixed size={17} />}
        </button>
      </div>

      {trains ? (
        <div ref={trainsRef} className="rv-trains" data-size={trainsSize}>
          <button type="button" className="rv-grip" {...trainsDrag.handlers}
            aria-label={trainsSize === 'all' ? 'Show more of the map' : 'Show more of the trains'}
            onClick={() => { if (!trainsDrag.dragged()) setTrainsSize((v) => (v === 'all' ? 'some' : 'all')); }}>
            <span className="rv-grip-bar" aria-hidden="true" />
          </button>
          <div className="rv-trains-list">
            <TrainPanel options={trains} mode={plan ? 'plan' : 'now'} to={to.title || title}
              ends={{ from, to }} date={trainTimes.date} leaveAt={trainTimes.leaveAt} live={trainTimes.live} timeZone={leg.timeZone}
              note={plan ? (leg.source === 'model' ? 'Estimated from how often trains run' : 'Usual weekday trip around 10am')
                : guessed ? `Leaving now from ${fallbackName || 'where you were'}` : 'Leaving now'}
              shownId={shown.id} onShow={setShownTrain} preferMissing={!!leg.preferMissing}
              focus={focus} onFocus={(id, at) => {
                setTrainFocus(id ? { id, leg: at } : null);
                // On a phone, the list pulled up over the map is folded down so the lit leg can be seen.
                if (id) setTrainsSize('some');
              }}
              startClosed={narrow}
              savedId={plan ? (trains.find((o) => o.tags && o.tags.includes('saved')) || {}).id || null : null}
              onUse={plan ? onUse : null} />
          </div>
        </div>
      ) : null}

      <footer className="rv-foot">
        {where === 'asking' && !from ? (
          <p className="rv-note"><LocateFixed size={14} /> Finding where you are</p>
        ) : nowhere ? (
          <p className="rv-note">No starting point.</p>
        ) : busy ? (
          <p className="rv-note"><Loader2 size={14} className="spin" /> Working out the route</p>
        ) : err ? (
          <p className="rv-note">{err}</p>
        ) : trains ? null : leg && !leg.found ? (
          <p className="rv-note">{leg.source === 'timetable'
            ? 'No more trains from here today.'
            : `No ${WAYS.find((w) => w.id === mode).label.toLowerCase()} route between here and there.`}</p>
        ) : leg ? (
          <p className="rv-said">
            <b>{leg.source === 'model' || leg.source === 'walk' ? 'About ' : ''}{fmtDuration(Math.round(leg.seconds / 60)) || 'Under a minute'}</b>
            <span className="dim"> · {fmtKm(leg.metres / 1000)}</span>
            {/* No timetable here: the lines are right, the minutes are worked out. */}
            {leg.source === 'model' ? (
              <span className="rv-from" data-tip="No timetable here, so the time is worked out from how often trains run on these lines">estimated</span>
            ) : leg.source === 'walk' ? (
              <span className="rv-from">quicker on foot</span>
            ) : null}
            {/* Said out loud, because a time measured from the wrong place is
                worth having and not worth mistaking for the right one. */}
            {guessed ? (
              <span className="rv-from">from {fallbackName || 'where you were'}</span>
            ) : null}
            {/* From a timetable, each train says when it leaves, and a train
                that runs on as another line says to stay on it. */}
            {leg.lines.length ? (
              <span className="rv-lines">
                {leg.lines.map((l) => (
                  <span className="rv-line" key={l.name + l.from}
                    data-tip={l.departs ? (l.through ? `Same train, on from ${l.from}` : `From ${l.from} at ${fmtTime(l.departs)}`) : undefined}>
                    {l.name}
                    {l.departs && !l.through ? <span className="mono"> {fmtTime(l.departs)}</span> : null}
                  </span>
                ))}
              </span>
            ) : null}
          </p>
        ) : null}

        <a className="btn primary rv-go" href={maps} target="_blank" rel="noreferrer">
          <ExternalLink size={15} /> Navigate
        </a>
      </footer>
    </div>
  ), document.body);
}
