import test from 'node:test';
import assert from 'node:assert/strict';
import { describePlan, planDeletion } from '../lib/accountDeletion.js';

const owned = [
  { id: 'solo', name: 'Kyoto alone', deleted_at: null },
  { id: 'shared', name: 'Tokyo with friends', deleted_at: null },
  { id: 'gone', name: 'Old trip', deleted_at: '2026-10-01T00:00:00Z' },
];
// Earliest first, as the route asks for them.
const members = [
  { trip_id: 'shared', user_id: 'alex', display_name: 'Alex', email: 'alex@example.com' },
  { trip_id: 'shared', user_id: 'sam', display_name: 'Sam', email: 'sam@example.com' },
  { trip_id: 'gone', user_id: 'sam', display_name: 'Sam', email: 'sam@example.com' },
];

test('a shared trip goes to whoever joined it first; a trip only you are on goes', () => {
  const plan = planDeletion({ owned, members });
  assert.deepEqual(plan.handed, [
    { id: 'shared', name: 'Tokyo with friends', to: 'alex', toName: 'Alex' },
  ]);
  assert.deepEqual(plan.removed.map((t) => t.id), ['solo', 'gone']);
});

test('a trip already deleted is not handed on, even when it was shared', () => {
  const plan = planDeletion({ owned, members });
  assert.equal(plan.removed.find((t) => t.id === 'gone').hidden, true);
  assert.ok(!plan.handed.some((t) => t.id === 'gone'));
});

test('a member with no name is called by their address', () => {
  const plan = planDeletion({
    owned: [{ id: 't', name: 'T', deleted_at: null }],
    members: [{ trip_id: 't', user_id: 'x', display_name: '', email: 'kim@example.com' }],
  });
  assert.equal(plan.handed[0].toName, 'kim');
});

test('the confirmation names trips, and leaves out ones already deleted', () => {
  const shown = describePlan(planDeletion({
    owned, members, joined: [{ id: 'theirs', name: 'Seoul (Sam’s)' }],
  }));
  assert.deepEqual(shown, {
    handed: [{ name: 'Tokyo with friends', toName: 'Alex' }],
    removed: [{ name: 'Kyoto alone' }],
    left: [{ name: 'Seoul (Sam’s)' }],
  });
});
