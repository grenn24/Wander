/*
 * Photos sent to the trip Assistant, kept as they were picked.
 *
 * The chat row keeps a small thumbnail of each; the photo itself goes to a
 * private bucket at <user id>/<trip id>/<random name>, and the attachment
 * keeps that `path`. The viewer asks for a signed link when it opens
 * (supabase/migrations/20261204100000_chat_photos.sql has the rules).
 *
 * Takes the Supabase client as an argument, so the account route can use
 * the bucket's name without pulling in the browser's client.
 */

export const CHAT_PHOTO_BUCKET = 'chat-photos';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const LINK_SECONDS = 60 * 60;

const randomName = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36));

/**
 * Upload each photo (a blob: address of the file as picked); resolves to a
 * map from that address to its stored path. One that fails is left out: its
 * chat still has the thumbnail.
 */
export async function keepPhotos(client, tripId, urls) {
  const got = {};
  if (!client || !urls.length) return got;
  const { data } = await client.auth.getSession();
  const me = data && data.session && data.session.user && data.session.user.id;
  if (!me) return got;
  await Promise.all(urls.map(async (url) => {
    try {
      const blob = await (await fetch(url)).blob();
      const ext = EXT[blob.type];
      if (!ext) return;
      const path = `${me}/${tripId}/${randomName()}.${ext}`;
      const { error } = await client.storage.from(CHAT_PHOTO_BUCKET)
        .upload(path, blob, { contentType: blob.type, upsert: false });
      if (error) { console.warn('[assistant] could not keep a photo:', error.message); return; }
      got[url] = path;
    } catch (e) {
      console.warn('[assistant] could not keep a photo:', e && e.message);
    }
  }));
  return got;
}

// Signed links, reused while they still have a while to run.
const links = new Map(); // path -> { url, until }

/** Signed links for stored photos, in the order given; '' for any that failed. */
export async function photoLinks(client, paths) {
  const now = Date.now();
  const need = [...new Set(paths.filter((p) => p && !(links.get(p) && links.get(p).until > now)))];
  if (client && need.length) {
    const { data, error } = await client.storage.from(CHAT_PHOTO_BUCKET).createSignedUrls(need, LINK_SECONDS);
    if (error) console.warn('[assistant] could not open a kept photo:', error.message);
    (data || []).forEach((d) => {
      if (d && d.signedUrl && d.path) links.set(d.path, { url: d.signedUrl, until: now + (LINK_SECONDS - 300) * 1000 });
    });
  }
  return paths.map((p) => (p && links.get(p) ? links.get(p).url : ''));
}

/** Every stored photo a chat's messages point at. */
export const photoPaths = (messages) => (messages || [])
  .flatMap((m) => m.attachments || [])
  .map((a) => a && a.path)
  .filter((p) => typeof p === 'string' && p);

/** Take stored photos away. A failure is logged: the chat is already gone. */
export async function dropPhotos(client, paths) {
  if (!client || !paths.length) return;
  paths.forEach((p) => links.delete(p));
  const { error } = await client.storage.from(CHAT_PHOTO_BUCKET).remove(paths);
  if (error) console.warn('[assistant] could not remove a chat\'s photos:', error.message);
}
