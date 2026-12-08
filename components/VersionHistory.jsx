'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Bookmark, CalendarDays, CalendarRange, ChevronDown, History, Pencil, Plus, RotateCcw, Square,
  SquareCheck, StickyNote, Tag, Trash2, X,
} from 'lucide-react';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import { useModalChrome } from '@/lib/useModal';
import useSheetDismiss from '@/components/useSheetDismiss';
import { Skel } from '@/components/Waiting';
import { TAB_ICONS } from '@/lib/icons';
import { colorFor, initials } from '@/lib/util';
import {
  VERSION_LIST_COLUMNS, groupChanges, groupVersions, restoreEffect, restoredTouches, tripChanges,
  versionAuthor, versionCounts, versionHeadline, versionTime, versionsMissing,
} from '@/lib/itineraryVersions';
import s from './VersionHistory.module.css';

const ICONS = {
  added: Plus, removed: Trash2, moved: CalendarDays, edited: Pencil, dates: CalendarRange,
  packed: SquareCheck, unpacked: Square,
};

const SECTION_ICONS = {
  trip: TAB_ICONS.settings,
  activities: TAB_ICONS.itinerary,
  packing: TAB_ICONS.packing,
  bookmarks: Bookmark,
  desk: StickyNote,
};

/*
 * The trip's earlier versions, newest first, under their days.
 *
 * Each row is who changed it, when, and what in a few words; opening one
 * lists its changes the way the command bar lists a proposal (under the part
 * of the trip they are in: its details, the itinerary, packing, bookmarks,
 * the desk), with Restore and a name to keep it by. The versions are cut by
 * the database as people edit (lib/itineraryVersions.js), so nothing here
 * saves one: restoring is the only write, besides a name.
 */
