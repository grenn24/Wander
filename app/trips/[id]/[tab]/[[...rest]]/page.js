'use client';

import { use, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { notFound } from 'next/navigation';
import { useApp } from '@/components/AppProvider';
import { useTrip } from '@/components/TripProvider';
import { isTripTab, resolveTab } from '@/lib/icons';
import { isChatId } from '@/lib/askRoute';
import Itinerary from '@/components/Itinerary';
import TripTabWaiting from '@/components/TripTabWaiting';
import { removeDownload } from '@/public/offline-store';

/*
 * A trip opens on its itinerary, so that is the only tab whose code is part of
 * the page. The map alone is as much again — it carries Google's map, the
 * routes and the picking — and budget, packing, notes and the editors are all
 * paid for on a screen nobody has asked for yet. Each is fetched when it is
 * opened; they are rendered on the server as before.
 */
// Until a tab's code is here, the tab in outline (as the layout draws it
// while the trip itself loads), not a blank page.
const MapView = dynamic(() => retryImport(() => import('@/components/MapView')),
  { loading: () => <TripTabWaiting tab="map" /> });
const Budget = dynamic(() => retryImport(() => import('@/components/Budget')),
  { loading: () => <TripTabWaiting tab="budget" /> });
const Packing = dynamic(() => retryImport(() => import('@/components/Packing')),
  { loading: () => <TripTabWaiting tab="packing" /> });
const Notes = dynamic(() => retryImport(() => import('@/components/Notes')),
  { loading: () => <TripTabWaiting tab="notes" /> });
const TripAsk = dynamic(() => retryImport(() => import('@/components/TripAsk')),
  { loading: () => <TripTabWaiting tab="assistant" /> });
const People = dynamic(() => retryImport(() => import('@/components/People')));
const OfflineDownload = dynamic(() => retryImport(() => import('@/components/OfflineDownload')));
const TripNotifications = dynamic(() => retryImport(() => import('@/components/TripNotifications')));
const ActivityModal = dynamic(() => retryImport(() => import('@/components/ActivityModal')));
const TripModal = dynamic(() => retryImport(() => import('@/components/TripModal')));
const TripCoverDialog = dynamic(() => retryImport(() => import('@/components/TripCoverDialog')));
const VersionHistory = dynamic(() => retryImport(() => import('@/components/VersionHistory')));
import useKept from '@/components/useKept';
import useHistoryAvailable from '@/components/useHistoryAvailable';
import { retryImport } from '@/lib/chunkRetry';
import { tripPayload } from '@/lib/tripCopy';
import { placeDetails } from '@/lib/geo';

/*
 * Every tab of a trip, and under the Assistant one saved chat each
 * (/trips/<id>/assistant/<chat>). One page for both, so a chat has the same
 * dialogs under it (Add to trip from an answer) as a new one; TripAsk reads
 * the chat off the address.
 */
export default function TripTabPage({ params }) {
  const { id, tab: segment, rest } = use(params);
  if (!isTripTab(segment)) notFound();
  if (rest && (segment !== 'assistant' || rest.length !== 1 || !isChatId(rest[0]))) notFound();
  // Keep old /settings and /people links as entry points to the unified editor.
  const tab = resolveTab(segment);

  const router = useRouter();
  const { supabase, user, fail, pushToast } = useApp();
  const {
    trip, days, activities, packing, members, online, isOwner,
    focusReq, clearFocus, intent, clearIntent,
    saveActivity, quickAddActivity, moveActivity, duplicateActivity, deleteActivity,
    setActivityCoords, addActivities, addPackingItems, setTransitPick, setActivityGroup,
    addPacking, updatePacking, deletePacking, saveNotes, removeMember, updateTrip, setTrip,
    files, filesOn, attachFiles, removeFile,
  } = useTrip();

  const [editing, setEditing] = useState(null);
  const [opening, setOpening] = useState(''); // the row we are fetching for
  const [tripDraft, setTripDraft] = useState(null);
  const [tripSection, setTripSection] = useState(segment === 'people' ? 'people' : 'details');
  // Dialogs stay on screen long enough to play their way out.
  const editingShown = useKept(editing);
  const tripShown = useKept(tripDraft || (tab === 'settings' ? trip : null));
  // The cover on its own, opened from the itinerary's header or the command bar.
  const [coverOpen, setCoverOpen] = useState(false);
  const coverShown = useKept(coverOpen || null);
  // The itinerary's version history, from its header or the command bar.
  const historyOn = useHistoryAvailable(supabase, id);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyShown = useKept(historyOpen || null);

  /*
   * Open the editor with the place already in hand.
   *
   * The pictures, the rating and the reviews all arrive on one Place Details
   * call made from inside the modal, so the modal used to appear at the height
   * of a form with an empty panel beside it and then jump — twice — as the
   * photographs and then the reviews landed under it. Half a second of nothing
   * is a better thing to give someone than a dialog that grows while they are
   * reading it.
   *
   * The call is cached per tab, so this waits once per place and never again;
   * and it is a race rather than an await, because a slow lookup must not be
   * able to make the editor feel broken. Whatever has not arrived by then
   * arrives late, the way it used to.
   */
  const HOLD = 1200;
  const openEditor = useCallback(async (a) => {
    const draft = { ...a };
    if (!draft.place_id) { setEditing(draft); return; }
    setOpening(String(a.id || ''));
    await Promise.race([
      placeDetails(draft.place_id).catch(() => null),
      new Promise((done) => { setTimeout(done, HOLD); }),
    ]);
    setOpening('');
    setEditing(draft);
  }, []);

  /*
   * A stop's editor at its address (?stop=<id>, put there by the editor as it
   * opens): a reload, a link, or Forward to it opens it again. Followed when
   * the address changes, not when the editor does, so closing it (which takes
   * the address back out a moment later) never opens it again.
   */
  const stopAsked = useSearchParams().get('stop');
  const editingNow = useRef(editing);
  editingNow.current = editing;
  const stopSeen = useRef(undefined);
  useEffect(() => {
    if (stopSeen.current === stopAsked || !trip) return;
    stopSeen.current = stopAsked;
    if (!stopAsked || String(editingNow.current?.id || '') === stopAsked) return;
    const act = activities.find((a) => String(a.id) === stopAsked);
    if (act) { openEditor(act); return; }
    // Deleted since, or never there: the address forgets it.
    const url = new URL(window.location.href);
    url.searchParams.delete('stop');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopAsked, trip]);

  /*
   * Requests from the chrome, carried out here.
   *
   * The command bar sits above the page and can be opened from any tab, but
   * the editors are this page's — so it asks, and this answers. Packing is the
   * exception: it has no modal, only a form on its own tab, so the request
   * rides along to the list itself.
   */
  useEffect(() => {
    if (!intent) return;
    if (intent.kind === 'activity') {
      setEditing({
        day: days[0] || null, title: '', category: 'sightseeing', cost: 0,
        ...(intent.seed || {}),
      });
      clearIntent();
    } else if (intent.kind === 'trip' && trip) {
      setTripSection(intent.seed?.section || 'details');
      setTripDraft({ ...trip });
      clearIntent();
    } else if (intent.kind === 'cover' && trip) {
      setCoverOpen(true);
      clearIntent();
    } else if (intent.kind === 'history' && trip) {
      setHistoryOpen(true);
      clearIntent();
    }
  }, [intent, days, trip, clearIntent]);

  if (!trip) return null;

  const shareUrl = trip.share_code && typeof window !== 'undefined'
    ? `${window.location.origin}/join/${trip.share_code}`
    : '';

  function closeTripEditor() {
    setTripDraft(null);
    setTripSection('details');
    if (tab === 'settings') router.replace(`/trips/${id}/itinerary`);
  }

  async function saveTrip(d) {
    if (!supabase) return;
    if (await updateTrip(tripPayload(d))) {
      closeTripEditor();
      pushToast('Trip updated.');
    }
  }

  async function deleteTrip() {
    if (!supabase) return;
    // Hides the trip; nothing is destroyed, so its covers stay in the bucket too.
    const { error } = await supabase.rpc('delete_trip', { p_trip: trip.id });
    if (error) { fail(error); return; }
    await removeDownload(trip.id).catch(() => {});
    pushToast('Trip deleted.');
    router.push('/trips');
  }

  async function leaveTrip() {
    if (!supabase || !user) return;
    const { error } = await supabase.from('trip_members').delete()
      .eq('trip_id', trip.id).eq('user_id', user.id);
    if (error) { fail(error); return; }
    pushToast('You have left the trip.');
    await removeDownload(trip.id).catch(() => {});
    router.push('/trips');
  }

  async function onDuplicate(act) {
    const copy = await duplicateActivity(act);
    if (copy) openEditor(copy);
  }

  return (
    <>
      {tab === 'itinerary' || tab === 'settings' ? (
        <Itinerary trip={trip} days={days} activities={activities}
          onAdd={(day, title, inside) => setEditing({ day, title: title || '', category: 'sightseeing', cost: 0, ...(inside || {}) })}
          onGroup={setActivityGroup}
          onEdit={openEditor}
          opening={opening}
          onQuickAdd={quickAddActivity}
          onMove={moveActivity}
          onTransitPick={setTransitPick}
          onDuplicate={onDuplicate}
          onDelete={deleteActivity}
          onPrint={() => window.print()}
          onAddMany={addActivities}
          focus={focusReq}
          onFocused={clearFocus}
          onEditTrip={() => setTripDraft({ ...trip })}
          onUpdateTrip={updateTrip}
          onOpenSharing={() => { setTripSection('people'); setTripDraft({ ...trip }); }}
          onEditCover={() => setCoverOpen(true)}
          onHistory={historyOn ? () => setHistoryOpen(true) : null}
          files={filesOn ? files : null} />
      ) : null}

      {tab === 'map' ? (
        <MapView trip={trip} days={days} activities={activities}
          onEdit={openEditor}
          opening={opening}
          onNewAt={(draft) => setEditing(draft)}
          onSetCoords={setActivityCoords}
          onTransitPick={setTransitPick}
        />
      ) : null}

      {tab === 'budget' ? (
        <Budget trip={trip} days={days} activities={activities} members={members}
          onSplitChange={(budget_member_ids) => updateTrip({ budget_member_ids })}
          onEditTrip={() => setTripDraft({ ...trip })} />
      ) : null}

      {tab === 'packing' ? (
        <Packing items={packing} onAdd={addPacking} onUpdate={updatePacking} onDelete={deletePacking}
          trip={trip} days={days} activities={activities} onAddMany={addPackingItems}
          focusAdd={intent && intent.kind === 'packing' ? intent.at : null}
          onFocused={clearIntent} />
      ) : null}

      {tab === 'notes' ? (
        <Notes trip={trip} activities={activities} onSave={saveNotes} />
      ) : null}

      {tab === 'assistant' ? (
        <TripAsk trip={trip} days={days} activities={activities} />
      ) : null}

      {editingShown.value ? (
        <ActivityModal draft={editingShown.value} leaving={editingShown.leaving} days={days} currency={trip.currency}
          addressed
          onChange={setEditing}
          files={filesOn ? files : null}
          onAttach={attachFiles}
          onRemoveFile={removeFile}
          // Files picked for a new activity wait for it to exist.
          onSave={(d, queued) => {
            saveActivity(d).then((row) => { if (row && queued && queued.length) attachFiles(row.id, queued); });
            setEditing(null);
          }}
          onDelete={(d) => { deleteActivity(d); setEditing(null); }}
          onClose={() => setEditing(null)} />
      ) : null}

      {coverShown.value ? (
        <TripCoverDialog trip={trip} leaving={coverShown.leaving}
          onChange={(patch) => setTrip((prev) => (prev ? { ...prev, ...patch } : prev))}
          onClose={() => setCoverOpen(false)} />
      ) : null}

      {historyShown.value ? (
        <VersionHistory leaving={historyShown.leaving} onClose={() => setHistoryOpen(false)} />
      ) : null}

      {tripShown.value ? (
        <TripModal draft={tripShown.value} leaving={tripShown.leaving} onChange={setTripDraft} onSave={saveTrip}
          // The cover is already saved when it changes, so the page behind the
          // dialog takes it at once — not on Save, and not on a reload. Cancel
          // must not leave the header pointing at a file that has been replaced.
          onCover={(patch) => setTrip((prev) => (prev ? { ...prev, ...patch } : prev))}
          onClose={closeTripEditor} initialSection={tripSection}
          sections={[
            { id: 'people', label: 'Travellers', content: <People compact members={members} online={online}
              user={user} isOwner={isOwner} shareUrl={shareUrl} onRemove={removeMember}
              onDeleteTrip={deleteTrip} onLeaveTrip={leaveTrip} /> },
            // This trip's own switch for the daily briefing; the rest is Settings'.
            { id: 'notifications', label: 'Notifications', content: <TripNotifications trip={trip} /> },
            { id: 'offline', label: 'Offline', content: <OfflineDownload /> },
          ]} />
      ) : null}
    </>
  );
}
