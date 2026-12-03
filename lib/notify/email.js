/*
 * Wander's emails, as HTML and as plain text.
 *
 * Email clients ignore stylesheets and web fonts, so every style is inline and
 * the layout is tables; the faces fall back the way the app's do (Instrument
 * Serif to Georgia for headings, the mono face for times and references), in
 * the colours of the theme the person chose (lib/notify/themes.js; Paper, the
 * app's light, unless they chose another). Every string that came from a
 * person (a stop's title, a note, a trip's name) is escaped: it is going into
 * someone's inbox.
 *
 * Nothing here touches the server: Settings renders its preview with this same
 * code, in the browser, so the preview is the email.
 */

import { themeFor } from './themes.js';

const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const MONO = "ui-monospace, Menlo, Consolas, monospace";

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

/** A subject line: one line, no header injection, not absurdly long. */
export function cleanSubject(s) {
  const t = String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 140 ? `${t.slice(0, 139)}…` : t;
}

/** "Tue 15 Dec", for a YYYY-MM-DD date, whatever the server's own zone. */
export function emailDay(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    .replace(',', '');
}

function weatherText(w) {
  if (!w) return '';
  const bits = [];
  if (w.summary) bits.push(w.summary);
  if (w.high != null && w.low != null) bits.push(`${w.high}° / ${w.low}°`);
  else if (w.high != null) bits.push(`${w.high}°`);
  if (w.rain != null && w.rain >= 20) bits.push(`${w.rain}% chance of rain`);
  return bits.join(' · ');
}

function frame({ title, preheader, body, footer, C }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="${C.scheme}"><meta name="supported-color-schemes" content="${C.scheme}"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:${C.card};border:1px solid ${C.line};border-radius:14px;">
${body}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:16px 8px;font-family:${SANS};font-size:12px;line-height:18px;color:${C.muted};">${footer}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function button(href, label, C) {
  return `<a href="${esc(href)}" style="display:inline-block;background:${C.accent};color:${C.onAccent};font-family:${SANS};font-size:14px;font-weight:600;text-decoration:none;padding:10px 18px;border-radius:999px;">${esc(label)}</a>`;
}

/*
 * A smaller button for one thing a block offers (a stop on the map, the
 * packing list): outlined in the accent, which is 4.5:1 on the card, so it
 * reads as something to press and not as the weather's chip beside it. Always
 * on the card, never inside a tinted box, where that has not been checked.
 */
function smallButton(href, label, C) {
  return `<a href="${esc(href)}" style="display:inline-block;margin:8px 6px 0 0;padding:5px 12px;border:1px solid ${C.accent};border-radius:999px;background:${C.card};color:${C.accent};font-family:${SANS};font-size:13px;line-height:18px;font-weight:600;text-decoration:none;white-space:nowrap;">${esc(label)}</a>`;
}

function buttonRow(buttons) {
  const shown = buttons.filter(Boolean);
  return shown.length ? `<div>${shown.join('')}</div>` : '';
}

/** Where a stop opens in the itinerary: ?focus= scrolls to it and opens it. */
function stopUrl(stop, links) {
  return stop.id && links && links.trip ? `${links.trip}?focus=${encodeURIComponent(stop.id)}` : '';
}

/**
 * The stop on Wander's own map, on its day with the map on it (MapView takes
 * ?focus= too), for a stop that has a point; '' otherwise. Wander's map, not
 * Google's: the day's other stops and the ways between them are there.
 */
function mapUrl(stop, links) {
  return stop.mapped && stop.id && links && links.map
    ? `${links.map}?focus=${encodeURIComponent(stop.id)}` : '';
}

/*
 * One stop and the stops inside it. Its name opens it in Wander; under what
 * it says, a place has a button to it on the map and a flight one to its
 * status.
 */
