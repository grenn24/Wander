/*
 * Sending one email.
 *
 * In production through Resend (RESEND_API_KEY, and MAIL_FROM, an address on
 * the domain verified there: "Wander <briefing@wander.hoodiheng.com>"). A
 * plain fetch, no SDK. The notification_log key goes with each send as
 * Resend's Idempotency-Key, so a send retried after the function died between
 * Resend accepting it and the log saying so is not delivered twice.
 *
 * In development, with no Resend key, through the local Supabase stack's
 * Mailpit (MAILPIT_URL, its web address, e.g. http://127.0.0.1:56324), whose
 * inbox shows exactly what would have gone out. Never in production.
 *
 * With neither, nothing can send, and the Settings page says email
 * notifications are not available rather than letting anyone turn them on.
 */

const RESEND = 'https://api.resend.com/emails';
const DEV_FROM = 'Wander <briefing@wander.localhost>';

export function transport() {
  if (process.env.RESEND_API_KEY && process.env.MAIL_FROM) return 'resend';
  if (process.env.MAILPIT_URL && process.env.NODE_ENV !== 'production') return 'mailpit';
  return '';
}

/** "Wander <a@b.c>" as { name, email }. */
export function parseFrom(from) {
  const m = /^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from || '');
  if (m) return { name: m[1].replace(/^"|"$/g, ''), email: m[2] };
  return { name: '', email: String(from || '').trim() };
}

/**
 * { to, subject, html, text, headers, key } → { ok, id } or
 * { ok: false, error, retry } (retry: worth trying again on the next run).
 */
export async function sendMail({ to, subject, html, text, headers = {}, key = '' }) {
  const via = transport();
  if (!via) return { ok: false, error: 'No way to send email is set up.', retry: false };
  if (!to) return { ok: false, error: 'No address.', retry: false };

  try {
    if (via === 'resend') {
      const res = await fetch(RESEND, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key.slice(0, 256) } : {}),
        },
        body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, html, text, headers }),
        signal: AbortSignal.timeout(10000),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.id) return { ok: true, id: json.id };
      // The key was used in the last day with a different body: only a send
      // retried after its run died does that (lib/notify/log.js), so Resend
      // already has this email. Sending again would be the duplicate.
      if (res.status === 409 && json.name === 'invalid_idempotent_request') {
        return { ok: true, id: null };
      }
      // The same key still in flight elsewhere: try again on the next run.
      if (res.status === 409 && json.name === 'concurrent_idempotent_requests') {
        return { ok: false, error: 'Already being sent.', retry: true };
      }
      return {
        ok: false,
        error: String(json.message || json.name || `Resend answered ${res.status}`).slice(0, 300),
        retry: res.status === 429 || res.status >= 500,
      };
    }

    const from = parseFrom(process.env.MAIL_FROM || DEV_FROM);
    const res = await fetch(`${process.env.MAILPIT_URL.replace(/\/$/, '')}/api/v1/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        From: { Email: from.email, Name: from.name },
        To: [{ Email: to }],
        Subject: subject, HTML: html, Text: text, Headers: headers,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.ID) return { ok: true, id: json.ID };
    return { ok: false, error: `Mailpit answered ${res.status}`, retry: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 300), retry: true };
  }
}
