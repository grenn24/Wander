import { DEFAULT_HOUR, HOURS, validZone } from './schedule.js';

/*
 * A person's email settings (public.notification_settings), as the Settings
 * page sees them and as the server takes them back.
 *
 * The table is the server's alone (RLS on, no policies), so the browser
 * changes it through app/api/notify, and this is the whitelist that route
 * puts every change through: a field that is not named here is dropped, and
 * whether the address is confirmed is never something the browser can say.
 */

export const SECTIONS = [
  { id: 'bookings', label: 'Bookings', sub: 'Flight and train numbers, seats, check-in times and booking refs.' },
  { id: 'weather', label: 'Weather', sub: 'The forecast where the day starts.' },
  { id: 'notes', label: 'Notes', sub: 'What you wrote on each stop.' },
  { id: 'packing', label: 'Packing', sub: 'What is still to pack, in the first day’s briefing.' },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);

export const DEFAULTS = {
  enabled: false,
  briefing: 'morning',
  briefing_hour: DEFAULT_HOUR.morning,
  sections: SECTION_IDS.slice(),
};

/** The fields of a change the browser may make, checked; anything else is dropped. */
export function cleanSettings(patch, current = DEFAULTS) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const out = {};
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
  if (['off', 'morning', 'evening'].includes(p.briefing)) out.briefing = p.briefing;
  if (Number.isInteger(p.briefing_hour) && p.briefing_hour >= 0 && p.briefing_hour <= 23) {
    out.briefing_hour = p.briefing_hour;
  }
  // A new mode keeps the hour only if that mode offers it: 7pm is not a morning.
  const mode = out.briefing || current.briefing;
  const hour = out.briefing_hour ?? current.briefing_hour;
  if (HOURS[mode] && !HOURS[mode].includes(hour)) out.briefing_hour = DEFAULT_HOUR[mode];
  if (Array.isArray(p.sections)) out.sections = SECTION_IDS.filter((id) => p.sections.includes(id));
  if (typeof p.timezone === 'string' && validZone(p.timezone)) out.timezone = p.timezone;
  return out;
}

/** Whether Google has vouched for this account's address (a Google sign-in). */
export function verifiedByGoogle(user) {
  const email = String((user && user.email) || '').toLowerCase();
  if (!email) return false;
  return ((user && user.identities) || []).some((i) => i && i.provider === 'google'
    && String((i.identity_data && i.identity_data.email) || '').toLowerCase() === email
    && (i.identity_data.email_verified === true || i.identity_data.email_verified === 'true'));
}

/** Whether the row's confirmation is for the address the account has now. */
export function isConfirmed(row, user) {
  return !!(row && row.confirmed_at && row.email && user && user.email
    && row.email.toLowerCase() === user.email.toLowerCase());
}

/** What the Settings page is told: the settings, and where the address stands. */
export function settingsView(row, user) {
  const r = { ...DEFAULTS, ...(row || {}) };
  const confirmed = isConfirmed(row, user);
  return {
    enabled: !!r.enabled,
    briefing: r.briefing,
    briefing_hour: r.briefing_hour,
    sections: SECTION_IDS.filter((id) => (r.sections || []).includes(id)),
    email: (user && user.email) || '',
    confirmed,
    pending: !!r.enabled && !confirmed,
  };
}