function stopRows(stop, nested, C, links) {
  const head = [stop.label, stop.title].filter(Boolean).join(' · ');
  const open = stopUrl(stop, links);
  const onMap = mapUrl(stop, links);
  // The end under the start: "5:24pm–7:36pm" on one line is wider than the column.
  const time = stop.time
    ? `${esc(stop.time)}${stop.end ? `<br><span style="color:${C.muted};">–${esc(stop.end)}</span>` : ''}`
    : '';
  const lines = [];
  const small = (s, extra = '') => `<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};${extra}">${s}</div>`;
  if (stop.line) lines.push(small(esc(stop.line)));
  if (stop.where) lines.push(small(esc(stop.where)));
  if (stop.ref) lines.push(small(`Ref <span style="font-family:${MONO};color:${C.text};">${esc(stop.ref)}</span>`));
  if (stop.notes) lines.push(small(esc(stop.notes), 'padding-top:2px;'));
  const buttons = buttonRow([onMap && smallButton(onMap, 'Show on map', C),
    stop.status && smallButton(stop.status, 'Flight status', C)]);
  if (buttons) lines.push(buttons);
  const pad = nested ? 'padding:6px 0 6px 16px;' : `padding:12px 0;border-top:1px solid ${C.line};`;
  return `<tr>
<td valign="top" width="72" style="${nested ? 'padding:6px 12px 6px 0;' : `padding:12px 12px 12px 0;border-top:1px solid ${C.line};`}font-family:${MONO};font-size:13px;line-height:20px;color:${C.text};white-space:nowrap;">${time}</td>
<td valign="top" style="${pad}">
<div style="font-family:${SANS};font-size:15px;line-height:20px;color:${C.text};${nested ? '' : 'font-weight:600;'}">${open
    ? `<a href="${esc(open)}" style="color:${C.text};text-decoration:none;">${esc(head)}</a>`
    : esc(head)}</div>
${lines.join('\n')}
</td></tr>${(stop.kids || []).map((k) => stopRows(k, true, C, links)).join('')}`;
}

function stopText(stop, nested, links) {
  const head = [stop.label, stop.title].filter(Boolean).join(' · ');
  const time = [stop.time, stop.end].filter(Boolean).join('–');
  const indent = nested ? '    ' : '';
  const out = [`${indent}${time ? `${time}  ` : ''}${head}`];
  const onMap = mapUrl(stop, links);
  for (const extra of [stop.line, stop.where, stop.ref && `Ref ${stop.ref}`, stop.notes,
    onMap && `Show on map: ${onMap}`, stop.status && `Flight status: ${stop.status}`]) {
    if (extra) out.push(`${indent}    ${extra}`);
  }
  return [...out, ...(stop.kids || []).map((k) => stopText(k, true, links))].join('\n');
}

const UNPACKED_SHOWN = 12;
const PACKED_SHOWN = 6;

/*
 * The packing list as its tab shows it: a box per thing, still to pack first
 * and empty, then what is packed, ticked and struck through. A long list
 * stops at a dozen and says how many more; the email is a reminder, the list
 * is a button away.
 */
function packingShown(model) {
  const unpacked = model.unpacked.slice(0, UNPACKED_SHOWN);
  const packed = model.packed.slice(0, PACKED_SHOWN);
  return {
    unpacked,
    packed,
    moreUnpacked: model.unpacked.length - unpacked.length,
    morePacked: model.packed.length - packed.length,
    total: model.unpacked.length + model.packed.length,
  };
}

function packingSummary(model) {
  const n = model.unpacked.length + model.packed.length;
  if (!model.unpacked.length) return n === 1 ? 'Packed' : `All ${n} packed`;
  return `${model.unpacked.length} of ${n} still to pack`;
}

function checkRow(label, packed, C) {
  // A box of borders and a fill, not a form control: mail apps strip those.
  const box = packed
    ? `<div style="width:16px;height:16px;border-radius:4px;background:${C.accent};color:${C.onAccent};font-family:${SANS};font-size:12px;line-height:16px;font-weight:700;text-align:center;">&#10003;</div>`
    : `<div style="width:12px;height:12px;border:2px solid ${C.muted};border-radius:4px;"></div>`;
  const words = packed
    ? `color:${C.muted};text-decoration:line-through;`
    : `color:${C.text};`;
  return `<tr><td valign="top" width="26" style="padding:4px 10px 4px 0;">${box}</td>`
    + `<td valign="top" style="padding:2px 0;font-family:${SANS};font-size:14px;line-height:20px;${words}">${esc(label)}</td></tr>`;
}

