'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  MoreHorizontal, MapPin, Printer, Settings, LocateFixed, Copy, Trash2, Clock, BedDouble,
  Map as MapIcon, ChevronRight, ChevronUp, Plus, Ungroup, History, Paperclip,
} from 'lucide-react';
import AiSuggest from '@/components/AiSuggest';
import QuickAdd from '@/components/QuickAdd';
import PlacePhoto from '@/components/PlacePhoto';
import Select from '@/components/Select';
import Popover from '@/components/Popover';
import ConfirmModal from '@/components/ConfirmModal';
import TripCoverAdd from '@/components/TripCoverAdd';
import DayWeather, { useDayWeather } from '@/components/DayWeather';
import useKept from '@/components/useKept';
import {
  categoryOf, fmtDay, fmtDayTiny, fmtTime, money, sortActs,
  shortPlace, activityGap, fmtDuration, zonedNow, clockMinutes,
} from '@/lib/util';
import { transportIcon, transportLine } from '@/lib/transport';
import { clockAt, offTripClock, tripNow, zonePlace } from '@/public/trip-time';
import useCommitments from '@/lib/useCommitments';
import { keptState } from '@/lib/useBackClose';
import { useApp } from '@/components/AppProvider';
import { activityIcon, categoryIcon } from '@/lib/icons';
import { liveKinds, readKinds, showsKind, toggleKind, tripKinds, writeKinds } from '@/lib/itineraryFilter';
import { hasStayDates, itineraryEntries, morningStart, stayName, stayOnDay } from '@/lib/lodging';
import { activityDistance, activityEnd } from '@/lib/geo';
import LegLine from '@/components/LegLine';
import TrainSheet from '@/components/TrainSheet';
import RouteView from '@/components/RouteView';
import useLegs, { useLegChoices } from '@/components/useLegs';
import { savedLines } from '@/lib/travel';
import { canGroup, groupDay, groupOf } from '@/lib/groups';
import { useMapPreferences } from '@/components/MapAppearance';
import PlanningDesk from '@/components/PlanningDesk';
import TripHero from '@/components/TripHero';
import { TripDates, TripName } from '@/components/TripHeading';
import ShareTripButton from '@/components/ShareTripButton';
import { coverPhoto, coverURL, heroCoverURL } from '@/lib/tripCover';

/** Structural stops anchor a day; everything else sits between them. */
/*
 * Rows that get an edge down their left side.
 *
 * Transport used to be one of them and no longer is: a flight already carries
 * its own tag, its own icon and a line of flight numbers, and a coloured rule
 * beside all that was a fourth voice saying the same thing. Where you sleep is
 * the one fact a day is actually pinned to, so that keeps its edge.
 */
const ANCHORS = new Set(['lodging']);

/*
 * A time that is not on the trip's clock — a flight leaving from another zone —
 * carries that zone's offset beside it, and pointing at it gives the time at
 * the destination. `day` is the date the time is written on, so the
 * destination's date is mentioned only when it is a different one.
 */
function clockTip(mark, tripZone, day) {
  if (!mark) return {};
  const date = mark.day !== day ? ` on ${fmtDayTiny(mark.day)},` : '';
  return { 'data-tip': `${mark.place} time · ${fmtTime(mark.time)}${date} ${zonePlace(tripZone)} time` };
}


