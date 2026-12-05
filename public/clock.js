/**
 * How a time of day is written: '12h' (2:30pm, 9am, Wander's own way and the
 * default) or '24h' (14:30, 09:00). Settings → Preferences → 24-hour time.
 *
 * Kept on the account (user_metadata.clock, as the currency is), so it
 * follows the person to every device and to what the server writes for them:
 * the Assistant is told it, the daily email is drawn with it. The server is
 * always handed it explicitly. In the browser AppProvider sets it for the
 * page (setClock) before anything under it is drawn, so fmtTime and all that
 * is built on it read it without being told. A copy kept on the device
 * (storedClock) serves the pages with no account behind them: a guide, the
 * offline copy.
 */

export const CLOCK_KEY = 'wander:clock';

const valid = (c) => (c === '24h' ? '24h' : '12h');

/** The person's choice, from their account. */
export function clockOf(user) {
  return valid(user && user.user_metadata && user.user_metadata.clock);
}

let current = '12h';

/*
 * This page's clock. Browser only: on the server a module is shared by every
 * request, and one person's choice would become the next person's.
 */
export function setClock(clock) {
  if (typeof window === 'undefined') return;
  current = valid(clock);
}

export function currentClock() {
  return current;
}

/** What this device last showed, for a page with no account behind it. */
export function storedClock() {
  try { return valid(window.localStorage.getItem(CLOCK_KEY)); } catch { return '12h'; }
}

export function storeClock(clock) {
  try { window.localStorage.setItem(CLOCK_KEY, valid(clock)); } catch { /* storage blocked */ }
}

const two = (n) => String(n).padStart(2, '0');

/* Hours and minutes as a time of day: 9am, 2:30pm; 09:00, 14:30. */
function write(h, m, clock) {
  const hh = ((h % 24) + 24) % 24;
  if (clock === '24h') return `${two(hh)}:${two(m)}`;
  const base = hh % 12 === 0 ? 12 : hh % 12;
  return `${base}${m ? `:${two(m)}` : ''}${hh < 12 ? 'am' : 'pm'}`;
}

/** 'HH:MM' or 'HH:MM:SS', as a time is kept, the way the person reads it; '' if it is not one. */
export function clockTime(t, clock = current) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  if (!m) return '';
  return write(Number(m[1]), Number(m[2]), valid(clock));
}

/** A Date's time of day on this device, the person's way. */
export function clockAt(date, clock = current) {
  return write(date.getHours(), date.getMinutes(), valid(clock));
}

/** A moment as a date and a time of day on this device: "5 Dec 2026, 2:30pm". */
export function clockStamp(date, clock = current) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}, ${clockAt(d, clock)}`;
}

/** What an empty time box shows. */
export function clockExample(clock = current) {
  return valid(clock) === '24h' ? '09:30' : '9:30am';
}

/*
 * Times inside words: an answer from the Assistant, a guide, a note. Written
 * either way, each is put the person's way, so a 24-hour reader never meets
 * 2:30pm and a 12-hour reader never meets 14:30. Only what is plainly a time
 * of day, in three shapes, tried in this order at each place:
 *
 *   1. a range sharing one am/pm: 9–11am, 10:30-1pm
 *   2. a time with am/pm: 9am, 2:30 PM, 7 p.m.
 *   3. a time without: 14:30, 09:00, 8:00
 *
 * Left alone: part of a word, a figure or an address (T14:30, 1:23:45, a
 * link's ?t=10:30), a zone's offset (UTC+09:00, GMT-05:00), and a duration
 * (1:30 hours, 0:45 min).
 */
const RANGE = String.raw`(\d{1,2})(?::([0-5]\d))?(\s?[-–—]\s?)(\d{1,2})(?::([0-5]\d))?\s?([ap])(?:\.m\.?|m)(?![a-z])`;
const MERIDIEM = String.raw`(\d{1,2})(?::([0-5]\d))?\s?([ap])(?:\.m\.?|m)(?![a-z])`;
const BARE = String.raw`([01]?\d|2[0-3]):([0-5]\d)(?![\d:]|\s?(?:h|hrs?|hours?|mins?|minutes?)\b)`;
const TIMES = new RegExp(`${RANGE}|${MERIDIEM}|${BARE}`, 'gi');

// What may not come just before a time: a letter or digit (a word, a figure),
// a colon or a point (a longer figure), the marks of an address, a plus.
const GLUED = /[\w:.\/#=@+]/;

const hour24 = (h, mer) => (Number(h) % 12) + (/p/i.test(mer) ? 12 : 0);

export function clockText(text, clock = current) {
  if (!text || typeof text !== 'string' || !/\d/.test(text)) return text;
  const c = valid(clock);
  return text.replace(TIMES, (match, ...g) => {
    const at = g[g.length - 2];
    const whole = g[g.length - 1];
    const before = whole[at - 1] || '';
    if (GLUED.test(before)) return match;
    // An offset: the minus in GMT-05:00, as against the dash in 10:00-12:00.
    if (before === '-' && /[A-Za-z]/.test(whole[at - 2] || '')) return match;

    const [h1, m1, dash, h2, m2, mer, h, m, mer1, bh, bm] = g;
    if (h2 !== undefined) {
      if (Number(h1) > 12 || Number(h2) < 1 || Number(h2) > 12) return match;
      const end = hour24(h2, mer);
      let start = hour24(h1, mer);
      // 11–1pm is 11am to 1pm: a start after the end is the other half of the day.
      if (start * 60 + Number(m1 || 0) > end * 60 + Number(m2 || 0)) start = (start + 12) % 24;
      return `${write(start, Number(m1 || 0), c)}${dash}${write(end, Number(m2 || 0), c)}`;
    }
    if (h !== undefined) {
      const n = Number(h);
      if (n > 23) return match;
      // 14:30pm says the hour twice; the hour wins.
      return write(n > 12 ? n : hour24(n, mer1), Number(m || 0), c);
    }
    return write(Number(bh), Number(bm), c);
  });
}

/* How a model is told to write times for this reader. What it writes is put right on screen as well (clockText). */
export function clockRule(clock) {
  return valid(clock) === '24h'
    ? 'In what you write to them, put times of day on the 24-hour clock, like 09:30 and 14:30, never with am or pm.'
    : 'In what you write to them, put times of day on the 12-hour clock, lower case with no space, like 9:30am and 2pm, never on the 24-hour clock.';
}

/*
 * The same for Markdown drawn by react-markdown: a rehype plugin rewriting
 * the words, never code (a map or places block is JSON the app reads, and
 * goes through clockText on its own) nor an address, which is an attribute.
 */
export function clockRehype() {
  const walk = (node, code) => {
    if (node.type === 'text') {
      if (!code) node.value = clockText(node.value);
      return;
    }
    const inCode = code || (node.type === 'element' && (node.tagName === 'code' || node.tagName === 'pre'));
    (node.children || []).forEach((child) => walk(child, inCode));
  };
  return (tree) => walk(tree, false);
}
