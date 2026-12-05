import test from 'node:test';
import assert from 'node:assert/strict';
import {
  holds, inUse, without, keepFromGrant, serviceOf,
} from '../lib/googleScopes.js';

const CAL = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events';
const MAIL = 'https://www.googleapis.com/auth/gmail.readonly';
const ID = 'openid https://www.googleapis.com/auth/userinfo.email';
const BOTH = `${ID} ${CAL} ${MAIL}`;

test('each scope belongs to its service, and sign-in scopes to none', () => {
  assert.equal(serviceOf('https://www.googleapis.com/auth/calendar.events'), 'calendar');
  assert.equal(serviceOf(MAIL), 'gmail');
  assert.equal(serviceOf('openid'), '');
  assert.equal(serviceOf('https://www.googleapis.com/auth/userinfo.email'), '');
});

test('a row from before scopes were kept is a calendar connection only', () => {
  assert.deepEqual(inUse({ scope: '' }), ['calendar']);
  assert.deepEqual(inUse(null), []);
});

test('disconnecting Gmail keeps the calendar', () => {
  const scope = without(BOTH, 'gmail');
  assert.equal(holds({ scope }, 'gmail'), false);
  assert.equal(holds({ scope }, 'calendar'), true);
  assert.ok(scope.includes('calendar.events'), 'write access to the calendar stays');
});

test('disconnecting the calendar keeps Gmail, and is not read as an old calendar row', () => {
  const scope = without(BOTH, 'calendar');
  assert.equal(holds({ scope }, 'calendar'), false);
  assert.equal(holds({ scope }, 'gmail'), true);
  assert.notEqual(scope, '');
  // Even with no sign-in scopes beside it, Gmail alone is not blank.
  const bare = without(`${CAL} ${MAIL}`, 'calendar');
  assert.equal(holds({ scope: bare }, 'calendar'), false);
  assert.equal(holds({ scope: bare }, 'gmail'), true);
});

test('a new grant does not switch back on a service disconnected here', () => {
  // Gmail was disconnected, the calendar is reconnected: Google answers with
  // the whole grant, Gmail included.
  const held = { scope: `${ID} ${CAL}` };
  const scope = keepFromGrant(BOTH, CAL, held);
  assert.equal(holds({ scope }, 'calendar'), true);
  assert.equal(holds({ scope }, 'gmail'), false);
});

test('connecting one service keeps the one already in use', () => {
  const held = { scope: `${ID} ${CAL}` };
  const scope = keepFromGrant(BOTH, MAIL, held);
  assert.equal(holds({ scope }, 'calendar'), true);
  assert.equal(holds({ scope }, 'gmail'), true);
});

test('a scope unticked on Google’s screen is not kept, even if asked for', () => {
  const scope = keepFromGrant(`${ID} ${CAL}`, `${CAL} ${MAIL}`, null);
  assert.equal(holds({ scope }, 'calendar'), true);
  assert.equal(holds({ scope }, 'gmail'), false);
});

test('when the page could not say what it asked for, the grant is taken as it is', () => {
  assert.equal(keepFromGrant(BOTH, '', { scope: `${ID} ${CAL}` }), BOTH);
});
