'use client';

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { useApp } from '@/components/AppProvider';
import { dayRange, sortActs, parseQuickAdd, nextSortOrder, humanError } from '@/lib/util';
import { isSessionTokenError, readWithSessionRecovery } from '@/lib/sessionRecovery';
import { createSerialQueue } from '@/lib/asyncWork';
import { createRowWrites } from '@/lib/rowWrites';
import { mergeAgentHistory } from '@/lib/agentHistory';
import { removeDownload } from '@/public/offline-store';
import { moveStay } from '@/lib/lodging';
import { activityRow } from '@/lib/entryShape';
import { activityCopy } from '@/lib/tripCopy';
import { arrivalQueries, arrivalPins } from '@/lib/geo';
import { authHeader } from '@/lib/supabase';
import { attachFile, dropFiles } from '@/lib/activityFiles';
import { dropReceipts, storeReceipt } from '@/lib/expenses';
import { keepLive } from '@/lib/liveChannel';

const Ctx = createContext(null);

/** A table the database does not have yet: Postgres' own code, or PostgREST's. */
const missingTable = (e) => /42P01|PGRST205/.test(`${e && e.code} ${e && e.message}`);

export function useTrip() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useTrip must be used inside <TripProvider>');
  return ctx;
}

/**
 * Everything scoped to one trip: its row, activities, packing, members,
 * presence and the mutations over them. Writes apply optimistically and roll
 * back on error; realtime echoes are coalesced into a single refetch.
 */
