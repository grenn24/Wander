import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateDays, isDue, previewDay, sendDate, validZone, zoneForDay } from '../lib/notify/schedule.js';
import { cleanSettings, isConfirmed, settingsView, verifiedByGoogle } from '../lib/notify/settings.js';
import { buildBriefing, flightStatusUrl, hasContent, pickPreview, richestDay } from '../lib/notify/briefing.js';
import { briefingEmail, cleanSubject, confirmEmail, dayGlance, emailDay, esc, weatherIcon } from '../lib/notify/email.js';
import { STOP_PICTURES, coverPicture, pictureUrl, placePicture } from '../lib/notify/pictures.js';
import { readForecast, weatherPoint } from '../lib/notify/weather.js';
import { parseFrom, sendMail } from '../lib/notify/mailer.js';
import { missingTable } from '../lib/notify/log.js';
import { THEMES, themeFor } from '../lib/notify/themes.js';
import { renderBriefing } from '../lib/notify/render.js';

const trip = { id: 't1', name: 'Hakone & Kyoto', destination: 'Japan', start_date: '2026-12-14', end_date: '2026-12-18', timezone: 'Asia/Tokyo' };
const flight = { id: 'f1', day: '2026-12-14', start_time: '07:05:00', end_time: null, title: 'Flight to Tokyo',
  category: 'transport', subtype: 'flight', booking_ref: 'ABC123', sort_order: 0,
  details: { code: 'JL712', from: 'SIN', to: 'NRT', seat: '32A', departure_timezone: 'Asia/Singapore' } };
const hotel = { id: 'h1', day: '2026-12-14', title: 'Hotel Gracery', category: 'lodging', location: 'Shinjuku, Tokyo',
  lat: 35.69, lng: 139.70, booking_ref: 'HG-9', cost: 0, sort_order: 1,
  details: { check_in_date: '2026-12-14', check_out_date: '2026-12-16', check_in_time: '15:00', check_out_time: '11:00' } };
const temple = { id: 'a1', day: '2026-12-16', start_time: '09:00:00', end_time: '10:30:00', title: 'Sensō-ji <early>',
  category: 'sightseeing', location: 'Asakusa', lat: 35.71, lng: 139.79, notes: 'Go before the crowds & buy omamori', sort_order: 0 };
const stall = { id: 'a2', day: '2026-12-16', start_time: null, title: 'Melon pan stall', category: 'food',
  parent_id: 'a1', sort_order: 1 };

// ------------------------------------------------------------- schedule ---
test('a flight day is lived in the zone the first flight leaves from; other days in the trip zone', () => {
  const entries = [flight, hotel, temple];
  assert.equal(zoneForDay({ trip, entries, day: '2026-12-14' }), 'Asia/Singapore');
  assert.equal(zoneForDay({ trip, entries, day: '2026-12-16' }), 'Asia/Tokyo');
  assert.equal(zoneForDay({ trip: { ...trip, timezone: null }, entries, day: '2026-12-16', fallback: 'Europe/London' }), 'Europe/London');
});

test('no zone anywhere is no zone, never a guessed Tokyo', () => {
  assert.equal(zoneForDay({ trip: { ...trip, timezone: null }, entries: [], day: '2026-12-16' }), '');
  assert.equal(validZone('Not/AZone'), '');
  assert.equal(isDue({ mode: 'morning', hour: 7 }, '2026-12-16', '', new Date('2026-12-15T22:10:00Z')), false);
});