function packingBlock(model, C, links) {
  const p = packingShown(model);
  const more = (n, what) => (n > 0
    ? `<tr><td></td><td style="padding:2px 0;font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">${esc(`and ${n} more ${what}`)}</td></tr>`
    : '');
  return `<tr><td style="padding:20px 24px 0;">
<div style="font-family:${SANS};font-size:14px;line-height:20px;color:${C.text};font-weight:600;">Packing list</div>
<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};padding-bottom:6px;">${esc(packingSummary(model))}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0">
${p.unpacked.map((l) => checkRow(l, false, C)).join('')}${more(p.moreUnpacked, 'to pack')}
${p.packed.map((l) => checkRow(l, true, C)).join('')}${more(p.morePacked, 'packed')}
</table>
${buttonRow([links.packing && smallButton(links.packing, 'Open the packing list', C)])}
</td></tr>`;
}

function packingText(model, links) {
  const p = packingShown(model);
  return [
    `Packing list: ${packingSummary(model)}`,
    ...p.unpacked.map((l) => `[ ] ${l}`),
    p.moreUnpacked > 0 ? `    and ${p.moreUnpacked} more to pack` : '',
    ...p.packed.map((l) => `[x] ${l}`),
    p.morePacked > 0 ? `    and ${p.morePacked} more packed` : '',
    links.packing ? `Open the packing list: ${links.packing}` : '',
  ].filter(Boolean).join('\n');
}

/*
 * The trip's own notes, as written: their lines kept, in a tinted box that
 * sets them apart from the day. The button sits under the box, on the card.
 */
function tripNotesBlock(model, C, links) {
  const body = model.tripNotes.split('\n').map(esc).join('<br>');
  return `<tr><td style="padding:20px 24px 0;">
<div style="font-family:${SANS};font-size:14px;line-height:20px;color:${C.text};font-weight:600;padding-bottom:6px;">Trip notes</div>
<div style="background:${C.soft};border-radius:10px;padding:12px 14px;font-family:${SANS};font-size:14px;line-height:21px;color:${C.text};">${body}</div>
${buttonRow([links.notes && smallButton(links.notes, 'Open the trip notes', C)])}
</td></tr>`;
}

/** The heading and subject for a day: "Day 3 of Kyoto Spring" / "Tomorrow: Day 3 …". */
export function briefingTitles(model, mode) {
  const date = emailDay(model.day);
  const which = model.dayNumber > 0 ? `Day ${model.dayNumber}` : date;
  const when = mode === 'evening' ? 'Tomorrow' : 'Today';
  return {
    heading: model.dayNumber > 0 ? `Day ${model.dayNumber} · ${date}` : date,
    subject: cleanSubject(`${when}: ${which} of ${model.tripName}`),
    when,
  };
}

/**
 * The daily briefing. `links` = { trip, map, packing, notes, settings,
 * unsubscribe } (absolute URLs; map, packing and notes may be missing, and
 * their buttons are then left out); `mode` is 'morning' or 'evening', which
 * only changes the wording;
 * `theme` is a theme's id (lib/notify/themes.js).
 */
