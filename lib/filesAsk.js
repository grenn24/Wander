import { stopTokens, stopFor } from './tripAsk.js';
import { fileType, MAX_FILE_BYTES } from './activityFiles.js';
import { MAIL_ID } from './gmailText.js';

/*
 * The trip Assistant and the files on a trip's stops: what it is told about
 * them, the tool it changes them with, and that tool's call made safe to show.
 *
 * Pure, like lib/deskAsk.js, so the tests reach it without a server. The
 * route reads the files with the asker's own session; the card
 * (components/AskFiles.jsx) applies the changes in the browser, with that
 * same session, once the traveller says so.
 */

export const MAX_FILE_CHANGES = 12;

/** A token per file, the way stops have theirs: a prefix of the id. */
export const fileTokens = (files) => stopTokens(files);

/** The file a token names, if it is still on the trip. */
export const fileFor = (files, token) => stopFor(files, token);

const extOf = (name) => {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
};

/** "PDF", "JPG": a file's kind as people say it. */
const kindOf = (f) => {
  const ext = extOf(f && f.name);
  return ext ? (ext === 'jpeg' ? 'JPG' : ext.toUpperCase()) : 'file';
};

/**
 * Each stop's files, as the trip context lists them under the stop: name,
 * kind and token. Files on stops that are gone are left out.
 */
export function filesByStop(files) {
  const token = fileTokens(files);
  const out = new Map();
  (files || []).forEach((f) => {
    if (!f || !f.activity_id || f.uploading) return;
    if (!out.has(f.activity_id)) out.set(f.activity_id, []);
    out.get(f.activity_id).push(`"${String(f.name || '').slice(0, 80)}" (${kindOf(f)}, file ${token(f)})`);
  });
  return out;
}

/**
 * A file name that can be saved: no folders, no control characters, not too
 * long, and the extension it needs to open as what it is.
 */
