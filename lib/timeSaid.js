/**
 * Whether the traveller said a time themselves.
 *
 * The travel check (lib/travelFit.js) moves a stop that cannot be reached in
 * time, but only one whose time a model chose: "dinner at 7" is the
 * traveller's, and moving it to 7:20 because the train is slow would be
 * overruling them. A model says which are theirs too (`time_given`), and this
 * is the check on it, from their own words: "9:30", "9.30am", "0930", "9 pm",
 * "at 7", "from 9 to 11am", "noon".
 */

const pad = (n) => String(n).padStart(2, '0');

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NTH = '\\d{1,2}(?:st|nd|rd|th)?';
const RANGE = '\\s*(?:-|–|to|until|till|and|&)\\s*(?:the\\s+)?';
// The number stops here, and is not an hour after all: "dec 6 9:30", "dec 6 to 8pm".
const ENDS = '(?![\\d:]|\\.\\d|\\s*[ap]\\.?m\\b)';
/** "6 to 8 December", "Dec 6-8", "8th", "day 3", "days 3 to 5": numbers that are days. */
const DATES = new RegExp([
  `\\b${NTH}(?:${RANGE}${NTH})?\\s*(?:of\\s+)?${MONTH}\\b`,
  `\\b${MONTH}\\.?\\s+${NTH}(?:${RANGE}${NTH})?${ENDS}`,
  `\\bdays\\s+\\d{1,2}(?:${RANGE}\\d{1,2})?${ENDS}`,
  `\\bday\\s+\\d{1,2}${ENDS}`,
  '\\b\\d{1,2}(?:st|nd|rd|th)\\b',
].join('|'), 'g');

/** Every clock time in some words, as a Set of "HH:MM". */
export function timesIn(text) {
  const out = new Set();
  const s = String(text || '').toLowerCase().normalize('NFKC').replace(DATES, ' , ');
  // With no am or pm, "at 7" may be either: both count as said.
  const add = (hour, minute, half) => {
    const h = Number(hour);
    const m = Number(minute || 0);
    if (h > 23 || m > 59) return;
    if (half && h >= 1 && h <= 12) {
      out.add(`${pad((h % 12) + (half === 'p' ? 12 : 0))}:${pad(m)}`);
      return;
    }
    out.add(`${pad(h)}:${pad(m)}`);
    if (h >= 1 && h < 12) out.add(`${pad(h + 12)}:${pad(m)}`);
  };
  // 9:30, 9.30am, 19h30. Not a price, a date or part of a longer number.
  for (const m of s.matchAll(/(?<![\d.:/$€£¥-])(\d{1,2})[:.h](\d{2})(?![\d/]|[.-]\d)\s*(?:([ap])\.?m\b)?/g)) add(m[1], m[2], m[3]);
  // 9am, 9 pm.
  for (const m of s.matchAll(/(?<![\d.:/])(\d{1,2})\s*([ap])\.?m\b/g)) add(m[1], 0, m[2]);
  // "9-11am" and "9 to 11am": the first hour takes the second's half, or morning.
  for (const m of s.matchAll(/(?<![\d.:/])(\d{1,2})\s*(?:-|–|to|until|till)\s*\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b/g)) add(m[1], 0, '');
  // "at 7", "move it to 8", "around 6": an hour alone needs a word that makes it one.
  for (const m of s.matchAll(/\b(?:at|(?<!\bup )to|by|from|around|about|before|after|until|till|@)\s*(\d{1,2})(?![\d:.h/%]|\s*(?:[ap]\.?m\b|min|h(?:ou)?rs?\b|days?|nights?|weeks?|months?|people|pax|adults|kids|guests|stops|places|cities|things|activities|of us|euro|yen|usd|sgd|km|m\b))/g)) add(m[1], 0, '');
  // 0930 and 1930hrs, only where something says it is a time.
  for (const m of s.matchAll(/\b(?:at|by|from|around|about|until|till|@)\s*([01]\d|2[0-3])([0-5]\d)\b|\b([01]\d|2[0-3])([0-5]\d)\s*h(?:ou)?rs?\b/g)) {
    out.add(`${m[1] || m[3]}:${m[2] || m[4]}`);
  }
  if (/\b(noon|midday)\b/.test(s)) out.add('12:00');
  return out;
}

/** Whether `time` ("09:30", or Postgres's "09:30:00") is in their words. */
export function timeSaid(text, time) {
  const t = String(time || '').slice(0, 5);
  return /^\d{2}:\d{2}$/.test(t) && timesIn(text).has(t);
}

const squash = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Whether a new entry's time is the traveller's, as it was written and before
 * any flight or train on it was matched: booked, on a service they named by
 * number, in their own words, or marked `time_given` by the model that read
 * them. Any other time is a model's, and may move.
 */
export function theirTime(entry, said = '') {
  if (!entry) return false;
  const code = squash((entry.details || {}).code);
  return !!String(entry.booking_ref || '').trim() || (!!code && squash(said).includes(code))
    || entry.time_given === true || timeSaid(said, entry.start_time);
}
