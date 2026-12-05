import { accessToken, connection, holds, calendarConfigured } from './googleCal.js';
import { readMessage } from './gmailText.js';

export { mailForModel } from './gmailText.js';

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

/**
 * The emails a Gmail search turns up, newest first, at most five. `query` is
 * Gmail's own search syntax (from:, subject:, after:, has:attachment).
 */
export async function searchMail(userId, query, { signal } = {}) {
  const token = await accessToken(userId, 'gmail');
  const q = new URLSearchParams({ q: String(query || '').slice(0, 300), maxResults: String(PER_SEARCH) });
  const listed = await call(token, `/messages?${q}`, signal);
  const ids = (listed.messages || []).slice(0, PER_SEARCH).map((m) => m.id).filter(Boolean);
  const got = await Promise.all(ids.map((id) => call(token, `/messages/${encodeURIComponent(id)}?format=full`, signal)
    .then(readMessage)
    .catch(() => null)));
  return got.filter(Boolean);
}
