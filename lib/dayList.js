import { stayBefore } from './lodging.js';

/*
 * What the two writers for one day (the add line, the day's ideas) are told
 * about where the day starts. Both are given the day's stops by name and
 * time; neither could tell a checkout from any other stop, or knew which
 * hotel the first way of the morning starts from.
 */

/** The hotel they wake up in that day, as the page sends it. */
export function wakeAt(activities, day) {
  const stay = stayBefore(activities, day);
  return stay ? { title: stay.title, location: stay.location } : null;
}

/** " (check-out)" after a stay's name in the day's list, or nothing. */
export function phaseWord(phase) {
  return phase === 'check_in' ? ' (check-in)' : phase === 'check_out' ? ' (check-out)' : '';
}

/** That hotel as a line of the prompt, or '' when nobody knows of one. */
export function wakeLine(wake) {
  const text = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const title = text(wake && wake.title, 160);
  if (!title) return '';
  const where = text(wake.location, 160);
  return `They wake up at: ${title}${where ? ` @ ${where}` : ''}`;
}
