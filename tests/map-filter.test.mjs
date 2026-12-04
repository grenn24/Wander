import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actKey, bmKey, showsStop, showsBookmark, toggleKey, hiddenCount, oneEmoji, categoryLabel,
} from '../lib/mapFilter.js';

test('nothing hidden shows everything', () => {
  assert.equal(showsStop([], { category: 'food' }), true);
  assert.equal(showsBookmark([], { category_id: null }), true);
  assert.equal(showsStop(undefined, { category: 'food' }), true);
});

test('an activity is hidden by its category or by hiding every activity', () => {
  assert.equal(showsStop([actKey('food')], { category: 'food' }), false);
  assert.equal(showsStop([actKey('food')], { category: 'sightseeing' }), true);
  assert.equal(showsStop(['stops'], { category: 'sightseeing' }), false);
  // No category reads as "other", as everywhere else.
  assert.equal(showsStop([actKey('other')], { category: '' }), false);
});

test('a bookmark is hidden by its category, by "no category", or by hiding every bookmark', () => {
  assert.equal(showsBookmark([bmKey('c1')], { category_id: 'c1' }), false);
  assert.equal(showsBookmark([bmKey('c1')], { category_id: 'c2' }), true);
  assert.equal(showsBookmark([bmKey(null)], { category_id: null }), false);
  assert.equal(showsBookmark([bmKey(null)], { category_id: 'c1' }), true);
  assert.equal(showsBookmark(['bookmarks'], { category_id: 'c1' }), false);
  // Hiding bookmarks leaves activities alone, and the other way round.
  assert.equal(showsStop(['bookmarks'], { category: 'food' }), true);
  assert.equal(showsBookmark(['stops'], { category_id: null }), true);
});

test('toggling a key puts it in or takes it out once', () => {
  assert.deepEqual(toggleKey([], 'stops', false), ['stops']);
  assert.deepEqual(toggleKey(['stops'], 'stops', true), []);
  assert.deepEqual(toggleKey(['stops'], 'stops', false), ['stops']);
});

test('the count says how many things are hidden, ignoring categories under a hidden kind and gone ones', () => {
  const ids = { actIds: ['food', 'sightseeing'], bmIds: ['c1', 'c2'] };
  assert.equal(hiddenCount([], ids), 0);
  assert.equal(hiddenCount([actKey('food')], ids), 1);
  assert.equal(hiddenCount(['stops', actKey('food')], ids), 1);
  assert.equal(hiddenCount([bmKey('c1'), bmKey(null)], ids), 2);
  assert.equal(hiddenCount([bmKey('deleted')], ids), 0);
  assert.equal(hiddenCount(['bookmarks', bmKey('c1'), 'stops'], ids), 2);
});

test('an emoji is the last one typed, whole, and nothing else counts', () => {
  assert.equal(oneEmoji('🍜'), '🍜');
  assert.equal(oneEmoji('🍜☕'), '☕');
  assert.equal(oneEmoji('🇯🇵'), '🇯🇵');
  assert.equal(oneEmoji('👨‍👩‍👧'), '👨‍👩‍👧');
  assert.equal(oneEmoji('🛍️'), '🛍️');
  assert.equal(oneEmoji('a'), '');
  assert.equal(oneEmoji('7'), '');
  assert.equal(oneEmoji('  '), '');
});

test('a category is written emoji first', () => {
  assert.equal(categoryLabel({ emoji: '🍜', name: 'Ramen' }), '🍜 Ramen');
  assert.equal(categoryLabel({ emoji: '', name: 'Later' }), 'Later');
  assert.equal(categoryLabel(null), 'No category');
});
