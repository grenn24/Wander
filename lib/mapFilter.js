/*
 * What the trip map shows: its own things, filtered.
 *
 * The map holds two kinds of the trip's own places — the activities on its
 * days, and the bookmarks kept beside them — and either can be narrowed by
 * category. What is left out is a list of keys, so "show everything" is the
 * empty list, and a category added later is shown until someone hides it:
 *
 *   'stops'          every activity
 *   'act:<id>'       activities of one category (lib/util CATEGORIES)
 *   'bookmarks'      every bookmark
 *   'bm:<id>'        bookmarks in one of the trip's categories
 *   'bm:none'        bookmarks in no category
 *
 * The day being shown is a separate choice, and bookmarks have none: they
 * show on every day.
 */

export const actKey = (category) => `act:${category || 'other'}`;
export const bmKey = (categoryId) => `bm:${categoryId || 'none'}`;

/** Whether an activity is shown, by its category. */
export function showsStop(hidden, a) {
  if (!hidden || !hidden.length) return true;
  return !hidden.includes('stops') && !hidden.includes(actKey(a && a.category));
}

/** Whether a bookmark is shown, by its category. */
export function showsBookmark(hidden, b) {
  if (!hidden || !hidden.length) return true;
  return !hidden.includes('bookmarks') && !hidden.includes(bmKey(b && b.category_id));
}

/** Every activity shown again, bookmarks left as they were. */
export function withStops(hidden) {
  return (hidden || []).filter((k) => k !== 'stops' && !k.startsWith('act:'));
}

/** One key put in or taken out. */
export function toggleKey(hidden, key, show) {
  const list = (hidden || []).filter((k) => k !== key);
  return show ? list : [...list, key];
}

/**
 * How many things the filter is hiding, for its button: a whole kind counts
 * once, however many categories it has; categories count under a kind that
 * is shown. Keys for categories that no longer exist count for nothing.
 */
export function hiddenCount(hidden, { actIds = [], bmIds = [] } = {}) {
  if (!hidden || !hidden.length) return 0;
  let n = 0;
  if (hidden.includes('stops')) n += 1;
  else n += actIds.filter((id) => hidden.includes(actKey(id))).length;
  if (hidden.includes('bookmarks')) n += 1;
  else n += [...bmIds, null].filter((id) => hidden.includes(bmKey(id))).length;
  return n;
}

/*
 * Kept for the trip in this browser tab, so moving to the itinerary and back,
 * or reloading, does not put back what was just hidden. Only for the tab: a
 * filter that outlived it would leave the map looking empty a week later.
 */
const storeKey = (tripId) => `wander:map-filter:${tripId}`;

export function readFilter(tripId) {
  if (!tripId || typeof sessionStorage === 'undefined') return [];
  try {
    const list = JSON.parse(sessionStorage.getItem(storeKey(tripId)) || '[]');
    return Array.isArray(list) ? list.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

export function writeFilter(tripId, hidden) {
  if (!tripId || typeof sessionStorage === 'undefined') return;
  try {
    if (hidden && hidden.length) sessionStorage.setItem(storeKey(tripId), JSON.stringify(hidden));
    else sessionStorage.removeItem(storeKey(tripId));
  } catch {
    // Private mode or a full store: the filter still works for this visit.
  }
}

/*
 * Emoji for the trip's usual kinds of place, first in the picker ahead of
 * every other emoji (lib/emojiData.js).
 */
export const EMOJI_CHOICES = [
  // 35, and "no emoji" before them: nine across, four rows, none left over.
  '⭐', '❤️', '📌', '🚩', '🍜', '🍣', '🍱', '🍕',
  '🍔', '☕', '🍰', '🍦', '🍸', '🍺', '🍷', '🛍️',
  '🎁', '🏛️', '⛩️', '🏯', '⛪', '🗼', '🌸', '🌳',
  '⛰️', '🏖️', '🎡', '🎢', '🎭', '🎨', '🎵', '📸',
  '🌃', '🏨', '♨️',
];

/**
 * The emoji that answer a search, from groups of "emoji<tab>name<tab>keywords"
 * entries (lib/emojiData.js): every word typed must begin a word of the name
 * or the keywords, so "cat" finds a cat and not a location. Those whose name
 * matches come first, each half in keyboard order. At most `limit` of them.
 */
export function searchEmoji(groups, query, limit = 180) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length || !Array.isArray(groups)) return [];
  const named = [];
  const tagged = [];
  for (const g of groups) {
    for (const entry of g.emoji) {
      const [emoji, name, tags = ''] = entry.split('\t');
      const inName = ` ${name.replace(/[-:]/g, ' ')}`;
      const all = `${inName} ${tags.replace(/[-:]/g, ' ')}`;
      if (!terms.every((t) => all.includes(` ${t}`))) continue;
      (terms.every((t) => inName.includes(` ${t}`)) ? named : tagged).push({ emoji, name });
      if (named.length >= limit) return named;
    }
  }
  return named.concat(tagged).slice(0, limit);
}

/**
 * The emoji in what was typed: the last character as a person sees one (a
 * flag or a family is several code points), or '' for nothing. Letters and
 * digits are not emoji and give ''.
 */
export function oneEmoji(text) {
  const s = String(text || '').trim();
  if (!s) return '';
  let last = '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)) last = segment;
  } else {
    last = [...s].pop();
  }
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(last) ? last.slice(0, 16) : '';
}

/** A category as it is written: its emoji, then its name. */
export function categoryLabel(c) {
  if (!c) return 'No category';
  return [c.emoji, c.name].filter(Boolean).join(' ');
}
