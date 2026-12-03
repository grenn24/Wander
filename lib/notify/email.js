/*
 * Wander's emails, as HTML and as plain text.
 *
 * Email clients ignore stylesheets and web fonts, so every style is inline and
 * the layout is tables; the faces fall back the way the app's do (Instrument
 * Serif to Georgia for headings, the mono face for times and references), in
 * the light theme's colours. Every string that came from a person (a stop's
 * title, a note, a trip's name) is escaped: it is going into someone's inbox.
 */

const C = {
  page: '#f0ece5', card: '#f7f4ee', line: '#ddd2c0', text: '#29231d', muted: '#60594f',
  accent: '#a34f35', soft: '#f2ddd3',
};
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

function frame({ title, preheader, body, footer }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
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

function button(href, label) {
  return `<a href="${esc(href)}" style="display:inline-block;background:${C.accent};color:#ffffff;font-family:${SANS};font-size:14px;font-weight:600;text-decoration:none;padding:10px 18px;border-radius:999px;">${esc(label)}</a>`;
}

function stopRows(stop, nested) {
  const head = [stop.label, stop.title].filter(Boolean).join(' · ');
  // The end under the start: "5:24pm–7:36pm" on one line is wider than the column.
  const time = stop.time
    ? `${esc(stop.time)}${stop.end ? `<br><span style="color:${C.muted};">–${esc(stop.end)}</span>` : ''}`
    : '';
  const lines = [];
  if (stop.line) lines.push(`<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">${esc(stop.line)}</div>`);
  if (stop.where) lines.push(`<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">${esc(stop.where)}</div>`);
  if (stop.ref) lines.push(`<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">Ref <span style="font-family:${MONO};color:${C.text};">${esc(stop.ref)}</span></div>`);
  if (stop.notes) lines.push(`<div style="font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};padding-top:2px;">${esc(stop.notes)}</div>`);
  const pad = nested ? 'padding:6px 0 6px 16px;' : `padding:12px 0;border-top:1px solid ${C.line};`;
  return `<tr>
<td valign="top" width="72" style="${nested ? 'padding:6px 12px 6px 0;' : `padding:12px 12px 12px 0;border-top:1px solid ${C.line};`}font-family:${MONO};font-size:13px;line-height:20px;color:${C.text};white-space:nowrap;">${time}</td>
<td valign="top" style="${pad}">
<div style="font-family:${SANS};font-size:15px;line-height:20px;color:${C.text};${nested ? '' : 'font-weight:600;'}">${esc(head)}</div>
${lines.join('\n')}
</td></tr>${(stop.kids || []).map((k) => stopRows(k, true)).join('')}`;
}

function stopText(stop, nested) {
  const head = [stop.label, stop.title].filter(Boolean).join(' · ');
  const time = [stop.time, stop.end].filter(Boolean).join('–');
  const indent = nested ? '    ' : '';
  const out = [`${indent}${time ? `${time}  ` : ''}${head}`];
  for (const extra of [stop.line, stop.where, stop.ref && `Ref ${stop.ref}`, stop.notes]) {
    if (extra) out.push(`${indent}    ${extra}`);
  }
  return [...out, ...(stop.kids || []).map((k) => stopText(k, true))].join('\n');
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
 * The daily briefing. `links` = { trip, settings, unsubscribe } (absolute
 * URLs); `mode` is 'morning' or 'evening', which only changes the wording.
 */
export function briefingEmail(model, { links, mode = 'morning' }) {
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
    rows.push(`<tr><td style="padding:12px 24px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${model.stops.map((s) => stopRows(s, false)).join('')}</table></td></tr>`);
  } else {
    rows.push(`<tr><td style="padding:16px 24px 0;font-family:${SANS};font-size:14px;line-height:20px;color:${C.muted};">Nothing is planned for this day yet.</td></tr>`);
  }
  if (model.unpacked.length) {
    const shown = model.unpacked.slice(0, 12);
    const more = model.unpacked.length - shown.length;
    rows.push(`<tr><td style="padding:16px 24px 0;">
<div style="font-family:${SANS};font-size:14px;line-height:20px;color:${C.text};font-weight:600;">Still to pack</div>
<div style="font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${esc(shown.join(', '))}${more > 0 ? esc(`, and ${more} more`) : ''}</div>
</td></tr>`);
  }
  rows.push(`<tr><td style="padding:20px 24px 24px;">${button(links.trip, 'Open the trip')}</td></tr>`);

  const footer = `You get this because daily briefings are on in Wander. `
    + `<a href="${esc(links.settings)}" style="color:${C.muted};">Change when it comes or what is in it</a> · `
    + `<a href="${esc(links.unsubscribe)}" style="color:${C.muted};">Stop these emails</a>`;

  const text = [
    kicker,
    heading,
    place,
    weather,
    '',
    model.stops.length ? model.stops.map((s) => stopText(s, false)).join('\n\n') : 'Nothing is planned for this day yet.',
    model.unpacked.length ? `\nStill to pack: ${model.unpacked.join(', ')}` : '',
    '',
    `Open the trip: ${links.trip}`,
    '',
    '—',
    `Change when it comes or what is in it: ${links.settings}`,
    `Stop these emails: ${links.unsubscribe}`,
  ].filter((l, i, all) => l !== '' || all[i - 1] !== '').join('\n');

  return {
    subject,
    html: frame({ title: subject, preheader: [place, weather].filter(Boolean).join(' · '), body: rows.join('\n'), footer }),
    text,
  };
}

/** The one email sent before any other: is this address yours, and do you want these? */
export function confirmEmail({ confirmUrl }) {
  const subject = 'Confirm email notifications from Wander';
  const body = `<tr><td style="padding:24px;">
<h1 style="margin:0 0 8px;font-family:${SERIF};font-weight:400;font-size:28px;line-height:34px;color:${C.text};">Turn on emails from Wander?</h1>
<p style="margin:0 0 20px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.text};">Someone signed in to Wander with this address asked for email notifications: a briefing on each day of their trips. Confirm it was you, and they start.</p>
${button(confirmUrl, 'Yes, send them')}
<p style="margin:20px 0 0;font-family:${SANS};font-size:13px;line-height:19px;color:${C.muted};">If it was not you, ignore this email. Nothing is sent to this address until it is confirmed.</p>
</td></tr>`;
  return {
    subject,
    html: frame({ title: subject, preheader: 'One click and your daily briefings start.', body, footer: 'Wander — travel itinerary planner' }),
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
