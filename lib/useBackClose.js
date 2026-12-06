'use client';
import { useEffect, useRef, useState } from 'react';

/*
 * Back closes what is open over the page.
 *
 * On a phone the back gesture is how anything is put away, and it used to
 * leave the page instead. Opening one of these adds an entry to the tab's
 * history: at the same address, or with a parameter that names what is open
 * (the stop being edited, ?stop=<id>). Back takes the entry away, and the
 * overlay hears it as its own Escape: out of a zoom first, a question about
 * unsaved changes before closing, and so on. When it stays open, its entry
 * is put back. Closed any other way, the entry is taken back out, so Back
 * afterwards goes where it went before. One opened over another closes first.
 *
 * The entries go through Next's own history.pushState, which keeps its router
 * (usePathname, useSearchParams) in step without a navigation.
 */

const DEPTH = 'wanderDepth';
const LAYER = 'wanderLayer';
const depthOf = (state) => Number(state && state[DEPTH]) || 0;
const newId = () => Math.random().toString(36).slice(2, 10);

const here = () => new URL(window.location.href);
const readParam = (name) => here().searchParams.get(name);
function addressWith(name, value) {
  const url = here();
  if (value == null) url.searchParams.delete(name); else url.searchParams.set(name, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

/* ------------------------------------------------- our own Backs, in order -- */
// An entry pushed while one of our Backs is still on its way would be the one
// it takes away, so pushes (and navigations) wait for them.
let backs = 0;
let waiting = [];
let timer = null;
let listening = false;

function flush() {
  const run = waiting;
  waiting = [];
  run.forEach((fn) => fn());
}

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('popstate', () => {
    if (backs <= 0) return;
    backs -= 1;
    if (!backs) { clearTimeout(timer); flush(); }
  });
}

function goBack() {
  listen();
  backs += 1;
  window.history.back();
  // A Back that is never heard (the page was left) holds nothing up for long.
  clearTimeout(timer);
  timer = setTimeout(() => { backs = 0; flush(); }, 1000);
}

function settled(fn) {
  if (backs > 0) waiting.push(fn); else fn();
}

// Overlays unmounted a moment ago whose entries are still to be taken out.
const parked = new Set();

function release(layer) {
  parked.delete(layer);
  const state = window.history.state;
  if (layer.id && state && state[LAYER] === layer.id) { goBack(); return; }
  // Opened at its address from outside the app: nothing of ours to go back
  // to, so the address becomes the page's own again.
  if (layer.name && readParam(layer.name) === layer.value) {
    window.history.replaceState(null, '', addressWith(layer.name, null));
  }
}

/**
 * The state to give a replaceState that only changes the address (the map's
 * day, a chat's): history.replaceState(keptState(), '', url). With null, an
 * overlay open over the page loses its entry's marks, and once closed it
 * leaves behind a Back that goes nowhere.
 */
export function keptState() {
  const state = typeof window === 'undefined' ? null : window.history.state;
  if (!state || state[DEPTH] == null) return null;
  return { [DEPTH]: state[DEPTH], [LAYER]: state[LAYER] };
}

/**
 * Run `fn` once the history is where closing overlays left it: for a
 * navigation made as one closes, which their Back would otherwise undo.
 */
export function afterOverlays(fn) {
  setTimeout(() => settled(fn), 0);
}

/**
 * `open`: whether the overlay is showing. `onBack`: what Back does, the same
 * as Escape. `param`: [name, value] to put in the address while it is open.
 */
export default function useBackClose(open, onBack, param = null) {
  const handler = useRef(onBack);
  handler.current = onBack;
  const layer = useRef(null);
  const resting = useRef(null); // unmounted, or React trying it out in development
  const [again, setAgain] = useState(0);
  const name = param ? param[0] : '';
  const value = param && param[1] != null ? String(param[1]) : '';

  useEffect(() => {
    if (open && !layer.current) {
      // React's development check mounts everything twice: the first entry stands.
      if (resting.current) {
        layer.current = resting.current;
        parked.delete(resting.current);
        resting.current = null;
        return;
      }
      const mine = { id: newId(), depth: 0, name, value, placed: false };
      layer.current = mine;
      // Whatever closed as this opened takes its entry out first.
      [...parked].forEach(release);
      settled(() => {
        if (layer.current !== mine) return; // closed before it was placed
        const state = window.history.state;
        mine.placed = true;
        if (name && readParam(name) === value) {
          // Opened at its own address (a reload, Forward, a link): that entry
          // is its own, or, from a link, nobody's to go back from.
          mine.depth = depthOf(state);
          mine.id = (state && state[LAYER]) || '';
          return;
        }
        mine.depth = depthOf(state) + 1;
        window.history.pushState({ [DEPTH]: mine.depth, [LAYER]: mine.id }, '',
          name ? addressWith(name, value) : `${window.location.pathname}${window.location.search}${window.location.hash}`);
      });
    } else if (open && layer.current && layer.current.placed && name && layer.current.value !== value) {
      // Something else opened in its place: the address names that instead.
      const mine = layer.current;
      mine.value = value;
      window.history.replaceState({ [DEPTH]: mine.depth, [LAYER]: mine.id }, '', addressWith(name, value));
    } else if (!open && layer.current) {
      const mine = layer.current;
      layer.current = null;
      if (mine.placed) release(mine);
    }
  }, [open, again, name, value]);

  // Unmounted while open: closed by whatever showed it.
  useEffect(() => () => {
    const mine = layer.current;
    if (!mine) return;
    layer.current = null;
    if (!mine.placed) return;
    resting.current = mine;
    parked.add(mine);
    queueMicrotask(() => {
      if (resting.current !== mine) return;
      resting.current = null;
      if (parked.has(mine)) release(mine);
    });
  }, []);

  // Back past its entry.
  useEffect(() => {
    listen();
    const onPop = () => {
      const mine = layer.current;
      if (!mine || !mine.placed) return;
      const gone = depthOf(window.history.state) < mine.depth
        || (mine.name && readParam(mine.name) !== mine.value);
      if (!gone) return;
      layer.current = null;
      handler.current();
      // Still open (a zoom undone, a question asked first): its entry goes back.
      setAgain((n) => n + 1);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
}