export function briefingEmail(model, { links, mode = 'morning', theme }) {
  const C = themeFor(theme);
  const { heading, subject, when } = briefingTitles(model, mode);
  const weather = weatherText(model.weather);
  const kicker = [model.tripName, model.dayCount > 1 && model.dayNumber > 0 ? `${model.dayNumber} of ${model.dayCount}` : '']
    .filter(Boolean).join(' · ');
  const place = model.destination ? `${when}, in ${model.destination}` : when;

  const rows = [];
  rows.push(`<tr><td style="padding:24px 24px 4px;">
<div style="font-family:${SANS};font-size:13px;line-height:18px;color:${C.muted};">${esc(kicker)}</div>
<h1 style="margin:6px 0 2px;font-family:${SERIF};font-weight:400;font-size:28px;line-height:34px;color:${C.text};">${esc(heading)}</h1>
<div style="font-family:${SANS};font-size:14px;line-height:20px;color:${C.muted};">${esc(place)}</div>
</td></tr>`);
  if (weather) {
    rows.push(`<tr><td style="padding:12px 24px 0;"><div style="display:inline-block;background:${C.soft};color:${C.text};font-family:${SANS};font-size:13px;line-height:18px;padding:6px 12px;border-radius:999px;">${esc(weather)}</div></td></tr>`);
  }
  if (model.stops.length) {
    rows.push(`<tr><td style="padding:12px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${model.stops.map((s) => stopRows(s, false, C, links)).join('')}</table></td></tr>`);
  } else {
    rows.push(`<tr><td style="padding:16px 24px 0;font-family:${SANS};font-size:14px;line-height:20px;color:${C.muted};">Nothing is planned for this day yet.
${buttonRow([smallButton(links.trip, 'Plan it in Wander', C)])}</td></tr>`);
  }
  const packing = model.unpacked.length + model.packed.length > 0;
  if (packing) rows.push(packingBlock(model, C, links));
  if (model.tripNotes) rows.push(tripNotesBlock(model, C, links));
  rows.push(`<tr><td style="padding:24px 24px 24px;">${button(links.trip, 'Open the trip', C)}</td></tr>`);

  const footer = `You get this because daily briefings are on in Wander. `
    + `<a href="${esc(links.settings)}" style="color:${C.muted};">Change when it comes or what is in it</a> · `
    + `<a href="${esc(links.unsubscribe)}" style="color:${C.muted};">Stop these emails</a>`;

  const text = [
    kicker,
    heading,
    place,
    weather,
    '',
    model.stops.length ? model.stops.map((s) => stopText(s, false, links)).join('\n\n')
      : `Nothing is planned for this day yet.\nPlan it in Wander: ${links.trip}`,
    packing ? `\n${packingText(model, links)}` : '',
    model.tripNotes ? `\nTrip notes\n${model.tripNotes}` : '',
    model.tripNotes && links.notes ? `Open the trip notes: ${links.notes}` : '',
    '',
    `Open the trip: ${links.trip}`,
    '',
    '—',
    `Change when it comes or what is in it: ${links.settings}`,
    `Stop these emails: ${links.unsubscribe}`,
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');

  return {
    subject,
    html: frame({ title: subject, preheader: [place, weather].filter(Boolean).join(' · '), body: rows.join('\n'), footer, C }),
    text,
  };
}

/** The one email sent before any other: is this address yours, and do you want these? */
export function confirmEmail({ confirmUrl, theme }) {
  const C = themeFor(theme);
  const subject = 'Confirm email notifications from Wander';
  const body = `<tr><td style="padding:24px;">
<h1 style="margin:0 0 8px;font-family:${SERIF};font-weight:400;font-size:28px;line-height:34px;color:${C.text};">Turn on emails from Wander?</h1>
<p style="margin:0 0 20px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.text};">Someone signed in to Wander with this address asked for email notifications: a briefing on each day of their trips. Confirm it was you, and they start.</p>
${button(confirmUrl, 'Yes, send them', C)}
<p style="margin:20px 0 0;font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">If it was not you, ignore this email. Nothing is sent to this address until it is confirmed.</p>
</td></tr>`;
  return {
    subject,
    html: frame({ title: subject, preheader: 'One click and your daily briefings start.', body, footer: 'Wander — travel itinerary planner', C }),
    text: [
      'Turn on emails from Wander?',
      '',
      'Someone signed in to Wander with this address asked for email notifications: a briefing on each day of their trips. Confirm it was you, and they start:',
      confirmUrl,
      '',
      'If it was not you, ignore this email. Nothing is sent to this address until it is confirmed.',
    ].join('\n'),
  };
}
