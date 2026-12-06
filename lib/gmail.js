import { accessToken, connection, holds, calendarConfigured } from './googleCal.js';
import { MAIL_ID, mailParts, readMessage, mailForModel } from './gmailText.js';
import {
  ASKS_MAIL, MAIL_FUNCTION, MAIL_SEARCH, MAIL_SEARCHES, MAIL_NOTICES, MailStop, searchLoosening, distinctEmails,
} from './mailTool.js';

export { mailForModel, MAIL_ID } from './gmailText.js';

/**
 * Gmail, read only, server side only: what the trip Assistant reads when it
 * is asked about something in somebody's inbox — a hotel confirmation, a
 * ticket, a booking reference.
 *
 * It rides on the Google connection (lib/googleCal.js, GMAIL_SCOPE). Only the
 * person asking is ever read, never anyone else on the trip, and only on a
 * search the model makes for their question. Nothing here is stored: the
 * emails go to the model for that one answer.
 *
 * Bounded: a handful of messages per search, each cut short, and their HTML
 * reduced to text. A newsletter's markup is not worth the tokens, and a whole
 * inbox is not the Assistant's business.
 */

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const PER_SEARCH = 5;

/** Whether the Assistant may offer to read this person's email. */
export async function mailConnected(userId) {
  if (!calendarConfigured()) return false;
  try {
    return holds(await connection(userId), 'gmail');
  } catch {
    return false;
  }
}

/** Google said no, and connecting again would not change its mind. */
export class MailUnavailable extends Error {
  constructor(message) {
    super(message);
    this.code = 'mail_unavailable';
  }
}

async function call(token, path, signal) {
  const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  const err = body.error || {};
  const why = [err.status, ...((err.errors || []).map((e) => e.reason)),
    ...((err.details || []).map((d) => d.reason))].filter(Boolean).join(' ');
  /*
   * A 403 is not always a lost permission. The Gmail API switched off in the
   * Google Cloud project answers 403 too, and sending someone round the
   * consent screen for that would only bring them back to the same refusal.
   */
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(why)) {
    throw new MailUnavailable('The Gmail API is not enabled for this app yet.');
  }
  if (res.status === 401 || (res.status === 403 && /insufficient|PERMISSION_DENIED|forbidden/i.test(why))) {
    const e = new Error('Gmail needs connecting again.');
    e.code = 'reconnect';
    throw e;
  }
  throw new Error(err.message || `Gmail returned ${res.status}`);
}

// Read for one search before the five are kept, copies of one email left out (distinctEmails).
const LISTED = 10;

async function emailsMatching(token, query, signal) {
  const q = new URLSearchParams({ q: String(query || '').slice(0, 300), maxResults: String(LISTED) });
  const listed = await call(token, `/messages?${q}`, signal);
  const ids = (listed.messages || []).slice(0, LISTED).map((m) => m.id).filter(Boolean);
  const got = await Promise.all(ids.map((id) => call(token, `/messages/${encodeURIComponent(id)}?format=full`, signal)
    .then(readMessage)
    .catch(() => null)));
  const unique = distinctEmails(got, LISTED);
  // More than the five match: older ones the model cannot see unless it narrows the search.
  return { emails: unique.slice(0, PER_SEARCH), more: unique.length > PER_SEARCH || !!listed.nextPageToken };
}

/**
 * The emails a Gmail search turns up, newest first, at most five, and the
 * search that found them. `query` is Gmail's own search syntax. One that finds
 * nothing is tried once more without its filters, OR chains and dates
 * (searchLoosening, lib/mailTool.js), and then `query` is that looser one.
 */
export async function searchMail(userId, query, { signal } = {}) {
  const token = await accessToken(userId, 'gmail');
  return searchLoosening(query, (q) => emailsMatching(token, q, signal));
}

/**
 * Their inbox for one answer of the day's line or the command bar
 * (lib/mailTool.js), or null when what they wrote does not mention it. Only
 * for the first round: an answer to a question is the details, typed.
 * `tools` goes to askJson (lib/ai.js), through emailsFor; `emails()` is every
 * email the searches read, for it to choose from. Whether Gmail is connected
 * is asked now, and only matters if the model searches: a search that cannot
 * happen ends the answer with a MailStop.
 */
