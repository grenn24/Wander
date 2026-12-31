'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  MapPinOff, Loader2, Plus, SquarePen, X,
  Search, Crosshair, ChevronUp, ChevronDown, ChevronLeft, ChevronRight, Check, List, TrainFront,
  Bookmark, Trash2, LocateFixed,
} from 'lucide-react';
import {
  fmtDay, fmtDayTiny, fmtTime, shortPlace, sortActs, zonedNow, clockMinutes,
} from '@/lib/util';
import { categoryIcon } from '@/lib/icons';
import {
  reverseGeocode, nearby, searchPlaces, haversine, activityDistance, activityEnd, placeDetails, cachedDetails,
  NEARBY_KINDS,
} from '@/lib/geo';
import GoogleMap, {
  googleMapsAvailable, catColor, dayColor,
} from '@/components/GoogleMap';
import PlacePhoto from '@/components/PlacePhoto';
import PlacePanel, { PlaceBrief, PlaceRoute, RouteBrief } from '@/components/PlacePanel';
import SheetClose from '@/components/SheetClose';
import MapExploreBar from '@/components/MapExploreBar';
import MapFindsStrip from '@/components/MapFindsStrip';
import { openingDay, nextStop, morningStarts } from '@/lib/mapDay';
import { clockAt } from '@/public/trip-time';
import { categoryOf } from '@/components/askLookup';
import Lightbox from '@/components/Lightbox';
import Popover from '@/components/Popover';
import { viewportChanged } from '@/lib/explore';
import { keptState } from '@/lib/useBackClose';
import TravelArt from '@/components/TravelArt';
import LegLine from '@/components/LegLine';
import TrainPanel from '@/components/TrainPanel';
import { hopLines, rideHops } from '@/lib/trainMap';
import useLegs, { useLegChoices } from '@/components/useLegs';
import { savedLines } from '@/lib/travel';
import { itineraryEntries, stayName } from '@/lib/lodging';
import { useMapPreferences } from '@/components/MapAppearance';
import { inkOn } from '@/components/mapPin';
import useKept from '@/components/useKept';
import useSheetDrag from '@/components/useSheetDrag';
import { useTrip } from '@/components/TripProvider';
import BookmarkButton, { EditCategoryButton, NewCategoryButton, removeBookmarkQuestion } from '@/components/BookmarkButton';
import { useApp } from '@/components/AppProvider';
import MapFilter from '@/components/MapFilter';
import {
  showsStop, showsBookmark, readFilter, writeFilter, withStops, bmKey,
} from '@/lib/mapFilter';
import m from './MapView.module.css';

/** The id of the activity a stop is a view of: a checkout's own stay. */
const sourceId = (a) => (a ? (a._source || a).id : null);

/** The hotel's own mark, the same on its pin and in the list. */
const StayIcon = categoryIcon('lodging');

/** A stop that is a place to be, rather than a way of getting somewhere. */
const notJourney = (a) => a.category !== 'transport';