test('a morning briefing is due from its hour, on the clock where the day is, for three hours', () => {
  const s = { mode: 'morning', hour: 7 };
  // 07:10 in Tokyo is 22:10 UTC the day before.
  assert.equal(isDue(s, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T22:10:00Z')), true);
  assert.equal(isDue(s, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T21:50:00Z')), false);
  assert.equal(isDue(s, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-16T01:05:00Z')), false); // 10:05, past the window
  assert.equal(isDue(s, '2026-12-17', 'Asia/Tokyo', new Date('2026-12-15T22:10:00Z')), false); // wrong day
});

test('a time with minutes goes on the first run at or after it, never before', () => {
  const s = { mode: 'morning', hour: 6, minute: 40 };
  // 06:39 and 06:45 in Tokyo.
  assert.equal(isDue(s, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T21:39:00Z')), false);
  assert.equal(isDue(s, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T21:45:00Z')), true);
  // The day before, at 2:30pm.
  const before = { mode: 'evening', hour: 14, minute: 30 };
  assert.equal(isDue(before, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T05:30:00Z')), true);
  assert.equal(isDue(before, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T05:15:00Z')), false);
});

test('a briefing set just before midnight goes on the midnight run', () => {
  const late = { mode: 'morning', hour: 23, minute: 50 };
  // 00:00 on the 17th in Tokyo: the first run after 11:50pm on the 16th.
  assert.equal(isDue(late, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-16T15:00:00Z')), true);
  // 03:00 on the 17th: past its window.
  assert.equal(isDue(late, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-16T18:00:00Z')), false);
  // A 7am briefing is not due again at 7am the next day.
  const seven = { mode: 'morning', hour: 7, minute: 0 };
  assert.equal(isDue(seven, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-16T22:00:00Z')), false);
  // The day before at 11:50pm goes at midnight, as the day starts.
  const eve = { mode: 'evening', hour: 23, minute: 50 };
  assert.equal(isDue(eve, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T15:00:00Z')), true);
});

test('an evening briefing goes the evening before', () => {
  assert.equal(sendDate('evening', '2026-12-16'), '2026-12-15');
  assert.equal(isDue({ mode: 'evening', hour: 20 }, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T11:15:00Z')), true);
  assert.equal(isDue({ mode: 'off', hour: 20 }, '2026-12-16', 'Asia/Tokyo', new Date('2026-12-15T11:15:00Z')), false);
});

test('daylight saving does not move the hour', () => {
  // London: 07:00 is 07:00Z in winter and 06:00Z in summer.
  assert.equal(isDue({ mode: 'morning', hour: 7 }, '2026-01-10', 'Europe/London', new Date('2026-01-10T07:05:00Z')), true);
  assert.equal(isDue({ mode: 'morning', hour: 7 }, '2026-07-10', 'Europe/London', new Date('2026-07-10T06:05:00Z')), true);
  assert.equal(isDue({ mode: 'morning', hour: 7 }, '2026-07-10', 'Europe/London', new Date('2026-07-10T05:55:00Z')), false);
});

test('only trip days near today are looked at', () => {
  assert.deepEqual(candidateDays(trip, new Date('2026-12-10T12:00:00Z')), []);
  assert.deepEqual(candidateDays(trip, new Date('2026-12-13T12:00:00Z')), ['2026-12-14', '2026-12-15']);
  assert.deepEqual(candidateDays({ ...trip, end_date: null }, new Date('2026-12-14T12:00:00Z')), ['2026-12-14']);
});

test('a preview shows today on a trip that is on, else the next trip, else the latest', () => {
  const later = { ...trip, id: 't2', start_date: '2027-03-01', end_date: '2027-03-04' };
  assert.deepEqual(previewDay([later, trip], '2026-12-15'), { trip, day: '2026-12-15' });
  assert.deepEqual(previewDay([later, trip], '2026-12-01'), { trip, day: '2026-12-14' });
  assert.deepEqual(previewDay([later, trip], '2027-06-01'), { trip: later, day: '2027-03-01' });
  assert.equal(previewDay([{ id: 'x', start_date: null }], '2026-12-01'), null);
});

// ------------------------------------------------------------- settings ---
test('the browser cannot set what is not on the whitelist, confirmation above all', () => {
  const out = cleanSettings({ enabled: true, confirmed_at: '2026-01-01', email: 'x@y.z', token: 'a', user_id: 'b',
    sections: ['weather', 'bogus', 'notes'], timezone: 'Asia/Tokyo' });
  assert.deepEqual(out, { enabled: true, sections: ['weather', 'notes'], timezone: 'Asia/Tokyo' });
  assert.deepEqual(cleanSettings({ timezone: 'Mars/Olympus', briefing_hour: 25 }), {});
});

test('any time of day can be chosen, to the minute', () => {
  const cur = { briefing: 'morning', briefing_hour: 7, briefing_minute: 0 };
  assert.deepEqual(cleanSettings({ briefing_hour: 14, briefing_minute: 35 }, cur), { briefing_hour: 14, briefing_minute: 35 });
  assert.deepEqual(cleanSettings({ briefing_hour: 0, briefing_minute: 0 }, cur), { briefing_hour: 0, briefing_minute: 0 });
  assert.deepEqual(cleanSettings({ briefing_hour: 24, briefing_minute: 60 }, cur), {});
  assert.deepEqual(cleanSettings({ briefing_hour: 6.5, briefing_minute: '30' }, cur), {});
});

test('the day before starts at 8pm, but a time someone chose stays', () => {
  assert.deepEqual(cleanSettings({ briefing: 'evening' }, { briefing: 'morning', briefing_hour: 7, briefing_minute: 0 }),
    { briefing: 'evening', briefing_hour: 20, briefing_minute: 0 });
  assert.deepEqual(cleanSettings({ briefing: 'morning' }, { briefing: 'evening', briefing_hour: 20, briefing_minute: 0 }),
    { briefing: 'morning', briefing_hour: 7, briefing_minute: 0 });
  assert.deepEqual(cleanSettings({ briefing: 'evening' }, { briefing: 'morning', briefing_hour: 6, briefing_minute: 45 }),
    { briefing: 'evening' });
  assert.deepEqual(cleanSettings({ briefing: 'off' }, { briefing: 'morning', briefing_hour: 7, briefing_minute: 0 }),
    { briefing: 'off' });
  // Switched back on: the same, from the time it was left at.
  assert.deepEqual(cleanSettings({ briefing: 'morning' }, { briefing: 'off', briefing_hour: 20, briefing_minute: 0 }),
    { briefing: 'morning', briefing_hour: 7, briefing_minute: 0 });
  assert.deepEqual(cleanSettings({ briefing: 'evening' }, { briefing: 'off', briefing_hour: 20, briefing_minute: 0 }),
    { briefing: 'evening' });
  assert.deepEqual(cleanSettings({ briefing: 'morning' }, { briefing: 'off', briefing_hour: 19, briefing_minute: 15 }),
    { briefing: 'morning' });
});

test('a confirmation is for one address; changing the account address needs it again', () => {
  const user = { email: 'Me@Example.com' };
  assert.equal(isConfirmed({ confirmed_at: 'x', email: 'me@example.com' }, user), true);
  assert.equal(isConfirmed({ confirmed_at: 'x', email: 'old@example.com' }, user), false);
  assert.equal(isConfirmed({ confirmed_at: null, email: 'me@example.com' }, user), false);
  assert.equal(settingsView({ enabled: true, confirmed_at: null }, user).pending, true);
  assert.equal(settingsView(null, user).enabled, false);
});

test('Google vouches for an address only when it is the same one, verified', () => {
  const g = (email, verified) => ({ email: 'me@gmail.com', identities: [{ provider: 'google', identity_data: { email, email_verified: verified } }] });
  assert.equal(verifiedByGoogle(g('me@gmail.com', true)), true);
  assert.equal(verifiedByGoogle(g('other@gmail.com', true)), false);
  assert.equal(verifiedByGoogle(g('me@gmail.com', false)), false);
  assert.equal(verifiedByGoogle({ email: 'me@x.com', identities: [{ provider: 'email', identity_data: { email: 'me@x.com', email_verified: true } }] }), false);
});

// ------------------------------------------------------------- briefing ---
test('a checkout morning is in the briefing although no row is dated that day', () => {
  const m = buildBriefing({ trip, activities: [flight, hotel, temple, stall], day: '2026-12-16', sections: ['bookings', 'notes'] });
  assert.equal(m.dayNumber, 3);
  assert.equal(m.dayCount, 5);
  assert.deepEqual(m.stops.map((s) => [s.time, s.label, s.title]), [
    ['9am', '', 'Sensō-ji <early>'],
    ['11am', 'Checkout', 'Hotel Gracery'],
  ]);
  assert.equal(m.stops[0].end, '10:30am');
  assert.deepEqual(m.stops[0].kids.map((k) => k.title), ['Melon pan stall']);
  assert.equal(m.stops[1].ref, 'HG-9');
});

test('times from Postgres keep their minutes, and bookings show the flight line', () => {
  const m = buildBriefing({ trip, activities: [flight, hotel], day: '2026-12-14', sections: ['bookings'] });
  assert.equal(m.stops[0].time, '7:05am');
  assert.equal(m.stops[0].line, 'JL712 · SIN → NRT · Seat 32A');
  assert.equal(m.stops[0].ref, 'ABC123');
});

test('sections that are off leave their parts out', () => {
  const m = buildBriefing({ trip, activities: [flight, temple], day: '2026-12-14', sections: [], weather: { summary: 'Clear' },
    packing: [{ label: 'Adapter', packed: false }] });
  assert.equal(m.stops[0].line, '');
  assert.equal(m.stops[0].ref, '');
  assert.equal(m.weather, null);
  assert.deepEqual(m.unpacked, []);
});

test('what is still to pack is in the first day only', () => {
  const packing = [{ label: 'Adapter', packed: false }, { label: 'Passport', packed: true }];
  assert.deepEqual(buildBriefing({ trip, activities: [], packing, day: '2026-12-14', sections: ['packing'] }).unpacked, ['Adapter']);
  assert.deepEqual(buildBriefing({ trip, activities: [], packing, day: '2026-12-15', sections: ['packing'] }).unpacked, []);
});

test('the packing list is shown as it stands: to pack empty, packed ticked', () => {
  const packing = [{ label: 'Adapter', packed: false }, { label: 'Passport', packed: true }, { label: 'Socks', packed: false }];
  const m = buildBriefing({ trip, activities: [], packing, day: '2026-12-14', sections: ['packing'] });
  assert.deepEqual(m.packed, ['Passport']);
  const { html, text } = briefingEmail(m, { links: { ...links, packing: 'https://w.test/trips/t1/packing' } });
  assert.ok(html.includes('2 of 3 still to pack'));
  // Two empty boxes and one ticked; the packed thing is struck through.
  assert.equal(html.split('class="w-bx"').length - 1, 2);
  assert.equal(html.split('&#10003;').length - 1, 1);
  assert.ok(/line-through;">Passport</.test(html));
  assert.ok(!/line-through;">Adapter</.test(html));
  assert.ok(text.includes('[ ] Adapter\n[ ] Socks\n[x] Passport'));
  // A list all packed says so; a long one stops at a dozen and says how many more.
  const all = buildBriefing({ trip, activities: [], packing: [{ label: 'Passport', packed: true }, { label: 'Hat', packed: true }],
    day: '2026-12-14', sections: ['packing'] });
  assert.ok(briefingEmail(all, { links }).html.includes('All 2 packed'));
  const long = Array.from({ length: 15 }, (_, i) => ({ label: `Thing ${i + 1}`, packed: false }));
  const lm = briefingEmail(buildBriefing({ trip, activities: [], packing: long, day: '2026-12-14', sections: ['packing'] }), { links });
  assert.ok(lm.html.includes('Thing 12<') && !lm.html.includes('Thing 13<'));
  assert.ok(lm.html.includes('and 3 more to pack') && lm.text.includes('and 3 more to pack'));
});

test('the trip’s own notes come with their lines, cut short past a length', () => {
  const notes = 'Rail pass in the blue folder\r\n\r\n\r\n- Hotel wifi: <gracery>\n- Cash for the onsen  & lockers\n\n';
  const m = buildBriefing({ trip: { ...trip, notes }, activities: [temple], day: '2026-12-16', sections: ['trip_notes'] });
  assert.equal(m.tripNotes, 'Rail pass in the blue folder\n\n- Hotel wifi: <gracery>\n- Cash for the onsen & lockers');
  const { html, text } = briefingEmail(m, { links: { ...links, notes: 'https://w.test/trips/t1/notes' } });
  assert.ok(html.includes('>Trip notes</div>'));
  // Markdown, drawn: the list a list, the HTML in it shown as the text it is.
  assert.ok(html.includes('<div style="margin:0;">Rail pass in the blue folder</div><ul style="margin:10px 0 0;padding:0 0 0 24px;">'
    + '<li style="margin:2px 0;">Hotel wifi: &lt;gracery&gt;</li><li style="margin:2px 0;">Cash for the onsen &amp; lockers</li></ul>'));
  assert.ok(html.includes('href="https://w.test/trips/t1/notes"') && html.includes('>Open the trip notes</a>'));
  assert.ok(text.includes('Trip notes\nRail pass in the blue folder\n\n- Hotel wifi: <gracery>'));
  assert.ok(text.includes('Open the trip notes: https://w.test/trips/t1/notes'));
  // Off, or nothing written: no block.
  const off = buildBriefing({ trip: { ...trip, notes }, activities: [temple], day: '2026-12-16', sections: [] });
  assert.equal(off.tripNotes, '');
  assert.ok(!briefingEmail(off, { links }).html.includes('Trip notes'));
  assert.ok(!briefingEmail(buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: ['trip_notes'] }), { links }).html.includes('Trip notes'));
  // Long notes stop at 14 lines or 700 characters.
  const many = Array.from({ length: 20 }, (_, i) => `Line ${i + 1}`).join('\n');
  const cut = buildBriefing({ trip: { ...trip, notes: many }, activities: [], day: '2026-12-16', sections: ['trip_notes'] }).tripNotes;
  assert.equal(cut.split('\n').length, 15);
  assert.ok(cut.endsWith('Line 14\n…'));
  const wall = buildBriefing({ trip: { ...trip, notes: 'x'.repeat(2000) }, activities: [], day: '2026-12-16', sections: ['trip_notes'] }).tripNotes;
  assert.equal(wall.length, 700);
  assert.ok(wall.endsWith('…'));
});

test('an empty day with no weather has nothing to say', () => {
  assert.equal(hasContent(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: [] })), false);
  assert.equal(hasContent(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: ['weather'], weather: { summary: 'Rain' } })), true);
  // The trip's notes are the same every day: on their own they are no reason to send.
  assert.equal(hasContent(buildBriefing({ trip: { ...trip, notes: 'Bring cash' }, activities: [], day: '2026-12-15', sections: ['trip_notes'] })), false);
});

// ---------------------------------------------------------------- email ---
const links = { trip: 'https://w.test/trips/t1/itinerary', settings: 'https://w.test/account?section=notifications',
  unsubscribe: 'https://w.test/notifications?unsubscribe=tok', oneClick: 'https://w.test/api/notify/link?do=unsubscribe&t=tok' };

test('everything a person wrote is escaped in the HTML', () => {
  const m = buildBriefing({ trip: { ...trip, name: 'Trip <script>alert(1)</script>' }, activities: [temple], day: '2026-12-16', sections: ['notes'] });
  const { html, text } = briefingEmail(m, { links });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('Trip &lt;script&gt;'));
  assert.ok(html.includes('Sensō-ji &lt;early&gt;'));
  assert.ok(html.includes('Go before the crowds &amp; buy omamori'));
  assert.ok(text.includes('Sensō-ji <early>'));
  assert.equal(esc(`"'`), '&quot;&#39;');
});

test('the subject is one line, and says today or tomorrow', () => {
  const m = buildBriefing({ trip: { ...trip, name: 'Kyoto\r\nBcc: x@y.z' }, activities: [], day: '2026-12-16', sections: [] });
  assert.equal(briefingEmail(m, { links }).subject, 'Today: Day 3 of Kyoto Bcc: x@y.z');
  assert.equal(briefingEmail(m, { links, mode: 'evening' }).subject, 'Tomorrow: Day 3 of Kyoto Bcc: x@y.z');
  assert.equal(cleanSubject('a\nb'), 'a b');
});

test('every briefing says how to change it and how to stop it', () => {
  const m = buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: [] });
  const { html, text } = briefingEmail(m, { links });
  for (const url of [links.trip, links.settings, links.unsubscribe]) {
    assert.ok(html.includes(esc(url)), url);
    assert.ok(text.includes(url), url);
  }
});

test('each stop opens in Wander, a place on Wander’s map, a flight its status', () => {
  const plinks = { ...links, map: 'https://w.test/trips/t1/map', packing: 'https://w.test/trips/t1/packing' };
  const m = buildBriefing({ trip, activities: [flight, hotel, temple, stall], packing: [{ label: 'Adapter', packed: false }],
    day: '2026-12-14', sections: ['bookings', 'packing'] });
  const { html, text } = briefingEmail(m, { links: plinks });
  assert.ok(html.includes(esc(`${links.trip}?focus=f1`)));
  assert.ok(html.includes(esc(`${links.trip}?focus=h1`)), 'a check-in opens its stay');
  assert.ok(html.includes(`href="https://w.test/trips/t1/map?focus=h1"`));
  assert.ok(html.includes('>Show on map</a>'));
  assert.ok(html.includes(esc('https://www.google.com/search?q=JL712%20flight%20status')));
  assert.ok(html.includes('>Open the packing list</a>'));
  assert.ok(text.includes('Show on map: https://w.test/trips/t1/map?focus=h1'));
  assert.ok(text.includes('Flight status: https://www.google.com/search?q=JL712%20flight%20status'));
  assert.ok(text.includes('Open the packing list: https://w.test/trips/t1/packing'));
  // Each is a button, not a link inside a line of text.
  for (const label of ['Show on map', 'Flight status', 'Open the packing list']) {
    const a = html.slice(html.lastIndexOf('<a ', html.indexOf(`>${label}</a>`)), html.indexOf(`>${label}</a>`));
    assert.ok(a.includes('display:inline-block') && a.includes('border-radius:999px') && a.includes('text-decoration:none'), label);
  }
  assert.ok(!html.includes('text-decoration:underline'));
  // Nothing goes to Google Maps.
  assert.ok(!html.includes('google.com/maps') && !text.includes('google.com/maps'));
  // A flight's own row is not a place on the map: where to go is in its line.
  assert.ok(!html.includes('map?focus=f1'));
  // Nested stops open too; a stop with no point is not on the map.
  const day3 = briefingEmail(buildBriefing({ trip, activities: [temple, stall], day: '2026-12-16', sections: [] }), { links: plinks });
  assert.ok(day3.html.includes(esc(`${links.trip}?focus=a2`)));
  assert.ok(day3.html.includes('map?focus=a1'));
  assert.ok(!day3.html.includes('map?focus=a2'));
  // With no map link to give, there is none.
  assert.ok(!briefingEmail(buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: [] }), { links }).html.includes('Show on map'));
  // Without Bookings there is no status; with nothing planned, a way to plan it.
  assert.ok(!briefingEmail(buildBriefing({ trip, activities: [flight], day: '2026-12-14', sections: [] }), { links }).html.includes('flight%20status'));
  assert.ok(briefingEmail(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: [] }), { links }).html.includes('Plan it in Wander'));
});

test('the preview shows the day with the most in it: bookings, notes, packing, then stops', () => {
  const sparse = { id: 't2', name: 'Next', start_date: '2026-12-10', end_date: '2026-12-11' };
  const data = new Map([
    ['t1', { activities: [flight, hotel, temple, stall], packing: [{ label: 'Adapter', packed: false }] }],
    ['t2', { activities: [{ id: 's1', day: '2026-12-10', title: 'Walk', category: 'sightseeing' }], packing: [] }],
  ]);
  // The 14th has bookings (the flight, the hotel's check-in) and packing; the
  // 16th has bookings (the checkout) and notes (the temple). Two kinds each,
  // and the 14th has more bookings: it wins, though t2 is sooner.
  assert.deepEqual(richestDay([sparse, trip], data, '2026-12-01'), { trip, day: '2026-12-14' });
  // Packed, the list still shows, ticked, and the 14th still wins.
  const packed = new Map(data).set('t1', { ...data.get('t1'), packing: [{ label: 'Adapter', packed: true }] });
  assert.equal(richestDay([sparse, trip], packed, '2026-12-01').day, '2026-12-14');
  // With no packing list, the 14th is down to one kind and the 16th, with two, wins.
  const unlisted = new Map(data).set('t1', { ...data.get('t1'), packing: [] });
  assert.equal(richestDay([sparse, trip], unlisted, '2026-12-01').day, '2026-12-16');
  // The trip's own notes are a kind of their own: a day of one walk with them
  // beats a sooner day of one walk without.
  const later = { id: 'l', name: 'Later', start_date: '2026-12-20', end_date: '2026-12-20' };
  const walks = new Map([['t2', data.get('t2')],
    ['l', { activities: [{ id: 'l1', day: '2026-12-20', title: 'Walk', category: 'sightseeing' }], packing: [] }]]);
  assert.equal(richestDay([sparse, later], walks, '2026-12-01').trip.id, 't2');
  assert.equal(richestDay([sparse, { ...later, notes: 'Bring cash' }], walks, '2026-12-01').trip.id, 'l');
  // Ties go to the soonest day still to come, then the latest one past.
  const a = { id: 'a', name: 'A', start_date: '2026-12-20', end_date: '2026-12-20' };
  const b = { id: 'b', name: 'B', start_date: '2026-12-05', end_date: '2026-12-05' };
  const c = { id: 'c', name: 'C', start_date: '2026-11-01', end_date: '2026-11-01' };
  const one = (id, day) => ({ activities: [{ id, day, title: 'x', category: 'food' }], packing: [] });
  const same = new Map([['a', one('a1', '2026-12-20')], ['b', one('b1', '2026-12-05')], ['c', one('c1', '2026-11-01')]]);
  assert.equal(richestDay([a, b, c], same, '2026-12-01').trip.id, 'b');
  assert.equal(richestDay([c, a], same, '2026-12-25').trip.id, 'a');
  // Nothing in any day: none, and the route falls back to the next trip.
  assert.equal(richestDay([sparse], new Map([['t2', { activities: [], packing: [] }]]), '2026-12-01'), null);
  assert.equal(richestDay([sparse], new Map(), '2026-12-01'), null);
});

test('the preview shows the trip and day picked, and the fullest day when none is', () => {
  const next = { id: 't2', name: 'Next', start_date: '2026-12-10', end_date: '2026-12-11' };
  const data = new Map([
    ['t1', { activities: [flight, hotel, temple, stall], packing: [] }],
    ['t2', { activities: [{ id: 's1', day: '2026-12-11', title: 'Walk', category: 'sightseeing' }], packing: [] }],
  ]);
  const today = '2026-12-01';
  // Nothing picked: the fullest day of all of them.
  assert.equal(pickPreview([next, trip], data, today).day, '2026-12-16');
  // A trip and a day of it: that day, even an empty one.
  assert.deepEqual(pickPreview([next, trip], data, today, { trip: 't1', day: '2026-12-15' }), { trip, day: '2026-12-15' });
  // A trip alone, or with a day not on it: that trip's own fullest day.
  assert.deepEqual(pickPreview([next, trip], data, today, { trip: 't2' }), { trip: next, day: '2026-12-11' });
  assert.equal(pickPreview([next, trip], data, today, { trip: 't2', day: '2026-12-16' }).day, '2026-12-11');
  // A trip with nothing in it: its first day still to come.
  const bare = new Map(data).set('t2', { activities: [], packing: [] });
  assert.deepEqual(pickPreview([next, trip], bare, today, { trip: 't2' }), { trip: next, day: '2026-12-10' });
  // A trip that is not one of yours is the same as none picked.
  assert.equal(pickPreview([next, trip], data, today, { trip: 'someone-else', day: '2026-12-16' }).trip.id, 't1');
  // Nothing to show at all: none.
  assert.equal(pickPreview([], new Map(), today, { trip: 't1' }), null);
});

test('a flight status link is only made from something that reads as a flight number', () => {
  const f = (code, subtype = 'flight') => flightStatusUrl({ subtype, details: { code } });
  assert.ok(f('JL712'));
  assert.ok(f('ba 2490'));
  assert.ok(f('U21234'));
  assert.equal(f('call mum'), '');
  assert.equal(f('JL712', 'train'), '');
  assert.equal(f(''), '');
  assert.equal(flightStatusUrl(null), '');
});

test('dates read the same whatever zone the server is in', () => {
  assert.equal(emailDay('2026-12-16'), 'Wed 16 Dec');
});

test('the confirmation email links to the confirm page and to nothing else', () => {
  const { html, text } = confirmEmail({ confirmUrl: 'https://w.test/notifications?confirm=tok' });
  assert.ok(html.includes('https://w.test/notifications?confirm=tok'));
  assert.ok(text.includes('https://w.test/notifications?confirm=tok'));
  assert.equal((html.match(/href=/g) || []).length, 1);
});

// --------------------------------------------------------------- themes ---
const luminance = (hex) => {
  const [r, g, b] = hex.slice(1).match(/../g).map((x) => parseInt(x, 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every theme can be read: text 7:1, quieter text and the button 4.5:1', () => {
  assert.ok(THEMES.length >= 2);
  assert.equal(new Set(THEMES.map((t) => t.id)).size, THEMES.length);
  for (const theme of THEMES) {
    // Each light theme's dark mode is held to the same as the theme itself.
    for (const [t, id] of [[theme, theme.id], [theme.dark, `${theme.id} in dark mode`]]) {
      if (!t) continue;
      for (const bg of [t.card, t.page, t.soft]) {
        assert.ok(contrast(t.text, bg) >= 7, `${id} text on ${bg}`);
        assert.ok(contrast(t.muted, bg) >= 4.5, `${id} muted on ${bg}`);
      }
      assert.ok(contrast(t.onAccent, t.accent) >= 4.5, `${id} button label`);
      // The accent is the button and also the words of the outlined buttons.
      assert.ok(contrast(t.accent, t.card) >= 4.5, `${id} links and the button on its card`);
      // An empty packing box is a border in the quieter text's colour.
      assert.ok(contrast(t.muted, t.card) >= 3, `${id} an empty box`);
    }
    assert.ok(['light', 'dark'].includes(theme.scheme), theme.id);
    assert.equal(!!theme.dark, theme.scheme === 'light', `${theme.id} has a dark mode if it is light`);
  }
});

test('the email is in the chosen theme, and in Paper for one it does not know', () => {
  const m = buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: [] });
  const night = themeFor('night');
  const dark = briefingEmail(m, { links, theme: 'night' }).html;
  assert.ok(dark.includes(`background:${night.card}`));
  assert.ok(dark.includes(`color:${night.onAccent}`));
  assert.ok(dark.includes('<meta name="color-scheme" content="light dark">'));
  const paper = themeFor('paper');
  for (const theme of [undefined, 'neon', '"><script>']) {
    const html = briefingEmail(m, { links, theme }).html;
    assert.ok(html.includes(`background:${paper.card}`), String(theme));
    assert.ok(!html.includes('<script>'));
  }
  assert.ok(confirmEmail({ confirmUrl: 'https://w.test/c', theme: 'sky' }).html.includes(themeFor('sky').accent));
});

test('a theme is saved only if it is one of the themes', () => {
  assert.deepEqual(cleanSettings({ email_theme: 'sage' }), { email_theme: 'sage' });
  assert.deepEqual(cleanSettings({ email_theme: 'neon' }), {});
  assert.deepEqual(cleanSettings({ email_theme: ['sage'] }), {});
  const user = { email: 'a@b.c' };
  assert.equal(settingsView(null, user).email_theme, 'paper');
  assert.equal(settingsView({ email_theme: 'rose' }, user).email_theme, 'rose');
  assert.equal(settingsView({ email_theme: 'gone' }, user).email_theme, 'paper');
});

test('the preview renders from the same code as the email, and follows the settings', () => {
  const data = { activities: [flight, hotel, temple, stall], packing: [{ label: 'Adapter', packed: false }] };
  const forecast = { summary: 'Light rain', high: 13, low: 4, rain: 70 };
  const base = { trip, data, day: '2026-12-16', forecast, links };
  const all = renderBriefing({ ...base, settings: { briefing: 'morning', sections: ['weather', 'notes'], email_theme: 'sky' } });
  assert.ok(all.html.includes('Light rain'));
  assert.ok(all.html.includes('Go before the crowds'));
  assert.ok(all.html.includes(themeFor('sky').card));
  assert.equal(all.subject, 'Today: Day 3 of Hakone & Kyoto');
  const none = renderBriefing({ ...base, settings: { briefing: 'evening', sections: [], email_theme: 'paper' } });
  assert.ok(!none.html.includes('Light rain'));
  assert.ok(!none.html.includes('Go before the crowds'));
  assert.equal(none.subject, 'Tomorrow: Day 3 of Hakone & Kyoto');
  // The same inputs give the same email as building it by hand.
  const m = buildBriefing({ trip, activities: data.activities, packing: data.packing, day: '2026-12-16', sections: ['notes'] });
  const hand = briefingEmail(m, { links, mode: 'morning', theme: 'rose' });
  const same = renderBriefing({ ...base, settings: { briefing: 'morning', sections: ['notes'], email_theme: 'rose' } });
  assert.equal(same.html, hand.html);
  assert.equal(same.text, hand.text);
});

// -------------------------------------------------------------- weather ---
test('a forecast is read for its day; a day it lacks is none', () => {
  const json = { daily: { time: ['2026-12-16'], weather_code: [61], temperature_2m_max: [12.6], temperature_2m_min: [4.2], precipitation_probability_max: [70] } };
  assert.deepEqual(readForecast(json, '2026-12-16'), { summary: 'Light rain', high: 13, low: 4, rain: 70 });
  assert.equal(readForecast(json, '2026-12-17'), null);
  assert.equal(readForecast({}, '2026-12-16'), null);
});

test('weather is asked for at the first stop, else where the night was spent', () => {
  assert.deepEqual(weatherPoint([hotel, temple], '2026-12-16'), { lat: 35.71, lng: 139.79 });
  assert.deepEqual(weatherPoint([hotel, temple], '2026-12-15'), { lat: 35.69, lng: 139.70 });
  assert.equal(weatherPoint([], '2026-12-15'), null);
});

// ---------------------------------------------------------------- misc ----
test('a From line splits into its name and address', () => {
  assert.deepEqual(parseFrom('Wander <briefing@wander.hoodiheng.com>'), { name: 'Wander', email: 'briefing@wander.hoodiheng.com' });
  assert.deepEqual(parseFrom('briefing@x.y'), { name: '', email: 'briefing@x.y' });
});

async function viaResend(status, body) {
  const saved = { fetch: globalThis.fetch, key: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM };
  const seen = [];
  process.env.RESEND_API_KEY = 're_test';
  process.env.MAIL_FROM = 'Wander <briefing@wander.hoodiheng.com>';
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const out = await sendMail({ to: 'me@x.test', subject: 'S', html: '<p>h</p>', text: 't', key: 'briefing:u:t:2026-12-16#1' });
    return { out, seen };
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = saved.key;
    if (saved.from === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = saved.from;
  }
}

test('Resend gets the idempotency key, and a sent email is ok', async () => {
  const { out, seen } = await viaResend(200, { id: 'em_1' });
  assert.deepEqual(out, { ok: true, id: 'em_1' });
  assert.equal(seen[0].init.headers['Idempotency-Key'], 'briefing:u:t:2026-12-16#1');
  assert.equal(JSON.parse(seen[0].init.body).from, 'Wander <briefing@wander.hoodiheng.com>');
});

test('a key Resend already took with another body is an email already sent, not a failure', async () => {
  const { out } = await viaResend(409, { statusCode: 409, name: 'invalid_idempotent_request', message: 'modified' });
  assert.equal(out.ok, true);
});

test('Resend busy, limited or down is tried again; a refused email is not', async () => {
  assert.equal((await viaResend(409, { name: 'concurrent_idempotent_requests' })).out.retry, true);
  assert.equal((await viaResend(429, { name: 'rate_limit_exceeded' })).out.retry, true);
  assert.equal((await viaResend(500, { name: 'internal_server_error' })).out.retry, true);
  const refused = (await viaResend(422, { name: 'validation_error', message: 'Invalid `to` field.' })).out;
  assert.equal(refused.ok, false);
  assert.equal(refused.retry, false);
});

test('a database without the tables is told apart from a real error', () => {
  assert.equal(missingTable({ code: 'PGRST205', message: 'Could not find the table' }), true);
  assert.equal(missingTable({ code: '42P01', message: 'relation does not exist' }), true);
  assert.equal(missingTable({ code: '23505', message: 'duplicate key' }), false);
});

// ------------------------------------------------------------- dark mode ---
test('in dark mode every coloured thing is repainted, for Apple Mail and for Outlook', () => {
  const plinks = { ...links, map: 'https://w.test/trips/t1/map', packing: 'https://w.test/trips/t1/packing',
    notes: 'https://w.test/trips/t1/notes' };
  const m = buildBriefing({ trip: { ...trip, notes: 'Cash' }, activities: [flight, hotel, temple, stall],
    packing: [{ label: 'Adapter', packed: false }, { label: 'Passport', packed: true }],
    day: '2026-12-14', sections: ['bookings', 'packing', 'trip_notes', 'weather'], weather: { summary: 'Rain', high: 9, low: 3 } });
  const sage = themeFor('sage');
  const { html } = briefingEmail(m, { links: plinks, theme: 'sage' });
  const [apple, outlook] = html.match(/<style>[\s\S]*?<\/style>/g);
  assert.ok(apple.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(apple.includes(`.w-tx{color:${sage.dark.text} !important}`));
  assert.ok(outlook.includes(`[data-ogsc] .w-tx,[data-ogsb] .w-tx,.w-tx[data-ogsc],.w-tx[data-ogsb]{color:${sage.dark.text} !important}`));
  // Outlook's rules are a sheet of their own: an app that drops one keeps the other.
  assert.ok(!outlook.includes('@media'));
  const used = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((x) => x[1].split(' ')));
  assert.ok(used.size >= 8);
  for (const cls of used) {
    assert.ok(apple.includes(`.${cls}{`) && outlook.includes(`.${cls}[data-ogsc]`), cls);
  }
  // Every element with a colour of its own says what it is.
  for (const tag of html.match(/<(?:td|div|a|span|h1)\b[^>]*style="[^"]*(?:color|background|border)[^"]*"[^>]*>/g)) {
    if (/display:none|font-size:1px|<td style="padding/.test(tag) && !/class=/.test(tag)) continue;
    if (/<img/.test(tag)) continue;
    assert.ok(/class="w-/.test(tag), tag);
  }
  // A dark theme is dark either way.
  const night = briefingEmail(m, { links: plinks, theme: 'night' }).html;
  assert.ok(night.includes(`.w-cd{background-color:${themeFor('night').card} !important`));
});

// -------------------------------------------------------------- pictures ---
const cover = 'b6c1a7d2-3f4e-4a5b-8c9d-0e1f2a3b4c5d/drawn-9f8e7d6c.webp';
const ref = (n) => `places/ChIJplace${n}/photos/AbCd${n}`;

test('a trip’s cover and its stops’ photographs are kept only if they are ones', () => {
  assert.deepEqual(coverPicture({ cover_path: cover, cover_ref: ref(1) }), { path: cover });
  assert.deepEqual(coverPicture({ cover_ref: ref(1) }), { ref: ref(1) });
  assert.equal(coverPicture({ cover_path: '../../etc/passwd' }), null);
  assert.equal(coverPicture({ cover_ref: 'https://evil.test/x.jpg' }), null);
  assert.equal(placePicture('places/x/photos/y?key=1'), null);
  assert.equal(pictureUrl('https://w.test/api/notify/picture', { ref: ref(1) }, 'huge'), '');
  assert.equal(pictureUrl('https://w.test/api/notify/picture', { ref: ref(1) }, 'stop'),
    'https://w.test/api/notify/picture?s=stop&ref=places%2FChIJplace1%2Fphotos%2FAbCd1');
  const m = buildBriefing({ trip: { ...trip, cover_path: cover }, activities: [{ ...temple, photo_ref: ref(1) },
    { ...stall, photo_ref: 'not a ref' }], day: '2026-12-16', sections: [] });
  assert.deepEqual(m.cover, { path: cover });
  assert.deepEqual(m.stops[0].photo, { ref: ref(1) });
  assert.equal(m.stops[0].kids[0].photo, null);
});

test('the briefing shows the cover across its head and a photograph beside each stop', () => {
  const plinks = { ...links, picture: 'https://w.test/api/notify/picture' };
  const acts = [{ ...temple, photo_ref: ref(1) }, { ...stall, photo_ref: ref(2) }];
  const m = buildBriefing({ trip: { ...trip, cover_path: cover }, activities: acts, day: '2026-12-16', sections: [] });
  const { html } = briefingEmail(m, { links: plinks });
  const imgs = html.match(/<img [^>]+>/g);
  assert.equal(imgs.length, 3);
  assert.ok(imgs[0].includes(`src="https://w.test/api/notify/picture?s=cover&amp;cover=${encodeURIComponent(cover)}"`));
  assert.ok(imgs[0].includes('alt="Hakone &amp; Kyoto"') && imgs[0].includes('width="720"') && imgs[0].includes('height:auto'));
  assert.ok(imgs[1].includes('s=stop&amp;ref=') && imgs[1].includes('alt="Sensō-ji &lt;early&gt;"'));
  assert.ok(imgs[2].includes('s=kid&amp;ref='));
  assert.ok(html.includes('Photographs of places from Google.'));
  // Without a cover, the day's first photograph leads, and is not shown twice.
  const bare = briefingEmail(buildBriefing({ trip, activities: acts, day: '2026-12-16', sections: [] }), { links: plinks }).html;
  const two = bare.match(/<img [^>]+>/g);
  assert.equal(two.length, 2);
  assert.ok(two[0].includes('s=cover&amp;ref=places%2FChIJplace1') && two[1].includes('s=kid&amp;ref=places%2FChIJplace2'));
  // No route to ask, no pictures, and nothing about Google.
  const none = briefingEmail(m, { links }).html;
  assert.ok(!none.includes('<img') && !none.includes('from Google'));
  // A cover of the trip's own is not Google's.
  const own = briefingEmail(buildBriefing({ trip: { ...trip, cover_path: cover }, activities: [temple], day: '2026-12-16', sections: [] }), { links: plinks }).html;
  assert.ok(own.includes('<img') && !own.includes('from Google'));
});

test('a day of many places shows only so many photographs', () => {
  const many = Array.from({ length: STOP_PICTURES + 4 }, (_, i) => ({ id: `p${i}`, day: '2026-12-16', title: `Place ${i}`,
    category: 'sightseeing', sort_order: i, photo_ref: ref(i) }));
  const m = buildBriefing({ trip: { ...trip, cover_path: cover }, activities: many, day: '2026-12-16', sections: [] });
  const html = briefingEmail(m, { links: { ...links, picture: 'https://w.test/api/notify/picture' } }).html;
  assert.equal((html.match(/s=stop&amp;/g) || []).length, STOP_PICTURES);
});

test('the inbox preview line says how the day goes', () => {
  const m = buildBriefing({ trip, activities: [flight, hotel, temple], day: '2026-12-14', sections: ['weather'], weather: { summary: 'Rain', high: 9, low: 3 } });
  assert.equal(dayGlance(m), 'Flight to Tokyo at 7:05am, then Check-in · Hotel Gracery');
  const { html } = briefingEmail(m, { links });
  assert.ok(html.includes('opacity:0;">Flight to Tokyo at 7:05am, then Check-in · Hotel Gracery · Rain · 9° / 3°&#847;'));
  assert.equal(dayGlance(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: [] })), '');
});

test('the weather pill has the sky as a picture, the high in full and the rain by a drop', () => {
  assert.equal(weatherIcon('Light drizzle'), '🌧️');
  assert.equal(weatherIcon('Thunderstorms with hail'), '⛈️');
  assert.equal(weatherIcon('Snow showers'), '🌨️');
  assert.equal(weatherIcon('Light showers'), '🌦️');
  assert.equal(weatherIcon('Freezing fog'), '🌫️');
  assert.equal(weatherIcon('Mostly clear'), '🌤️');
  assert.equal(weatherIcon('Clear'), '☀️');
  assert.equal(weatherIcon(''), '');
  const m = buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: ['weather'],
    weather: { summary: 'Drizzle', high: 31, low: 25, rain: 100 } });
  const { html, text } = briefingEmail(m, { links });
  assert.ok(html.includes('>🌧️</td>'));
  assert.ok(html.includes('font-weight:600;">Drizzle</span>'));
  assert.ok(html.includes('font-weight:600;">31°</span><span class="w-mu"'));
  assert.ok(html.includes('&nbsp;/&nbsp;25°</span>'));
  assert.ok(html.includes('💧&nbsp;100%'));
  // The plain text says it in words, as before.
  assert.ok(text.includes('Drizzle · 31° / 25° · 100% chance of rain'));
  // A dry day has no drop; an unknown sky has no picture.
  const dry = briefingEmail(buildBriefing({ trip, activities: [temple], day: '2026-12-16', sections: ['weather'],
    weather: { summary: 'Something new', high: 20, low: 10, rain: 5 } }), { links }).html;
  assert.ok(!dry.includes('💧') && dry.includes('padding:10px 2px 10px 18px;'));
});
