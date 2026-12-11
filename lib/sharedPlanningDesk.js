import { prepareDeskImage } from './deskImages.js';
import { keepLive } from './liveChannel.js';

const TABLE = 'trip_desk_items';
const BUCKET = 'planning-desk';
const fields = ['kind', 'text', 'side', 'day', 'x', 'y', 'width', 'height', 'rotation', 'colour', 'fontSize', 'name', 'photo'];

export function deskChanges(before, after) {
  const previous = new Map(before.map(item => [item.id, item]));
  const changes = [];
  for (const item of after) {
    const old = previous.get(item.id);
    const patch = Object.fromEntries(fields.filter(key => item[key] !== undefined && (!old || item[key] !== old[key])).map(key => [key, item[key]]));
    // A note gains, swaps or loses its picture. Loaded pictures are cached by
    // path, so an untouched picture keeps the same Blob across refreshes.
    const picture = !!old && (item.blob || null) !== (old.blob || null);
    if (picture && !item.blob) patch.picture = null;
    if (!old || Object.keys(patch).length || picture) {
      changes.push({ id: item.id, patch, create: !old, blob: !old || picture ? item.blob || null : null });
    }
    previous.delete(item.id);
  }
  for (const id of previous.keys()) changes.push({ id, patch: {}, remove: true });
  return changes;
}

// Pictures by storage path, kept for the whole visit so coming back to a trip
// shows them at once. Paths are never reused for a different picture.
const pictures = new Map();
const downloads = new Map();

// Each trip's desk as last seen in this tab. The itinerary shows it the moment
// it opens, read-only, while it fetches the shared copy again.
const seen = new Map();
export const seenDesk = tripId => seen.get(tripId);
export function rememberDesk(tripId, items) { seen.set(tripId, items); }

/*
 * Fetches a trip's notes and pictures in the background when the trip opens,
 * so the itinerary has them to show before its own fetch returns. `fresh`
 * fetches again after notes were saved from outside the itinerary.
 */
export function warmDesk(client, tripId, fresh = false) {
  if (!client || !tripId || (!fresh && seen.has(tripId))) return;
  const desk = sharedDesk(client, tripId);
  desk.load().then(items => {
    if (!fresh && seen.has(tripId)) return;
    let list = items;
    seen.set(tripId, list);
    for (const path of new Set(items.filter(item => item.picture && !item.blob).map(item => item.picture))) {
      desk.picture(path).then(blob => {
        if (!blob || seen.get(tripId) !== list) return; // the itinerary has its own copy by now
        list = list.map(item => item.picture === path && !item.blob ? { ...item, blob } : item);
        seen.set(tripId, list);
      });
    }
  }).catch(() => {});
}

export function sharedDesk(client, tripId) {
  // The bucket only allows adding objects, so a note's later picture needs a
  // name of its own; a retry of the same picture reuses it.
  const names = new WeakMap();
  async function picturePath(item) {
    if (!item.blob) return {};
    if (!names.has(item.blob)) names.set(item.blob, item.create ? item.id : `${item.id}-${crypto.randomUUID().slice(0, 8)}`);
    const blob = await prepareDeskImage(item.blob);
    const path = `${tripId}/${names.get(item.blob)}`;
    const { error } = await client.storage.from(BUCKET).upload(path, blob, { contentType: blob.type });
    if (error && String(error.statusCode) !== '409') throw error;
    pictures.set(path, blob);
    return { picture: path };
  }
  return {
    // The notes, with the pictures already downloaded. Others come from
    // picture() so the notes never wait on them.
    async load() {
      const { data, error } = await client.from(TABLE).select('*').eq('trip_id', tripId).eq('deleted', false).order('created_at').order('id');
      if (error) throw error;
      return data.map(row => {
        const item = { ...row.payload, id: row.id };
        if (item.picture && pictures.has(item.picture)) item.blob = pictures.get(item.picture);
        return item;
      });
    },
    // A note's picture, or null if it could not be fetched (tried again later).
    picture(path) {
      if (pictures.has(path)) return Promise.resolve(pictures.get(path));
      if (!downloads.has(path)) {
        downloads.set(path, client.storage.from(BUCKET).download(path).then(result => {
          if (result.error) throw result.error;
          pictures.set(path, result.data);
          return result.data;
        }).catch(() => null).finally(() => downloads.delete(path)));
      }
      return downloads.get(path);
    },
    async importLocal(items) {
      // Ignore existing IDs, including tombstones. A second device or a retry
      // must never replace shared edits with an old local copy.
      for (const change of deskChanges([], items)) {
        const picture = await picturePath(change);
        const { error } = await client.from(TABLE).upsert({ trip_id: tripId, id: change.id, payload: { ...change.patch, ...picture } },
          { onConflict: 'trip_id,id', ignoreDuplicates: true });
        if (error) throw error;
      }
    },
    async save(change) {
      const picture = await picturePath(change);
      const { error } = await client.rpc('save_desk_item', { p_trip: tripId, p_id: change.id,
        p_patch: { ...change.patch, ...picture }, p_create: !!change.create, p_delete: !!change.remove });
      if (error) throw error;
    },
    // Fetches again on every join, the first included: the desk reads what
    // it last saw until then.
    subscribe(refresh) {
      const live = keepLive(client, `desk-${tripId}-${crypto.randomUUID()}`, {
        bind: channel => channel
          .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: `trip_id=eq.${tripId}` }, refresh),
        onJoin: () => refresh(),
      });
      return () => { live.stop(); };
    },
  };
}