export function mailFor(userId, words, { signal } = {}) {
  if (!userId || !ASKS_MAIL.test(String(words || ''))) return null;
  const connected = mailConnected(userId);
  const read = [];
  let searches = 0;
  return {
    tools: {
      defs: [MAIL_FUNCTION],
      most: MAIL_SEARCHES,
      async run(name, raw) {
        if (name !== MAIL_SEARCH.name) return 'There is no such tool.';
        if (!(await connected)) throw new MailStop(MAIL_NOTICES.off);
        if (searches >= MAIL_SEARCHES) return 'No more searches. Answer with what you have.';
        searches += 1;
        let args = null;
        try { args = JSON.parse(raw || '{}'); } catch { /* cut off mid-call */ }
        const query = String((args && args.query) || '').trim().slice(0, 300);
        if (!query) return 'The search was empty. Search again with words to look for.';
        try {
          const found = await searchMail(userId, query, { signal });
          read.push(...found.emails);
          return mailForModel(query, found.emails, { ran: found.query, more: found.more });
        } catch (e) {
          if (signal && signal.aborted) throw e;
          console.warn('[mail] search failed:', (e && e.message) || e);
          throw new MailStop(e && e.code === 'reconnect' ? MAIL_NOTICES.reconnect
            : e instanceof MailUnavailable ? MAIL_NOTICES.unavailable : MAIL_NOTICES.failed);
        }
      },
    },
    searched: () => searches,
    emails: () => read.slice(),
  };
}

/** One email by its id, as the model reads one (readMessage). Null when it is not there. */
export async function readMail(userId, id, { signal } = {}) {
  if (!MAIL_ID.test(String(id || ''))) return null;
  const token = await accessToken(userId, 'gmail');
  try {
    return readMessage(await call(token, `/messages/${encodeURIComponent(id)}?format=full`, signal));
  } catch (e) {
    if (e.code === 'reconnect' || e instanceof MailUnavailable) throw e;
    return null;
  }
}

/** A part's bytes: in the message already when small, else fetched by its attachment id. */
async function partBytes(token, id, piece, signal) {
  if (piece.data) return Buffer.from(piece.data, 'base64url');
  if (!piece.attachmentId) return Buffer.alloc(0);
  const got = await call(token, `/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(piece.attachmentId)}`, signal);
  return Buffer.from(String(got.data || ''), 'base64url');
}

/*
 * What an email as a PDF may bring of its own pictures, encoded: under
 * Vercel's 4.5 MB response with the HTML beside it. Pictures from anywhere
 * else are never fetched — that would tell the sender it was opened.
 */
const PICTURE_ROOM = 3 * 1024 * 1024;

/**
 * An email laid out to be printed (lib/mailPdf.js draws it): its headers,
 * HTML and text whole, the names of its files, and the pictures its HTML
 * shows by Content-ID, as data URLs. Read fresh: Gmail's attachment ids do
 * not stay the same from one read to the next.
 */
export async function printableMail(userId, id, { signal } = {}) {
  if (!MAIL_ID.test(String(id || ''))) return null;
  const token = await accessToken(userId, 'gmail');
  let msg;
  try {
    msg = await call(token, `/messages/${encodeURIComponent(id)}?format=full`, signal);
  } catch (e) {
    if (e.code === 'reconnect' || e instanceof MailUnavailable) throw e;
    return null;
  }
  const m = mailParts(msg);
  const pictures = {};
  let room = PICTURE_ROOM;
  for (const p of m.inline) {
    if (!/^image\/(png|jpe?g|gif|webp|bmp)$/.test(p.mime) || p.size > room) continue;
    // eslint-disable-next-line no-await-in-loop
    const bytes = await partBytes(token, id, p, signal).catch(() => Buffer.alloc(0));
    const url = bytes.length ? `data:${p.mime};base64,${bytes.toString('base64')}` : '';
    if (!url || url.length > room) continue;
    room -= url.length;
    pictures[p.cid] = url;
  }
  return {
    id: m.id,
    from: m.from,
    to: m.to,
    cc: m.cc,
    date: m.date,
    subject: m.subject,
    html: m.html.slice(0, 600000),
    text: (m.plain || (m.html ? '' : m.snippet)).slice(0, 200000),
    files: m.attachments.map((a) => a.name),
    pictures,
  };
}

/**
 * One of an email's own files — the e-ticket PDF on a booking email — found
 * by its part id, with its name, type and bytes. Null when it is not there.
 */
export async function mailAttachment(userId, id, part, { signal } = {}) {
  if (!MAIL_ID.test(String(id || '')) || !/^[0-9.]{1,20}$/.test(String(part || ''))) return null;
  const token = await accessToken(userId, 'gmail');
  let msg;
  try {
    msg = await call(token, `/messages/${encodeURIComponent(id)}?format=full`, signal);
  } catch (e) {
    if (e.code === 'reconnect' || e instanceof MailUnavailable) throw e;
    return null;
  }
  const hit = mailParts(msg).attachments.find((a) => a.part === String(part));
  if (!hit) return null;
  return { name: hit.name, mime: hit.mime, size: hit.size, bytes: await partBytes(token, id, hit, signal) };
}