export default function TripProvider({ tripId, children }) {
  const { supabase, user, sessionRevision, displayName, pushToast, fail } = useApp();
  // Who, by id: the realtime channel and the history writes need nothing else
  // about them, and should not start again when anything else does.
  const userId = user ? user.id : null;

  const [trip, setTrip] = useState(null);
  const [activities, setActivities] = useState([]);
  const [packing, setPacking] = useState([]);
  // Ticks and edits on the packing list, in order per item, and kept on screen
  // through realtime reloads until the database has them (lib/rowWrites.js).
  const packWrites = useRef(null);
  if (!packWrites.current) packWrites.current = createRowWrites();
  const packingNow = useRef(packing);
  packingNow.current = packing;
  const [members, setMembers] = useState([]);
  const [agentHistory, setAgentHistory] = useState([]);
  const historyQueue = useRef(null);
  if (!historyQueue.current) historyQueue.current = createSerialQueue();
  const pendingHistory = useRef(new Map());
  const historyScope = useRef(null);
  historyScope.current = `${tripId}:${user?.id || ''}`;
  const [online, setOnline] = useState([]);
  // The map's bookmarks and their categories (see "bookmarks" below).
  const [bookmarks, setBookmarks] = useState([]);
  const [bookmarkCategories, setBookmarkCategories] = useState([]);
  const [bookmarksOn, setBookmarksOn] = useState(false);
  const [loadedId, setLoadedId] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState('');
  const failedLoad = useRef(false);
  /*
   * "Take me to this activity", held here rather than in the address.
   *
   * It used to travel as ?focus=, which read well but could not be taken back
   * out: removing it is a navigation, a navigation remounts the page, and the
   * remount closed the editor the request had just opened. Asking for the same
   * activity twice was also silent, because the address did not change the
   * second time. A timestamp makes every request distinct, and clearing it
   * costs nothing.
   */
  const [focusReq, setFocusReq] = useState(null);
  /*
   * "Start a new one of these", asked for from somewhere that cannot open it.
   * The command bar lives in the chrome; the editors it wants to open belong
   * to the page underneath. Same shape as focusReq, and for the same reason:
   * a timestamp makes every request distinct, so asking twice works twice.
   */
  const [intent, setIntent] = useState(null); // { kind, seed, at }

  const ready = loadedId === tripId;
  const days = useMemo(() => (trip ? dayRange(trip.start_date, trip.end_date) : []), [trip]);
  const isOwner = !!(trip && user && trip.owner_id === user.id);

  // Guards against an older trip's rows landing after a switch.
  const token = useRef(0);

  const load = useCallback(async (id) => {
    if (!supabase || !id) return;
    const mine = token.current + 1;
    token.current = mine;
    failedLoad.current = false;
    setLoadError('');
    const packSince = packWrites.current.readStarted();
    try {
      const [t, a, p, m, h] = await readWithSessionRecovery(supabase, () => Promise.all([
        supabase.from('trips').select('*').eq('id', id).maybeSingle(),
        supabase.from('activities').select('*').eq('trip_id', id),
        supabase.from('packing_items').select('*').eq('trip_id', id).order('created_at'),
        supabase.from('trip_members').select('*').eq('trip_id', id),
        supabase.from('trip_agent_messages').select('*').eq('trip_id', id)
          .order('created_at', { ascending: false }).limit(60),
      ]));
      if (mine !== token.current) return; // superseded
      // Older deployments can lack the optional agent-history table. Preserve
      // that fallback, but never silently swallow a rejected session token.
      const error = [t, a, p, m].find((result) => result.error)?.error
        || (isSessionTokenError(h.error) ? h.error : null);
      if (error) throw error;
      if (!t.data) { removeDownload(id).catch(() => {}); setNotFound(true); setLoadedId(id); return; }
      setNotFound(false);
      setTrip(t.data);
      if (!a.error) setActivities((a.data || []).slice().sort(sortActs));
      if (!p.error) setPacking(packWrites.current.overlay(p.data || [], packSince));
      if (!m.error) setMembers(m.data || []);
      if (!h.error) setAgentHistory((prev) => mergeAgentHistory(h.data || [], [
        ...prev.filter((row) => row.trip_id === id),
        ...[...pendingHistory.current.values()].filter((row) => row.trip_id === id && row.user_id === user?.id),
      ]));
      setLoadedId(id);
    } catch (error) {
      if (mine !== token.current) return;
      failedLoad.current = true;
      setLoadError(humanError(error));
    }
  }, [supabase, user?.id]);

  useEffect(() => {
    load(tripId);
    return () => { token.current += 1; };
  }, [tripId, load]);

  useEffect(() => {
    if (failedLoad.current) load(tripId);
  }, [sessionRevision, tripId, load]);

  /* --------------------------------------------------------- realtime --- */
  const loadRef = useRef(load);
  loadRef.current = load;

  // The name others see, read when the channel joins and sent again when it changes.
  const nameRef = useRef(displayName);
  nameRef.current = displayName;
  const tripLive = useRef(null);

  useEffect(() => {
    if (!supabase || !tripId || !userId) return undefined;
    const filter = `trip_id=eq.${tripId}`;

    let timer = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { loadRef.current(tripId); }, 250);
    };

    // keepLive opens it again when it closes, and says when to read again.
    const live = keepLive(supabase, `trip-${tripId}`, {
      config: { presence: { key: userId } },
      bind: (ch) => ch
        .on('postgres_changes', { event: '*', schema: 'public', table: 'activities', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'packing_items', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_members', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_agent_messages', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trips', filter: `id=eq.${tripId}` }, refresh)
        .on('presence', { event: 'sync' }, () => {
          const state = ch.presenceState();
          const list = [];
          Object.keys(state).forEach((k) => {
            const entry = state[k][0];
            if (entry) list.push({ id: k, name: entry.name || 'Guest' });
          });
          setOnline(list);
        }),
      onJoin: (ch) => { ch.track({ name: nameRef.current || 'Guest' }); },
      onResync: refresh,
    });
    tripLive.current = live;

    return () => {
      if (timer) clearTimeout(timer);
      live.stop();
      if (tripLive.current === live) tripLive.current = null;
      setOnline([]);
    };
  }, [supabase, tripId, userId]);

  // A new name in Settings: tell the others without leaving and joining again.
  useEffect(() => {
    const ch = tripLive.current && tripLive.current.channel();
    if (ch && ch.state === 'joined') ch.track({ name: displayName || 'Guest' });
  }, [displayName]);

  /* --------------------------------------------------------- bookmarks --- */
  /*
   * Places someone on the trip wants to keep on the map without giving them a
   * day yet, each in one of the trip's own categories or in none. They belong
   * to the trip, as activities do: everyone on it sees them and can change them.
   *
   * Optional, as the agent history is: a database that has not had
   * migrations/20261204090000_trip_bookmarks.sql run answers that the tables
   * are not there, and the map then offers no bookmarks rather than failing
   * the whole trip. Loaded and kept live on their own, for the same reason: a
   * realtime binding to a table that does not exist fails the channel it is
   * on, and the trip's own channel carries presence and every other change.
   */
  const bookmarkToken = useRef(0);
  const loadBookmarks = useCallback(async (id) => {
    if (!supabase || !id) return;
    const mine = bookmarkToken.current + 1;
    bookmarkToken.current = mine;
    let c; let b;
    try {
      [c, b] = await readWithSessionRecovery(supabase, () => Promise.all([
        supabase.from('trip_bookmark_categories').select('*').eq('trip_id', id)
          .order('sort_order').order('created_at'),
        supabase.from('trip_bookmarks').select('*').eq('trip_id', id).order('created_at'),
      ]));
    } catch {
      return; // asked again when the session comes back (sessionRevision, below)
    }
    if (mine !== bookmarkToken.current) return;
    const error = c.error || b.error;
    if (error) {
      if (missingTable(error)) { setBookmarksOn(false); setBookmarks([]); setBookmarkCategories([]); }
      // Anything else (offline, a session being restored) keeps what is shown.
      return;
    }
    setBookmarkCategories(c.data || []);
    setBookmarks(b.data || []);
    setBookmarksOn(true);
  }, [supabase]);

  useEffect(() => {
    setBookmarks([]); setBookmarkCategories([]); setBookmarksOn(false);
    if (userId) loadBookmarks(tripId);
    return () => { bookmarkToken.current += 1; };
  }, [tripId, userId, loadBookmarks]);

  // A session restored after the tab slept: read them again, without clearing what is shown.
  const seenRevision = useRef(sessionRevision);
  useEffect(() => {
    if (seenRevision.current === sessionRevision) return;
    seenRevision.current = sessionRevision;
    if (userId) loadBookmarks(tripId);
  }, [sessionRevision, tripId, userId, loadBookmarks]);

  const bookmarkLoad = useRef(loadBookmarks);
  bookmarkLoad.current = loadBookmarks;
  useEffect(() => {
    if (!supabase || !tripId || !userId || !bookmarksOn) return undefined;
    const filter = `trip_id=eq.${tripId}`;
    let timer = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { bookmarkLoad.current(tripId); }, 250);
    };
    const live = keepLive(supabase, `trip-bookmarks-${tripId}`, {
      bind: (ch) => ch
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_bookmarks', filter }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_bookmark_categories', filter }, refresh),
      onResync: refresh,
    });
    return () => { if (timer) clearTimeout(timer); live.stop(); };
  }, [supabase, tripId, userId, bookmarksOn]);

  /**
   * Bookmark a place, or move one already bookmarked to another category.
   * `place` is { name, address, lat, lng, place_id, photo_ref }; a place with a
   * place_id is found by it, so the same place is never bookmarked twice.
   * `categoryId` null is no category. Resolves to the bookmark, or null.
   */
  const saveBookmark = useCallback(async (place, categoryId = null) => {
    if (!supabase || !tripId || !place) return null;
    const known = place.bookmarkId
      ? bookmarks.find((b) => b.id === place.bookmarkId)
      : place.place_id ? bookmarks.find((b) => b.place_id === place.place_id) : null;
    if (known) {
      if ((known.category_id || null) === (categoryId || null)) return known;
      const patch = { category_id: categoryId || null, updated_at: new Date().toISOString() };
      setBookmarks((prev) => prev.map((b) => (b.id === known.id ? { ...b, ...patch } : b)));
      const { error } = await supabase.from('trip_bookmarks').update(patch).eq('id', known.id);
      if (error) {
        fail(error);
        setBookmarks((prev) => prev.map((b) => (b.id === known.id ? known : b)));
        return null;
      }
      return { ...known, ...patch };
    }
    const lat = Number(place.lat);
    const lng = Number(place.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const row = {
      id: crypto.randomUUID(),
      trip_id: tripId,
      category_id: categoryId || null,
      name: String(place.name || place.address || 'Dropped point').slice(0, 200),
      address: String(place.address || ''),
      lat, lng,
      place_id: place.place_id || null,
      photo_ref: place.photo_ref || null,
    };
    const now = new Date().toISOString();
    setBookmarks((prev) => [...prev, { ...row, note: '', created_by: userId, created_at: now, updated_at: now }]);
    const { data, error } = await supabase.from('trip_bookmarks').insert(row).select().single();
    if (error) {
      setBookmarks((prev) => prev.filter((b) => b.id !== row.id));
      // Someone else on the trip bookmarked it a moment before: theirs is the one.
      if (error.code === '23505') {
        pushToast(`Someone on this trip has just bookmarked “${row.name}”.`);
        loadBookmarks(tripId);
      } else fail(error);
      return null;
    }
    setBookmarks((prev) => prev.map((b) => (b.id === row.id ? data : b)));
    return data;
  }, [supabase, tripId, userId, bookmarks, fail, pushToast, loadBookmarks]);

  const removeBookmark = useCallback(async (id) => {
    if (!supabase) return;
    const snapshot = bookmarks.find((b) => b.id === id);
    if (!snapshot) return;
    setBookmarks((prev) => prev.filter((b) => b.id !== id));
    const { error } = await supabase.from('trip_bookmarks').delete().eq('id', id);
    if (error) { fail(error); loadBookmarks(tripId); return; }
    pushToast(`Removed the bookmark for “${snapshot.name}”.`, {
      action: {
        label: 'Undo',
        run: async () => {
          const { created_at: _c, updated_at: _u, created_by: _b, ...row } = snapshot;
          const { data, error: e2 } = await supabase.from('trip_bookmarks').insert(row).select().single();
          if (e2) { fail(e2); return; }
          if (data) setBookmarks((prev) => (prev.some((b) => b.id === data.id) ? prev : [...prev, data]));
        },
      },
    });
  }, [supabase, tripId, bookmarks, fail, loadBookmarks, pushToast]);

  /** A new category, written before it is resolved so a bookmark can go straight into it. */
  const addBookmarkCategory = useCallback(async ({ name, emoji = '' }) => {
    if (!supabase || !tripId) return null;
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean) return null;
    const row = {
      id: crypto.randomUUID(),
      trip_id: tripId,
      name: clean,
      emoji: String(emoji || ''),
      sort_order: bookmarkCategories.reduce((n, c) => Math.max(n, c.sort_order || 0), 0) + 1,
    };
    setBookmarkCategories((prev) => [...prev, { ...row, created_at: new Date().toISOString() }]);
    const { data, error } = await supabase.from('trip_bookmark_categories').insert(row).select().single();
    if (error) {
      fail(error);
      setBookmarkCategories((prev) => prev.filter((c) => c.id !== row.id));
      return null;
    }
    setBookmarkCategories((prev) => prev.map((c) => (c.id === row.id ? data : c)));
    return data;
  }, [supabase, tripId, bookmarkCategories, fail]);

  const updateBookmarkCategory = useCallback(async (id, patch) => {
    if (!supabase) return false;
    const before = bookmarkCategories.find((c) => c.id === id);
    if (!before) return false;
    setBookmarkCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const { error } = await supabase.from('trip_bookmark_categories').update(patch).eq('id', id);
    if (error) {
      fail(error);
      setBookmarkCategories((prev) => prev.map((c) => (c.id === id ? before : c)));
      return false;
    }
    return true;
  }, [supabase, bookmarkCategories, fail]);

  /*
   * Deleting a category keeps its bookmarks, without one (the database does
   * that itself: on delete set null). Undo puts the category back and moves
   * those same bookmarks into it again.
   */
  const removeBookmarkCategory = useCallback(async (id) => {
    if (!supabase) return;
    const snapshot = bookmarkCategories.find((c) => c.id === id);
    if (!snapshot) return;
    const members = bookmarks.filter((b) => b.category_id === id).map((b) => b.id);
    setBookmarkCategories((prev) => prev.filter((c) => c.id !== id));
    setBookmarks((prev) => prev.map((b) => (b.category_id === id ? { ...b, category_id: null } : b)));
    const { error } = await supabase.from('trip_bookmark_categories').delete().eq('id', id);
    if (error) { fail(error); loadBookmarks(tripId); return; }
    const label = [snapshot.emoji, snapshot.name].filter(Boolean).join(' ');
    pushToast(`Deleted “${label}”.${members.length ? ` Its ${members.length === 1 ? 'bookmark stays' : `${members.length} bookmarks stay`}, without a category.` : ''}`, {
      action: {
        label: 'Undo',
        run: async () => {
          const { created_at: _c, ...row } = snapshot;
          const { error: e2 } = await supabase.from('trip_bookmark_categories').insert(row);
          if (e2) { fail(e2); return; }
          if (members.length) {
            const { error: e3 } = await supabase.from('trip_bookmarks').update({ category_id: id }).in('id', members);
            if (e3) fail(e3);
          }
          loadBookmarks(tripId);
        },
      },
    });
  }, [supabase, tripId, bookmarks, bookmarkCategories, fail, loadBookmarks, pushToast]);

  /* ------------------------------------------------------------- files --- */
  /*
   * Files attached to activities: tickets, confirmations (lib/activityFiles.js).
   * Optional, as the bookmarks are and for the same reasons: a database that
   * has not had migrations/20261205100000_activity_files.sql run offers no
   * files, and they are kept live on a channel of their own.
   *
   * A file being uploaded is in the list already, with `uploading` set, so the
   * editor and the itinerary show it at once; a reload keeps it there.
   */
  const [files, setFiles] = useState([]);
  const [filesOn, setFilesOn] = useState(false);
  const uploading = useRef([]);
  const fileToken = useRef(0);
  const loadFiles = useCallback(async (id) => {
    if (!supabase || !id) return;
    const mine = fileToken.current + 1;
    fileToken.current = mine;
    let r;
    try {
      r = await readWithSessionRecovery(supabase, () => supabase.from('activity_files')
        .select('*').eq('trip_id', id).order('created_at'));
    } catch {
      return;
    }
    if (mine !== fileToken.current) return;
    if (r.error) {
      if (missingTable(r.error)) { setFilesOn(false); setFiles([]); }
      return;
    }
    setFiles([...(r.data || []), ...uploading.current.filter((u) => u.trip_id === id)]);
    setFilesOn(true);
  }, [supabase]);

  useEffect(() => {
    setFiles([]); setFilesOn(false);
    if (userId) loadFiles(tripId);
    return () => { fileToken.current += 1; };
  }, [tripId, userId, loadFiles]);

  const seenFileRevision = useRef(sessionRevision);
  useEffect(() => {
    if (seenFileRevision.current === sessionRevision) return;
    seenFileRevision.current = sessionRevision;
    if (userId) loadFiles(tripId);
  }, [sessionRevision, tripId, userId, loadFiles]);

  const fileLoad = useRef(loadFiles);
  fileLoad.current = loadFiles;
  useEffect(() => {
    if (!supabase || !tripId || !userId || !filesOn) return undefined;
    let timer = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { fileLoad.current(tripId); }, 250);
    };
    const live = keepLive(supabase, `trip-files-${tripId}`, {
      bind: (ch) => ch
        .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_files', filter: `trip_id=eq.${tripId}` }, refresh),
      onResync: refresh,
    });
    return () => { if (timer) clearTimeout(timer); live.stop(); };
  }, [supabase, tripId, userId, filesOn]);

  /** Attach picked files (already checked: checkFiles) to a saved activity. */
  const attachFiles = useCallback(async (activityId, picked) => {
    if (!supabase || !tripId || !activityId || !picked || !picked.length) return;
    const pending = Array.from(picked).map((file) => ({
      id: `up-${Math.random().toString(36).slice(2, 10)}`,
      trip_id: tripId, activity_id: activityId, name: file.name, size: file.size,
      mime: file.type || '', path: '', uploading: true,
    }));
    uploading.current = [...uploading.current, ...pending];
    setFiles((prev) => [...prev, ...pending]);
    await Promise.all(Array.from(picked).map(async (file, i) => {
      const temp = pending[i];
      let row = null;
      try {
        row = await attachFile(supabase, tripId, activityId, file);
      } catch (e) {
        pushToast(e.message, { kind: 'error' });
      }
      uploading.current = uploading.current.filter((u) => u !== temp);
      setFiles((prev) => {
        const rest = prev.filter((f) => f.id !== temp.id && (!row || f.id !== row.id));
        return row ? [...rest, row] : rest;
      });
    }));
  }, [supabase, tripId, pushToast]);

  /*
   * The row goes at once; the file itself a little later, so Undo can put the
   * row back over the same file.
   */
  const removeFile = useCallback(async (file) => {
    if (!supabase || !file || file.uploading) return;
    setFiles((prev) => prev.filter((f) => f.id !== file.id));
    const { error } = await supabase.from('activity_files').delete().eq('id', file.id);
    if (error) { fail(error); loadFiles(tripId); return; }
    const later = setTimeout(() => { dropFiles(supabase, [file.path]); }, 12000);
    pushToast(`Removed “${file.name}”.`, {
      action: {
        label: 'Undo',
        run: async () => {
          clearTimeout(later);
          const { id, trip_id, activity_id, name, path, mime, size } = file;
          const { data, error: e2 } = await supabase.from('activity_files')
            .insert({ id, trip_id, activity_id, name, path, mime, size }).select().single();
          if (e2) { fail(e2); return; }
          if (data) setFiles((prev) => [...prev.filter((f) => f.id !== data.id), data]);
        },
      },
    });
  }, [supabase, tripId, fail, loadFiles, pushToast]);

  /* ---------------------------------------------------------- spending --- */
  /*
   * What the trip actually spent (lib/expenses.js). Optional, as the files
   * are: a database without migrations/20261206120000_trip_expenses.sql has
   * no spending, and the Budget page and the Assistant say nothing of it.
   */
  const [expenses, setExpenses] = useState([]);
  const [expensesOn, setExpensesOn] = useState(false);
  const expenseToken = useRef(0);
  const loadExpenses = useCallback(async (id) => {
    if (!supabase || !id) return;
    const mine = expenseToken.current + 1;
    expenseToken.current = mine;
    let r;
    try {
      r = await readWithSessionRecovery(supabase, () => supabase.from('trip_expenses')
        .select('*').eq('trip_id', id).order('created_at'));
    } catch {
      return;
    }
    if (mine !== expenseToken.current) return;
    if (r.error) {
      if (missingTable(r.error)) { setExpensesOn(false); setExpenses([]); }
      return;
    }
    setExpenses(r.data || []);
    setExpensesOn(true);
  }, [supabase]);

  useEffect(() => {
    setExpenses([]); setExpensesOn(false);
    if (userId) loadExpenses(tripId);
    return () => { expenseToken.current += 1; };
  }, [tripId, userId, loadExpenses]);

  const seenExpenseRevision = useRef(sessionRevision);
  useEffect(() => {
    if (seenExpenseRevision.current === sessionRevision) return;
    seenExpenseRevision.current = sessionRevision;
    if (userId) loadExpenses(tripId);
  }, [sessionRevision, tripId, userId, loadExpenses]);

  const expenseLoad = useRef(loadExpenses);
  expenseLoad.current = loadExpenses;
  useEffect(() => {
    if (!supabase || !tripId || !userId || !expensesOn) return undefined;
    let timer = null;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { expenseLoad.current(tripId); }, 250);
    };
    const live = keepLive(supabase, `trip-expenses-${tripId}`, {
      bind: (ch) => ch
        .on('postgres_changes', { event: '*', schema: 'public', table: 'trip_expenses', filter: `trip_id=eq.${tripId}` }, refresh),
      onResync: refresh,
    });
    return () => { if (timer) clearTimeout(timer); live.stop(); };
  }, [supabase, tripId, userId, expensesOn]);

  /**
   * Log spending or change it (`row.id` already in the list), with a new
   * receipt (`file`) or the old one taken off (`dropReceipt`). An add carries
   * its own id, so saving it twice — Apply pressed again after a failure —
   * finds it already there. Resolves to the saved row; throws with a message
   * a person can read.
   */
  const saveExpense = useCallback(async (row, { file = null, dropReceipt = false } = {}) => {
    if (!supabase || !tripId) throw new Error('Not signed in.');
    const was = expenses.find((e) => e.id === row.id) || null;
    const receipt = file ? await storeReceipt(supabase, tripId, file) : null;
    const clear = dropReceipt && !file ? {
      receipt_path: null, receipt_name: null, receipt_mime: null, receipt_size: null,
    } : {};
    const fields = { ...row, ...(receipt || {}), ...clear };
    delete fields.created_by; delete fields.created_at;
    let data;
    let error;
    if (was) {
      ({ data, error } = await supabase.from('trip_expenses')
        .update({ ...fields, updated_at: new Date().toISOString() }).eq('id', row.id).select().single());
    } else {
      ({ data, error } = await supabase.from('trip_expenses')
        .insert({ ...fields, trip_id: tripId }).select().single());
      if (error && error.code === '23505' && row.id) {
        // Saved already, by an earlier try.
        if (receipt) dropReceipts(supabase, [receipt.receipt_path]);
        ({ data, error } = await supabase.from('trip_expenses').select('*').eq('id', row.id).single());
      }
    }
    if (error || !data) {
      if (receipt) dropReceipts(supabase, [receipt.receipt_path]);
      throw new Error(`Couldn't save “${row.label || 'the spending'}”.`);
    }
    // The receipt it had before, once nothing points at it.
    if (was && was.receipt_path && was.receipt_path !== data.receipt_path) dropReceipts(supabase, [was.receipt_path]);
    setExpenses((prev) => [...prev.filter((e) => e.id !== data.id), data]);
    return data;
  }, [supabase, tripId, expenses]);

  /* The row goes at once; its receipt a little later, so Undo can put it back. */
  const removeExpense = useCallback(async (e) => {
    if (!supabase || !e) return false;
    setExpenses((prev) => prev.filter((x) => x.id !== e.id));
    const { error } = await supabase.from('trip_expenses').delete().eq('id', e.id);
    if (error) { fail(error); loadExpenses(tripId); return false; }
    const later = e.receipt_path ? setTimeout(() => { dropReceipts(supabase, [e.receipt_path]); }, 12000) : null;
    pushToast(`Removed “${e.label}”.`, {
      action: {
        label: 'Undo',
        run: async () => {
          if (later) clearTimeout(later);
          // Put back as whoever undoes it: a row is only ever added as yourself.
          const { created_by: _b, ...row } = e;
          const { data, error: e2 } = await supabase.from('trip_expenses').insert(row).select().single();
          if (e2) { fail(e2); return; }
          if (data) setExpenses((prev) => [...prev.filter((x) => x.id !== data.id), data]);
        },
      },
    });
    return true;
  }, [supabase, tripId, fail, loadExpenses, pushToast]);

  /* -------------------------------------------------------- activities --- */
  /*
   * Every row this page writes is shaped by the one function the planner's
   * save uses too (lib/entryShape.js), so an entry is the same row however
   * it was made: the form, quick add, the editor's Apply, the map.
   */
  function activityPayload(draft) {
    return { trip_id: tripId, ...activityRow(draft), updated_at: new Date().toISOString() };
  }

  const saveActivity = useCallback(async (draft) => {
    if (!supabase || !tripId) return;
    const payload = activityPayload(draft);
    if (draft.id) {
      setActivities((prev) => prev.map((a) => (a.id === draft.id ? { ...a, ...payload } : a)).sort(sortActs));
      const { error } = await supabase.from('activities').update(payload).eq('id', draft.id);
      if (error) { fail(error); load(tripId); }
    } else {
      payload.sort_order = nextSortOrder(activities, payload.day);
      // Added from inside a group. Only ever on insert: an edit leaves the
      // grouping to setActivityGroup, so a stale editor cannot undo it.
      if (draft.parent_id) payload.parent_id = draft.parent_id;
      const { data, error } = await supabase.from('activities').insert(payload).select().single();
      if (error) { fail(error); return null; }
      if (data) setActivities((prev) => [...prev, data].sort(sortActs));
      return data || null;
    }
    return { id: draft.id };
  }, [supabase, tripId, activities, fail, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const quickAddActivity = useCallback(async (day, text) => {
    if (!supabase || !tripId) return;
    const { title, start_time } = parseQuickAdd(text);
    const payload = {
      trip_id: tripId,
      ...activityRow({ day, title, start_time, category: 'sightseeing' }),
      sort_order: nextSortOrder(activities, day),
    };
    const { data, error } = await supabase.from('activities').insert(payload).select().single();
    if (error) { fail(error); return; }
    if (data) setActivities((prev) => [...prev, data].sort(sortActs));
  }, [supabase, tripId, activities, fail]);

  /*
   * A group moves as one: its inner stops go with it. A stop moved out on its
   * own leaves its group, since a group is one day's.
   */
  const moveActivity = useCallback(async (act, day) => {
    if (!supabase || !day || day === act.day) return;
    const at = new Date().toISOString();
    const kids = activities.filter((a) => a.parent_id && String(a.parent_id) === String(act.id) && a.day === act.day);
    const patches = new Map();
    let order = nextSortOrder(activities, day);
    patches.set(act.id, { day, ...moveStay(act, day), sort_order: order, updated_at: at, ...(act.parent_id ? { parent_id: null } : {}) });
    kids.forEach((k) => { order += 1; patches.set(k.id, { day, sort_order: order, updated_at: at }); });
    setActivities((prev) => prev.map((a) => (patches.has(a.id) ? { ...a, ...patches.get(a.id) } : a)).sort(sortActs));
    const results = await Promise.all([...patches].map(([id, patch]) => supabase.from('activities').update(patch).eq('id', id)));
    const error = (results.find((r) => r.error) || {}).error;
    if (error) { fail(error); load(tripId); }
  }, [supabase, tripId, activities, fail, load]);

  /** Puts a stop inside another (parentId), or back on its own (null). */
  const setActivityGroup = useCallback(async (id, parentId) => {
    if (!supabase || !id) return;
    const patch = { parent_id: parentId || null, updated_at: new Date().toISOString() };
    setActivities((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    const { error } = await supabase.from('activities').update(patch).eq('id', id);
    if (error) { fail(error); load(tripId); }
  }, [supabase, tripId, fail, load]);

  const duplicateActivity = useCallback(async (act) => {
    if (!supabase) return null;
    // Not its calendar event: two rows on one Google event write over each other on the next push.
    const { data, error } = await supabase.from('activities')
      .insert({ ...activityCopy(act), sort_order: nextSortOrder(activities, act.day) }).select().single();
    if (error) { fail(error); return null; }
    if (data) setActivities((prev) => [...prev, data].sort(sortActs));
    return data;
  }, [supabase, activities, fail]);

  /** Fills in what the place lookup returned, without touching anything else. */
  const setActivityCoords = useCallback(async (id, lat, lng, location, placeId, photoRef) => {
    if (!supabase || !id) return;
    const patch = { lat, lng, updated_at: new Date().toISOString() };
    if (location) patch.location = location;
    if (placeId) patch.place_id = placeId;
    if (photoRef) patch.photo_ref = photoRef;
    setActivities((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    const { error } = await supabase.from('activities').update(patch).eq('id', id);
    if (error) fail(error);
  }, [supabase, fail]);

  /*
   * Where each journey arrives.
   *
   * A flight or train is pinned where it departs, and its "To" is only words,
   * so the way to whatever came next was measured from the wrong end of it:
   * Changi to Ginza rather than Narita to Ginza. Each "To" with no pin is
   * looked up once a visit and kept in details._arrive, beside the words it was
   * found for, so changing "To" anywhere (editor, Assistant, a collaborator)
   * retires it. What cannot be found stays unknown, and the itinerary shows no
   * distance after it rather than a wrong one.
   */
  const activitiesNow = useRef(activities);
  activitiesNow.current = activities;
  const arrivalsAsked = useRef(new Set());
  useEffect(() => {
    if (!supabase || !ready || !trip) return;
    const todo = arrivalQueries(activities.filter((a) => a.trip_id === tripId))
      .filter((q) => !arrivalsAsked.current.has(`${q.id}>${q.to}`));
    if (!todo.length) return;
    todo.forEach((q) => arrivalsAsked.current.add(`${q.id}>${q.to}`));
    (async () => {
      try {
        const res = await fetch('/api/places/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
          body: JSON.stringify({ items: todo, bias: trip.destination || '', reviewAmbiguous: true }),
        });
        if (!res.ok) return;
        const { results } = await res.json();
        await Promise.all(arrivalPins(todo, results).map(async ({ id, pin }) => {
          const now = activitiesNow.current.find((a) => String(a.id) === id);
          // "To" changed while this was being looked up: the answer is for words no longer there.
          if (!now || String(now.details?.to || '').trim() !== pin.q) return;
          const details = { ...now.details, _arrive: pin };
          setActivities((prev) => prev.map((a) => (String(a.id) === id ? { ...a, details } : a)));
          // Kept on this screen even if it cannot be saved: it is still where the journey ends.
          await supabase.from('activities').update({ details }).eq('id', now.id);
        }));
      } catch {
        // Offline or no place search: the arrival stays unknown, as before it was asked.
      }
    })();
  }, [supabase, ready, trip, tripId, activities]);

  /*
   * The train route chosen for the way to a stop: { after, lines } — the stop
   * before, and the lines to prefer — or null to stop preferring any.
   */
  const setTransitPick = useCallback(async (id, pick) => {
    if (!supabase || !id) return;
    const patch = { transit_pick: pick, updated_at: new Date().toISOString() };
    setActivities((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
    const { error } = await supabase.from('activities').update(patch).eq('id', id);
    if (error) fail(error);
  }, [supabase, fail]);

  /** Adds a stop straight from the map, already located. */
  const addLocatedActivity = useCallback(async (draft) => {
    if (!supabase || !tripId) return null;
    const payload = {
      trip_id: tripId,
      ...activityRow({ ...draft, cost: 0 }),
      sort_order: nextSortOrder(activities, draft.day),
    };
    const { data, error } = await supabase.from('activities').insert(payload).select().single();
    if (error) { fail(error); return null; }
    if (data) {
      setActivities((prev) => [...prev, data].sort(sortActs));
      pushToast(`Added "${data.title}".`);
    }
    return data;
  }, [supabase, tripId, activities, fail, pushToast]);

  /** Bulk insert, for anything that produces several rows at once. */
  /** Returns the rows it created, so a caller can point at what it just made. */
  const addActivities = useCallback(async (drafts) => {
    if (!supabase || !tripId || !drafts.length) return [];
    const rows = [];
    /*
     * A draft may come with its id, so another in the same batch can sit
     * inside it (lib/tripChanges.js). One insert sends every row the same
     * columns, a missing one as null, so every row gets an id; parent_id is
     * sent only when one of them is grouped.
     */
    const grouped = drafts.some((d) => d.parent_id);
    drafts.forEach((d) => {
      const row = activityRow(d);
      rows.push({
        trip_id: tripId,
        id: d.id || crypto.randomUUID(),
        ...row,
        ...(grouped ? { parent_id: d.parent_id || null } : {}),
        sort_order: nextSortOrder([...activities, ...rows], row.day),
      });
    });
    let { data, error } = await supabase.from('activities').insert(rows).select();
    // A database without the column yet (supabase/schema.sql): the stops
    // still go in, on their own, rather than not at all.
    if (error && grouped && /parent_id/.test(error.message || '')) {
      ({ data, error } = await supabase.from('activities')
        .insert(rows.map(({ parent_id: _, ...r }) => r)).select());
    }
    if (error) { fail(error); return []; }
    if (data) setActivities((prev) => [...prev, ...data].sort(sortActs));
    return data || [];
  }, [supabase, tripId, activities, fail]);

  const addPackingItems = useCallback(async (items) => {
    if (!supabase || !tripId || !items.length) return 0;
    const rows = items.map((i) => ({
      trip_id: tripId,
      label: i.label,
      category: i.category || 'general',
      qty: Number(i.qty) || 1,
    }));
    const { data, error } = await supabase.from('packing_items').insert(rows).select();
    if (error) { fail(error); return 0; }
    if (data) setPacking((prev) => [...prev, ...data]);
    return data ? data.length : 0;
  }, [supabase, tripId, fail]);

  /* Messages are append-only. That keeps later requests tied to what was
     actually said at the time, including questions the agent asked. */
  const appendAgentMessage = useCallback(({ role, kind, content, meta = {} }) => {
    if (!supabase || !tripId || !userId || !content) return Promise.resolve(null);
    const scope = `${tripId}:${userId}`;
    const row = {
      id: crypto.randomUUID(),
      created_at: new Date().toISOString(),
      trip_id: tripId,
      user_id: userId,
      role: role === 'assistant' ? 'assistant' : 'user',
      kind: kind || 'message',
      content: String(content).slice(0, 4000),
      meta,
    };
    // Keep follow-ups aware of messages immediately, even while the database
    // is slow. Realtime refreshes must not erase entries still being saved.
    pendingHistory.current.set(row.id, row);
    setAgentHistory((prev) => mergeAgentHistory(prev, [row]));
    return historyQueue.current(async () => {
      try {
        const { data, error } = await supabase.from('trip_agent_messages').insert(row).select().single();
        if (error) throw error;
        pendingHistory.current.delete(row.id);
        if (data && historyScope.current === scope) setAgentHistory((prev) =>
          mergeAgentHistory(prev.filter((message) => message.id !== data.id), [data]));
        return data || null;
      } catch (error) {
        console.error('[agent history] message save failed');
        if (historyScope.current === scope) pushToast('This conversation entry could not be saved. It is still available in this session.');
        return null;
      }
    });
  }, [supabase, tripId, userId, pushToast]);

  const deleteActivity = useCallback(async (act) => {
    if (!supabase || !act || !act.id) return;
    const snapshot = { ...act };
    setActivities((prev) => prev.filter((a) => a.id !== act.id));
    const { error } = await supabase.from('activities').delete().eq('id', act.id);
    if (error) { fail(error); load(tripId); return; }
    pushToast(`Deleted "${snapshot.title}".`, {
      action: {
        label: 'Undo',
        run: async () => {
          const { created_at: _c, updated_at: _u, ...row } = snapshot;
          const { data, error: e2 } = await supabase.from('activities').insert(row).select().single();
          if (e2) fail(e2);
          else if (data) setActivities((prev) => [...prev, data].sort(sortActs));
        },
      },
    });
  }, [supabase, tripId, fail, load, pushToast]);

  /* ----------------------------------------------------------- packing --- */
  const addPacking = useCallback(async (item) => {
    if (!supabase || !tripId) return;
    const { data, error } = await supabase.from('packing_items')
      .insert({ trip_id: tripId, ...item }).select().single();
    if (error) { fail(error); return; }
    if (data) setPacking((prev) => [...prev, data]);
  }, [supabase, tripId, fail]);

  /*
   * Shown at once, saved in order. Ticking and unticking quickly used to send
   * racing requests, and the realtime reload between them flicked the tick
   * back; lib/rowWrites.js says how this stops both. A failure puts back what
   * the database still holds, once, when the item's last change fails.
   */
  const updatePacking = useCallback(async (id, patch) => {
    if (!supabase) return;
    const current = packingNow.current.find((p) => p.id === id);
    setPacking((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    const out = await packWrites.current.write(id, patch, current,
      (change) => supabase.from('packing_items').update(change).eq('id', id));
    if (out && out.error) {
      fail(out.error);
      setPacking((prev) => prev.map((p) => (p.id === id ? { ...p, ...out.values } : p)));
    }
  }, [supabase, fail]);

  const deletePacking = useCallback(async (id) => {
    if (!supabase) return;
    const snapshot = packing.find((p) => p.id === id);
    setPacking((prev) => prev.filter((p) => p.id !== id));
    const { error } = await supabase.from('packing_items').delete().eq('id', id);
    if (error) { fail(error); load(tripId); return; }
    if (!snapshot) return;
    pushToast(`Removed "${snapshot.label}".`, {
      action: {
        label: 'Undo',
        run: async () => {
          const { created_at: _c, ...row } = snapshot;
          const { data, error: e2 } = await supabase.from('packing_items').insert(row).select().single();
          if (e2) fail(e2);
          else if (data) setPacking((prev) => [...prev, data]);
        },
      },
    });
  }, [supabase, tripId, packing, fail, load, pushToast]);

  /**
   * A change to the list the Assistant proposed, once approved
   * (lib/packingAsk.js, packingSaves): items added, edited and removed, with
   * one Undo for whatever was removed. Resolves false if any of it failed.
   */
  const applyPacking = useCallback(async ({ add = [], edit = [], remove = [] }) => {
    if (!supabase || !tripId) return false;
    if (add.length) {
      const { data, error } = await supabase.from('packing_items')
        .insert(add.map((i) => ({ trip_id: tripId, ...i }))).select();
      if (error) { fail(error); return false; }
      if (data) setPacking((prev) => [...prev, ...data]);
    }
    if (edit.length) {
      const results = await Promise.all(edit.map(({ id, patch }) => supabase.from('packing_items').update(patch).eq('id', id)));
      const bad = results.find((r) => r.error);
      if (bad) { fail(bad.error); load(tripId); return false; }
      const patches = new Map(edit.map((e) => [e.id, e.patch]));
      setPacking((prev) => prev.map((p) => (patches.has(p.id) ? { ...p, ...patches.get(p.id) } : p)));
    }
    if (remove.length) {
      const ids = remove.map((r) => r.id);
      const { error } = await supabase.from('packing_items').delete().in('id', ids);
      if (error) { fail(error); load(tripId); return false; }
      setPacking((prev) => prev.filter((p) => !ids.includes(p.id)));
      pushToast(remove.length === 1 ? `Removed "${remove[0].label}".` : `Removed ${remove.length} items.`, {
        action: {
          label: 'Undo',
          run: async () => {
            const rows = remove.map(({ created_at: _c, ...row }) => row);
            const { data, error: e2 } = await supabase.from('packing_items').insert(rows).select();
            if (e2) fail(e2);
            else if (data) setPacking((prev) => [...prev, ...data]);
          },
        },
      });
    }
    return true;
  }, [supabase, tripId, fail, load, pushToast]);

  /* ------------------------------------------------------ trip + people --- */
  /** Trip-level fields, for the command bar and anything else that needs them. */
  const updateTrip = useCallback(async (patch) => {
    if (!supabase || !tripId) return;
    const clean = { ...patch, updated_at: new Date().toISOString() };
    setTrip((prev) => (prev ? { ...prev, ...clean } : prev));
    const { error } = await supabase.from('trips').update(clean).eq('id', tripId);
    if (error) { fail(error); load(tripId); return false; }
    return true;
  }, [supabase, tripId, fail, load]);

  const saveNotes = useCallback(async (text) => {
    if (!supabase || !tripId) return false;
    setTrip((prev) => (prev ? { ...prev, notes: text } : prev));
    const { error } = await supabase.from('trips')
      .update({ notes: text, updated_at: new Date().toISOString() }).eq('id', tripId);
    if (error) { fail(error); load(tripId); return false; }
    return true;
  }, [supabase, tripId, fail, load]);

  const removeMember = useCallback(async (uid) => {
    if (!supabase || !tripId) return;
    setMembers((prev) => prev.filter((m) => m.user_id !== uid));
    const { error } = await supabase.from('trip_members').delete().eq('trip_id', tripId).eq('user_id', uid);
    if (error) { fail(error); load(tripId); }
  }, [supabase, tripId, fail, load]);

  const requestFocus = useCallback((id) => {
    if (id) setFocusReq({ id: String(id), at: Date.now() });
  }, []);
  const clearFocus = useCallback(() => setFocusReq(null), []);

  const request = useCallback((kind, seed) => {
    setIntent({ kind, seed: seed || null, at: Date.now() });
  }, []);
  const clearIntent = useCallback(() => setIntent(null), []);

  const value = useMemo(() => ({
    tripId, trip, days, activities, packing, members, agentHistory, online, ready, notFound, loadError, isOwner,
    focusReq, requestFocus, clearFocus,
    intent, request, clearIntent,
    reload: () => load(tripId),
    setTrip,
    saveActivity, quickAddActivity, moveActivity, duplicateActivity, deleteActivity, setTransitPick, setActivityGroup,
    setActivityCoords, addLocatedActivity, addActivities, addPackingItems, appendAgentMessage, updateTrip,
    addPacking, updatePacking, deletePacking, applyPacking, saveNotes, removeMember,
    bookmarks, bookmarkCategories, bookmarksOn,
    saveBookmark, removeBookmark, addBookmarkCategory, updateBookmarkCategory, removeBookmarkCategory,
    files, filesOn, attachFiles, removeFile, reloadFiles: () => loadFiles(tripId),
    expenses, expensesOn, saveExpense, removeExpense, reloadExpenses: () => loadExpenses(tripId),
  }), [
    tripId, trip, days, activities, packing, members, agentHistory, online, ready, notFound, loadError, isOwner, load,
    focusReq, requestFocus, clearFocus,
    intent, request, clearIntent,
    saveActivity, quickAddActivity, moveActivity, duplicateActivity, deleteActivity, setTransitPick, setActivityGroup,
    setActivityCoords, addLocatedActivity, addActivities, addPackingItems, appendAgentMessage, updateTrip,
    addPacking, updatePacking, deletePacking, applyPacking, saveNotes, removeMember,
    bookmarks, bookmarkCategories, bookmarksOn,
    saveBookmark, removeBookmark, addBookmarkCategory, updateBookmarkCategory, removeBookmarkCategory,
    files, filesOn, attachFiles, removeFile, loadFiles,
    expenses, expensesOn, saveExpense, removeExpense, loadExpenses,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
