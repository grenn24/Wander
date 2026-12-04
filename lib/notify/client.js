import { authHeader } from '@/lib/supabase';

/*
 * What the browser's two places for email notifications share: Settings →
 * Notifications (components/NotificationSettings.jsx, the account's settings
 * and every trip's switch) and Trip settings → Notifications
 * (components/TripNotifications.jsx, that trip's switch alone).
 */

// Which day the briefing comes on, beside the time it comes at. Off is the
// briefing's own switch. (Stored as 'morning' and 'evening', or 'off':
// lib/notify/schedule.js says why.)
export const BRIEFING_DAYS = [
  { value: 'morning', label: 'On the day' },
  { value: 'evening', label: 'The day before' },
];

// A change saved in one place is told to the other over this channel, in
// this tab or another one: { kind: 'settings', settings, uid } or
// { kind: 'trip', tripId, notify, uid }.
export const NOTIFY_CHANNEL = 'wander-notify';

// The account's settings, through app/api/notify (no browser reads the table).
export async function notifyApi(method, body) {
  const res = await fetch('/api/notify', {
    method,
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, json };
}