export default function Itinerary({
  trip, days, activities, onAdd, onEdit, onMove, onDuplicate, onDelete,
  onEditTrip, onEditCover, onPrint, onAddMany, focus, onFocused, onOpenSharing, onUpdateTrip,
  // Which row is waiting on its place before the editor can open. A click that
  // does nothing visible for half a second reads as a click that missed.
  opening = '',
  // Saving the train route for the way to a stop (TripProvider setTransitPick).
  onTransitPick = null,
  // Putting a stop inside another, or back on its own (TripProvider setActivityGroup).
  onGroup = null,
  // Opening the version history; null where the database keeps none.
  onHistory = null,
  // Files attached to activities (TripProvider); null where there are none to keep.
  files = null,
}) {
  const today = clockAt(trip.timezone).day;
  // Each activity's files by its id, for the paperclip on its row.
  const filesOf = useMemo(() => {
    const by = new Map();
    (files || []).forEach((f) => {
      const k = String(f.activity_id);
      by.set(k, [...(by.get(k) || []), f]);
    });
    return by;
  }, [files]);
  const todayIndex = days.indexOf(today);
  // The weather on each day's header: past, forecast, and now on today's.
  const weather = useDayWeather(activities, days, today);
  /*
   * Whatever is already in your own calendar on these dates. Shown at the head
   * of the day rather than mixed into the plan: it is not part of the trip and
   * nothing here can move it — it is the shape of the day you have to fit the
   * trip around.
   */
  const { supabase } = useApp();
  const commitments = useCommitments(supabase, trip);
  /*
   * The way between each activity and the next — walk, train and drive — from
   * Google and the app's own timetables: the same answers the trip map shows,
   * kept on this device and shared through the route cache, so switching
   * between the two costs nothing.
   *
   * Always asked for here, whatever the map's Routes setting. That setting is
   * about what the map draws; the itinerary draws no lines, and with Routes
   * off it was left with the one way the app answers for free (a train in
   * Japan), which read as walking and driving having gone missing.
   *
   * A day starts where you slept: the way from the night's stay to the first
   * stop is measured too (`starts`, by day), unless the day opens at the stay
   * itself or the first stop is in the same building.
   */
  const [mapPrefs] = useMapPreferences();
  const [choices, choose] = useLegChoices(trip && trip.id);
  const { hops, starts } = useMemo(() => {
    const perDay = {};
    itineraryEntries(activities).forEach((a) => { (perDay[a.day] = perDay[a.day] || []).push(a); });
    const out = [];
    const begin = {};
    Object.entries(perDay).forEach(([day, list]) => {
      // Walked in the order the page shows: a group's inner stops straight
      // after it. From a group to its own first stop is no journey (you are
      // already in Ginza), so that one is not measured.
      const { tops, flat } = groupDay(list);
      const firstIn = new Set(tops.filter((t) => t.kids.length).map((t) => t.kids[0]));
      const home = morningStart(activities, day, flat[0]);
      // Breakfast in the hotel's own restaurant is no journey either.
      if (home && (activityDistance(home, flat[0]) ?? 0) >= 0.05) begin[day] = home;
      (begin[day] ? [begin[day], ...flat] : flat).forEach((a, k, all) => {
        const prev = all[k - 1];
        if (firstIn.has(a)) return;
        const km = activityDistance(prev, a);
        if (km == null) return;
        out.push({
          key: `${prev._entryId || prev.id}>${a._entryId || a.id}`,
          // The same pair of stops the trip map keeps a chosen way under.
          hop: `${(prev._source || prev).id}>${(a._source || a).id}`,
          // A flight is left where it lands, not where it took off.
          from: activityEnd(prev), to: { lat: a.lat, lng: a.lng }, km,
          fromTitle: prev.title, toTitle: a.title, day: a.day, fromEnd: prev.end_time, toStart: a.start_time,
          fromId: (prev._source || prev).id, toId: (a._source || a).id,
          prefer: savedLines(prev._source || prev, a._source || a),
        });
      });
    });
    return { hops: out, starts: begin };
  }, [activities]);
  const travel = useLegs(hops, mapPrefs.routes && mapPrefs.routes !== 'off' ? mapPrefs.routes : 'auto', choices);
  // The train options for one hop, opened from its train chip over the page.
  const [trainHop, setTrainHop] = useState(null);
  const trainSheet = (() => {
    if (!trainHop) return null;
    const h = hops.find((x) => x.key === trainHop);
    const leg = h && travel.byKey[trainHop];
    const way = leg && leg.options.find((o) => o.mode === 'TRANSIT' && o.trains);
    if (!h || !way) return null;
    const today = zonedNow(way.trainZone);
    const live = h.day === today.date;
    const end = clockMinutes(h.fromEnd);
    const start = clockMinutes(h.toStart);
    const leaveAt = live ? today.minute : end != null ? end
      : start != null ? Math.max(0, start - Math.round(way.trains[0].seconds / 60)) : 600;
    return (
      <TrainSheet onClose={() => setTrainHop(null)}
        ends={{ from: h.from, to: h.to }} date={h.day || today.date} live={live} leaveAt={leaveAt} timeZone={way.trainZone}
        options={way.trains} mode="plan"
        title={`${h.fromTitle} → ${h.toTitle}`}
        sub={h.day ? fmtDay(h.day) : ''}
        note={way.source === 'model' ? 'Estimated from how often trains run' : 'Usual weekday trip around 10am'}
        to={h.toTitle} preferMissing={!!way.preferMissing}
        savedId={(way.trains.find((o) => o.tags.includes('saved')) || {}).id || null}
        onUse={onTransitPick ? (id) => onTransitPick(h.toId, id ? { after: h.fromId, lines: id.split('>') } : null) : null} />
    );
  })();
  /*
   * The way between two stops, on a map: opened by tapping the travel between
   * them. Kept as the hop it was opened for, so the map does not redraw while
   * the itinerary updates behind it.
   */
  const [routeHop, setRouteHop] = useState(null);
  const openRoute = (prev, a) => {
    const start = activityEnd(prev);
    if (!start || a.lat == null || a.lng == null) return;
    const key = `${prev._entryId || prev.id}>${a._entryId || a.id}`;
    const leg = travel.byKey[key];
    const km = activityDistance(prev, a) || 0;
    setRouteHop({
      key,
      start: { ...start, title: prev.title, category: categoryOf(prev.category).id },
      to: { lat: Number(a.lat), lng: Number(a.lng), title: a.title },
      toCategory: categoryOf(a.category).id,
      title: `${prev.title} → ${a.title}`,
      // The way the itinerary already draws for this hop, or a fair first guess.
      firstMode: (leg && leg.drawn) || (km > 1.5 ? 'TRANSIT' : 'WALK'),
      plan: { day: a.day, fromEnd: prev.end_time, toStart: a.start_time },
      prefer: savedLines(prev._source || prev, a._source || a),
      fromId: (prev._source || prev).id,
      toId: (a._source || a).id,
    });
  };
  const routeSheet = routeHop ? (
    <RouteView key={routeHop.key} to={routeHop.to} title={routeHop.title}
      start={routeHop.start} toCategory={routeHop.toCategory} firstMode={routeHop.firstMode}
      plan={routeHop.plan} prefer={routeHop.prefer}
      onUse={onTransitPick ? (id) => onTransitPick(routeHop.toId, id ? { after: routeHop.fromId, lines: id.split('>') } : null) : null}
      onClose={() => setRouteHop(null)} />
  ) : null;
  const params = useSearchParams();
  const pathname = usePathname();
  // Two ways in: the search bar asks through the trip, and a link from outside
  // carries it in the address.
  const urlFocus = params.get('focus');
  const [flash, setFlash] = useState(null);
  // Arriving from a change applied elsewhere (the Assistant): the stops it
  // touched, to go to and mark for a moment, and its day to fall back on.
  const urlChanged = params.get('changed') || '';
  const urlDay = params.get('day') || '';
  const changeKey = urlChanged || urlDay ? `${urlChanged}@${urlDay}` : null;
  const [glow, setGlow] = useState(() => new Set());
  const tookChange = useRef(null);
  // Re-read on a timer so the marked row moves with the day rather than with
  // whenever the page last happened to render.
  const [clock, setClock] = useState(() => new Date());
  const [menuFor, setMenuFor] = useState(null);
  const [menuEl, setMenuEl] = useState(null);
  const [deleteAct, setDeleteAct] = useState(null);
  const deleteShown = useKept(deleteAct); // on screen while it plays its way out
  const lastMenuAct = useRef(null);
  const [activeDay, setActiveDay] = useState(null);
  const [stripStuck, setStripStuck] = useState(false);
  const [suggestFor, setSuggestFor] = useState(null);
  const [suggestSeed, setSuggestSeed] = useState('');
  // A cover that would not load, so the heading falls back to plain type.
  const [brokenCover, setBrokenCover] = useState('');
  const cover = heroCoverURL(trip, brokenCover);
  const jumpedFor = useRef(null);
  // Which focus request has already been carried out, so the same one is not
  // served twice while the address still names it.
  const took = useRef(null);
  const actsRef = useRef(activities);
  actsRef.current = activities;
  const stripRef = useRef(null);
  const itineraryRef = useRef(null);
  // A click picks a day deliberately; the spy must not argue with it until the
  // reader scrolls for themselves.
  const pinned = useRef(false);

  /*
   * Which groups are open. Folded is the point of a group, so that is where
   * one starts; what you open is remembered on this device, per trip.
   */
  const groupKey = `wander.groups.${trip.id}`;
  const [openGroups, setOpenGroups] = useState(() => new Set());
  // Closed by hand this visit, so a group opened for you stays shut once you shut it.
  const [shutGroups, setShutGroups] = useState(() => new Set());
  useEffect(() => {
    try { setOpenGroups(new Set(JSON.parse(localStorage.getItem(groupKey) || '[]'))); } catch { /* private window */ }
  }, [groupKey]);

  /*
   * Which kinds of activity the page shows (lib/itineraryFilter): only the
   * flights, say. Nothing picked is everything. Kept for the trip in this tab.
   */
  const kinds = useMemo(() => tripKinds(activities), [activities]);
  const [kindPick, setKindPick] = useState(() => ({ trip: trip.id, only: readKinds(trip.id) }));
  useEffect(() => {
    if (kindPick.trip !== trip.id) setKindPick({ trip: trip.id, only: readKinds(trip.id) });
  }, [trip.id, kindPick.trip]);
  const picked = liveKinds(kindPick.trip === trip.id ? kindPick.only : [], kinds);
  function pickKinds(only) {
    setKindPick({ trip: trip.id, only });
    writeKinds(trip.id, only);
  }

  const hasStrip = days.length > 3;

  /*
   * What is happening right now, if today is one of the trip's days. Marked on
   * the itinerary as well as shown in Traveller mode, from the same reading —
   * two screens disagreeing about where you are would be worse than neither
   * saying anything.
   */
  const onToday = days.includes(today);
  const live = onToday
    ? tripNow(trip, itineraryEntries(activities), clock).now : null;
  const liveId = live ? String(live._entryId || live.id) : null;

  const wantId = (focus && focus.id) || urlFocus || null;
  // The key is what makes a repeat request a new one: the same activity asked
  // for twice has the same id and two different timestamps.
  const wantKey = focus ? `r${focus.at}` : urlFocus ? `u${urlFocus}` : null;
  // A boolean, not the array: it flips once, when the wanted activity arrives.
  const focusHere = !!wantId && activities.some((a) => String(a.id) === String(wantId));

  /*
   * A search or an applied change asking for a stop the filter is hiding: the
   * jumps below look for its row in the page, and would give up on a row that
   * is not drawn. Asking for one thing is reason enough to see the whole trip,
   * so the filter goes — on this very render, so the row is there to find.
   */
  const askedHidden = picked.length > 0 && [wantId, ...urlChanged.split(',')]
    .map((x) => String(x || '').trim()).filter(Boolean)
    .some((id) => {
      const a = activities.find((x) => String(x.id) === id);
      return !!a && !showsKind(picked, a);
    });
  useEffect(() => {
    if (askedHidden) pickKinds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedHidden]);
  const only = askedHidden ? [] : picked;
  const filtering = only.length > 0;

  /*
   * A group holding the stop you searched for, or the one happening now, is
   * drawn open — on this very render, because both jumps look for the row in
   * the page and a folded one is not there.
   */
  // A search always gets through; the live row only until you shut its group.
  const liveGroup = liveId ? groupOf(activities, liveId) : null;
  const wantGroup = wantId ? groupOf(activities, wantId) : null;
  const isOpen = (id) => openGroups.has(String(id)) || String(id) === wantGroup
    || (String(id) === liveGroup && !shutGroups.has(String(id)));
  function keepOpen(key) {
    setOpenGroups((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev).add(key);
      try { localStorage.setItem(groupKey, JSON.stringify([...next])); } catch { /* private window */ }
      return next;
    });
    setShutGroups((prev) => { const next = new Set(prev); next.delete(key); return next; });
  }
  function toggleGroup(id) {
    const key = String(id);
    const was = isOpen(key);
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (was) next.delete(key); else next.add(key);
      try { localStorage.setItem(groupKey, JSON.stringify([...next])); } catch { /* private window */ }
      return next;
    });
    setShutGroups((prev) => {
      const next = new Set(prev);
      if (was) next.add(key); else next.delete(key);
      return next;
    });
  }

  function stickyOffset() {
    const bar = document.querySelector('.topbar');
    return (bar ? bar.getBoundingClientRect().height : 0)
      + (stripRef.current ? stripRef.current.getBoundingClientRect().height : 0);
  }

  useEffect(() => {
    if (!days.length) return undefined;
    let raf = 0;
    const update = () => {
      raf = 0;
      const strip = stripRef.current;
      setStripStuck(!!strip && strip.getBoundingClientRect().top <= parseFloat(getComputedStyle(strip).top) + 0.5);
      if (pinned.current) return;
      const doc = document.documentElement;
      if (window.innerHeight + window.scrollY >= doc.scrollHeight - 2) {
        setActiveDay(days[days.length - 1]);
        return;
      }
      const line = stickyOffset() + 16;
      let current = days[0];
      for (let i = 0; i < days.length; i += 1) {
        const el = document.getElementById(`day-${days[i]}`);
        if (!el) continue;
        if (el.getBoundingClientRect().top - line > 0) break;
        current = days[i];
      }
      setActiveDay(current);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    const release = () => { pinned.current = false; };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('touchmove', release, { passive: true });
    window.addEventListener('keydown', release);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('wheel', release);
      window.removeEventListener('touchmove', release);
      window.removeEventListener('keydown', release);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [days]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || !activeDay) return;
    const chip = strip.querySelector(`[data-day="${activeDay}"]`);
    if (!chip) return;
    const left = chip.offsetLeft;
    const right = left + chip.offsetWidth;
    if (left < strip.scrollLeft + 10) strip.scrollTo({ left: left - 10, behavior: 'smooth' });
    else if (right > strip.scrollLeft + strip.clientWidth - 10) {
      strip.scrollTo({ left: right - strip.clientWidth + 10, behavior: 'smooth' });
    }
  }, [activeDay]);

  /*
   * The strip's real height drives where the day headers stick and where a
   * jumped-to day lands. A hard-coded constant drifts the moment anything
   * changes that row — a wrapped chip, a different font, or the scrollbar this
   * used to draw — and the symptom is a header sitting over the card below it.
   */
  useEffect(() => {
    const strip = stripRef.current;
    const root = strip && strip.parentElement;
    if (!strip || !root || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      root.style.setProperty('--strip-h', `${Math.round(strip.getBoundingClientRect().height)}px`);
    });
    ro.observe(strip);
    return () => ro.disconnect();
  }, [hasStrip]);

  /*
   * Arriving from search: go to the activity, then open it.
   *
   * The id travels in the address, so this works from any tab and from a link.
   * It is an instruction rather than a state, so it is carried out once and
   * then wiped — otherwise searching for the same activity a second time
   * changes nothing in the address, the effect never re-runs, and the search
   * appears to have done nothing at all.
   *
   * Waiting on the data rather than polling the DOM is what makes the rest of
   * the edge cases go away: the old version gave up after two and a half
   * seconds, which is a race a slow trip load wins.
   *
   * What it depends on matters as much as what it does. Depending on the
   * activities themselves meant any unrelated update — someone else's presence,
   * a save landing — replaced the array, tore this down mid-scroll, and then
   * declined to start again because it had already been claimed. So it turns on
   * whether the activity is *there*, which changes exactly once.
   */
  useEffect(() => {
    // Not asked for, not here yet, or already dealt with.
    if (!wantKey || !focusHere || took.current === wantKey) return undefined;
    const act = actsRef.current.find((a) => String(a.id) === String(wantId));
    if (!act) return undefined;

    took.current = wantKey;
    pinned.current = true;
    // The request is cleared once the editor opens, and with it the reason
    // its group was drawn open; keep it open so the row is still there after.
    const holder = groupOf(actsRef.current, wantId);
    if (holder) keepOpen(holder);
    // Claim the one-time jump to today as well, or it lands an instant scroll
    // on top of this one and the reader ends up somewhere they did not ask for.
    jumpedFor.current = trip.id;

    let alive = true;
    let done = false;
    let frames = 0;
    const run = () => {
      if (!alive) return;
      const el = document.getElementById(`act-${wantId}`);
      // The row can be a paint behind the data it came from.
      if (!el) { frames += 1; if (frames < 20) requestAnimationFrame(run); return; }
      setFlash(String(wantId));
      setTimeout(() => { if (alive) setFlash(null); }, 2600);
      scrollToRow(el, stickyOffset()).then(() => {
        if (!alive) return;
        done = true;
        onEdit(act);
        if (onFocused) onFocused();
        // Take it out of the address by hand. router.replace would do it as a
        // navigation, and the remount that comes with one closes the editor
        // this just opened.
        if (urlFocus && window.history && window.history.replaceState) {
          window.history.replaceState(keptState(), '', pathname);
        }
      });
    };
    requestAnimationFrame(run);
    /*
     * Give the request back if this run did not finish it. React mounts,
     * unmounts and remounts every component once in development, so a claim
     * that outlived its own run left the second attempt with nothing to do —
     * and the request silently disappeared.
     */
    return () => { alive = false; if (!done) took.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantKey, focusHere]);

  /*
   * Arriving from an applied change: go to its day and mark what changed.
   * The whole of it when it fits on screen under the day's heading, else the
   * first changed row. Unlike a search, nothing opens. Carried out once, the
   * same way as above, once the trip's stops are here; a stop deleted since
   * is skipped, and with none left it goes to the day.
   */
  const hasActs = activities.length > 0;
  useEffect(() => {
    // Wiped from the address once done, so the same link followed again is a new request.
    if (!changeKey) { tookChange.current = null; return undefined; }
    if (!hasActs || tookChange.current === changeKey) return undefined;
    tookChange.current = changeKey;
    jumpedFor.current = trip.id;
    const ids = urlChanged.split(',').map((x) => x.trim())
      .filter((id) => id && actsRef.current.some((a) => String(a.id) === id));
    ids.forEach((id) => {
      const holder = groupOf(actsRef.current, id);
      if (holder) keepOpen(holder);
    });

    let alive = true;
    let done = false;
    let frames = 0;
    const run = () => {
      if (!alive) return;
      const rows = ids.map((id) => document.getElementById(`act-${id}`)).filter(Boolean);
      // A row can be a paint behind its data, or behind its group opening.
      if (rows.length < ids.length && frames < 20) { frames += 1; requestAnimationFrame(run); return; }
      done = true;
      rows.sort((x, y) => x.getBoundingClientRect().top - y.getBoundingClientRect().top);
      const first = rows[0];
      const dayEl = (first && first.closest('.day')) || (urlDay && document.getElementById(`day-${urlDay}`));
      const clear = () => {
        if (window.history && window.history.replaceState) window.history.replaceState(keptState(), '', pathname);
      };
      if (!dayEl) { clear(); return; }
      pinned.current = true;
      if (dayEl.id.startsWith('day-')) setActiveDay(dayEl.id.slice(4));
      const head = stickyOffset();
      const top = dayEl.getBoundingClientRect().top;
      const bottom = rows.length ? rows[rows.length - 1].getBoundingClientRect().bottom : top;
      const fits = bottom - top + 24 <= window.innerHeight - head;
      (fits || !first ? scrollToTopOf(dayEl, head) : scrollToRow(first, head)).then(() => {
        clear();
        if (!rows.length) return;
        setGlow(new Set(ids));
        // Not tied to this run: clearing the address re-renders without it.
        setTimeout(() => setGlow(new Set()), 3400);
      });
    };
    requestAnimationFrame(run);
    return () => { alive = false; if (!done) tookChange.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeKey, hasActs]);

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  /*
   * Where the page was, kept for this browser tab: back from the map, another
   * tab or a reload, it opens on the same rows instead of at the top. Kept as
   * the row at the top of the screen and where it sat, not as pixels: groups
   * opening, calendar rows and the cover all land after the first paint and
   * push everything down.
   *
   * Read before anything here can save over it. A search or an applied change
   * still goes where it was asked to; on a trip under way, a place kept more
   * than half an hour ago gives way to the jump to now below.
   */
  const scrollKey = `wander:itinerary-scroll:${trip.id}`;
  const [kept] = useState(() => ({ key: scrollKey, at: readScroll(scrollKey) }));
  const restoredFor = useRef(null);
  useEffect(() => {
    const was = kept.key === scrollKey ? kept.at : null;
    if (!was || restoredFor.current === trip.id) return undefined;
    // Decided once: a request wipes itself from the address when done, and must not be undone then.
    if (wantKey || changeKey) { restoredFor.current = trip.id; return undefined; }
    if (!hasActs) return undefined;
    restoredFor.current = trip.id;
    if (onToday && Date.now() - was.at > 30 * 60 * 1000) return undefined;
    const jumped = jumpedFor.current;
    jumpedFor.current = trip.id; // the jump to today stands down

    let alive = true;
    let done = false;
    let frames = 0;
    let stop = null;
    const place = (first) => {
      const el = was.id ? document.getElementById(was.id) : null;
      if (!el && !first) return;
      const want = Math.max(0, el ? window.scrollY + el.getBoundingClientRect().top - was.off : was.y);
      if (Math.abs(want - window.scrollY) > 1) window.scrollTo({ top: want, behavior: 'instant' });
    };
    const go = () => {
      if (!alive) return;
      // The row can be a paint behind its data, or behind its group opening.
      if (was.id && !document.getElementById(was.id) && frames < 20) {
        frames += 1; requestAnimationFrame(go); return;
      }
      done = true;
      place(true);
      // Held there while what loads above it lands, until the reader moves.
      const root = itineraryRef.current;
      const ro = root && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place(false)) : null;
      if (ro) ro.observe(root);
      const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
      let cap = 0;
      const quit = () => {
        stop = null;
        if (ro) ro.disconnect();
        clearTimeout(cap);
        inputs.forEach((t) => window.removeEventListener(t, quit, true));
      };
      stop = quit;
      cap = setTimeout(quit, 3000);
      inputs.forEach((t) => window.addEventListener(t, quit, { capture: true, passive: true }));
    };
    requestAnimationFrame(go);
    return () => {
      alive = false;
      if (stop) stop();
      if (!done) { restoredFor.current = null; jumpedFor.current = jumped; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey, hasActs, wantKey, changeKey]);

  useEffect(() => {
    let timer = 0;
    const save = () => {
      clearTimeout(timer);
      timer = 0;
      const root = itineraryRef.current;
      // Leaving, the page is cleared or clamped under these rows: nothing to keep.
      if (!root || !root.isConnected) return;
      writeScroll(scrollKey, topRow(root, stickyOffset()));
    };
    const onScroll = () => { if (!timer) timer = setTimeout(save, 150); };
    window.addEventListener('scroll', onScroll, { passive: true });
    // A click can leave the page before the timer comes round.
    document.addEventListener('pointerdown', save, true);
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('pointerdown', save, true);
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey]);

  /*
   * Opening a trip already under way should land where the day has got to, not
   * on day one and not at the top of today — the useful thing is the row you
   * are in the middle of. Falls back to the day when nothing is running.
   *
   * Once per trip, but the claim is only made once there is something to aim
   * at: staking it on the first render meant staking it before the activities
   * had arrived, and by the time they did, the one shot had been spent on an
   * empty page. It also stands down entirely when a focus request is in
   * flight, because somebody asking for a particular activity beats a guess
   * about the time of day.
   */
  useEffect(() => {
    if (jumpedFor.current === trip.id || wantKey || changeKey) return undefined;
    if (!onToday && todayIndex <= 0) return undefined;
    if (!activities.length) return undefined;

    let alive = true;
    let tries = 0;
    const go = () => {
      if (!alive) return;
      const row = liveId ? document.getElementById(`act-${liveId}`) : null;
      const dayEl = document.getElementById(`day-${today}`);
      const target = row || dayEl;
      // The rows can be a paint behind the data they came from.
      if (!target) { tries += 1; if (tries < 20) requestAnimationFrame(go); return; }
      jumpedFor.current = trip.id;
      pinned.current = true;
      target.scrollIntoView(row
        ? { behavior: 'smooth', block: 'center' } : { block: 'start' });
    };
    requestAnimationFrame(go);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id, todayIndex, today, liveId, onToday, activities.length, wantKey, changeKey]);

  function jumpTo(want) {
    // A day the filter has taken out of the page: the next one it left, so
    // Today in a flights-only list goes to the next flight, not nowhere.
    const drawn = days.filter((d) => document.getElementById(`day-${d}`));
    const day = drawn.includes(want) ? want : drawn.find((d) => d > want) || drawn[drawn.length - 1];
    const el = day && document.getElementById(`day-${day}`);
    if (!el) return;
    pinned.current = true;
    setActiveDay(day);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (!days.length) {
    return (
      <div className="empty">
        <p style={{ marginTop: 0 }}>This trip has no dates yet.</p>
        <button className="btn primary" onClick={onEditTrip}>Set trip dates</button>
      </div>
    );
  }

  const byDay = {};
  days.forEach((d) => { byDay[d] = []; });
  const entries = itineraryEntries(activities);
  entries.forEach((a) => { if (!byDay[a.day]) byDay[a.day] = []; byDay[a.day].push(a); });

  // Keep the last one while the menu animates shut, or its contents would
  // blink away a frame after you clicked.
  const openAct = activities.find((a) => String(a.id) === String(menuFor));
  if (openAct) lastMenuAct.current = openAct;
  const menuAct = openAct || lastMenuAct.current;
  /*
   * What the menu can do with groups: a stop holding others can let them go;
   * any other stop can go inside one of its day's stops, or come back out.
   */
  const menuDay = menuAct ? groupDay(entries.filter((e) => e.day === menuAct.day)).tops : [];
  const menuKids = (menuDay.find((g) => g.a.id === menuAct.id) || { kids: [] }).kids;
  const menuHome = menuDay.find((g) => g.kids.some((k) => k.id === menuAct.id));
  const homes = menuAct && onGroup && canGroup(menuAct) && !menuKids.length
    ? menuDay.filter((g) => g.a.id !== menuAct.id && canGroup(g.a)).map((g) => g.a)
      // Nearest first: the shop's Ginza is the stop a few hundred metres away.
      .map((h, k) => ({ h, k, km: activityDistance(h, menuAct) ?? Infinity }))
      .sort((x, y) => x.km - y.km || x.k - y.k).map((x) => x.h) : [];

  const stray = entries.filter((a) => !days.includes(a.day) && showsKind(only, a));
  const unscheduled = activities.filter((a) => hasStayDates(a)
    && !a.details.check_in_date && !a.details.check_out_date && showsKind(only, a));
  const total = activities.reduce((s, a) => s + Number(a.cost || 0), 0);
  const planned = days.filter((d) => (byDay[d] || []).length).length;
  // What the filter leaves: the days that still have something on them, and
  // how many of the trip's activities that is (a stay once, as in the heading).
  const shownDays = filtering ? days.filter((d) => (byDay[d] || []).some((a) => showsKind(only, a))) : days;
  const shownCount = filtering ? activities.filter((a) => showsKind(only, a)).length : activities.length;

  // With a cover the name is laid over the foot of it; without one it stands on
  // the page as it always has. Name and dates change right here when the page
  // is given a way to save them (components/TripHeading.jsx).
  const heading = (
    <div style={{ minWidth: 0 }}>
      {onUpdateTrip
        ? <TripName name={trip.name} onRename={(name) => onUpdateTrip({ name })} />
        : <h2>{trip.name}</h2>}
      <div className="small muted trip-facts">
        {trip.destination ? <span>{trip.destination}</span> : null}
        {onUpdateTrip ? (
          <span><TripDates trip={trip} days={days} activities={activities} onChange={onUpdateTrip} /></span>
        ) : null}
        <span>{days.length} day{days.length === 1 ? '' : 's'}</span>
        <span>{planned} planned</span>
        <span>{activities.length} {activities.length === 1 ? 'activity' : 'activities'}</span>
        {total > 0 ? <span>{money(total, trip.currency)}</span> : null}
      </div>
    </div>
  );

  return (
    <div ref={itineraryRef} className={`itin${hasStrip ? ' has-strip' : ''}`} style={{ position: 'relative' }}>
      {trainSheet}
      {routeSheet}
      {/* No usable cover: a slim bar to ask for one. With one, the pill on the hero does it. */}
      {!cover && onEditCover ? <TripCoverAdd changing={!!coverURL(trip)} onClick={onEditCover} /> : null}
      <div className={`page-head spread${cover ? ' has-cover' : ''}`}>
        {cover
          ? <TripHero url={cover} photo={coverPhoto(trip)} trip={trip} label={trip.name}
              onBroken={() => setBrokenCover(cover)} onChange={onEditCover}>{heading}</TripHero>
          : heading}
        <div className="chiprow">
          <PlanningDesk tripId={trip.id} containerRef={itineraryRef} days={days} activeDay={activeDay} />
          {todayIndex >= 0 ? (
            <button className="btn sm primary" data-tip="Jump to today"
              onClick={() => jumpTo(today)}>
              <LocateFixed size={15} /> Today
            </button>
          ) : null}
          <ShareTripButton trip={trip} onFallback={onOpenSharing || onEditTrip} />
          {/* On a phone Print steps aside for the ✦ bar, so Day 1 starts on
              screen. Trip settings stays on every width: it is the only button
              for it (the top bar has none, and the command bar has it too). */}
          <button className="btn sm wide-only" onClick={onPrint}
            data-tip="Print or save PDF"><Printer size={15} /> Print</button>
          {/* On a phone it is in the ✦ bar ("Version history"), like Print. */}
          {onHistory ? (
            <button className="btn sm wide-only" type="button" onClick={onHistory}
              data-tip="Version history"><History size={15} /> History</button>
          ) : null}
          <button className="btn sm" onClick={onEditTrip}
            data-tip="Details, travellers and offline"><Settings size={15} /> Trip settings</button>
        </div>
      </div>

      {/* One kind is nothing to choose between. */}
      {kinds.length > 1 ? (
        <>
          <div className="kindbar" role="group" aria-label="Show only some kinds of activity">
            <button type="button" className="btn sm" aria-pressed={!filtering} onClick={() => pickKinds([])}>
              All <span className="kindbar-n">{activities.length}</span>
            </button>
            {kinds.map((k) => {
              const Icon = (k.mode && transportIcon(k.mode)) || categoryIcon(k.category);
              return (
                <button key={k.key} type="button" className="btn sm" aria-pressed={only.includes(k.key)}
                  onClick={() => pickKinds(toggleKind(only, k.key))}>
                  <Icon size={14} aria-hidden="true" /> {k.label} <span className="kindbar-n">{k.count}</span>
                </button>
              );
            })}
          </div>
          {/* Always in the page, so a screen reader hears it change. */}
          <p className="small muted kindbar-note" role="status">
            {filtering ? (
              <>
                Showing {shownCount} of {activities.length} {activities.length === 1 ? 'activity' : 'activities'}
                {shownDays.length ? `, on ${shownDays.length} day${shownDays.length === 1 ? '' : 's'}` : ''}.{' '}
                <button type="button" className="linkbtn" onClick={() => pickKinds([])}>Show everything</button>
              </>
            ) : null}
          </p>
        </>
      ) : null}

      {hasStrip ? (
        <div className={`daystrip${stripStuck ? ' is-stuck' : ''}`} ref={stripRef} role="navigation" aria-label="Jump to a day">
          {days.map((d, i) => (filtering && !shownDays.includes(d) ? null : (
            <button key={d} type="button" data-day={d} onClick={() => jumpTo(d)}
              aria-current={activeDay === d}
              className={`daychip${activeDay === d ? ' active' : ''}`
                + `${d === today ? ' today' : ''}${d < today ? ' done' : ''}`
                + `${(byDay[d] || []).length ? '' : ' bare'}`}>
              <span className="daychip-n">Day {i + 1}</span>
              <span className="daychip-d">{fmtDayTiny(d)}</span>
            </button>
          )))}
        </div>
      ) : null}

      {days.map((d, i) => {
        // The day's head speaks for the whole day; its rows are what the filter left.
        const all = (byDay[d] || []).slice().sort(sortActs);
        const list = filtering ? all.filter((a) => showsKind(only, a)) : all;
        if (filtering && !list.length) return null;
        const dayTotal = all.reduce((s, a) => s + Number(a.cost || 0), 0);
        const timed = all.filter((a) => a.start_time);
        const [first, last] = (timed.length >= 2 ? [timed[0], timed[timed.length - 1]] : timed)
          .map((a) => ({ a, mark: offTripClock(a, trip.timezone).start }));
        const spanMark = ({ a, mark }) => (mark
          ? <span className="act-tz mono" {...clockTip(mark, trip.timezone, a.day)}>{mark.label}</span>
          : null);

        const { tops } = groupDay(list);

        /*
         * One stop and the way to it from `prev`. A stop inside a group is
         * drawn a size down and keeps its time column empty when it has no
         * time of its own: the group's time is the one that matters.
         */
        const renderRow = (a, prev, { kids = [], open = false, inside = null, gapFrom = prev } = {}) => {
                const cat = categoryOf(a.category);
                // Three shops in Ginza don't each need to say "Shopping": the
                // group already did. A stop of another kind still says so.
                const showCat = !inside || a.category !== inside.category;
                // Filtered, the stop above may not be the one before it in the
                // day: the time and the way between would be made up.
                const gapMins = filtering ? null : activityGap(gapFrom, a);
                const distance = filtering ? null : activityDistance(prev, a);
                const place = shortPlace(a.location);
                // A flight's gate is worth more on the row than the address of
                // the airport it leaves from.
                const leg = a.category === 'transport'
                  ? transportLine(a.subtype, a.details) : '';
                const offClock = offTripClock(a, trip.timezone);
                const startTip = clockTip(offClock.start, trip.timezone, a.day);
                const endTip = clockTip(offClock.end, trip.timezone, a.details?.arrival_date || a.day);
                const attached = filesOf.get(String((a._source || a).id)) || [];

                return (
                  <div key={a._entryId || a.id}>
                    {gapMins != null || distance != null ? (
                      <div className={`gap itinerary-between${distance != null ? ' is-routable' : ''}${prev && prev._morning ? ' is-morning' : ''}`}
                        {...(distance != null ? {
                          role: 'button',
                          tabIndex: 0,
                          'aria-label': `Show the way from ${prev.title} to ${a.title} on a map`,
                          onClick: () => openRoute(prev, a),
                          onKeyDown: (e) => {
                            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                              e.preventDefault(); openRoute(prev, a);
                            }
                          },
                        } : {})}>
                        {distance != null ? (
                          <div className="itinerary-leg">
                            <LegLine km={distance} gap={gapMins}
                              leg={travel.byKey[`${prev._entryId || prev.id}>${a._entryId || a.id}`]}
                              onChoose={(mode) => choose(`${(prev._source || prev).id}>${(a._source || a).id}`, mode)}
                              onTrains={() => setTrainHop(`${prev._entryId || prev.id}>${a._entryId || a.id}`)} />
                          </div>
                        ) : null}
                        {gapMins != null ? <span className="itinerary-gap-time">
                          <Clock size={13} aria-hidden="true" />
                          {fmtDuration(gapMins)} between activities
                        </span> : null}
                        {prev && prev._morning ? <span className="itinerary-gap-time">
                          <BedDouble size={13} aria-hidden="true" />
                          From {stayName(prev)}
                        </span> : null}
                        {distance != null ? (
                          <span className="itinerary-route-cue" aria-hidden="true">
                            <MapIcon size={13} /> Route
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    <div id={`act-${a._entryId || a.id}`}
                      className={`act${ANCHORS.has(cat.id) ? ' is-anchor' : ''}`
                        + `${inside ? ' is-inside' : ''}`
                        + `${open ? ' is-holding' : ''}`
                        + `${flash === String(a.id) ? ' is-found' : ''}`
                        + `${glow.has(String(a.id)) ? ' is-new' : ''}`
                        + `${liveId === String(a._entryId || a.id) ? ' is-live' : ''}`
                        + `${opening === String(a.id) ? ' is-opening' : ''}`}
                      role="button" tabIndex={0}
                      onClick={() => onEdit(a._source || a)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault(); onEdit(a._source || a);
                        }
                      }}>
                      <div className="act-when">
                        {a.start_time ? (
                          <span className={`act-t mono${offClock.start ? ' off-clock' : ''}`} {...startTip}>
                            {fmtTime(a.start_time)}
                          </span>
                        ) : inside ? null : <span className="act-t dim">—</span>}
                        {offClock.start ? <span className="act-tz mono" {...startTip}>{offClock.start.label}</span> : null}
                        {a.end_time ? (
                          <span className={`act-t2 mono${offClock.end ? ' off-clock' : ''}`} {...endTip}>
                            {fmtTime(a.end_time)}
                          </span>
                        ) : null}
                        {offClock.end ? <span className="act-tz mono" {...endTip}>{offClock.end.label}</span> : null}
                      </div>

                      <PlacePhoto photoRef={a.photo_ref} category={cat.id} icon={activityIcon(a)} size={inside ? 32 : 44} alt="" />

                      <div className="act-body">
                        <div className="act-title">{a.title}</div>
                        <div className="act-meta">
                          {showCat ? <span className={`cattag cat-${cat.id}`}>{a._phase === 'check_in' ? 'Check-in' : a._phase === 'check_out' ? 'Checkout' : cat.label}</span> : null}
                          {leg ? <span className="act-leg mono">{leg}</span> : null}
                          {!leg && place ? (
                            <span className="act-place"><MapPin size={11} />{place}</span>
                          ) : null}
                          {a.booking_ref ? <span className="act-ref mono">{a.booking_ref}</span> : null}
                          {attached.length ? (
                            <span className="act-files" data-tip={attached.map((f) => f.name).join(' · ')}>
                              <Paperclip size={11} aria-hidden="true" />{attached.length}
                              <span className="sr-only">{attached.length === 1 ? ' file' : ' files'}</span>
                            </span>
                          ) : null}
                        </div>
                        {/* Folded, the line names what is inside; open, the
                            stops themselves do, so it only counts them. */}
                        {kids.length ? (
                          <button type="button" className={`act-inside${open ? ' is-open' : ''}`}
                            aria-expanded={open} aria-controls={`grp-${a.id}`}
                            onClick={(e) => { e.stopPropagation(); toggleGroup(a.id); }}
                            onKeyDown={(e) => e.stopPropagation()}>
                            <span className="act-inside-n">
                              <ChevronRight size={15} aria-hidden="true" />
                              {open ? 'Hide' : 'Show'} {kids.length} stop{kids.length === 1 ? '' : 's'}
                            </span>
                            {open ? null : <span className="act-inside-names">{kids.map((c) => c.title).join(' · ')}</span>}
                          </button>
                        ) : null}
                      </div>

                      {Number(a.cost) > 0 ? (
                        <div className="act-cost mono">{money(a.cost, trip.currency)}</div>
                      ) : null}

                      <div className="act-menu-wrap"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}>
                        <button className="btn ghost sm icon-btn" type="button"
                          data-tip="Move, group, copy, delete"
                          aria-label={`Actions for ${a.title}`} aria-expanded={menuFor === a.id}
                          onClick={(e) => {
                            const same = menuFor === a.id;
                            setMenuEl(e.currentTarget);
                            setMenuFor(same ? null : a.id);
                          }}>
                          <MoreHorizontal size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
        };

        return (
          <section className="day" key={d} id={`day-${d}`}>
            <div className={`day-head${d === today ? ' is-today' : ''}`}>
              <span className="day-num">Day {i + 1}</span>
              <span className="day-date">{fmtDay(d)}</span>
              {d === today ? <span className="today-badge">Today</span> : null}
              {activities.filter((a) => stayOnDay(a, d)).map((a) => {
                const hotelName = stayName(a);
                const dates = `${fmtDayTiny(a.details.check_in_date)} – ${fmtDayTiny(a.details.check_out_date)}`;
                return <button key={a.id} type="button" className="stay-indicator"
                  data-tip={hotelName} data-tip-detail={dates} data-tip-kind="stay"
                  aria-label={`${d === a.details.check_out_date ? 'Checking out of' : 'Hotel for tonight'}: ${hotelName}, ${dates}. Open booking.`}
                  onClick={() => onEdit(a)}>
                  <BedDouble size={17} aria-hidden="true" />
                </button>;
              })}
              <span className="grow" />
              {/* The facts and Map travel as one: on a phone with no room left
                  on the row they drop together, rather than Map alone. */}
              <span className="day-end">
              <span className="day-facts">
                <DayWeather weather={weather[d]} day={d} isToday={d === today} past={d < today} />
                {first ? <span><Clock size={12} /> {last ? '' : 'from '}{fmtTime(first.a.start_time)}
                  {spanMark(first)}
                  {last ? ` – ${fmtTime(last.a.start_time)}` : null}
                  {last ? spanMark(last) : null}
                </span> : null}
                {/* An empty day said nothing at all, which reads the same as
                    "still loading". Say it is free. */}
                {all.length ? <span className="day-stops">{list.length < all.length ? `${list.length} of ` : ''}{all.length} stop{all.length === 1 ? '' : 's'}</span> : <span className="day-stops">Nothing planned yet</span>}
                {dayTotal > 0 ? <span className="mono">{money(dayTotal, trip.currency)}</span> : null}
              </span>
              {/* Only where the map has something of this day's to show: a stop
                  with a place (the map finds addresses itself), not a flight
                  with nothing but a gate. */}
              {activities.some((a) => a.day === d
                && ((a.lat != null && a.lng != null) || (a.location || '').trim())) ? (
                <Link className="btn ghost sm day-map" href={`/trips/${trip.id}/map?day=${d}&show=stops`}
                  data-tip={`See Day ${i + 1}'s stops on the map`}>
                  <MapIcon size={15} aria-hidden="true" /> <span className="day-map-label">Map</span>
                </Link>
              ) : null}
              </span>
            </div>

            <div className="acts">
              {tops.map((g, t) => {
                const before = tops[t - 1];
                // The way here starts where the group before was left: its last
                // stop. The time between is the group's own when that stop has none.
                const lastIn = before && before.kids[before.kids.length - 1];
                // The day's first stop is reached from where you slept.
                const prev = before ? lastIn || before.a : starts[d];
                const gapFrom = lastIn && (lastIn.end_time || lastIn.start_time) ? lastIn : before && before.a;
                const open = g.kids.length > 0 && isOpen(g.a.id);
                return (
                  <div key={g.a._entryId || g.a.id}>
                    {renderRow(g.a, prev, { kids: g.kids, open, gapFrom })}
                    {open ? (
                      <div className="act-group" id={`grp-${g.a.id}`}>
                        {/* The rail itself folds the group, so a long one can be
                            closed from wherever you are in it. The buttons at
                            either end are the keyboard's way to do the same. */}
                        <button type="button" className="act-group-rail" tabIndex={-1}
                          aria-label={`Hide the stops in ${g.a.title}`}
                          data-tip={`Hide the stops in ${g.a.title}`}
                          onClick={() => toggleGroup(g.a.id)} />
                        {g.kids.map((c, j) => renderRow(c, g.kids[j - 1], { inside: g.a }))}
                        <div className="act-group-add">
                          <button className="btn ghost sm" type="button" onClick={() => onAdd(d, '', { parent_id: g.a.id, category: g.a.category })}>
                            <Plus size={14} aria-hidden="true" /> Add a stop in {g.a.title}
                          </button>
                          <button className="btn ghost sm" type="button" aria-controls={`grp-${g.a.id}`}
                            onClick={() => {
                              toggleGroup(g.a.id);
                              // Folding from the bottom of a long group would leave
                              // you below where it was; bring its row back to view.
                              const row = document.getElementById(`act-${g.a._entryId || g.a.id}`);
                              if (row && row.getBoundingClientRect().top < 160) row.scrollIntoView({ block: 'center' });
                            }}>
                            <ChevronUp size={14} aria-hidden="true" /> Hide stops
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* A filtered list is for looking: something added here of
                another kind would vanish the moment it was saved. */}
            {filtering ? null : <QuickAdd
              day={d}
              label={`Day ${i + 1}, ${fmtDay(d)}`}
              trip={trip}
              existing={all}
              onCreate={(drafts) => onAddMany(drafts)}
              onManual={onAdd}
              onSuggest={(seed) => {
                setSuggestSeed(seed || '');
                setSuggestFor(suggestFor === d ? null : d);
              }}
              suggestOpen={suggestFor === d}
            />}

            {suggestFor === d && !filtering ? (
              <AiSuggest trip={trip} day={d} dayLabel={`Day ${i + 1}, ${fmtDay(d)}`}
                seed={suggestSeed}
                commitments={commitments[d] || []}
                existing={all} onAdd={onAddMany} onClose={() => setSuggestFor(null)} />
            ) : null}
          </section>
        );
      })}

      {unscheduled.length ? (
        <section className="day">
          <div className="day-head"><span className="day-date">Unscheduled lodging</span></div>
          {unscheduled.map((a) => <button type="button" className="act unscheduled-stay"
            key={a.id} id={`act-${a.id}`} onClick={() => onEdit(a)}>
            <BedDouble size={20} /><span className="act-body"><span className="act-title">{a.title}</span>
              <span className="small muted">Add check-in or checkout dates</span></span>
          </button>)}
        </section>
      ) : null}

      {stray.length ? (
        <section className="day">
          <div className="day-head"><span className="day-date">Outside the trip dates</span></div>
          <p className="small muted" style={{ marginTop: 0 }}>
            These fell outside the range when the dates changed. Move them back in, or widen the
            trip dates.
          </p>
          <div className="acts">
            {stray.map((a) => (
              <div className={`act${flash === String(a.id) ? ' is-found' : ''}${glow.has(String(a.id)) ? ' is-new' : ''}`} key={a._entryId || a.id}
                id={`act-${a._entryId || a.id}`}
                role="button" tabIndex={0} onClick={() => onEdit(a._source || a)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                    e.preventDefault(); onEdit(a._source || a);
                  }
                }}>
                <div className="act-when"><span className="act-t mono">{fmtDayTiny(a.day)}</span></div>
                <div className="act-body">
                  <div className="act-title">{a.title}</div>
                  <div className="act-meta">{a._phase === 'check_in' ? 'Check-in · ' : a._phase === 'check_out' ? 'Checkout · ' : ''}{fmtDay(a.day)}</div>
                </div>
                <div className="act-menu-wrap" onClick={(e) => e.stopPropagation()}>
                  <button className="btn sm" type="button" onClick={() => a._source ? onEdit(a._source) : onMove(a, days[0])}>
                    {a._source ? 'Edit booking dates' : 'Move to Day 1'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* One menu for the list, not one per row: it is only ever open for a
          single activity, and rendering it inline meant twenty-odd day selects
          built and thrown away on every pass — and no way to animate it out,
          since the row dropped it the instant it closed. */}
      <Popover anchorEl={menuEl} open={!!menuFor} width={214}
        onClose={() => setMenuFor(null)}>
        {menuAct ? (
          <div className="act-menu">
            {hasStayDates(menuAct) ? <button type="button"
              onClick={() => { onEdit(menuAct); setMenuFor(null); }}>Edit booking dates</button> : <div className="act-menu-row">
              <span>Move to</span>
              <Select
                value={menuAct.day}
                label={`Move ${menuAct.title} to another day`}
                options={days.map((dd, di) => ({
                  value: dd, label: `Day ${di + 1}`, hint: fmtDayTiny(dd),
                }))}
                onChange={(dd) => { onMove(menuAct, dd); setMenuFor(null); }}
              />
            </div>}
            {homes.length ? (
              <div className="act-menu-row">
                <span>Inside</span>
                <Select
                  value={menuHome ? String(menuHome.a.id) : ''}
                  label={`Put ${menuAct.title} inside another stop`}
                  options={[
                    { value: '', label: 'On its own' },
                    ...homes.map((h) => ({ value: String(h.id), label: h.title, hint: h.start_time ? fmtTime(h.start_time) : '' })),
                  ]}
                  onChange={(v) => { onGroup(menuAct.id, v || null); setMenuFor(null); }}
                />
              </div>
            ) : null}
            {menuKids.length && onGroup ? (
              <button type="button"
                onClick={() => { menuKids.forEach((k) => onGroup(k.id, null)); setMenuFor(null); }}>
                <Ungroup size={15} /> Ungroup {menuKids.length} stop{menuKids.length === 1 ? '' : 's'}
              </button>
            ) : null}
            <button type="button"
              onClick={() => { onDuplicate(menuAct); setMenuFor(null); }}>
              <Copy size={15} /> Duplicate
            </button>
            <button type="button" className="danger"
              onClick={() => { setDeleteAct(menuAct); setMenuFor(null); }}>
              <Trash2 size={15} /> Delete
            </button>
          </div>
        ) : null}
      </Popover>

      {deleteShown.value ? (
        <ConfirmModal title="Delete activity?" confirmLabel="Delete activity" leaving={deleteShown.leaving}
          onClose={() => setDeleteAct(null)}
          onConfirm={() => { onDelete(deleteShown.value); setDeleteAct(null); }}>
          <p>Delete "{deleteShown.value.title}" from this trip? You can undo it from the message afterwards.</p>
        </ConfirmModal>
      ) : null}
    </div>
  );
}

/*
 * Put a row on screen and say when it has arrived.
 *
 * scrollIntoView with block:"center" cannot see the sticky title bar and day
 * strip, so a row near the top of the document lands underneath them; this
 * centres within the space that is actually visible instead. And the caller
 * has to know when the scrolling has stopped, because opening the editor locks
 * the page — do it too early and the scroll is frozen halfway there.
 */
function scrollToRow(el, head) {
  const box = el.getBoundingClientRect();
  const room = window.innerHeight - head;
  return scrollAndSettle(window.scrollY + box.top - head - Math.max(12, (room - box.height) / 2));
}

/*
 * The first row not yet scrolled under the sticky bars, and how far down the
 * screen it sits, or just the top of the page. A day stands in where it has
 * no rows.
 */
function topRow(root, head) {
  const y = Math.round(window.scrollY);
  if (y < 4) return { id: null, off: 0, y: 0 };
  for (const sel of ['[id^="act-"]', '.day[id^="day-"]']) {
    for (const el of root.querySelectorAll(sel)) {
      const box = el.getBoundingClientRect();
      if (box.height && box.bottom > head) return { id: el.id, off: Math.round(box.top), y };
    }
  }
  return { id: null, off: 0, y };
}

function readScroll(key) {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const v = JSON.parse(sessionStorage.getItem(key) || 'null');
    return v && Number.isFinite(v.y) && Number.isFinite(v.off) && Number.isFinite(v.at) ? v : null;
  } catch {
    return null;
  }
}

function writeScroll(key, mark) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...mark, at: Date.now() }));
  } catch {
    // Private mode or a full store: it opens at the top, as before.
  }
}

/** A day's section put just under the sticky bars, resolving when it has arrived. */
function scrollToTopOf(el, head) {
  return scrollAndSettle(window.scrollY + el.getBoundingClientRect().top - head - 8);
}

function scrollAndSettle(want) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: Math.max(0, want), behavior: still ? 'auto' : 'smooth' });

  return new Promise((done) => {
    let last = null;
    let steady = 0;
    let frames = 0;
    const watch = () => {
      const y = Math.round(window.scrollY);
      if (y === last) steady += 1; else { steady = 0; last = y; }
      frames += 1;
      // Three still frames is the end of it; the frame cap is the escape hatch
      // for a scroll that never settles, so nothing can hang here.
      if (steady >= 3 || frames > 90) { done(); return; }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
}
