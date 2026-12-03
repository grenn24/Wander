import { DEFAULT_TIME, validZone } from './schedule.js';
import { DEFAULT_THEME, isTheme } from './themes.js';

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
  { id: 'notes', label: 'Stop notes', sub: 'What you wrote on each stop.' },
  { id: 'trip_notes', label: 'Trip notes', sub: 'The trip’s own notes, from its Notes tab.' },
  { id: 'packing', label: 'Packing', sub: 'The packing list, ticked as it stands, in the first day’s briefing.' },
];
const SECTION_IDS = SECTIONS.map((s) => s.id);

export const DEFAULTS = {
  enabled: false,
  briefing: 'morning',
  briefing_hour: DEFAULT_TIME.morning.hour,
  briefing_minute: DEFAULT_TIME.morning.minute,
  sections: SECTION_IDS.slice(),
  email_theme: DEFAULT_THEME,
};

const isHour = (n) => Number.isInteger(n) && n >= 0 && n <= 23;
const isMinute = (n) => Number.isInteger(n) && n >= 0 && n <= 59;

/** The fields of a change the browser may make, checked; anything else is dropped. */
export function cleanSettings(patch, current = DEFAULTS) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const out = {};
  if (typeof p.enabled === 'boolean') out.enabled = p.enabled;
  if (['off', 'morning', 'evening'].includes(p.briefing)) out.briefing = p.briefing;
  if (isHour(p.briefing_hour)) out.briefing_hour = p.briefing_hour;
  if (isMinute(p.briefing_minute)) out.briefing_minute = p.briefing_minute;

  // Moving to the day or the day before (from the other, or switching the
  // briefing back on) while the time is still the other one's starting time
  // (7am, 8pm) takes this one's: 7am the day before is not what anyone meant.
  // A time someone chose stays as they chose it.
  const now = DEFAULT_TIME[out.briefing];
  const stale = Object.entries(DEFAULT_TIME).some(([mode, t]) => mode !== out.briefing
    && current.briefing_hour === t.hour && (current.briefing_minute || 0) === t.minute);
  if (out.briefing && out.briefing !== current.briefing && now && stale
    && out.briefing_hour === undefined && out.briefing_minute === undefined) {
    out.briefing_hour = now.hour;
    out.briefing_minute = now.minute;
  }

  if (Array.isArray(p.sections)) out.sections = SECTION_IDS.filter((id) => p.sections.includes(id));
  if (isTheme(p.email_theme)) out.email_theme = p.email_theme;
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
    briefing_minute: r.briefing_minute || 0,
    sections: SECTION_IDS.filter((id) => (r.sections || []).includes(id)),
    email_theme: isTheme(r.email_theme) ? r.email_theme : DEFAULT_THEME,
    email: (user && user.email) || '',
    confirmed,
    pending: !!r.enabled && !confirmed,
  };
}
