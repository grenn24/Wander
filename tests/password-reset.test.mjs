import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_PASSWORD, RESET_PATH, isResetReturn, readAuthArrival, passwordProblem, passwordFault, hasPassword,
} from '../lib/passwordReset.js';

test('a reset link comes back to the Account page, marked as a reset', () => {
  assert.equal(RESET_PATH, '/account?password=reset');
  assert.equal(isResetReturn('?password=reset'), true);
  assert.equal(isResetReturn('?password=reset&x=1'), true);
  assert.equal(isResetReturn(''), false);
  assert.equal(isResetReturn('?password=resetx'), false);
});

test('the link fragment says whether a reset worked, before the SDK clears it', () => {
  const ok = '#access_token=a.b.c&expires_in=3600&refresh_token=r&token_type=bearer&type=recovery';
  assert.deepEqual(readAuthArrival(ok), { recovery: true, error: '' });
  assert.deepEqual(readAuthArrival('#access_token=a&type=signup'), { recovery: false, error: '' });
  assert.deepEqual(readAuthArrival(''), { recovery: false, error: '' });
  assert.deepEqual(readAuthArrival('#features'), { recovery: false, error: '' });
  const expired = readAuthArrival('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
  assert.equal(expired.recovery, false);
  assert.match(expired.error, /expired/);
  assert.match(readAuthArrival('#error=server_error').error, /did not work/);
});

test('a new password is long enough and typed the same twice', () => {
  assert.equal(MIN_PASSWORD, 8);
  assert.match(passwordProblem('short', 'short'), /at least 8/);
  assert.match(passwordProblem('long enough', 'long enougH'), /do not match/);
  assert.equal(passwordProblem('long enough', 'long enough'), '');
  assert.equal(passwordProblem('long enough'), '');
});

test("Supabase's refusals are said plainly", () => {
  assert.match(passwordFault({ code: 'same_password', message: 'New password should be different from the old password.' }), /already your password/);
  assert.match(passwordFault({ message: 'New password should be different from the old password.' }), /already your password/);
  assert.match(passwordFault({ code: 'weak_password', message: 'Password is known to be weak' }), /longer or less common/);
  assert.match(passwordFault({ code: 'reauthentication_needed', message: 'x' }), /sign out and back in/);
  assert.match(passwordFault({ message: 'Failed to fetch' }), /Cannot reach/);
  assert.match(passwordFault(null), /Could not save/);
});

test('an account has a password when it signed up with email', () => {
  assert.equal(hasPassword({ identities: [{ provider: 'email' }] }), true);
  assert.equal(hasPassword({ identities: [{ provider: 'google' }] }), false);
  assert.equal(hasPassword({ identities: [{ provider: 'google' }, { provider: 'email' }] }), true);
  assert.equal(hasPassword({ identities: [], app_metadata: { provider: 'email' } }), true);
  assert.equal(hasPassword(null), false);
});
