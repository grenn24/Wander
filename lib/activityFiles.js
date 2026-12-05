/*
 * Files attached to an activity: the e-ticket, the booking confirmation, a
 * photo of the voucher.
 *
 * Each is a row in activity_files (its own name, type and size, and which
 * activity it is on) and an object in the private activity-files bucket at
 * <trip id>/<random name>.<ext>. One folder per trip, like the covers and the
 * planning desk, so deleting an account clears them the same way. They are
 * read through signed links (supabase/migrations/20261205100000_activity_files.sql
 * has the rules).
 *
 * Takes the Supabase client as an argument, so the account route can use the
 * bucket's name without pulling in the browser's client.
 */

export const ACTIVITY_FILE_BUCKET = 'activity-files';
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

// What a booking or a ticket comes in, by extension. Windows often gives a
// .docx or a .heic no type at all, so the extension is what decides; the
// bucket allows exactly these types.
const TYPES = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  txt: 'text/plain',
  csv: 'text/csv',
  ics: 'text/calendar',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pkpass: 'application/vnd.apple.pkpass',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
};
const ALLOWED = new Set(Object.values(TYPES));

/** For the file picker: photos from the camera roll, and the rest by extension. */
export const ACCEPT = ['image/*', ...Object.keys(TYPES).map((e) => `.${e}`)].join(',');

const extOf = (name) => {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
};

/** The type a file is stored as, or '' for one that cannot be attached. */
export function fileType(file) {
  if (!file) return '';
  if (ALLOWED.has(file.type)) return file.type;
  return TYPES[extOf(file.name)] || '';
}

/**
 * Splits picked files into those that can be attached and a short reason for
 * the rest (the last one found), for the line under the button.
 */
export function checkFiles(list) {
  const ok = [];
  let why = '';
  for (const file of Array.from(list || [])) {
    if (!fileType(file)) {
      const ext = extOf(file.name);
      why = ext ? `.${ext} files can't be attached.` : `“${file.name}” can't be attached.`;
    } else if (file.size > MAX_FILE_BYTES) {
      why = `“${file.name}” is over 20 MB.`;
    } else if (!file.size) {
      why = `“${file.name}” is empty.`;
    } else {
      ok.push(file);
    }
  }
  return { ok, why };
}

/** Opened in the photo viewer: what every browser can draw. */
export const isPicture = (mime) => /^image\/(jpeg|png|webp|gif)$/.test(mime || '');

/**
 * How a file is shown when it is opened, in the app and never in a new tab:
 * 'picture' in the photo viewer; 'pdf', 'text' or 'csv' in the file viewer;
 * 'heic' as a picture where the browser can draw one (Safari); 'none' as the
 * file and a Download button.
 */
export function viewKind(f) {
  const mime = (f && (f.mime || f.type)) || '';
  if (isPicture(mime)) return 'picture';
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'text/plain') return 'text';
  if (mime === 'text/csv') return 'csv';
  if (mime === 'image/heic' || mime === 'image/heif') return 'heic';
  return 'none';
}

/** "PDF", "JPG", "DOCX": the kind of file, as people say it. */
export function fileKind(f) {
  const ext = extOf(f && f.name);
  if (ext) return ext === 'jpeg' ? 'JPG' : ext.toUpperCase();
  return 'File';
}

/** Rows of a CSV, quotes and all, up to `max` of them. */
export function parseCsv(text, max = Infinity) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell); cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell); rows.push(row); row = []; cell = '';
      if (rows.length >= max) return { rows, more: i < src.length - 1 };
    } else {
      cell += c;
    }
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return { rows, more: false };
}

export function fileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

const randomName = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36));

/**
 * Store one file and its row. Resolves to the row; throws with a message a
 * person can read. The object is taken away again if the row cannot be written.
 */
export async function attachFile(client, tripId, activityId, file) {
  const mime = fileType(file);
  const ext = extOf(file.name) || Object.keys(TYPES).find((k) => TYPES[k] === mime) || 'bin';
  const path = `${tripId}/${randomName()}.${ext}`;
  const bucket = client.storage.from(ACTIVITY_FILE_BUCKET);
  const { error: upErr } = await bucket.upload(path, file, { contentType: mime, upsert: false });
  if (upErr) {
    // A database given schema.sql but not the migration has the table and no bucket.
    const missing = /bucket not found/i.test(upErr.message || '');
    throw new Error(missing ? 'Files are not set up on this server yet.' : `Couldn't attach “${file.name}”.`);
  }
  const { data, error } = await client.from('activity_files').insert({
    trip_id: tripId, activity_id: activityId, name: file.name.slice(0, 255), path, mime, size: file.size,
  }).select().single();
  if (error) {
    await bucket.remove([path]).catch(() => {});
    throw new Error(`Couldn't attach “${file.name}”.`);
  }
  return data;
}

// Signed links, reused while they still have a while to run.
const LINK_SECONDS = 60 * 60;
const links = new Map(); // path -> { url, until }

/**
 * A signed link to a stored file: to read it (`save` false), or to download it
 * under its own name (`save` true; the server marks it as an attachment, so
 * following it downloads the file and leaves the page where it is).
 *
 * The name is added here rather than through createSignedUrl's `download`
 * option, which encodes it twice: "Singapore–Tokyo" was saved as
 * "Singapore%E2%80%93Tokyo".
 */
export async function fileLink(client, f, save = false) {
  const now = Date.now();
  let held = links.get(f.path);
  if (!held || held.until <= now) {
    const { data, error } = await client.storage.from(ACTIVITY_FILE_BUCKET)
      .createSignedUrl(f.path, LINK_SECONDS);
    if (error || !data) return '';
    held = { url: data.signedUrl, until: now + (LINK_SECONDS - 300) * 1000 };
    links.set(f.path, held);
  }
  if (!save) return held.url;
  const url = new URL(held.url);
  url.searchParams.set('download', f.name);
  return url.toString();
}

/**
 * Rename a file, or move it to another activity of the trip (`patch`: name,
 * activity_id). The rules let a row be added and taken away but not changed,
 * so it is taken away and added again as it was, with the same id and the
 * same stored file — what Undo after a removal does — and put back as it was
 * if the new row is refused. Resolves to the new row.
 */
export async function refileFile(client, f, patch) {
  const was = {
    id: f.id, trip_id: f.trip_id, activity_id: f.activity_id, name: f.name, path: f.path,
    mime: f.mime || '', size: Number(f.size) || 0, ...(f.created_at ? { created_at: f.created_at } : {}),
  };
  const next = {
    ...was,
    ...(patch.activity_id ? { activity_id: patch.activity_id } : {}),
    ...(patch.name ? { name: String(patch.name).slice(0, 255) } : {}),
  };
  const { error: gone } = await client.from('activity_files').delete().eq('id', f.id);
  if (gone) throw new Error(`Couldn't change “${f.name}”.`);
  const { data, error } = await client.from('activity_files').insert(next).select().single();
  if (!error) return data;
  await client.from('activity_files').insert(was);
  throw new Error(`Couldn't change “${f.name}”.`);
}

/** Take stored files away. A failure is logged: their rows are already gone. */
export async function dropFiles(client, paths) {
  if (!client || !paths.length) return;
  paths.forEach((p) => links.delete(p));
  const { error } = await client.storage.from(ACTIVITY_FILE_BUCKET).remove(paths);
  if (error) console.warn('[files] could not remove:', error.message);
}
