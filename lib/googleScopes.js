/**
 * Which Google services Wander uses for someone, worked out from the scope
 * string kept in their google_tokens row (lib/googleCal.js). Pure, so the
 * rules can be tested without a database or Google.
 *
 * Calendar and Gmail are scopes on ONE Google grant, and Google can only
 * revoke a grant whole. So the stored `scope` is what Wander USES, not
 * everything Google granted: disconnecting one service takes its scopes out
 * of the row (Wander stops using them at once) and keeps the other. Only when
 * nothing is left in use is the grant revoked at Google.
 *
 * Because Google keeps the whole grant, a refresh or a new consent can report
 * a scope Wander was told to stop using. Those reports must never switch it
 * back on: a service comes back only when somebody connects it again.
 */

export const SERVICES = ['calendar', 'gmail'];

/** Which service one scope belongs to, or '' (openid, email, profile...). */
export function serviceOf(scope) {
  const s = String(scope || '');
  if (s.includes('/auth/calendar')) return 'calendar';
  if (s.includes('/auth/gmail')) return 'gmail';
  return '';
}

function split(scope) {
  return String(scope || '').split(/\s+/).filter(Boolean);
}

/**
 * Whether what we hold covers a service. A row from before Gmail, whose scope
 * was never written, was a calendar connection.
 */
export function holds(held, service) {
  if (!held) return false;
  const scope = String(held.scope || '');
  if (service === 'gmail') return scope.includes('gmail.readonly');
  return !scope || scope.includes('auth/calendar');
}

/** The services a held row is in use for. */
export function inUse(held) {
  return SERVICES.filter((s) => holds(held, s));
}

/**
 * The scope with one service's permissions taken out. Scopes that belong to
 * no service (openid, email) stay, so a row never empties into the legacy
 * "blank means calendar" reading by accident.
 */
export function without(scope, service) {
  return split(scope).filter((s) => serviceOf(s) !== service).join(' ');
}

/**
 * What to keep from a new grant: the scopes Google granted, limited to the
 * services that were asked for this time plus those already in use.
 *
 * Connecting asks Google with include_granted_scopes, so the grant comes back
 * with every scope it has ever had, including one somebody disconnected here.
 * `asked` is what the page asked for; when it is unknown (the browser could
 * not keep it across the trip to Google) the grant is taken as it is.
 */
export function keepFromGrant(granted, asked, held) {
  if (!String(asked || '').trim()) return String(granted || '');
  const want = new Set([...split(asked).map(serviceOf).filter(Boolean), ...inUse(held)]);
  return split(granted).filter((s) => {
    const svc = serviceOf(s);
    return !svc || want.has(svc);
  }).join(' ');
}
