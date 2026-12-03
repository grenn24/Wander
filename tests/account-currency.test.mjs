import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyOf } from '../lib/util.js';

test('a new trip starts in the currency chosen in Settings', () => {
  assert.equal(currencyOf({ user_metadata: { currency: 'JPY' } }), 'JPY');
});

test('SGD when nothing usable was chosen', () => {
  assert.equal(currencyOf(null), 'SGD');
  assert.equal(currencyOf({}), 'SGD');
  assert.equal(currencyOf({ user_metadata: {} }), 'SGD');
  // Not one the app can show money in.
  assert.equal(currencyOf({ user_metadata: { currency: 'XYZ' } }), 'SGD');
  assert.equal(currencyOf({ user_metadata: { currency: 'jpy' } }), 'SGD');
});
