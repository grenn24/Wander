import test from 'node:test';
import assert from 'node:assert/strict';
import { currencyOf, money } from '../lib/util.js';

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

test('money keeps to the currency’s own minor unit, and drops a fraction that rounds away', () => {
  // The machine's locale decides the symbol ("¥" or "JP¥"), so only the digits are compared.
  const digits = (s) => s.replace(/[^\d.,]/g, '');
  // Yen and won have no minor unit: an average is still whole yen (the budget's per-day figure).
  assert.equal(digits(money(49981.43, 'JPY')), digits(money(49981, 'JPY')));
  assert.doesNotMatch(money(174934.5, 'KRW'), /[.,]\d{1,2}$/);
  // Two places where there is a fraction, none for whole amounts.
  assert.match(money(10.5, 'USD'), /10[.,]50/);
  assert.doesNotMatch(money(10, 'USD'), /10[.,]00/);
  assert.doesNotMatch(money(12.001, 'USD'), /[.,]00/);
  // Three for the dinar.
  assert.match(money(1.2345, 'KWD'), /1[.,]23[45]/);
});