export function cleanFileName(name, ext = '') {
  let n = String(name || '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/^[.\s]+/, '')) return '';
  n = n.replace(/^\.+/, '');
  const want = String(ext || '').toLowerCase();
  if (want && extOf(n) !== want) n = `${n.replace(/\.+$/, '')}.${want}`;
  if (n.length > 120) {
    const tail = extOf(n) ? `.${extOf(n)}` : '';
    n = `${n.slice(0, 120 - tail.length).trim()}${tail}`;
  }
  return n;
}

export const FILES_TOOL = {
  type: 'function',
  name: 'change_files',
  description: 'Attach files to the trip\'s stops, or rename, move or remove files already attached. attach_sent: a photo or file the traveller sent in this chat. attach_email: an email from their Gmail, saved as a PDF. attach_email_file: one of an email\'s own attachments, such as the e-ticket PDF. The app shows the traveller the changes and saves nothing until they approve.',
  strict: true,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'changes'],
    properties: {
      summary: { type: 'string', description: 'One short line saying what this does.' },
      changes: {
        type: 'array',
        description: `At most ${MAX_FILE_CHANGES}.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'stop', 'file', 'sent', 'email', 'attachment', 'name'],
          properties: {
            action: { type: 'string', enum: ['attach_sent', 'attach_email', 'attach_email_file', 'rename', 'move', 'remove'] },
            stop: { type: 'string', description: 'The stop\'s token: where the file goes (attach_*, move). Empty otherwise.' },
            file: { type: 'string', description: 'An attached file\'s token (rename, move, remove). Empty otherwise.' },
            sent: { type: 'string', description: 'attach_sent: the name of the photo or file they sent, as written in the chat. Empty otherwise.' },
            email: { type: 'string', description: 'attach_email, attach_email_file: the email id search_email gave. Empty otherwise.' },
            attachment: { type: 'string', description: 'attach_email_file: the attachment\'s file name, exactly as listed. Empty otherwise.' },
            name: { type: 'string', description: 'rename: the new name. attach_*: a short, clear name for the saved file ("JR booking, Tokyo to Kyoto"), or empty to keep its own.' },
          },
        },
      },
    },
  },
};

const short = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const stopOf = (a) => ({ id: a.id, title: short(a.title, 120) || 'Untitled stop', day: a.day || '' });

/**
 * A change_files call, checked against the trip as it is and the emails read
 * for it (`emails`: id → readMessage's email), as the card shows it. Changes
 * that name nothing real are left out, each with a short reason.
 */
export function cleanFilesCall(args, { activities = [], files = [], emails = new Map() } = {}) {
  const items = [];
  const skipped = [];
  const list = Array.isArray(args && args.changes) ? args.changes : [];
  const seen = new Set();
  for (const c of list) {
    if (items.length >= MAX_FILE_CHANGES) break;
    if (!c || typeof c !== 'object') continue;
    const action = String(c.action || '');
    const stop = c.stop ? stopFor(activities, c.stop) : null;
    const file = c.file ? fileFor(files, c.file) : null;
    const renamed = short(c.name, 160);

    if (action === 'attach_sent') {
      const sent = short(c.sent, 160);
      if (!stop || !sent) { skipped.push(sent ? `${sent}: no such stop` : 'A sent file with no name'); continue; }
      const own = extOf(sent);
      const name = cleanFileName(renamed || sent, own) || sent;
      items.push({ action: 'attach', source: 'sent', sent, name, stop: stopOf(stop) });
    } else if (action === 'attach_email' || action === 'attach_email_file') {
      const id = String(c.email || '').trim();
      const email = MAIL_ID.test(id) ? emails.get(id) : null;
      if (!email) { skipped.push('An email that could not be found'); continue; }
      if (!stop) { skipped.push(`${short(email.subject, 60)}: no such stop`); continue; }
      const from = { id, subject: short(email.subject, 200), from: short(email.from, 200), date: short(email.date, 80) };
      if (action === 'attach_email') {
        const key = `email:${id}:${stop.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const name = cleanFileName(renamed || email.subject || 'Email', 'pdf') || 'Email.pdf';
        items.push({ action: 'attach', source: 'email', email: from, name, stop: stopOf(stop) });
        continue;
      }
      const want = short(c.attachment, 200);
      const pool = Array.isArray(email.attachments) ? email.attachments : [];
      const hit = pool.find((a) => a.name === want)
        || pool.find((a) => a.name.toLowerCase() === want.toLowerCase())
        || (pool.length === 1 && !want ? pool[0] : null);
      if (!hit) { skipped.push(`${want || 'An attachment'}: not on that email`); continue; }
      const mime = fileType({ name: hit.name, type: hit.mime });
      if (!mime) { skipped.push(`${hit.name}: that kind of file can't be attached`); continue; }
      if (hit.size > MAX_FILE_BYTES) { skipped.push(`${hit.name}: over 20 MB`); continue; }
      const key = `part:${id}:${hit.part}:${stop.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const name = cleanFileName(renamed || hit.name, extOf(hit.name)) || hit.name;
      items.push({
        action: 'attach', source: 'email_file', email: from, part: hit.part, mime, size: hit.size, name, stop: stopOf(stop),
      });
    } else if (action === 'rename' || action === 'move' || action === 'remove') {
      if (!file) { skipped.push('A file that is no longer on the trip'); continue; }
      if (seen.has(`file:${file.id}`)) continue;
      const on = activities.find((a) => a.id === file.activity_id);
      const was = {
        id: file.id, name: file.name, mime: file.mime || '', on: on ? stopOf(on) : null,
      };
      if (action === 'remove') {
        seen.add(`file:${file.id}`);
        items.push({ action: 'remove', file: was });
      } else if (action === 'rename') {
        const name = cleanFileName(renamed, extOf(file.name));
        if (!name || name === file.name) { skipped.push(`${file.name}: no new name`); continue; }
        seen.add(`file:${file.id}`);
        items.push({ action: 'rename', file: was, name });
      } else {
        if (!stop) { skipped.push(`${file.name}: no such stop`); continue; }
        if (stop.id === file.activity_id && !renamed) continue;
        seen.add(`file:${file.id}`);
        const name = renamed ? cleanFileName(renamed, extOf(file.name)) : '';
        items.push({
          action: 'move', file: was, stop: stopOf(stop), ...(name && name !== file.name ? { name } : {}),
        });
      }
    }
  }
  return {
    type: 'files',
    summary: short(args && args.summary, 200),
    items,
    ...(skipped.length ? { skipped: skipped.slice(0, 6) } : {}),
  };
}

/** The email ids a call names, to read before it is checked. */
export function emailsNamed(args) {
  const list = Array.isArray(args && args.changes) ? args.changes : [];
  return [...new Set(list
    .filter((c) => c && /^attach_email/.test(String(c.action || '')))
    .map((c) => String(c.email || '').trim())
    .filter((id) => MAIL_ID.test(id)))].slice(0, MAX_FILE_CHANGES);
}

/** One change in words, for the card and for the chat's history. */
export function describeFileChange(it) {
  if (!it) return '';
  const on = (s) => (s ? `“${s.title}”` : 'its stop');
  if (it.action === 'attach') {
    const what = it.source === 'email' ? `the email “${it.email.subject}” as a PDF`
      : it.source === 'email_file' ? `“${it.name}” from the email “${it.email.subject}”`
        : `“${it.name}”`;
    return `Attach ${what} to ${on(it.stop)}`;
  }
  if (it.action === 'rename') return `Rename “${it.file.name}” to “${it.name}”`;
  if (it.action === 'move') return `Move “${it.file.name}” from ${on(it.file.on)} to ${on(it.stop)}${it.name ? `, as “${it.name}”` : ''}`;
  if (it.action === 'remove') return `Remove “${it.file.name}” from ${on(it.file.on)}`;
  return '';
}
