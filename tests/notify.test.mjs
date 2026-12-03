import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateDays, isDue, previewDay, sendDate, validZone, zoneForDay } from '../lib/notify/schedule.js';
import { cleanSettings, isConfirmed, settingsView, verifiedByGoogle } from '../lib/notify/settings.js';
import { buildBriefing, hasContent } from '../lib/notify/briefing.js';
import { briefingEmail, cleanSubject, confirmEmail, emailDay, esc } from '../lib/notify/email.js';
import { readForecast, weatherPoint } from '../lib/notify/weather.js';
import { parseFrom, sendMail } from '../lib/notify/mailer.js';
import { missingTable } from '../lib/notify/log.js';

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

test('switching to evening moves a morning hour to an evening one', () => {
  assert.deepEqual(cleanSettings({ briefing: 'evening' }, { briefing: 'morning', briefing_hour: 7 }),
    { briefing: 'evening', briefing_hour: 20 });
  assert.deepEqual(cleanSettings({ briefing_hour: 9 }, { briefing: 'morning', briefing_hour: 7 }), { briefing_hour: 9 });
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

test('an empty day with no weather has nothing to say', () => {
  assert.equal(hasContent(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: [] })), false);
  assert.equal(hasContent(buildBriefing({ trip, activities: [], day: '2026-12-15', sections: ['weather'], weather: { summary: 'Rain' } })), true);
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

test('dates read the same whatever zone the server is in', () => {
  assert.equal(emailDay('2026-12-16'), 'Wed 16 Dec');
});

test('the confirmation email links to the confirm page and to nothing else', () => {
  const { html, text } = confirmEmail({ confirmUrl: 'https://w.test/notifications?confirm=tok' });
  assert.ok(html.includes('https://w.test/notifications?confirm=tok'));
  assert.ok(text.includes('https://w.test/notifications?confirm=tok'));
  assert.equal((html.match(/href=/g) || []).length, 1);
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