export default function VersionHistory({ onClose, leaving = false }) {
  const { supabase, user, pushToast, fail, askConfirm } = useApp();
  const { tripId, trip, activities, packing, bookmarks, bookmarkCategories, reload } = useTrip();
  const router = useRouter();
  const dialog = useRef(null);

  const [versions, setVersions] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  // Each version's snapshot of the trip, by id and the time it was last written.
  const [snaps, setSnaps] = useState({});
  const [naming, setNaming] = useState(null);
  const [nameDraft, setNameDraft] = useState('');
  const [busy, setBusy] = useState('');

  const asking = () => !!document.querySelector('[role="alertdialog"]');
  // Escape puts away the name being typed first, then the dialog. React's own
  // listener is on the document too, so the field cannot stop it reaching here.
  useModalChrome({
    onEscape: () => {
      if (asking()) return;
      if (naming) { setNaming(null); return; }
      onClose();
    },
    onSubmit: () => {},
  });
  const pull = useSheetDismiss({ ref: dialog, onClose });
  useEffect(() => { if (dialog.current) dialog.current.focus({ preventScroll: true }); }, []);

  const load = useCallback(async () => {
    if (!supabase || !tripId) return;
    const { data, error: e } = await supabase.from('itinerary_versions')
      .select(VERSION_LIST_COLUMNS).eq('trip_id', tripId)
      .order('created_at', { ascending: false }).limit(100);
    if (e) { setError(versionsMissing(e) ? 'Not available yet.' : 'Couldn’t load history.'); return; }
    setError('');
    setVersions(data || []);
  }, [supabase, tripId]);

  useEffect(() => { load(); }, [load]);

  // Edits made while it is open (here or by someone else) are history too.
  // The desk is not in the trip's own state, so its edits show on reopening.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    const t = setTimeout(load, 700);
    return () => clearTimeout(t);
  }, [activities, trip, packing, bookmarks, bookmarkCategories, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map((versions || []).map((v) => [String(v.id), v])), [versions]);
  const key = (v) => `${v.id}@${v.updated_at}`;
  const before = (v) => {
    const i = (versions || []).findIndex((x) => x.id === v.id);
    return i >= 0 ? versions[i + 1] || null : null;
  };
  const latest = versions && versions[0] ? versions[0] : null;

  /*
   * Fetched when a version is opened: its snapshot, the one before it (to
   * say what it changed) and the latest (the trip as it is now, to say what
   * restoring it would do). Whole rows, so a database that has not recorded
   * the whole trip yet still answers.
   */
  useEffect(() => {
    const v = openId && byId.get(String(openId));
    if (!v || !supabase) return;
    const want = [v, before(v), latest].filter(Boolean).filter((x, i, all) => all.indexOf(x) === i && !snaps[key(x)]);
    if (!want.length) return;
    let alive = true;
    (async () => {
      const { data, error: e } = await supabase.from('itinerary_versions')
        .select('*').in('id', want.map((x) => x.id));
      if (!alive) return;
      if (e) { setSnaps((m) => ({ ...m, [key(v)]: { failed: true } })); return; }
      setSnaps((m) => {
        const next = { ...m };
        (data || []).forEach((row) => { next[`${row.id}@${row.updated_at}`] = row; });
        return next;
      });
    })();
    return () => { alive = false; };
  }, [openId, byId, supabase]); // eslint-disable-line react-hooks/exhaustive-deps

  async function restore(v) {
    const snap = snaps[key(v)];
    const now = latest ? snaps[key(latest)] : null;
    if (!snap || snap.failed || !now || now.failed || busy) return;
    const effect = restoreEffect(now, snap);
    const yes = await askConfirm({
      title: 'Restore this version?',
      body: `${effect.text} The current version stays in history.`,
      confirmLabel: 'Restore',
      tone: 'primary',
    });
    if (!yes) return;
    const touched = restoredTouches(now, snap);
    setBusy(v.id);
    const { data, error: e } = await supabase.rpc('restore_itinerary_version', { p_version: v.id });
    setBusy('');
    if (e) { fail(e); return; }
    if (data && data.unchanged) { pushToast('Already matches this version.'); return; }
    await reload();
    onClose();
    pushToast('Version restored.', {
      action: data && data.previous ? {
        label: 'Undo',
        run: async () => {
          const { error: e2 } = await supabase.rpc('restore_itinerary_version', { p_version: data.previous });
          if (e2) fail(e2); else reload();
        },
      } : undefined,
    });
    // Show the stops that came back; a restore that left them alone stays put.
    if (!effect.stops) return;
    const q = new URLSearchParams();
    if (touched.ids.length) q.set('changed', touched.ids.join(','));
    if (touched.day) q.set('day', touched.day);
    router.push(`/trips/${tripId}/itinerary${q.toString() ? `?${q}` : ''}`);
  }

  function startNaming(v) {
    setNaming(v.id);
    setNameDraft(v.name || '');
  }

  async function saveName(v) {
    const name = nameDraft.trim().slice(0, 60) || null;
    setNaming(null);
    if ((v.name || null) === name) return;
    setVersions((list) => list.map((x) => (x.id === v.id ? { ...x, name } : x)));
    const { error: e } = await supabase.from('itinerary_versions').update({ name }).eq('id', v.id);
    if (e) { fail(e); load(); }
  }

  // Restoring compares the version with the trip as it is now: both loaded.
  const ready = (v) => [v, latest].every((x) => x && snaps[key(x)] && !snaps[key(x)].failed);

  const now = new Date();
  const groups = groupVersions(versions || [], now);
  const latestId = versions && versions[0] ? versions[0].id : null;

  function details(v) {
    const snap = snaps[key(v)];
    const prev = before(v);
    const prevSnap = prev ? snaps[key(prev)] : null;
    if (snap && snap.failed) return <p className="err small">Couldn’t load this version.</p>;
    if (!snap || (prev && !prevSnap)) {
      return (
        <div className={s.wait} aria-hidden="true">
          <Skel className="skel-line" w="70%" />
          <Skel className="skel-line" w="45%" />
        </div>
      );
    }
    if (!prev) return <p className="small muted">{versionCounts(snap)}</p>;
    const sections = groupChanges(tripChanges(prevSnap, snap));
    if (!sections.length) return <p className="small muted">No visible changes</p>;
    // Headed by the part of the trip, once there is more than one.
    return sections.map((g) => {
      const Head = SECTION_ICONS[g.key] || Pencil;
      return (
        <div key={g.key} className={s.section}>
          {sections.length > 1 ? (
            <p className="small muted cmd-summary"><Head size={13} aria-hidden="true" /> {g.label}</p>
          ) : null}
          <ul className="cmd-ops">
            {g.lines.map((l, i) => {
              const Icon = ICONS[l.kind] || Pencil;
              return (
                <li key={`${l.kind}-${l.id || i}`} className={l.kind === 'removed' ? 'is-destructive' : ''}>
                  <Icon size={14} aria-hidden="true" />
                  <span>{l.text}</span>
                  {l.chip ? <span className="cmd-day">{l.chip}</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      );
    });
  }

  return (
    <div className="backdrop" data-state={leaving ? 'exit' : undefined}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={dialog} {...pull} className={`modal ${s.dialog}`} role="dialog" aria-modal="true"
        aria-labelledby="version-history-title" tabIndex={-1} style={{ outline: 'none' }}>
        <div className="modal-head">
          <h3 id="version-history-title">Version history</h3>
          <button className="btn ghost sm" type="button" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="modal-body">
          {error ? (
            <p className="err" role="alert">{error} <button type="button" className="btn sm" onClick={load}>Retry</button></p>
          ) : !versions ? (
            <div className={s.list} aria-busy="true">
              <span className="sr-only">Fetching the history</span>
              {[0, 1, 2].map((i) => <Skel key={i} className="skel-row" as="div" />)}
            </div>
          ) : !versions.length ? (
            <p className="small muted">No changes yet.</p>
          ) : (
            <>
              <p className={`small muted ${s.lead}`}>Saved automatically as anyone edits.</p>
              {groups.map((g) => (
                <section key={g.label} className={s.group} aria-label={g.label}>
                  <h4 className={`small muted ${s.day}`}>{g.label}</h4>
                  <ul className={s.list}>
                    {g.items.map((v) => {
                      const open = openId === v.id;
                      const current = v.id === latestId;
                      const author = versionAuthor(v, user && user.id);
                      const headline = versionHeadline(v, byId, now);
                      const stamp = versionTime(v.updated_at || v.created_at, now, { withDay: false });
                      const system = !author || !v.author_id;
                      return (
                        <li key={v.id} className={`person ${s.item}`}>
                          <button type="button" className={s.row} aria-expanded={open}
                            aria-controls={`version-${v.id}`}
                            onClick={() => { setOpenId(open ? null : v.id); setNaming(null); }}>
                            {system ? (
                              <span className={`avatar ${s.system}`} aria-hidden="true"><History size={14} /></span>
                            ) : (
                              <span className="avatar" aria-hidden="true"
                                style={{ background: colorFor(v.author_name || author), marginLeft: 0 }}>
                                {initials(v.author_name || author)}
                              </span>
                            )}
                            <span className={s.text}>
                              <span className="person-name">{headline}</span>
                              <span className="tiny dim">
                                <span className="mono">{stamp}</span>
                                {author ? ` · ${author}` : ''}
                                {v.source === 'assistant' ? ' · Assistant' : ''}
                                {v.name ? ` · ${versionHeadline({ ...v, name: null }, byId, now)}` : ''}
                              </span>
                            </span>
                            {current ? <span className="tag">Current</span> : null}
                            <ChevronDown size={16} aria-hidden="true" className={`${s.chev}${open ? ` ${s.open}` : ''}`} />
                          </button>
                          {open ? (
                            <div id={`version-${v.id}`} className={s.detail}>
                              {details(v)}
                              {naming === v.id ? (
                                <form className={s.actions} onSubmit={(e) => { e.preventDefault(); saveName(v); }}>
                                  <input className={`input ${s.name}`} value={nameDraft} maxLength={60} autoFocus
                                    aria-label="Version name" placeholder="e.g. Before Kyoto changes"
                                    onChange={(e) => setNameDraft(e.target.value)} />
                                  <button type="submit" className="btn sm primary">Save</button>
                                  <button type="button" className="btn sm ghost" onClick={() => setNaming(null)}>Cancel</button>
                                </form>
                              ) : (
                                <div className={s.actions}>
                                  {!current ? (
                                    <button type="button" className="btn sm primary" onClick={() => restore(v)}
                                      disabled={!ready(v)} aria-busy={busy === v.id || undefined}>
                                      <RotateCcw size={15} /> {busy === v.id ? 'Restoring' : 'Restore this version'}
                                    </button>
                                  ) : null}
                                  <button type="button" className="btn sm" onClick={() => startNaming(v)}>
                                    <Tag size={15} /> {v.name ? 'Rename' : 'Name this version'}
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </>
          )}
        </div>
        <div className="modal-foot">
          <button className="btn" type="button" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