export default function MapView({
  trip, days, activities, onEdit, onSetCoords, onNewAt, opening = '', onTransitPick = null,
}) {
  const mapsReady = googleMapsAvailable();
  const [err, setErr] = useState('');
  /*
   * One day at a time: today while the trip is on, its first day otherwise
   * (lib/mapDay). A day's "Map" button in the itinerary lands here with
   * ?day=, and ?day=all is the whole trip. "Today" is the trip's own date,
   * the one the itinerary marks, so the two tabs never disagree.
   */
  const params = useSearchParams();
  const pathname = usePathname();
  const today = clockAt(trip && trip.timezone).day;
  /*
   * The trip as the itinerary lists it: a dated stay is its check-in on the
   * day it starts and its checkout on the day it ends (lib/lodging), not one
   * row on the check-in day alone, so the morning you leave a hotel has it
   * among the day's stops. The checkout keeps its own id so the two never
   * collide in the list, the pins or the legs; `_source` is the booking itself.
   */
  const entries = useMemo(() => itineraryEntries(activities)
    .map((e) => (e._phase === 'check_out' ? { ...e, id: e._entryId } : e)), [activities]);
  // A stop's booking id: the stay behind a checkout, where a chosen way is kept.
  const stopSource = (id) => sourceId(entries.find((e) => e.id === id)) ?? id;
  const placeDays = useMemo(() => new Set(entries
    .filter((a) => a.lat != null && a.lng != null && notJourney(a)).map((a) => a.day)), [entries]);
  const homeDay = openingDay(days, today, null, placeDays);
  /*
   * ?focus=<activity> (a briefing email's "Show on map", as the itinerary
   * takes ?focus=) opens on that stop's own day with the map on it. Read once:
   * the address is rewritten below, and the stops may arrive after the page.
   */
  const [wantFocus] = useState(() => params.get('focus'));
  /*
   * A day's Map button sends ?show=stops: its stops are what was asked for,
   * so they are shown whatever the filter hid, and framed afresh rather than
   * at the view kept for that day (which, with them hidden, was the world).
   * A stop to focus on is asked for the same way. Read once; the address is
   * rewritten below.
   */
  const [wantStops] = useState(() => params.get('show') === 'stops' || !!params.get('focus'));
  const focusStop = (list) => (wantFocus
    ? list.find((a) => String(a.id) === wantFocus && a.lat != null && a.lng != null) || null
    : null);
  const [day, setDay] = useState(() => {
    const at = focusStop(activities);
    return openingDay(days, today, at ? at.day : params.get('day'), placeDays);
  });
  function stepDay(by) {
    const at = day === 'all' ? (by > 0 ? 0 : -1) : days.indexOf(day) + by;
    if (at < 0 || at >= days.length) return;
    setDay(days[at]);
    setFocused(null);
  }
  // The address follows the day, so a reload or a shared link shows the same
  // one. replaceState rather than router.replace: a navigation would remount
  // the map and throw away where it was looking. A stop's editor open over the
  // map keeps its own part of it (?stop=). Put right again after Back: closing
  // an editor returns to the address from before the day changed under it.
  const search = params.toString();
  useEffect(() => {
    if (!window.history?.replaceState) return;
    const query = new URLSearchParams();
    if (day !== homeDay) query.set('day', day);
    const editing = new URLSearchParams(window.location.search).get('stop');
    if (editing) query.set('stop', editing);
    const next = String(query) ? `${pathname}?${query}` : pathname;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      window.history.replaceState(keptState(), '', next);
    }
  }, [day, pathname, homeDay, search]);
  const [focused, setFocused] = useState(() => {
    const at = focusStop(activities);
    return at ? at.id : null;
  });
  const focusDone = useRef(!wantFocus || !!focused);
  useEffect(() => {
    if (focusDone.current) return;
    const at = focusStop(activities);
    if (!at) return;
    focusDone.current = true;
    setDay(at.day);
    setFocused(at.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activities]);
  const [locating, setLocating] = useState(null); // {done, total}
  const [kind, setKind] = useState(null);
  const [places, setPlaces] = useState([]);
  const [placesBusy, setPlacesBusy] = useState(false);
  const [dropped, setDropped] = useState(null); // {lat,lng,label,name}
  const [view, setView] = useState(null); // {lat,lng,radius} — what the map is showing
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState(null); // free-text results, null until searched
  const [searching, setSearching] = useState(false);
  const [pickedPlace, setPickedPlace] = useState(null);
  const [searchedAt, setSearchedAt] = useState(null); // where the results came from
  const [epoch, setEpoch] = useState(0); // bumped to ask again
  // Asking again for a map that has moved, with the last results still up.
  const [refreshing, setRefreshing] = useState(false);
  // The kind whose next search is that kind of asking again, not a new one.
  const follow = useRef(null);
  // The words last searched for: what a moved map searches again, not half-typed ones.
  const asked = useRef('');
  // Counts free-text searches, so an answer that comes back after another
  // search, a kind or Clear does not put its results back.
  const askId = useRef(0);
  /*
   * Where the map was sent to look around (a stop's or a place's Nearby):
   * { lat, lng } until the map has arrived there, so the search is of the view
   * it arrives at. Searches are always of what the map shows.
   */
  const goingTo = useRef(null);
  /*
   * A place opened in the panel — a result, a pin of one, or any of Google's
   * own places tapped on the map — described in full, as the Assistant's map
   * does (components/PlacePanel): photos, hours, reviews, the way there from a
   * stop, and Street View. `placeMode` is that place's page or the way there.
   */
  const [place, setPlace] = useState(null);
  const [placeMode, setPlaceMode] = useState('place'); // place | route
  const [facts, setFacts] = useState({}); // place_id -> details | 'failed'
  const [route, setRoute] = useState(null); // { path, way, from, fromName, to, toName, here, ends } (PlaceRoute)
  const [fit, setFit] = useState(null); // results around a stop, framed once
  const [street, setStreet] = useState(null); // { lat, lng } Street View is looking at
  const [streetState, setStreetState] = useState('off'); // off | asking | open | none
  /*
   * Where you are, as a blue dot on the trip map: the first thing anyone
   * looks for on a map held up in the street, and until now only on the
   * directions screen.
   *
   * Asked for only by the button, so opening the map never throws a
   * permission prompt at anyone. Once a browser has said yes, the dot is
   * simply there on the next visit, without the map moving to it.
   *
   * `tracking` is the map staying centred on you. A drag hands the map back
   * (onFollowBreak) but the dot keeps up; the button centres it again.
   */
  const [mine, setMine] = useState(null); // { lat, lng }
  const [whereState, setWhereState] = useState('idle'); // idle | asking | got | refused | off
  const [tracking, setTracking] = useState(false);
  const watching = useRef(null);
  // Pressed before the first fix: centre on it when it comes, zoomed in.
  const wantCentre = useRef(false);
  const watchMe = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setWhereState('off'); return; }
    if (watching.current != null) return;
    watching.current = navigator.geolocation.watchPosition(
      (pos) => {
        setMine({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setWhereState('got');
        if (wantCentre.current) { wantCentre.current = false; setTracking(true); }
      },
      (e) => {
        // A timeout is the phone still looking; anything else ends the watch.
        if (e && e.code === 3) return;
        const refused = e && e.code === 1;
        setWhereState(refused ? 'refused' : 'off');
        if (wantCentre.current) {
          setErr(refused
            ? 'Location is blocked for this site. Allow it in your browser’s site settings, then try again.'
            : 'Could not find where you are just now.');
        }
        wantCentre.current = false;
        setTracking(false);
        if (watching.current != null) navigator.geolocation.clearWatch(watching.current);
        watching.current = null;
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
  }, []);
  useEffect(() => {
    let alive = true;
    const perms = typeof navigator !== 'undefined' && navigator.permissions;
    if (perms && perms.query) {
      perms.query({ name: 'geolocation' })
        .then((s) => { if (alive && s.state === 'granted') watchMe(); })
        .catch(() => {});
    }
    return () => {
      alive = false;
      if (watching.current != null && navigator.geolocation) navigator.geolocation.clearWatch(watching.current);
      watching.current = null;
    };
  }, [watchMe]);
  function locateMe() {
    setErr('');
    if (mine && watching.current != null) {
      // Already known: centring is all there is to do. Off and on again, so
      // a second press after a drag re-aims and zooms in as the first did.
      setTracking(false);
      requestAnimationFrame(() => setTracking(true));
      return;
    }
    wantCentre.current = true;
    setWhereState('asking');
    // A watch that was refused or failed is gone, so this asks afresh.
    watchMe();
  }
  /*
   * How much of the phone screen the panel is taking.
   *
   * Collapsed it is a search box and four chips over the map; open it is a
   * list over the lower part of the map; pulled all the way up it is the
   * whole screen, for a long list or a hop's trains. The bar can be pulled
   * between them — it looks like a handle, so it is one — and the sheet
   * always settles on one of the three, never wherever the hand happened to
   * stop. A tap on the bar opens it, or puts it away from either height.
   */
  const [sheetSize, setSheetSize] = useState('shut'); // shut | open | full
  const sheetOpen = sheetSize !== 'shut';
  const setSheetOpen = useCallback((open) => setSheetSize((was) => {
    const want = typeof open === 'function' ? open(was !== 'shut') : open;
    if (!want) return 'shut';
    return was === 'shut' ? 'open' : was;
  }), []);
  /*
   * On a phone the sheet slides up to open and back down to close: it keeps
   * its open shape for the length of the slide down, marked as leaving from
   * the moment it is put away, and the corner controls take its place once it
   * has gone (MapView.module.css).
   */
  const sheet = useKept(sheetOpen ? sheetSize : null, 260);
  const panelRef = useRef(null);
  /*
   * Its sizes are classes on the stage rather than anything on the sheet
   * itself, so that is what the drag tries on while it measures them.
   */
  const SHEET_SIZES = ['shut', 'open', 'full'];
  const sheetDrag = useSheetDrag({
    ref: panelRef,
    sizes: SHEET_SIZES,
    size: sheetSize,
    apply: (el, name) => {
      if (!stageRef.current) return;
      stageRef.current.classList.toggle('is-open', name !== 'shut');
      stageRef.current.classList.toggle('is-full', name === 'full');
    },
    onSize: setSheetSize,
  });
  const [panelView, setPanelView] = useState('explore');
  // The day being shown, on a phone: one button over the map, its days in a list.
  const [dayEl, setDayEl] = useState(null);
  const [dayOpen, setDayOpen] = useState(false);
  const [shots, setShots] = useState(null); // { photos, index, title }
  const viewRef = useRef(null);
  const stageRef = useRef(null);
  /*
   * How far in from each edge of the map the things laid over it reach, for
   * the map to frame stops in what is left: the day chips along the top, and
   * the panel down the right, with the route card beside it while stops are
   * picked — or, on a phone, the sheet along the bottom. Measured when asked,
   * since the panel's size depends on the window.
   */
  const covered = useCallback(() => {
    const stage = stageRef.current;
    const canvas = stage && stage.querySelector('.mapcanvas');
    if (!canvas) return null;
    const box = canvas.getBoundingClientRect();
    const cover = { top: 0, right: 0, bottom: 0, left: 0 };
    // The search over the top, and the cards found along the foot.
    const bar = stage.querySelector('.mapexplore');
    const top = bar && bar.getBoundingClientRect();
    if (top && top.height) cover.top = Math.max(0, top.bottom - box.top);
    const strip = stage.querySelector('.mapfinds-strip');
    const foot = strip && strip.getBoundingClientRect();
    if (foot && foot.height) cover.bottom = Math.max(0, box.bottom - foot.top);
    const panel = stage.querySelector('.mappanel');
    const side = panel && panel.getBoundingClientRect();
    if (side && side.width && side.height) {
      /*
       * The sheet along the bottom spans nearly the whole width. Put away, it
       * is two small controls in a bottom corner, which is a bottom edge too,
       * not a strip down the right. Otherwise it is the column down the right.
       */
      if (side.width > box.width * 0.8 || side.height < box.height * 0.3) cover.bottom = Math.max(cover.bottom, box.bottom - side.top);
      else if (side.left > box.left + box.width / 2) cover.right = Math.max(0, box.right - side.left);
    }
    // The cards beside the panel: the route through picked stops, a place's.
    // Not one on its way out: the map is about to have that room back.
    [
      stage.dataset.card === 'leaving' ? null : stage.querySelector('[data-route-card]'),
      stage.dataset.place === 'leaving' ? null : stage.querySelector('[data-place-card]'),
    ].forEach((card) => {
      const beside = card && card.getBoundingClientRect();
      if (beside && beside.width && cover.right) cover.right = Math.max(cover.right, box.right - beside.left);
    });
    return cover;
  }, []);
  /*
   * While the sheet is still sliding up, or growing or shrinking to another
   * size, a promise that it has got there: what `covered` measures in the
   * meantime is where it is on the way, so the map looks again once it is
   * where it is going. Null when it is still.
   */
  const coverMoving = useCallback(() => {
    const panel = stageRef.current && stageRef.current.querySelector('.mappanel');
    const moving = panel && panel.getAnimations ? panel.getAnimations().filter((a) => a.playState === 'running') : [];
    return moving.length ? Promise.allSettled(moving.map((a) => a.finished)) : null;
  }, []);
  const panelScrollRef = useRef(null);
  /*
   * On a phone the bookmarks are a drawer of their own, opened by their own
   * button over the map, not a section under the day's stops: the sheet then
   * holds them alone (data-view "marks", globals.css). Beside the panel on a
   * wide screen they stay under the stops, where there is room for both.
   * Put away, the sheet goes back to being the stops' the next time.
   */
  const [marksView, setMarksView] = useState(false);
  useEffect(() => {
    if (sheetSize !== 'shut') return undefined;
    // Once it has slid away, so it does not change while it goes.
    const t = setTimeout(() => setMarksView(false), 300);
    return () => clearTimeout(t);
  }, [sheetSize]);

  // Finding the way to a place: From and To stand where the search does.
  const routing = !!place && placeMode === 'route';
  const [endsSlot, setEndsSlot] = useState(null);

  /*
   * How far down the search over the map reaches, kept on the stage as
   * --explore-bottom, so what sits under it (Map appearance, a problem being
   * reported) stays just under it however tall it is — a long place name in
   * the box, Clear appearing, the text made larger.
   */
  useEffect(() => {
    const stage = stageRef.current;
    const bar = stage && stage.querySelector('.mapexplore');
    if (!bar || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const top = stage.getBoundingClientRect().top;
      stage.style.setProperty('--explore-bottom', `${Math.round(bar.getBoundingClientRect().bottom - top)}px`);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(bar);
    measure();
    return () => watch.disconnect();
    // Measured again when the search comes back after Street View, or after directions.
  }, [mapsReady, streetState, routing]);

  /*
   * Where a place's card goes. Beside the panel, as a card of its own, where
   * the screen is wide enough to keep some map showing past it: the list it
   * was opened from stays, so the next stop is one click away rather than
   * Back and then that click. In the panel, in place of the list, where it is
   * not (a phone's sheet, a narrow window). `low` is the card starting under
   * the search, when the search reaches across to where the card goes.
   * The sizes are MapView.module.css .placeFloat's and the panel's.
   */
  const [room, setRoom] = useState({ beside: false, low: false });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return undefined;
    const wide = window.matchMedia('(min-width: 1001px)');
    const CARD_LEFT = 396 + 372; // the card's left edge, in from the stage's right
    const MAP_LEFT = 320; // the least map worth leaving between the card and the left edge
    const measure = () => {
      const box = stage.getBoundingClientRect();
      const beside = wide.matches && box.width >= CARD_LEFT + 12 + MAP_LEFT;
      const bar = stage.querySelector('.mapexplore');
      const reach = bar ? bar.getBoundingClientRect().right - box.left : 0;
      const low = beside && reach + 12 > box.width - CARD_LEFT;
      setRoom((r) => (r.beside === beside && r.low === low ? r : { beside, low }));
    };
    const watch = new ResizeObserver(measure);
    watch.observe(stage);
    const bar = stage.querySelector('.mapexplore');
    if (bar) watch.observe(bar);
    wide.addEventListener('change', measure);
    measure();
    return () => { watch.disconnect(); wide.removeEventListener('change', measure); };
  }, [mapsReady, streetState]);

  /*
   * On a phone, a press on the map puts the sheet away: the map is what the
   * press was for. Heard before the map hears it and not stopped, so the same
   * press still pans the map or taps a pin. Not a press on the controls laid
   * over the map (Map appearance, a stop's card), which are not the map.
   */
  useEffect(() => {
    if (!sheetOpen) return undefined;
    const canvas = stageRef.current && stageRef.current.querySelector('.mapcanvas');
    if (!canvas) return undefined;
    const phone = window.matchMedia('(max-width: 1000px)');
    const pressed = (event) => {
      if (!phone.matches) return;
      const path = event.composedPath ? event.composedPath() : [event.target];
      if (path.some((node) => node instanceof Element && node.matches('.map-appearance, .gminfo'))) return;
      setSheetOpen(false);
    };
    canvas.addEventListener('pointerdown', pressed, true);
    return () => canvas.removeEventListener('pointerdown', pressed, true);
  }, [sheetOpen]);

  /*
   * A dropped point stays while a stop is being written there, so closing the
   * editor without saving leaves it as it was, and goes once the stop it
   * became is in the trip.
   */
  useEffect(() => {
    if (!dropped) return;
    const near = (a) => Math.abs(Number(a.lat) - dropped.lat) < 1e-6 && Math.abs(Number(a.lng) - dropped.lng) < 1e-6;
    if (activities.some((a) => a.lat != null && a.lng != null && near(a))) setDropped(null);
  }, [dropped, activities]);
  // A newly dropped pin must not open below the list's previous scroll position.
  useEffect(() => {
    if (dropped && panelScrollRef.current) panelScrollRef.current.scrollTop = 0;
  }, [dropped]);

  const inDay = useCallback(
    (a) => day === 'all' || a.day === day,
    [day],
  );

  /* Every activity with coordinates is a stop. There is no other kind. */
  const located = useMemo(() => entries.filter((a) => a.lat != null && a.lng != null), [entries]);
  // The day's plans with no place yet, which the map cannot show (see the list's empty state).
  const unplaced = useMemo(() => entries.filter((a) => (a.lat == null || a.lng == null) && inDay(a))
    .slice().sort((a, b) => (a.day === b.day ? sortActs(a, b) : (a.day < b.day ? -1 : 1))), [entries, inDay]);
  const stops = useMemo(() => located
    .filter(inDay)
    .slice()
    .sort((a, b) => (a.day === b.day ? sortActs(a, b) : (a.day < b.day ? -1 : 1))),
  [located, inDay]);

  /*
   * The filter (components/MapFilter, lib/mapFilter): which of the trip's own
   * places the map shows, by kind and by category. It only takes pins and
   * rows away. `stops` stays the whole day, so the numbers, the legs between
   * stops and the routes fetched for them are the day's own whatever is
   * hidden; a stop keeps its number, and a line is drawn only where both of
   * its ends are shown.
   */
  const {
    bookmarks, bookmarkCategories, bookmarksOn,
    saveBookmark, removeBookmark, addBookmarkCategory, updateBookmarkCategory, removeBookmarkCategory,
  } = useTrip();
  const tripId = trip && trip.id;
  const [hidden, setHiddenNow] = useState(() => {
    const kept = readFilter(tripId);
    if (!wantStops) return kept;
    const next = withStops(kept);
    if (next.length !== kept.length) writeFilter(tripId, next);
    return next;
  });
  const setHidden = useCallback((next) => { setHiddenNow(next); writeFilter(tripId, next); }, [tripId]);
  const filtering = hidden.length > 0;
  const shownStops = useMemo(() => (filtering ? stops.filter((a) => showsStop(hidden, a)) : stops), [stops, hidden, filtering]);
  const shownIds = useMemo(() => new Set(shownStops.map((a) => a.id)), [shownStops]);
  const shownBookmarks = useMemo(
    () => (bookmarksOn ? bookmarks.filter((b) => showsBookmark(hidden, b)) : []),
    [bookmarks, bookmarksOn, hidden],
  );
  const categoryById = useMemo(() => new Map(bookmarkCategories.map((c) => [c.id, c])), [bookmarkCategories]);

  /* Has a place written down, but we have not worked out where that is yet. */
  const unresolved = useMemo(
    () => activities.filter((a) => (a.location || '').trim() && a.lat == null),
    [activities],
  );

  /*
   * What each stop is reached from: the stop before it that day, or for the
   * day's first, where you slept (lib/mapDay morningStarts), as the itinerary
   * has it. The stay is not a stop of the day: it has no number, and is not
   * counted, picked or listed as one.
   */
  const starts = useMemo(() => morningStarts(stops, activities, unplaced), [stops, activities, unplaced]);
  const prevOf = useMemo(() => Object.fromEntries(stops.map((a, i) => [
    a.id, starts[a.id] || (i && stops[i - 1].day === a.day ? stops[i - 1] : null),
  ])), [stops, starts]);
  // Whether the filter shows where a stop is reached from.
  const fromShown = (a) => {
    const prev = prevOf[a.id];
    return !!prev && (prev._morning ? showsStop(hidden, prev) : shownIds.has(prev.id));
  };

  /** Consecutive legs within a day, for the route line and the distances. */
  const legs = useMemo(() => {
    const out = {};
    stops.forEach((a) => {
      const km = activityDistance(prevOf[a.id], a);
      if (km != null) out[a.id] = km;
    });
    return out;
  }, [stops, prevOf]);

  /*
   * The real way from each stop to the next, once Routes are turned on in Map
   * appearance: times for each way in the list, and the way it draws on the map.
   */
  const [mapPrefs] = useMapPreferences();
  const [choices, choose] = useLegChoices(trip && trip.id);
  const hops = useMemo(() => {
    const out = [];
    stops.forEach((a) => {
      const prev = prevOf[a.id];
      const km = activityDistance(prev, a);
      if (km != null) {
        out.push({
          key: a.id, hop: `${sourceId(prev)}>${sourceId(a)}`, day: a.day,
          from: activityEnd(prev), to: { lat: a.lat, lng: a.lng }, km,
          fromTitle: prev.title, toTitle: a.title, fromEnd: prev.end_time, toStart: a.start_time,
          fromId: prev.id, prefer: savedLines(prev._source || prev, a._source || a),
        });
      }
    });
    return out;
  }, [stops, prevOf]);
  const hopOf = useMemo(() => Object.fromEntries(hops.map((h) => [h.key, h.hop])), [hops]);
  const travel = useLegs(hops, mapPrefs.routes, choices);

  /*
   * The train options for one hop, opened from its train chip: they take the
   * stop list's place, and the map draws the option opened. Which option each
   * hop shows is kept while the page is open.
   */
  const [trainHop, setTrainHop] = useState(null);
  const [shownTrain, setShownTrain] = useState({});
  // A step of the open hop's train tapped in its list, lit on the map: { hop, id, leg }.
  const [trainFocus, setTrainFocus] = useState(null);
  // Closed and opened again, a hop's options start with nothing lit.
  useEffect(() => { setTrainFocus(null); }, [trainHop]);
  const focusNow = trainFocus && trainFocus.hop === trainHop ? trainFocus : null;
  const trainsOf = (key, legsFound) => {
    const leg = legsFound && legsFound.byKey[key];
    const way = leg && leg.options.find((o) => o.mode === 'TRANSIT' && o.trains);
    return way || null;
  };
  // When you leave for a hop: when the stop before ends, or in time for the next, or a late morning.
  const leaveFor = (h, option) => {
    const end = clockMinutes(h.fromEnd);
    if (end != null) return end;
    const start = clockMinutes(h.toStart);
    if (start != null && option) return Math.max(0, start - Math.round(option.seconds / 60));
    return 600;
  };
  const trainPanel = () => {
    const [h, way] = openTrain;
    if (!h || !way) return null;
    const dayIndex = days.indexOf(h.day);
    const today = zonedNow(way.trainZone);
    const live = h.day === today.date;
    return (
      <TrainPanel key={trainHop}
        ends={{ from: h.from, to: h.to }} date={h.day || today.date} live={live} timeZone={way.trainZone}
        leaveAt={live ? today.minute : leaveFor(h, way.trains[0])}
        options={way.trains}
        mode="plan"
        title={`${h.fromTitle} → ${h.toTitle}`}
        sub={[dayIndex >= 0 ? `Day ${dayIndex + 1}` : null, h.day ? fmtDay(h.day) : null]
          .filter(Boolean).join(' · ')}
        note={way.source === 'model' ? 'Estimated from how often trains run' : 'Usual weekday trip around 10am'}
        to={h.toTitle}
        shownId={shownTrain[trainHop] || way.trains[0].id}
        onShow={(id) => setShownTrain((v) => ({ ...v, [trainHop]: id }))}
        focus={focusNow} onFocus={(id, at) => setTrainFocus(id ? { hop: trainHop, id, leg: at } : null)}
        savedId={(way.trains.find((o) => o.tags.includes('saved')) || {}).id || null}
        onUse={onTransitPick ? (id) => onTransitPick(stopSource(h.toId || h.key), id ? { after: stopSource(h.fromId), lines: id.split('>') } : null) : null}
        preferMissing={!!way.preferMissing}
        onClose={() => {
          if (trainOnMap.current === trainHop) holdView();
          trainOnMap.current = null;
          setTrainHop(null);
        }} />
    );
  };

  /*
   * Picking stops to see the way between them.
   *
   * With Select on, a tap on a stop ticks it instead of opening it, and the
   * map shows only the ticked stops — each keeping its number from the trip —
   * framed together, with the route from each to the next in trip order,
   * whatever days they fall on. The ways follow the Routes setting, or the
   * suggested way for each hop while Routes are off: seeing the routes is the
   * point. Done lets them all go.
   */
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const numberOf = useMemo(() => new Map(stops.map((a, i) => [a.id, i + 1])), [stops]);
  const pickedStops = useMemo(() => stops.filter((a) => picked.has(a.id)), [stops, picked]);
  const pickHops = useMemo(() => pickedStops.slice(1).map((a, i) => {
    const prev = pickedStops[i];
    // From where the stop before leaves you: a flight's arrival, and nothing
    // while that has not been found.
    const from = activityEnd(prev);
    if (!from) return null;
    return {
      key: `pick:${prev.id}>${a.id}`, hop: `${sourceId(prev)}>${sourceId(a)}`, day: a.day,
      fromId: prev.id, toId: a.id, fromTitle: prev.title, toTitle: a.title,
      fromEnd: prev.end_time, toStart: a.start_time, prefer: savedLines(prev._source || prev, a._source || a),
      from, to: { lat: a.lat, lng: a.lng },
      km: haversine(from.lat, from.lng, a.lat, a.lng),
    };
  }).filter(Boolean), [pickedStops]);
  const showingPicks = picking && pickedStops.length > 0;
  const pickTravel = useLegs(pickHops, showingPicks && pickHops.length
    ? (mapPrefs.routes === 'off' ? 'auto' : mapPrefs.routes) : 'off', choices);

  // The hop whose train options are open, among the trip's or the picked stops', and its trains.
  const openTrain = (() => {
    if (!trainHop) return [null, null];
    const [list, found] = showingPicks ? [pickHops, pickTravel] : [hops, travel];
    const h = list.find((x) => x.key === trainHop);
    return [h || null, (h && trainsOf(trainHop, found)) || null];
  })();
  // A hop that leaves the map (another day chosen, a stop moved) takes its train options with it.
  const trainGone = !!trainHop && !openTrain[1];
  useEffect(() => { if (trainGone) setTrainHop(null); }, [trainGone]);
  // With a hop's train options open, the map keeps only its two ends, numbered as in the trip.
  const openFrom = openTrain[0] ? openTrain[0].fromId : null;
  const openTo = openTrain[0] ? openTrain[0].toId || openTrain[0].key : null;
  /*
   * A stop open in its card is all the map shows: its pin and, for a journey,
   * its ride from where it departs to where it arrives. Closing the card
   * brings the rest back. Picked stops and a hop's open trains say what the
   * map shows themselves, so neither gives way to it.
   */
  const soloId = place && place.kind === 'stop' && place.stop && !showingPicks && !openFrom ? place.stop.id : null;
  const solo = useMemo(() => (soloId ? stops.find((a) => a.id === soloId) || null : null), [soloId, stops]);
  /*
   * Closing that card brings the rest back where the map is looking, not
   * framed afresh: a new number each time tells the map to keep its view for
   * the stops drawn with it. Picks or trains taking over frame themselves.
   *
   * Anything clicked on the map itself opens the same way, the map staying
   * where it is (holdView): it is on the screen already. Only what is chosen
   * from a list is gone to. A hop's trains opened from its line on the map
   * (trainOnMap) leave the view alone when they are closed, too.
   */
  const [soloWas, setSoloWas] = useState(soloId);
  const [keepView, setKeepView] = useState(0);
  const holdView = () => setKeepView((n) => n + 1);
  const trainOnMap = useRef(null);
  // The stop opened by clicking the way to it: that way stays drawn beside it, or the click would empty a map the stop is off the edge of.
  const [wayTo, setWayTo] = useState(null);
  if (soloWas !== soloId) {
    setSoloWas(soloId);
    if (soloWas && !soloId && !showingPicks && !openFrom) holdView();
  }
  const mapStops = useMemo(() => {
    if (solo) return [{ ...solo, pinLabel: numberOf.get(solo.id) }];
    // Filtered, a stop keeps the number it has in the day.
    const shown = showingPicks ? pickedStops.map((a) => ({ ...a, pinLabel: numberOf.get(a.id) }))
      : filtering ? shownStops.map((a) => ({ ...a, pinLabel: numberOf.get(a.id) })) : stops;
    // A hop's train options show its two ends whatever the filter says.
    return openFrom ? stops.filter((a) => a.id === openFrom || a.id === openTo)
      .map((a) => ({ ...a, pinLabel: numberOf.get(a.id) })) : shown;
  }, [solo, showingPicks, pickedStops, stops, filtering, shownStops, numberOf, openFrom, openTo]);
  /*
   * Where the day's first ways start, on the map: the hotel, marked as a place
   * with a bed in it rather than a numbered stop. Only while a way from it is
   * drawn, and not where the hotel is one of the pins already (its checkout
   * later that day, its check-in with every day shown).
   *
   * Framed with the stops, unless the day sets off on a journey: a hotel in
   * Tokyo on the day of the train to Kyoto would frame both cities, as the
   * journey's own pin would (frameStop).
   */
  const mornings = useMemo(() => {
    if (showingPicks) return [];
    const from = solo ? stops.filter((a) => a.id === solo.id && wayTo === a.id)
      : openFrom ? stops.filter((a) => a.id === openTo)
        : stops.filter((a) => shownIds.has(a.id) && starts[a.id] && showsStop(hidden, starts[a.id]));
    const onlyJourneys = !shownStops.some(notJourney);
    return from.filter((a) => starts[a.id]).map((a) => ({
      stay: starts[a.id], day: a.day, lat: Number(starts[a.id].lat), lng: Number(starts[a.id].lng),
      frame: !!openFrom || onlyJourneys || notJourney(a),
    }));
  }, [showingPicks, solo, wayTo, openFrom, openTo, stops, shownStops, shownIds, starts, hidden]);
  // The stay as one of the map's places, and the pin it already has as a stop, if any.
  const stayPlace = (s) => ({
    id: `stay:${s.id}`, name: stayName(s), lat: Number(s.lat), lng: Number(s.lng), place_id: s.place_id || null,
    photo_ref: s.photo_ref || null, category: 'lodging', location: s.location || '',
  });
  const stayStop = (s) => mapStops.find((a) => sourceId(a) === sourceId(s)) || null;
  function togglePick(a) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(a.id)) next.delete(a.id); else next.add(a.id);
      return next;
    });
  }
  function setPickingMode(on) {
    setPicking(on);
    setPicked(new Set());
  }

  const dayLabel = day === 'all' ? `All · ${days.length} day${days.length === 1 ? '' : 's'}`
    : `Day ${days.indexOf(day) + 1} · ${fmtDayTiny(day)}`;
  // On the button itself, the shortest thing that still says which day.
  const dayShort = day === 'all' ? 'All days' : `Day ${days.indexOf(day) + 1}`;

  /*
   * Each journey's own ride, from where it departs to where it arrives (lib/
   * trainMap rideHops), drawn with the hops whenever they are: the bus from
   * the station to the park along its road, the train along its tracks, a
   * flight over the globe. Only the stops the map shows, and nothing asked
   * for while no lines are drawn, unless a journey open on its own asks to be
   * seen.
   */
  const rideSetting = showingPicks || solo ? (mapPrefs.routes === 'off' ? 'auto' : mapPrefs.routes) : mapPrefs.routes;
  const rides = useMemo(() => {
    if (!rideSetting || rideSetting === 'off') return [];
    return rideHops(solo ? [solo] : showingPicks ? pickedStops : filtering ? shownStops : stops);
  }, [rideSetting, solo, showingPicks, pickedStops, filtering, shownStops, stops]);
  // A journey on its own is framed from end to end.
  const soloFrame = useMemo(() => (solo && rides.length ? [rides[0].to] : null), [solo, rides]);
  // A ferry is drawn straight, with nothing to ask.
  const routedRides = useMemo(() => rides.filter((r) => !r.straight), [rides]);
  const rideTravel = useLegs(routedRides, rideSetting);

  const linesFor = (list, legsFound, { trains = false } = {}) => hopLines(list, legsFound, {
    open: trainHop, shown: shownTrain, focus: focusNow, trains, colourOf: (h) => dayColor(days.indexOf(h.day), days.length),
  });
  const routeLines = useMemo(() => {
    const rideLines = linesFor(rides, rideTravel);
    if (solo) {
      return wayTo === solo.id && travel.on
        ? [...rideLines, ...linesFor(hops.filter((h) => h.key === wayTo), travel, { trains: true })] : rideLines;
    }
    if (showingPicks) return [...rideLines, ...linesFor(pickHops, pickTravel, { trains: true })];
    // A hop's open train options are drawn whatever the Routes setting.
    if (!travel.on) {
      const open = trainHop ? linesFor(hops, travel, { trains: true }) : null;
      return open && open.length === 1 && open[0].train ? open : null;
    }
    if (trainHop) {
      const open = linesFor(hops, travel, { trains: true });
      if (open.length === 1 && open[0].train) return open;
    }
    // Filtered, only the hops between two stops that are both still shown.
    return [...rideLines, ...linesFor(filtering ? hops.filter((h) => shownIds.has(h.key) && fromShown({ id: h.key })) : hops,
      travel, { trains: true })];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showingPicks, pickHops, pickTravel, travel, hops, days, trainHop, shownTrain, focusNow, filtering, shownIds, hidden, rides, rideTravel, solo, wayTo]);

  const stopGroups = useMemo(() => {
    const groups = new Map();
    stops.forEach((activity, index) => {
      if (!groups.has(activity.day)) {
        groups.set(activity.day, { day: activity.day, stops: [] });
      }
      const group = groups.get(activity.day);
      // Keep the number from the complete visible list so it matches the pin.
      group.stops.push({ activity, number: index + 1 });
    });
    return [...groups.values()];
  }, [stops]);
  // The list as the filter leaves it: each stop with its number in the day, and no empty days.
  const listGroups = useMemo(() => (filtering
    ? stopGroups.map((g) => ({ ...g, stops: g.stops.filter(({ activity }) => shownIds.has(activity.id)) }))
      .filter((g) => g.stops.length)
    : stopGroups), [stopGroups, filtering, shownIds]);

  /*
   * The bookmarks in the panel, under the stops: by category in the trip's
   * order, then those in none. Only what the filter shows.
   */
  const bookmarkGroups = useMemo(() => {
    const marksShown = !hidden.includes('bookmarks');
    const groups = bookmarkCategories
      .map((c) => ({ key: c.id, category: c, items: shownBookmarks.filter((b) => b.category_id === c.id) }))
      // An empty category keeps its heading, so one just made is there to see,
      // unless the filter is hiding it.
      .filter((g) => g.items.length || (marksShown && !hidden.includes(bmKey(g.category.id))));
    const loose = shownBookmarks.filter((b) => !b.category_id || !categoryById.has(b.category_id));
    if (loose.length) groups.push({ key: 'none', category: null, items: loose });
    return groups;
  }, [bookmarkCategories, shownBookmarks, categoryById, hidden]);

  /* ------------------------------------------------- resolve locations --- */
  const resolving = useRef(false);

  /**
   * One request for every outstanding stop, rather than one request per stop.
   * The server picks the provider; with Google they resolve in parallel, so a
   * whole trip lands at once instead of appearing one pin at a time.
   */
  const resolveAll = useCallback(async () => {
    if (resolving.current || !onSetCoords || !mapsReady) return;
    const todo = activities.filter((a) => (a.location || '').trim() && a.lat == null);
    if (!todo.length) return;
    resolving.current = true;
    setLocating({ done: 0, total: todo.length });
    try {
      const res = await fetch('/api/places/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: todo.map((a) => ({ id: a.id, query: a.location })),
          bias: trip.destination || '',
        }),
      });
      if (res.ok) {
        const { results } = await res.json();
        let done = 0;
        await Promise.all((results || []).map(async (r) => {
          done += 1;
          setLocating({ done, total: todo.length });
          if (!r.found) return;
          await onSetCoords(r.id, r.lat, r.lng, r.label, r.place_id, r.photo_ref);
        }));
      } else {
        setErr('Could not look those places up. Try again in a moment.');
      }
    } catch (e) {
      setErr('Something went wrong. Please try again later.');
    }
    setLocating(null);
    resolving.current = false;
  }, [activities, trip, onSetCoords, mapsReady]);

  // Resolve whatever is outstanding when the map opens.
  const kicked = useRef(false);
  useEffect(() => {
    if (kicked.current || !unresolved.length) return;
    kicked.current = true;
    resolveAll();
  }, [unresolved.length, resolveAll]);

  /* ------------------------------------------------------------- nearby --- */
  /*
   * "Nearby" means near what is on screen.
   *
   * It used to mean near a chosen stop, which was a fix for an earlier bug —
   * searching the midpoint of a Tokyo stop and a Kyoto stop landed in open
   * countryside where nothing is nearby. But it left the reader choosing a
   * stop from a list to search somewhere they were already looking at. The
   * map's own centre is both closer to what they meant and impossible to get
   * wrong, and panning is the natural way to say "over there instead".
   */
  viewRef.current = view;

  /*
   * A kind's places for what the map shows. A new kind starts from empty
   * cards; the same kind asked again for a moved map (see "Results follow the
   * map" below) keeps its cards and pins up until the new ones come, so
   * nothing blinks out from under the hand that is moving the map.
   */
  useEffect(() => {
    if (!kind || !mapsReady) {
      setPlaces([]); setSearchedAt(null); setPlacesBusy(false); setRefreshing(false); follow.current = null;
      return undefined;
    }
    // Still on its way to a stop: the search waits for the view it is going to.
    if (goingTo.current) return undefined;
    const at = viewRef.current;
    if (!at) return undefined; // the map has not settled yet; the kick below retries
    const again = follow.current === kind;
    follow.current = null;
    let alive = true;
    setPlacesBusy(!again);
    setRefreshing(again);
    setErr('');
    if (!again) setPlaces([]);
    nearby(at.lat, at.lng, kind, at.radius, at.bounds)
      .then((list) => { if (alive) setPlaces(list); })
      .catch((e) => { if (alive) { setPlaces([]); setErr(e.message); } })
      .finally(() => {
        if (!alive) return;
        setPlacesBusy(false);
        setRefreshing(false);
        // Recorded even on failure, so a failed search cannot spin the retry.
        setSearchedAt(at);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, mapsReady, epoch]);

  // Arrived where Nearby sent the map: now search what it shows.
  useEffect(() => {
    const to = goingTo.current;
    if (!to || !view || haversine(to.lat, to.lng, view.lat, view.lng) > 0.4) return;
    goingTo.current = null;
    setEpoch((n) => n + 1);
  }, [view]);

  // A category picked before the map settled still deserves its search.
  useEffect(() => {
    if (kind && view && !searchedAt && !placesBusy) setEpoch((n) => n + 1);
  }, [kind, view, searchedAt, placesBusy]);


  /*
   * Free text: whatever they are actually after, biased to the same view.
   * `again` is the same words asked for a moved map: the cards stay up while
   * it looks, and whatever place is open stays open. `words` is a search
   * picked from the suggestions, which the box's state has not caught up with.
   */
  async function runSearch(e, again = false, words = null) {
    if (e) e.preventDefault();
    const q = again ? asked.current : String(words == null ? query : words).trim();
    if (!q || !mapsReady) return;
    const id = ++askId.current;
    asked.current = q;
    if (again) setRefreshing(true);
    else { setSearching(true); setErr(''); setKind(null); setPickedPlace(null); closePlace(); }
    const around = viewRef.current;
    try {
      const found = await searchPlaces(q, around);
      if (id !== askId.current) return;
      const withDistance = found.map((h, i) => ({
        id: h.place_id || `${h.lat},${h.lng},${i}`,
        place_id: h.place_id,
        location: h.label,
        name: h.name || h.label,
        detail: h.label,
        lat: h.lat,
        lng: h.lng,
        photo_ref: h.photo_ref,
        // All of them, so its card has its pictures before Details answers (lib/placeGallery).
        photos: h.photos || null,
        km: around ? haversine(around.lat, around.lng, h.lat, h.lng) : null,
      }));
      setErr('');
      setHits(withDistance);
      setPlaces(withDistance);
    } catch (e2) {
      if (id !== askId.current) return;
      setHits([]); setPlaces([]);
      setErr('Something went wrong. Please try again later.');
    } finally {
      if (id === askId.current) {
        setSearching(false); setRefreshing(false);
        // Recorded even on failure, so a failed search cannot spin the retry.
        setSearchedAt(around);
      }
    }
  }

  /** A kind of place picked from the chips, or none: free-text results give way to it. */
  function pickKind(k) {
    askId.current += 1;
    setSearching(false); setRefreshing(false); setHits(null); setQuery(''); setPickedPlace(null); setKind(k);
  }

  function clearFinds() {
    pickKind(null); setPlaces([]);
  }

  /*
   * A place picked from the search's suggestions: what the last search found
   * gives way to it, it opens as a result does, and the map goes to it once
   * its details say where it is — unless another place has been opened or
   * this one closed by then.
   */
  const flyTo = useRef(null);
  function pickSuggestion(idea) {
    askId.current += 1;
    setSearching(false); setRefreshing(false); setHits(null); setKind(null); setPlaces([]);
    setQuery(idea.main);
    // Through the map's places, so a bookmarked one opens as its bookmark.
    const known = mapPlaces.find((p) => p.place_id === idea.place_id);
    const p = known || { id: `ac-${idea.place_id}`, place_id: idea.place_id, name: idea.main };
    openPlace(p);
    flyTo.current = p.id;
    placeDetails(idea.place_id)
      .then((d) => {
        if (flyTo.current !== p.id || !d || d.lat == null || d.lng == null) return;
        flyTo.current = null;
        setFit({ key: `ac:${p.id}:${Date.now()}`, points: [{ lat: d.lat, lng: d.lng }] });
      })
      .catch(() => {});
  }

  /* ------------------------------------------------------------- a place --- */

  const leaveStreet = () => { setStreet(null); setStreetState('off'); };
  function closePlace() {
    flyTo.current = null;
    leaveStreet(); setRoute(null); setPlace(null); setPlaceMode('place');
  }

  /*
   * The place's own cross, or Escape: back to where it was opened from. On a
   * phone, a place opened from the map — a pin, a find along the foot — went
   * back to the day's list, which had not been open, now covering half the
   * map; it puts the sheet away again instead. One opened from the list goes
   * back to the list. A place opened from another keeps where the first came from.
   */
  const openedOnMap = useRef(false);
  const noteWhereFrom = () => { if (!place) openedOnMap.current = !sheetOpen; };
  function dismissPlace() {
    closePlace();
    if (openedOnMap.current && !room.beside) setSheetOpen(false);
  }

  /*
   * A place's details are asked for at the tap, not once the card it opens has
   * been drawn: they name the card's pictures, and on a phone drawing the
   * sheet is time they could already be on their way. The card's own ask
   * (below) joins this one rather than making another.
   */
  const ask = (id) => { if (id) placeDetails(id).catch(() => {}); };

  /** Open a place in the panel: a result ({ name, location, detail, ... }) or a bare place id. */
  function openPlace(p) {
    flyTo.current = null;
    ask(p.place_id);
    leaveStreet(); setRoute(null); setPlaceMode('place');
    noteWhereFrom();
    setPickedPlace(p.id);
    // The hotel a day starts from is a row among the stops: one of them is picked out at a time.
    if (String(p.id).startsWith('stay:')) setFocused(null);
    setPlace({
      id: p.id, kind: 'place', name: p.name || '', lat: p.lat, lng: p.lng, place_id: p.place_id || null,
      photo_ref: p.photo_ref || null, photos: p.photos || null, category: p.category || null,
      address: p.location || '', type_label: p.detail && p.detail !== p.location ? p.detail : '',
    });
    // Beside the panel it is a card of its own; the list stays where it was scrolled to.
    if (!room.beside) openPanel('explore');
  }

  /*
   * A stop, from its pin or (beside the panel) its row, in the same card as
   * any place: its photos, hours and reviews, when it is planned, and Open
   * activity. In the panel, trains open there give way to it, or the click
   * would show nothing; beside it, they stay.
   */
  function openStop(id, { hop = false } = {}) {
    const a = entries.find((s) => s.id === id) || mapStops.find((s) => s.id === id);
    if (!a) return;
    flyTo.current = null;
    ask(a.place_id);
    leaveStreet(); setRoute(null); setPlaceMode('place');
    noteWhereFrom();
    setPickedPlace(null);
    setWayTo(hop ? a.id : null);
    setFocused(a.id);
    setPlace({
      id: a.id, kind: 'stop', name: a.title || '', lat: Number(a.lat), lng: Number(a.lng), place_id: a.place_id || null,
      photo_ref: a.photo_ref || null, category: null, address: a.location || '', type_label: '', stop: a,
    });
    if (!room.beside) { setTrainHop(null); openPanel('explore'); }
  }

  /** One of Google's own places, tapped on the map. */
  function openPoi({ placeId, lat, lng }) {
    // Through the map's places, so a bookmarked one opens as its bookmark.
    const known = mapPlaces.find((p) => p.place_id === placeId);
    openPlace(known || { id: `poi-${placeId}`, place_id: placeId, lat, lng });
  }

  /*
   * What is around a stop or a place: the map goes there, close in, and what
   * it then shows is searched, for the kind chosen or food to start with.
   */
  function exploreNear(at) {
    closePlace();
    setHits(null); setQuery(''); setPickedPlace(null); setSearchedAt(null);
    const to = { lat: Number(at.lat), lng: Number(at.lng) };
    goingTo.current = to;
    setFit({ key: `go:${to.lat},${to.lng}:${Date.now()}`, points: [to] });
    setKind((k) => k || NEARBY_KINDS[0].id);
    // A map that does not move (already there, or the 3D map) still gets its search.
    setTimeout(() => { if (goingTo.current === to) { goingTo.current = null; setEpoch((n) => n + 1); } }, 2000);
    // What it finds is on the map and in the cards over it, which an open sheet would cover.
    setSheetOpen(false);
  }

  // The place's details, once, when it is opened.
  const pid = place && place.place_id;
  useEffect(() => {
    if (!pid || facts[pid]) return;
    placeDetails(pid)
      .then((d) => setFacts((f) => ({ ...f, [pid]: d || 'failed' })))
      .catch(() => setFacts((f) => ({ ...f, [pid]: 'failed' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);
  // Asked for again, it is in this tab already: in the card's first frame, not its second.
  const fact = pid ? facts[pid] || cachedDetails(pid) : null;
  const details = fact && fact !== 'failed' ? fact : null;
  // A place tapped on the map knows nothing but its id until the details come.
  const shown = useMemo(() => place && ({
    ...place,
    // Google's own places in some countries (Korea's map is not Google's) cannot be looked up.
    name: place.name || (details && details.name) || (pid && facts[pid] === 'failed' ? 'Place on the map' : ''),
    lat: place.lat != null ? place.lat : details && details.lat,
    lng: place.lng != null ? place.lng : details && details.lng,
    category: place.category || (details ? categoryOf(details.primary_type) : 'other'),
    address: place.address || (details && details.address) || '',
    type_label: place.type_label || (details && details.type_label) || '',
    // A stop as it is now, so an edit made from its card shows on it.
    stop: place.stop ? entries.find((a) => a.id === place.stop.id) || place.stop : null,
  }), [place, details, pid, facts, entries]);
  const inTrip = shown && (shown.place_id || String(shown.id).startsWith('stay:'))
    ? activities.find((a) => (shown.place_id ? a.place_id === shown.place_id : `stay:${a.id}` === shown.id)) || null : null;
  // A stop deleted while its card is open takes the card with it.
  const stopGone = !!(place && place.stop) && !entries.some((a) => a.id === place.stop.id);
  useEffect(() => { if (stopGone) closePlace(); }, [stopGone]); // eslint-disable-line react-hooks/exhaustive-deps
  // So does a stop no longer on the day being shown, whose pin has gone from the map.
  const stopDay = shown && shown.stop ? shown.stop.day : null;
  useEffect(() => {
    if (stopDay && day !== 'all' && stopDay !== day) closePlace();
  }, [stopDay, day]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where it is drawn (see `room`): a card beside the panel, or in the panel in place of the list.
  const placeBeside = !!shown && room.beside;
  const placeInPanel = !!shown && !room.beside;
  // A card beside the panel when the window narrows (a tablet turned) goes into it: up with the sheet, or it is gone.
  const wasBeside = useRef(room.beside);
  useEffect(() => {
    if (wasBeside.current && !room.beside && place) setSheetOpen(true);
    wasBeside.current = room.beside;
  }, [room.beside]); // eslint-disable-line react-hooks/exhaustive-deps
  // A card opened on something else starts at its top.
  const placeCardRef = useRef(null);
  useEffect(() => {
    if (placeCardRef.current) placeCardRef.current.scrollTop = 0;
  }, [shown && shown.id, placeMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape steps back out of a place, as Back does.
  useEffect(() => {
    if (!place) return undefined;
    const key = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, [role="dialog"]')) return;
      // A dialog over the page (an activity being added) takes its own Escape, not the place behind it.
      if (document.querySelector('[aria-modal="true"]')) return;
      // Street View first, whichever of its states it is in, then the way there, then the place.
      if (street || streetState === 'open' || streetState === 'asking') leaveStreet();
      else if (placeMode === 'route') { setPlaceMode('place'); setRoute(null); } else dismissPlace();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [place, placeMode, street, streetState, room.beside]); // eslint-disable-line react-hooks/exhaustive-deps

  /*
   * The map's places: what was searched for, then the bookmarks the filter
   * shows, then the opened place, even one that is in no list.
   *
   * A result that is bookmarked is drawn as its bookmark, under the result's
   * own id, so its card still points at it. A bookmarked place already shown
   * as a stop (added to a day since) is left to the stop's pin.
   */
  const mapPlaces = useMemo(() => {
    /*
     * A point dropped on the map (a double click) is marked where it was
     * dropped, as long as its card is up: without a pin there was nothing to
     * say which spot the card was about.
     */
    const drop = dropped ? [{
      id: 'dropped', name: dropped.name || 'Dropped point', lat: dropped.lat, lng: dropped.lng, category: 'other', location: dropped.label,
    }] : [];
    // Where the day's first way starts, where no pin says so already (see `mornings`).
    const beds = [];
    mornings.forEach(({ stay }) => {
      if (!stayStop(stay) && !beds.some((p) => p.id === `stay:${stay.id}`)) beds.push(stayPlace(stay));
    });
    // A stop open on its own has the map to itself (see `solo`), but for the way to it.
    if (solo) return [...beds, ...drop];
    const savedMark = (b) => ({ emoji: (categoryById.get(b.category_id) || {}).emoji || '' });
    const byPlace = new Map(shownBookmarks.filter((b) => b.place_id).map((b) => [b.place_id, b]));
    const list = places.map((p) => (p.place_id && byPlace.has(p.place_id)
      ? { ...p, bookmarkId: byPlace.get(p.place_id).id, saved: savedMark(byPlace.get(p.place_id)) } : p));
    const listed = new Set(list.map((p) => p.place_id).filter(Boolean));
    const asStops = new Set(mapStops.map((a) => a.place_id).filter(Boolean));
    shownBookmarks.forEach((b) => {
      if (b.place_id && (listed.has(b.place_id) || asStops.has(b.place_id))) return;
      list.push({
        id: `bm:${b.id}`, bookmarkId: b.id, name: b.name, lat: Number(b.lat), lng: Number(b.lng),
        place_id: b.place_id, photo_ref: b.photo_ref, location: b.address, saved: savedMark(b),
      });
    });
    beds.forEach((p) => {
      if (!p.place_id || !list.some((q) => q.place_id === p.place_id)) list.push(p);
    });
    // The ends of a route picked by name (PlaceRoute), where nothing else is pinned.
    if (shown && placeMode === 'route' && route && route.ends) {
      const at = (p, q) => Math.abs(Number(p.lat) - q.lat) < 1e-6 && Math.abs(Number(p.lng) - q.lng) < 1e-6;
      route.ends.forEach((e) => {
        if (at(shown, e) || list.some((p) => at(p, e)) || mapStops.some((a) => at(a, e))) return;
        list.push({ id: e.id, name: e.name, lat: e.lat, lng: e.lng, category: 'other' });
      });
    }
    // A stop open in the panel already has its own pin.
    if (!shown || shown.stop || shown.lat == null || shown.lng == null || list.some((p) => p.id === shown.id)) return [...list, ...drop];
    return [...list, {
      id: shown.id, name: shown.name, lat: Number(shown.lat), lng: Number(shown.lng), place_id: shown.place_id,
      photo_ref: shown.photo_ref, category: shown.category || 'other', detail: shown.type_label, location: shown.address,
    }, ...drop];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solo, places, shown, shownBookmarks, categoryById, mapStops, mornings, placeMode, route, dropped]);

  /* The bookmark of the place open in the panel, found by its place, or by the bookmark it was opened from. */
  const openBookmarkId = shown && String(shown.id).startsWith('bm:') ? String(shown.id).slice(3) : null;
  const shownSaved = !shown ? null
    : bookmarks.find((b) => (openBookmarkId ? b.id === openBookmarkId : !!shown.place_id && b.place_id === shown.place_id)) || null;

  /** A bookmark from the list, opened as its pin on the map is. */
  function openBookmark(b) {
    const pin = mapPlaces.find((p) => p.bookmarkId === b.id);
    openPlace(pin || {
      id: `bm:${b.id}`, place_id: b.place_id, name: b.name, lat: Number(b.lat), lng: Number(b.lng),
      photo_ref: b.photo_ref, location: b.address,
    });
  }
  const pinOfBookmark = (b) => (mapPlaces.find((p) => p.bookmarkId === b.id) || {}).id || null;

  // The same for the stay a day starts from: its pin among the places, unless it has one as a stop.
  const pinOfStay = (s) => (mapPlaces.find((p) => p.id === `stay:${s.id}`)
    || (s.place_id && mapPlaces.find((p) => p.place_id === s.place_id)) || {}).id || null;
  function openStay(s) {
    const stop = stayStop(s);
    if (stop) { openStop(stop.id); return; }
    openPlace(mapPlaces.find((p) => p.id === pinOfStay(s)) || stayPlace(s));
  }

  /* Results nobody can see are not results. Asking for some opens the panel. */
  function openPanel(view = 'explore') {
    setPanelView(view);
    setSheetOpen(true);
    if (panelScrollRef.current) panelScrollRef.current.scrollTop = 0;
  }
  const reveal = () => openPanel('explore');

  /* ---------------------------------------------------------------- map --- */

  /*
   * First click points the map at it; a second opens its place card, as its
   * pin does. Beside the panel there is room for the card at once.
   */
  function focus(a) {
    if (room.beside || focused === a.id) openStop(a.id); else setFocused(a.id);
  }
  // Whether a row has had its first click: its card is up beside the list, or (in the panel) it is the one selected.
  const rowOpen = (a) => (room.beside ? !!(place && place.stop && place.stop.id === a.id) : focused === a.id);

  const targetDay = day === 'all' ? (days[0] || null) : day;

  /*
   * Adding from the map opens the editor with what we already know filled in,
   * rather than writing a stop straight to the trip and leaving the reader to
   * go and find it. A point on a map is a starting position, not a plan: the
   * time, the day and what it is actually for are still theirs to say.
   */
  function newAt(seed) {
    if (!onNewAt) return;
    onNewAt({
      day: targetDay || days[0] || null,
      title: seed.title || 'New stop',
      location: seed.location || '',
      lat: seed.lat,
      lng: seed.lng,
      category: seed.category || 'sightseeing',
      photo_ref: seed.photo_ref || null,
      place_id: seed.place_id || null,
      cost: 0,
    });
  }

  function addPlace(pl) {
    const cat = NEARBY_KINDS.find((k) => k.id === pl.kind);
    newAt({
      title: pl.name,
      location: pl.location || pl.detail || pl.name,
      lat: pl.lat,
      lng: pl.lng,
      category: pl.category || (cat ? cat.category : 'sightseeing'),
      photo_ref: pl.photo_ref,
      place_id: pl.place_id,
    });
  }

  const finds = places;
  const showingFinds = !!kind || hits !== null;
  const findsBusy = placesBusy || searching;

  /*
   * Results follow the map. Once it settles far enough from where they came
   * from (viewportChanged: about a third of a screen, or a zoom step), what
   * is there now is asked for, half a second after the last move so a run of
   * pans is one search rather than one each. The words or kind stay the same.
   *
   * Not while a place is open: opening one pans and zooms the map to it, and
   * the list it was picked from should still be there to go back to. Closing
   * it takes the map as it is then as where the results are from, so they
   * change when the map is next moved, not the moment the place is put away.
   */
  const placeOpen = !!shown;
  const strayed = !!(showingFinds && searchedAt && view && !findsBusy && !refreshing
    && !trainHop && streetState !== 'open' && !placeOpen
    && viewportChanged(searchedAt, view));
  useEffect(() => {
    if (!strayed) return undefined;
    const t = setTimeout(() => {
      if (goingTo.current) return; // Nearby's own search is on its way
      if (hits !== null) runSearch(null, true);
      else if (kind) { follow.current = kind; setEpoch((n) => n + 1); }
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strayed, view]);
  useEffect(() => {
    if (!placeOpen && view) setSearchedAt((at) => (at ? view : at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placeOpen]);

  // A card under the pointer, picked out on the map.
  const { askConfirm } = useApp();
  const [hovered, setHovered] = useState(null);
  const [hoveredStop, setHoveredStop] = useState(null);
  const kindLabel = (NEARBY_KINDS.find((k) => k.id === kind) || {}).label || '';
  const findsTitle = hits !== null
    ? `${finds.length || 'No'} result${finds.length === 1 ? '' : 's'} for “${query.trim()}”`
    : `${kindLabel} in this area`;
  // The stop still to come, on the day being lived.
  const nextId = day === today
    ? nextStop(stops, clockAt(trip && trip.timezone).minutes, clockMinutes) : null;

  /*
   * Clicking a marker selects a row that may be twenty rows down a panel, or
   * behind a collapsed sheet. Selecting something nobody can see is the same
   * as not selecting it, so the list comes to meet the map.
   */
  useEffect(() => {
    if (!focused) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      if (!alive) return;
      const row = document.getElementById(`stop-${focused}`);
      if (row) row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, sheetOpen ? 0 : 320); // wait out the sheet if it is on its way up
    return () => { alive = false; clearTimeout(t); };
  }, [focused, sheetOpen]);

  /*
   * The way through the picked stops. On a wide screen it is a card of its
   * own, beside the panel rather than in it, so the list of stops being
   * picked from keeps its room; on a phone, where the panel is the sheet
   * along the bottom and nothing can go beside it, it stays in the sheet.
   * Drawn in both places, and CSS shows the one for the screen.
   */
  const routeCard = (className, floating = false) => (
    <section className={className} data-route-card={floating ? '' : undefined}
      aria-label="The way between the picked stops">
      <div className={m.pickHead}>
        <span>Route through {pickedStops.length} stops</span>
        <button type="button" className="btn ghost sm" onClick={() => setPicked(new Set())}>Clear</button>
      </div>
      {pickHops.map((h) => {
        const fromColour = dayColor(days.indexOf(pickedStops.find((a) => a.id === h.fromId)?.day), days.length);
        const toColour = dayColor(days.indexOf(h.day), days.length);
        return (
          <div key={h.key} className={m.pickHop}>
            <span className={m.pickPair} aria-label={`From stop ${numberOf.get(h.fromId)} to stop ${numberOf.get(h.toId)}`}>
              <i style={{ background: fromColour, color: inkOn(fromColour) }}>{numberOf.get(h.fromId)}</i>
              <span aria-hidden="true">→</span>
              <i style={{ background: toColour, color: inkOn(toColour) }}>{numberOf.get(h.toId)}</i>
            </span>
            <div className={m.pickLeg}>
              <LegLine km={h.km} leg={pickTravel.byKey[h.key]} onChoose={(mode) => choose(h.hop, mode)}
                onTrains={() => setTrainHop(h.key)} />
            </div>
          </div>
        );
      })}
    </section>
  );

  /*
   * A place's page, or the way there: in the panel, in place
   * of the list it replaced, or as a card of its own beside the panel, the
   * list still beside it. Either way it has Close at the top right, no Back.
   */
  const placeView = () => (placeMode === 'route' ? (
    <PlaceRoute key={shown.id} place={shown} activities={activities} days={days}
      onRoute={setRoute} onClose={() => { setPlaceMode('place'); setRoute(null); }}
      endsSlot={endsSlot} />
  ) : (
    <PlacePanel place={shown} details={details} failed={!!pid && facts[pid] === 'failed'}
      days={days} inTrip={inTrip}
      onClose={dismissPlace}
      onDirections={() => { leaveStreet(); setPlaceMode('route'); }}
      onNearby={() => exploreNear(shown)}
      onStreetView={() => {
        if (street) { leaveStreet(); return; }
        setStreetState('asking');
        setStreet({ lat: Number(shown.lat), lng: Number(shown.lng) });
      }}
      street={streetState}
      onAdd={() => addPlace({
        name: shown.name, location: shown.address || shown.name, lat: Number(shown.lat), lng: Number(shown.lng),
        category: shown.category, place_id: shown.place_id,
        photo_ref: shown.photo_ref || (details && details.photos && details.photos[0] && details.photos[0].ref) || null,
      })}
      onOpenStop={(a) => onEdit(a._source || a)}
      onPhotos={(photos, index, name) => setShots({ photos, index, title: name })}
      /* Not for a stop with no Google place: nothing would tie the bookmark to it. */
      bookmark={bookmarksOn && (!shown.stop || shown.place_id) ? (
        <BookmarkButton bookmark={shownSaved} categories={bookmarkCategories}
          disabled={shown.lat == null || shown.lng == null}
          onSave={(categoryId) => saveBookmark({
            bookmarkId: shownSaved ? shownSaved.id : null,
            name: shown.name, address: shown.address, lat: shown.lat, lng: shown.lng, place_id: shown.place_id,
            photo_ref: shown.photo_ref || (details && details.photos && details.photos[0] && details.photos[0].ref) || null,
          }, categoryId)}
          onRemove={() => { if (shownSaved) removeBookmark(shownSaved.id); }}
          onAddCategory={addBookmarkCategory} onUpdateCategory={updateBookmarkCategory}
          onRemoveCategory={removeBookmarkCategory} />
      ) : null} />
  ));

  // The place's card beside the panel, kept on screen while it slides away.
  const placeCard = useKept(placeBeside ? (
    <section ref={placeCardRef} className={`mapcard ${m.placeFloat}`} data-place-card=""
      data-low={room.low ? '' : undefined} aria-label={shown.name || 'Place'}>
      {placeView()}
    </section>
  ) : null, 170);

  // Kept on screen while it slides away, once the picks no longer make a route.
  // A place's card takes its spot while one is open.
  const floatCard = useKept(picking && pickHops.length && !placeBeside ? routeCard(m.pickFloat, true) : null, 170);

  /*
   * Finding the way by train: the train shown is the only line the map draws,
   * leg by leg in its lines' colours with the other ways faint behind it, as
   * a hop's open trains are drawn. Its plain line is then only what the view
   * is framed on. A faint way or a leg tapped on the map goes back to the
   * directions' list (PlaceRoute), as a hop's do.
   */
  const routeTrain = routing && route && route.train ? route.train : null;
  const mapLines = useMemo(() => (routeTrain ? [{ colour: '#8d8377', train: routeTrain }] : routeLines),
    [routeTrain, routeLines]);

  /*
   * The map is the page.
   *
   * It used to be a rectangle in a column, sharing the screen with a heading
   * that said "Map" over a map, a strip of days and a panel — so on a phone it
   * got a third of the height and on a desktop it stopped well short of the
   * edges. Everything that reads against the map now floats over it instead:
   * the days along the top, everything else in one panel that is a column on
   * the right where there is width for it and a sheet at the bottom where
   * there is not.
   */
  return (
    <div ref={stageRef} className={`mapstage ${m.stage}${sheet.value ? ' is-open' : ''}${sheet.value === 'full' ? ' is-full' : ''}`}
      data-sheet={sheet.leaving ? 'leaving' : undefined} data-card={floatCard.leaving ? 'leaving' : undefined}
      data-place={placeCard.leaving ? 'leaving' : undefined}>
      <div className="mapcanvas">
        {mapsReady ? (
          <GoogleMap
            /* A reload opens where you left off on that day; a link to a stop or a day opens on it. */
            rememberView={{ key: `wander:map-view:${trip.id}`, tag: String(day), fresh: wantStops }}
            allow3D
            showAppearance={streetState !== 'open'}
            stops={mapStops}
            places={mapPlaces}
            focused={focused}
            stopColour={(a) => dayColor(days.indexOf(a.day), days.length)}
            allowRoutes
            routeLines={mapLines}
            onTrainShow={(id) => {
              if (routeTrain) route.onTrainShow(id);
              else if (trainHop) setShownTrain((v) => ({ ...v, [trainHop]: id }));
            }}
            onTrainOpen={(key) => { holdView(); trainOnMap.current = key; setTrainHop(key); }}
            onTrainFocus={(id, at) => {
              if (routeTrain) route.onTrainFocus(id, at);
              else if (trainHop) setTrainFocus(id ? { hop: trainHop, id, leg: at } : null);
            }}
            covered={covered}
            coverMoving={coverMoving}
            /* Framed on what you do there, not the flights there and back,
               whose pins sit at home. Picked stops and a hop's two ends are
               exactly what was asked to be seen, so those frame whole. */
            frameStop={showingPicks || openFrom ? null : notJourney}
            frameWith={soloFrame}
            dayStarts={mornings}
            keepView={keepView}
            placeColour={catColor}
            /* A stop opens in the panel as a place does: one card for everything on the map. */
            onFocus={(id, from) => { holdView(); openStop(id, from); }}
            onDropPin={async (lat, lng) => {
              setDropped({ lat, lng, label: 'Looking up', name: '' });
              reveal();
              /*
               * The answer is for this point only: one dropped since, or a card
               * dismissed while it was looked up, is not put back by a slow reply.
               */
              const here = (d) => (d && d.lat === lat && d.lng === lng ? d : null);
              try {
                const r = await reverseGeocode(lat, lng);
                setDropped((d) => (here(d) ? { ...d, label: r.label, name: r.name } : d));
              } catch (e) {
                setDropped((d) => (here(d) ? { ...d, label: `${lat.toFixed(4)}, ${lng.toFixed(4)}` } : d));
              }
            }}
            focusedPlace={pickedPlace}
            /* Places and stops say what they are in the panel, where there is
               room for their photos, hours and reviews. */
            cards={false}
            onPlaceFocus={(id) => {
              // A dropped point's pin brings its card back into view; it is not a place to open.
              if (id === 'dropped') { reveal(); return; }
              const p = mapPlaces.find((q) => q.id === id);
              if (p) { holdView(); openPlace(p); }
            }}
            onPoiClick={(poi) => { holdView(); openPoi(poi); }}
            fitTo={fit}
            /* On a phone the sheet the dropped point's card opens in would cover it. */
            showPoint={dropped && !room.beside ? { key: `${dropped.lat},${dropped.lng}`, lat: dropped.lat, lng: dropped.lng } : null}
            path={shown && placeMode === 'route' && route ? route.path : null}
            pathDrawn={!routeTrain}
            pathStyle={route && route.way === 'WALK' ? 'walk' : null}
            here={(shown && placeMode === 'route' && route && route.here) || mine}
            follow={tracking}
            onFollowBreak={() => setTracking(false)}
            frameHere={!!(shown && placeMode === 'route' && route && route.here)}
            hoverPlace={hovered}
            /* Only while the list is there: a row that goes away under the pointer says nothing on leaving. */
            hoverStop={placeInPanel || trainHop ? null : hoveredStop}
            placeNames
            pathFrame={shown && placeMode === 'route' && route
              ? [route.from, route.to || { lat: Number(shown.lat), lng: Number(shown.lng) }].filter(Boolean) : null}
            streetView={street}
            onStreetView={(st) => {
              if (st === 'open') setStreetState('open');
              else if (st === 'none') { setStreet(null); setStreetState('none'); } else leaveStreet();
            }}
            onPlaceAdd={addPlace}
            onViewport={setView}
            onError={(m) => setErr(m)}
            /* Full bleed, so there is nothing behind it to scroll and no
               reason to make anyone hold a key to zoom. */
            gestures="greedy"
          />
        ) : (
          <div className="mapsetup">
            <MapPinOff size={26} aria-hidden="true" />
            <p className="empty-title">The map needs a Google Maps key</p>
            <p className="small muted">
              Set <code>NEXT_PUBLIC_MAPS_JAVASCRIPT_API_KEY</code> to draw the map, and{' '}
              <code>PLACES_API_KEY</code> for locating stops, nearby search and photos.
              Both go in <code>.env.local</code>; restart the server afterwards.
            </p>
            <p className="tiny dim" style={{ marginBottom: 0 }}>
              Each variable is named after the Google Cloud API it belongs to:
              enable <strong>Maps JavaScript API</strong> and <strong>Places API (New)</strong>.
            </p>
          </div>
        )}
      </div>

      {/*
        * A phone shows the day as one button beside the other map controls,
        * and its days in a list over the map. The row of chips is a band
        * across the top of a screen that has little enough map on it already;
        * a wide screen has the room and keeps them.
        */}
      {/* Not while a place or the way to it folds to its brief along the foot of the screen. */}
      {days.length > 1 && !(placeInPanel && !trainHop) ? (
        <>
          <button ref={setDayEl} type="button" className={m.dayPick} aria-expanded={dayOpen}
            aria-label={`Showing ${dayLabel}. Choose a day`} onClick={() => setDayOpen((o) => !o)}>
            <i style={{ background: day === 'all' ? 'var(--text-3)' : dayColor(days.indexOf(day), days.length) }} />
            <span>{dayShort}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <Popover anchorEl={dayEl} open={dayOpen} align="start" width={232} onClose={() => setDayOpen(false)}>
            <div className={`act-menu ${m.dayMenu}`} role="group" aria-label="Show one day">
              <button type="button" aria-current={day === 'all' ? 'true' : undefined}
                onClick={() => { setDay('all'); setFocused(null); setDayOpen(false); }}>
                <i style={{ background: 'var(--text-3)' }} />
                All days<span>{days.length}</span>
              </button>
              {days.map((d, i) => (
                <button key={d} type="button" aria-current={day === d ? 'true' : undefined}
                  onClick={() => { setDay(d); setFocused(null); setDayOpen(false); }}>
                  <i style={{ background: dayColor(i, days.length) }} />
                  Day {i + 1}<span>{fmtDayTiny(d)}</span>
                </button>
              ))}
            </div>
          </Popover>
        </>
      ) : null}

      {err ? <div className="err mapalert">{err}</div> : null}

      {/*
        * Looking for things floats over the map's top corner, and what it
        * finds lies along the map's foot as cards, so the panel is left to
        * the plan. Siblings of the canvas, not inside it: on a phone a press
        * inside the canvas puts the sheet away.
        */}
      {/* Street View fills the map; searching over it, or cards across it, would hide what it shows. */}
      {/* Finding the way, From and To take the search's place (PlaceRoute puts them here). */}
      {mapsReady && streetState !== 'open' && routing ? (
        <div ref={setEndsSlot} className={`mapexplore ${m.ends}`} role="group" aria-label="Start and destination" />
      ) : mapsReady && streetState !== 'open' ? (
        <MapExploreBar query={query} onQuery={setQuery} searching={searching}
          /* What is found shows on the map and in the cards over it; on a phone the sheet would cover both. */
          onSubmit={(e) => { runSearch(e); setSheetOpen(false); }}
          around={() => viewRef.current} onPickPlace={pickSuggestion}
          onPickSearch={(words) => { setQuery(words); runSearch(null, false, words); setSheetOpen(false); }}
          kind={kind} onKind={(k) => { pickKind(k); if (k) setSheetOpen(false); }}
          showingFinds={showingFinds} onClear={clearFinds}
          disabled={!mapsReady} />
      ) : null}

      {/* What of the trip's own places the map shows: beside Map appearance, over the map. */}
      {mapsReady && streetState !== 'open' ? (
        <MapFilter className={m.filter} hidden={hidden} onChange={setHidden}
          tripStops={located} dayStops={stops}
          bookmarks={bookmarks} categories={bookmarkCategories} bookmarksOn={bookmarksOn}
          onAddCategory={addBookmarkCategory} onUpdateCategory={updateBookmarkCategory}
          onRemoveCategory={removeBookmarkCategory} />
      ) : null}

      {/* Where you are. Not over Street View, and not on the 3D map, which draws no dot. */}
      {mapsReady && streetState !== 'open' && mapPrefs.type !== '3d' ? (
        <button type="button" className={`${m.locate}${tracking ? ` ${m.locateOn}` : ''}`}
          onClick={locateMe} aria-pressed={tracking} aria-label="Show my location"
          data-tip={tracking ? 'Following you' : whereState === 'refused' ? 'Allow location first' : 'Show my location'}>
          {whereState === 'asking' ? <Loader2 size={18} className="spin" aria-hidden="true" />
            : <LocateFixed size={18} aria-hidden="true" />}
        </button>
      ) : null}

      {mapsReady && showingFinds && !trainHop && streetState !== 'open' ? (
        <MapFindsStrip
          title={findsTitle}
          finds={finds} busy={findsBusy} picked={pickedPlace}
          empty={err ? 'Search could not finish. Move the map or try again.'
            : 'Nothing like that in this view.'}
          addLabel={`Add to Day ${Math.max(1, days.indexOf(targetDay) + 1)}`}
          onOpen={openPlace} onHover={setHovered} onAdd={addPlace}
          refreshing={refreshing} />
      ) : null}

      {floatCard.value}
      {placeCard.value}

      <aside ref={panelRef} className="mappanel" data-view={trainHop ? 'trains' : placeInPanel ? 'place' : marksView ? 'marks' : 'stops'}
        data-brief={!trainHop && placeInPanel ? '' : undefined}
        aria-label={trainHop ? 'Train options' : 'Places and stops'}>
        {/*
          * Put away, the sheet is what it would open to: a hop's trains while
          * they are open; the way there while finding it, as a map app's
          * directions fold to how long it takes and the lines it rides; a
          * place's name while one is open; and searching and the stops
          * otherwise.
          */}
        {openTrain[0] ? (
          <div className="mappanel-compact">
            <button type="button" className="map-stops-trigger" onClick={() => setSheetOpen(true)}
              aria-label={`Trains from ${openTrain[0].fromTitle} to ${openTrain[0].toTitle}. Show them`}>
              <TrainFront size={15} aria-hidden="true" />
              Trains
              <ChevronUp size={15} aria-hidden="true" />
            </button>
          </div>
        ) : placeInPanel ? (
          <div className="mappanel-compact">
            <button type="button" className={m.briefTrigger} onClick={() => setSheetOpen(true)}
              aria-description={routing ? 'Show the directions' : `Show ${shown.name || 'the place'}`}>
              {routing ? <RouteBrief brief={route && route.brief} /> : <PlaceBrief place={shown} />}
              <ChevronUp size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="mappanel-compact">
            {bookmarksOn ? (
              <button type="button" className="map-stops-trigger map-marks-trigger"
                aria-label={`Bookmarks: ${bookmarks.length}. Show them`} data-tip="Bookmarks"
                onClick={() => { setMarksView(true); openPanel('stops'); }}>
                <Bookmark size={16} aria-hidden="true" />
              </button>
            ) : null}
            <button type="button" className="map-stops-trigger" onClick={() => { setMarksView(false); openPanel('stops'); }}
              aria-label={`${shownStops.length} ${shownStops.length === 1 ? 'stop' : 'stops'}. Show the list`}>
              <List size={15} aria-hidden="true" />
              {shownStops.length}
              <ChevronUp size={15} aria-hidden="true" />
            </button>
          </div>
        )}
        {/*
          * The handle is the whole top edge: a bar, as a map app's sheet has.
          * Keep collapse discoverable without requiring a swipe gesture; the
          * arrow keys step it up and down, as the hand does.
          */}
        <button className="mappanel-grab" type="button" aria-expanded={sheetOpen}
          aria-keyshortcuts="ArrowUp ArrowDown"
          {...sheetDrag.handlers}
          onKeyDown={(e) => {
            const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            const at = SHEET_SIZES.indexOf(sheetSize) + step;
            if (at >= 0 && at < SHEET_SIZES.length) setSheetSize(SHEET_SIZES[at]);
          }}
          aria-label={sheetOpen ? 'Show the map' : `${shownStops.length} stop${shownStops.length === 1 ? '' : 's'}`
            + (showingFinds && finds.length ? ` · ${finds.length} found` : '')}
          onClick={() => { if (!sheetDrag.dragged()) setSheetOpen((o) => !o); }}>
          {/* Just the bar: the sheet's own top says what it holds. */}
          <span className="mappanel-bar" aria-hidden="true" />
        </button>
        {/*
          * The way out of the sheet on a phone, at its top right (components/
          * SheetClose): every map drawer has one. A place or a hop's trains in
          * the sheet have their own, which closes back to this list.
          */}
        {trainHop || placeInPanel ? null : (
          <SheetClose className="mappanel-close" label="Close the list" onClick={() => setSheetOpen(false)} />
        )}

        <div className="mappanel-scroll" ref={panelScrollRef}>
          {dropped ? (
            <div className="card notice mapside-drop mappanel-drop">
              <div className="spread" style={{ alignItems: 'flex-start' }}>
                <div style={{ minWidth: 0 }}>
                  <strong className="small">{dropped.name || 'Dropped point'}</strong>
                  <div className="tiny muted" style={{ overflowWrap: 'anywhere' }}>{dropped.label}</div>
                </div>
                <button className="btn ghost sm icon-btn" data-tip="Dismiss" aria-label="Dismiss"
                  onClick={() => setDropped(null)}><X size={14} /></button>
              </div>
              <div className={m.dropActions}>
                <button className="btn primary sm"
                  onClick={() => newAt({
                    title: dropped.name, location: dropped.label,
                    lat: dropped.lat, lng: dropped.lng,
                  })}>
                  <Plus size={15} /> Add a stop here
                </button>
                {bookmarksOn ? (
                  <BookmarkButton categories={bookmarkCategories}
                    bookmark={dropped.bookmarkId ? bookmarks.find((b) => b.id === dropped.bookmarkId) || null : null}
                    disabled={dropped.label === 'Looking up'}
                    onSave={async (categoryId) => {
                      const made = await saveBookmark({
                        bookmarkId: dropped.bookmarkId || null,
                        name: dropped.name || dropped.label, address: dropped.label, lat: dropped.lat, lng: dropped.lng,
                      }, categoryId);
                      if (made) setDropped((d) => (d && d.lat === dropped.lat && d.lng === dropped.lng ? { ...d, bookmarkId: made.id } : d));
                    }}
                    onRemove={() => { if (dropped.bookmarkId) removeBookmark(dropped.bookmarkId); }}
                    onAddCategory={addBookmarkCategory} onUpdateCategory={updateBookmarkCategory}
                    onRemoveCategory={removeBookmarkCategory} />
                ) : null}
              </div>
            </div>
          ) : null}

        {/* A place opened in the panel takes the place of the search and the lists, as a map app's does. */}
        {!trainHop && placeInPanel ? (
          <div className={`mappanel-body ${m.placeBody}`}>{placeView()}</div>
        ) : null}

        {trainHop || placeInPanel ? null : (
        <div className={`mappanel-head ${m.dayHead}`}>
          {/* One day at a time, stepped through; the whole trip is one tap away. */}
          <div className={m.daySwitch}>
            <button type="button" className="btn ghost sm icon-btn" aria-label="Previous day"
              disabled={day === 'all' || days.indexOf(day) <= 0} onClick={() => stepDay(-1)}>
              <ChevronLeft size={16} />
            </button>
            <div className={m.dayNow} aria-live="polite">
              <strong>
                {day === 'all' ? 'All days'
                  : `${day === today ? 'Today · ' : ''}Day ${days.indexOf(day) + 1}`}
              </strong>
              <span className="small muted">
                {day === 'all' ? `${days.length} day${days.length === 1 ? '' : 's'}` : fmtDay(day)}
              </span>
            </div>
            <button type="button" className="btn ghost sm icon-btn" aria-label="Next day"
              disabled={day !== 'all' && days.indexOf(day) >= days.length - 1} onClick={() => stepDay(1)}>
              <ChevronRight size={16} />
            </button>
          </div>
          {days.length > 1 ? (
            <button type="button" className={`btn ghost sm ${m.allDays}`}
              onClick={() => { setDay(day === 'all' ? homeDay : 'all'); setFocused(null); }}>
              {day === 'all' ? (homeDay === today ? 'Back to today' : 'One day at a time') : 'Show all days'}
            </button>
          ) : null}
        </div>
        )}

        {trainHop ? <div className="mappanel-body">{trainPanel()}</div> : placeInPanel ? null : (
        <div className="mappanel-body">
          {!mapsReady ? (
            <p className="small muted" style={{ marginTop: 0 }}>
              Nearby search needs the Google keys as well.
            </p>
          ) : null}

          <div className="map-stops">
          <div className="mappanel-title">
            <h3 className="mapside-h">
              Your stops
            </h3>
            <span className={m.titleEnd}>
              <span className="tiny dim">
                {picking ? `${pickedStops.length} of ${stops.length} picked`
                  : filtering && shownStops.length < stops.length
                    ? `${shownStops.length} of ${stops.length} shown`
                    : `${stops.length} stop${stops.length === 1 ? '' : 's'}`}
                {locating ? ` · locating ${locating.done}/${locating.total}` : ''}
              </span>
              {shownStops.length > 1 ? (
                <button type="button" className={`btn sm ${m.pickToggle}`} aria-pressed={picking}
                  data-tip={picking ? 'Show every stop again' : 'Pick stops to see the way between them'}
                  onClick={() => setPickingMode(!picking)}>
                  {picking ? 'Done' : 'Select'}
                </button>
              ) : null}
            </span>
          </div>

          {picking ? (
            pickHops.length ? routeCard(m.pickRoute) : (
              <p className={m.pickHint}>
                {pickedStops.length ? 'Pick another stop to see the way between them.'
                  : 'Tap the stops you want, and the map shows just those, with the way between them.'}
              </p>
            )
          ) : null}

          {shownStops.length ? (
            <div className={m.days}>
              {listGroups.map((group) => {
                const colour = dayColor(days.indexOf(group.day), days.length);
                const dayId = `map-day-${group.day || 'undated'}`;
                return (
                  <section key={group.day || 'undated'} aria-labelledby={dayId}>
                    {day === 'all' ? <div className={m.dayTitle}>
                      <h4 id={dayId} className={m.dayName}>
                        {days.includes(group.day) ? `Day ${days.indexOf(group.day) + 1}` : 'Other stops'}
                        {group.day ? ` · ${fmtDay(group.day)}` : ''}
                      </h4>
                      <span className={m.daySub}>
                        {group.stops.length} stop{group.stops.length === 1 ? '' : 's'}
                      </span>
                    </div> : null}
                    <ol className={m.stops}>
                      {group.stops.map(({ activity: a, number }) => {
                        // The way here from the stop before, while that stop is shown too.
                        const leg = !filtering || fromShown(a) ? legs[a.id] : null;
                        // The day's first stop is reached from where you slept. Not one to pick, so not there while picking.
                        const home = leg != null && starts[a.id] ? starts[a.id] : null;
                        const homeStop = home && stayStop(home);
                        const sub = [a._phase === 'check_in' ? 'Check-in' : a._phase === 'check_out' ? 'Checkout' : null,
                          a.start_time ? fmtTime(a.start_time) : 'Time not set', shortPlace(a.location)]
                          .filter(Boolean).join(' · ');
                        return (
                          <li key={a.id}>
                            {home && !picking ? (
                              <div className={`${m.stop} ${m.from}`} role="button" tabIndex={0}
                                aria-current={(homeStop ? focused === homeStop.id : !!pickedPlace && pickedPlace === pinOfStay(home)) ? 'true' : undefined}
                                data-tip="Show on map"
                                onClick={() => openStay(home)}
                                onMouseEnter={() => (homeStop ? setHoveredStop(homeStop.id) : setHovered(pinOfStay(home)))}
                                onMouseLeave={() => { setHoveredStop(null); setHovered(null); }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStay(home); }
                                }}>
                                <span className={`${m.num} cat-lodging`} aria-hidden="true"><StayIcon size={13} strokeWidth={2.5} /></span>
                                <span className={m.text}><span className={m.name}>From {stayName(home)}</span></span>
                              </div>
                            ) : null}
                            {/* A journey from home and back is its own row; the far leg to it says nothing. */}
                            {leg != null && !(home && picking) && !(leg > 300 && (!notJourney(a) || !notJourney(prevOf[a.id] || a))) ? (
                              <div className={m.leg}>
                                <LegLine km={leg} leg={travel.byKey[a.id]}
                                  onChoose={(mode) => choose(hopOf[a.id], mode)}
                                  onTrains={() => setTrainHop(a.id)} />
                              </div>
                            ) : null}
                            <div id={`stop-${a.id}`} className={m.stop}
                              aria-current={!picking && focused === a.id ? 'true' : undefined}
                              aria-pressed={picking ? picked.has(a.id) : undefined}
                              data-picked={picking && picked.has(a.id) ? '' : undefined}
                              data-opening={opening === String(a.id) ? '' : undefined}
                              data-tip={picking ? (picked.has(a.id) ? 'Unpick' : 'Pick') : rowOpen(a) ? 'Open' : 'Show on map'}
                              role="button" tabIndex={0}
                              onClick={() => (picking ? togglePick(a) : focus(a))}
                              onMouseEnter={() => setHoveredStop(a.id)}
                              onMouseLeave={() => setHoveredStop(null)}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  if (picking) togglePick(a); else focus(a);
                                }
                              }}>
                              <span className={m.num} style={{ background: colour, color: inkOn(colour) }}>{number}</span>
                              <span className={m.text}>
                                <span className={m.name}>
                                  {a.title}
                                  {nextId === a.id ? <span className={`today-badge ${m.next}`}>Next</span> : null}
                                </span>
                                <span className={m.sub}>{sub}</span>
                              </span>
                              {picking ? (
                                <span className={m.check} aria-hidden="true"><Check size={14} /></span>
                              ) : (
                                <>
                                  <button type="button" className={`btn ghost sm icon-btn ${m.edit}`}
                                    data-tip="Edit" aria-label={`Edit ${a.title}`}
                                    onClick={(e) => { e.stopPropagation(); onEdit(a._source || a); }}>
                                    <SquarePen size={14} />
                                  </button>
                                </>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                );
              })}
              {/* Only while no leg has a time of its own to say. */}
              {!travel.on && Object.keys(legs).length
                && !stops.some((a) => (travel.byKey[a.id]?.options || []).some((o) => Number.isFinite(o.minutes))) ? (
                <p className={m.note}>
                  Walking times are estimates; actual routes may take longer. Turn on Routes in Map appearance for real travel times.
                </p>
              ) : null}
            </div>
          ) : stops.length ? (
            // There are stops; the filter is hiding them all.
            <p className={m.pickHint}>
              The filter is hiding {stops.length === 1 ? 'this day’s stop' : `all ${stops.length} stops`}.{' '}
              <button type="button" className="linkbtn" onClick={() => setHidden([])}>Show everything</button>
            </p>
          ) : (
            <div className="map-stops-empty">
              <TravelArt kind="places" className="travel-art-places" />
              {/*
                * A day with plans but none of them placed is not a day with
                * nothing on it: it says which, and opens the first to be given
                * one. A stop is added with a double click on the map, or a
                * double tap: a single one only puts the sheet away.
                */}
              {unplaced.length ? (
                <>
                  <p className="map-stops-empty-title">{day === 'all' ? 'Nothing on the map yet' : 'Nothing on the map for this day yet'}</p>
                  <p className="small muted">
                    {unplaced.length === 1 ? `“${unplaced[0].title || 'Untitled'}” has` : `${unplaced.length} activities have`} no location yet.
                    Give {unplaced.length === 1 ? 'it' : 'them'} one and {unplaced.length === 1 ? 'it appears' : 'they appear'} here
                    — or {room.beside ? 'double-click' : 'double-tap'} the map to add a stop.
                  </p>
                  <button type="button" className="btn sm" onClick={() => onEdit(unplaced[0]._source || unplaced[0])}>
                    <SquarePen size={14} /> Add a location{unplaced.length > 1 ? ` to “${unplaced[0].title || 'Untitled'}”` : ''}
                  </button>
                </>
              ) : (
                <>
                  <p className="map-stops-empty-title">{day === 'all' ? 'No saved places yet' : 'No stops for this day yet'}</p>
                  <p className="small muted">
                    Give an activity a location and it appears here — or {room.beside ? 'double-click' : 'double-tap'} the map to add one.
                  </p>
                </>
              )}
            </div>
          )}

          </div>

          {/*
            * The bookmarks, under the stops: the trip's places kept for later,
            * on every day. A row opens the place as its pin does.
            */}
          {bookmarksOn && !picking ? (
            <div className={`map-marks ${m.marks}`}>
              <div className="mappanel-title">
                <h3 className="mapside-h">Bookmarks</h3>
                <span className={m.titleEnd}>
                  <span className="tiny dim">
                    {shownBookmarks.length < bookmarks.length
                      ? `${shownBookmarks.length} of ${bookmarks.length} shown`
                      : `${bookmarks.length} place${bookmarks.length === 1 ? '' : 's'}`}
                  </span>
                  <NewCategoryButton onAdd={addBookmarkCategory} className={`btn sm ${m.pickToggle}`} />
                </span>
              </div>
              {!bookmarks.length && !bookmarkGroups.length ? (
                <p className={m.pickHint}>Open a place on the map and press Bookmark.</p>
              ) : !bookmarkGroups.length ? (
                <p className={m.pickHint}>
                  The filter is hiding them.{' '}
                  <button type="button" className="linkbtn" onClick={() => setHidden([])}>Show everything</button>
                </p>
              ) : (
                <div className={m.days}>
                  {bookmarkGroups.map((g) => {
                    const headId = `map-marks-${g.key}`;
                    return (
                      <section key={g.key} aria-labelledby={headId}>
                        {bookmarkCategories.length ? (
                          <div className={m.markHead}>
                            <span className={m.markEmoji} aria-hidden="true">
                              {g.category && g.category.emoji ? g.category.emoji : <Bookmark size={15} />}
                            </span>
                            <h4 id={headId} className={m.markName}>
                              {g.category ? g.category.name : 'No category'}
                            </h4>
                            <span className={m.markCount}>{g.items.length}</span>
                            {g.category ? (
                              <EditCategoryButton category={g.category} className={`btn ghost sm icon-btn ${m.markEdit}`}
                                onUpdate={updateBookmarkCategory} onRemove={removeBookmarkCategory} />
                            ) : <span className={m.markEditSpace} aria-hidden="true" />}
                          </div>
                        ) : null}
                        {!g.items.length ? <p className={m.markEmpty}>No places yet</p> : (
                        <ul className={m.stops}>
                          {g.items.map((b) => {
                            const pin = pinOfBookmark(b);
                            const stop = b.place_id ? activities.find((a) => a.place_id === b.place_id) : null;
                            const emoji = g.category && g.category.emoji;
                            return (
                              <li key={b.id}>
                                <div className={m.stop} role="button" tabIndex={0}
                                  aria-current={pin && pickedPlace === pin ? 'true' : undefined}
                                  data-tip="Show on map"
                                  onClick={() => openBookmark(b)}
                                  onMouseEnter={() => { if (pin) setHovered(pin); }}
                                  onMouseLeave={() => setHovered(null)}
                                  onKeyDown={(e) => {
                                    if (e.target !== e.currentTarget) return;
                                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openBookmark(b); }
                                  }}>
                                  <span className={m.saved} aria-hidden="true">
                                    {emoji || <Bookmark size={13} fill="currentColor" />}
                                  </span>
                                  <span className={m.text}>
                                    <span className={m.name}>{b.name}</span>
                                    <span className={m.sub}>
                                      {stop ? `In your trip · ${days.includes(stop.day) ? `Day ${days.indexOf(stop.day) + 1}` : fmtDayTiny(stop.day)}`
                                        : shortPlace(b.address) || 'Dropped point'}
                                    </span>
                                  </span>
                                  {/* Gone at once, with Undo in the toast that says so. */}
                                  <button type="button" className={`btn ghost sm icon-btn ${m.edit}`}
                                    data-tip="Remove bookmark" aria-label={`Remove the bookmark for ${b.name}`}
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      setHovered(null);
                                      if (await askConfirm(removeBookmarkQuestion(b.name))) removeBookmark(b.id);
                                    }}>
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
              {!bookmarks.length && bookmarkGroups.length ? (
                <p className={m.pickHint}>Open a place on the map and press Bookmark.</p>
              ) : null}
            </div>
          ) : null}
        </div>
        )}
        </div>
      </aside>

      {shots ? (
        <Lightbox photos={shots.photos} index={shots.index} alt={shots.title}
          onIndex={(i) => setShots((v) => (v ? { ...v, index: i } : v))}
          onClose={() => setShots(null)} />
      ) : null}
    </div>
  );
}
