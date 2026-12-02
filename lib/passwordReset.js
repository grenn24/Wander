/*
 * Setting a password, and finishing a reset.
 *
 * "Forgot password?" used to send a link that only signed the person in: the
 * app had nowhere to choose a new password, so the old one stayed and the next
 * sign-in failed the same way. The link now comes back to the Account page,
 * which has a Password card, and the card opens ready to take the new one.
 *
 * Pure parts only, so they can be tested without a browser.
 */

/** The shortest password the sign-up form and the Password card accept. */
export const MIN_PASSWORD = 8;

/** Where a reset link brings someone back to. */
export const RESET_PATH = '/account?password=reset';

/** Whether this address is the end of a reset link (its query, not its fragment, which the SDK clears). */
export function isResetReturn(search) {
  return new URLSearchParams(search || '').get('password') === 'reset';
}

/**
 * What an auth link's fragment says, read before the SDK takes it away.
 * `recovery` for a reset link that worked; `error` for one that did not
 * (expired, already used), in words for a person.
 */
export function readAuthArrival(hash) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const recovery = params.get('type') === 'recovery' && !!params.get('access_token');
  if (!params.get('error') && !params.get('error_code')) return { recovery, error: '' };
  const code = params.get('error_code') || '';
  const error = code === 'otp_expired'
    ? 'That link has expired or has already been used.'
    : 'That link did not work.';
  return { recovery: false, error };
}

/** Why a new password cannot be saved yet, or '' when it can. */
export function passwordProblem(password, again) {
  const p = String(password || '');
  if (p.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (again != null && p !== String(again)) return 'The two passwords do not match.';
  return '';
}

/** Supabase's refusal, in words for a person. */
export function passwordFault(error) {
  const code = (error && error.code) || '';
  const m = (error && error.message) || '';
  if (code === 'same_password' || /different from the old password/i.test(m)) {
    return 'That is already your password. Choose a different one.';
  }
  if (code === 'weak_password' || /weak|at least \d+ characters/i.test(m)) {
    return 'Choose a longer or less common password.';
  }
  if (code === 'reauthentication_needed' || code === 'reauth_nonce_missing' || /reauthenticat|recent login/i.test(m)) {
    return 'For your safety, sign out and back in, then set it again.';
  }
  if (/rate limit|too many/i.test(m)) return 'Too many attempts just now. Wait a minute and try again.';
  if (/failed to fetch|network/i.test(m)) return 'Cannot reach the server. Check your connection and try again.';
  return 'Could not save your password. Try again.';
}

/** Whether this account has a password already (signed up with email), or only Google. */
export function hasPassword(user) {
  const ids = (user && user.identities) || [];
  if (!ids.length) return !!(user && user.app_metadata && user.app_metadata.provider === 'email');
  return ids.some((i) => i.provider === 'email');
}
