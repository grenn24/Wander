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
 * Dark mode. A mail app in dark mode repaints a light email its own way, and
 * Outlook's way turns a tinted light theme into grey on grey. So each theme
 * has a dark version of its own (themes.js, `dark`), and every coloured thing
 * carries a class saying what it is (page, card, text, quiet text, line, tint,
 * accent, button, box) for two short stylesheets to repaint it with: one for
 * the apps that ask the system (Apple Mail and the like), one for Outlook,
 * which marks what it has repainted with data-ogsc and data-ogsb. They are
 * separate because an app that dislikes one rule drops its whole <style>.
 *
 * Nothing here touches the server: Settings renders its preview with this same
 * code, in the browser, so the preview is the email.
 */

import { themeFor } from './themes.js';
import { parseNotes, safeHref } from '../notesMarkdown.js';
import { PICTURE_SIZES, STOP_PICTURES, pictureUrl } from './pictures.js';

const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const MONO = "ui-monospace, Menlo, Consolas, monospace";

// How wide the email is at most, and its cover with it. Wider than the usual 600
// (which looked like a phone's on a desktop screen), and no wider, for lines
// that stay easy to read; narrower screens get it at their own width.
const WIDTH = PICTURE_SIZES.cover.show[0];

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

/*
 * The forecast's picture, from its words (lib/notify/weather.js), as a
 * weather app draws it. Emoji, because a mail app shows them in colour
 * everywhere and fetches nothing for them. '' for words it does not know.
 */
const SKIES = [
  [/thunder/i, '⛈️'], [/snow/i, '🌨️'], [/fog/i, '🌫️'], [/shower/i, '🌦️'],
  [/drizzle|rain/i, '🌧️'], [/overcast/i, '☁️'], [/partly/i, '⛅'], [/mostly clear/i, '🌤️'], [/clear/i, '☀️'],
];
export function weatherIcon(summary) {
  const hit = SKIES.find(([words]) => words.test(summary || ''));
  return hit ? hit[1] : '';
}

/*
 * The forecast as a pill: its picture, what the sky does, the high in full
 * and the low quieter beside it, and the chance of rain by a drop, as weather
 * apps write it. Each part keeps together and space sets them apart, not
 * dots, so a narrow screen breaks the pill between them with nothing left
 * hanging at the end of a line, and never inside "31° / 25°".
 */
function weatherPill(w, C) {
  const keep = (s) => `<span style="display:inline-block;white-space:nowrap;padding-right:16px;">${s}</span>`;
  const parts = [];
  if (w.summary) parts.push(keep(`<span style="font-weight:600;">${esc(w.summary)}</span>`));
  if (w.high != null) {
    parts.push(keep(`<span style="font-weight:600;">${esc(w.high)}°</span>${w.low != null
      ? `<span class="w-mu" style="color:${C.muted};">&nbsp;/&nbsp;${esc(w.low)}°</span>` : ''}`));
  }
  if (w.rain != null && w.rain >= 20) {
    parts.push(keep(`💧&nbsp;${esc(w.rain)}%<span class="w-mu" style="color:${C.muted};">&nbsp;chance of rain</span>`));
  }
  const icon = weatherIcon(w.summary);
  return `<table role="presentation" class="w-sf" cellpadding="0" cellspacing="0" border="0" style="background:${C.soft};border-radius:22px;"><tr>`
    + (icon ? `<td valign="middle" style="padding:8px 0 8px 14px;font-size:22px;line-height:28px;">${icon}</td>` : '')
    + `<td class="w-tx" valign="middle" style="padding:10px 2px 10px ${icon ? 10 : 18}px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.text};">${parts.join('')}</td>`
    + '</tr></table>';
}

/*
 * What each class is repainted to in dark mode, from the theme's dark colours.
 * An element can carry several (a stop's cell is text with a line above it).
 */
function darkRules(D) {
  return [
    ['w-pg', `background-color:${D.page}`],
    ['w-cd', `background-color:${D.card};border-color:${D.line}`],
    ['w-tx', `color:${D.text}`],
    ['w-mu', `color:${D.muted}`],
    ['w-ln', `border-color:${D.line}`],
    ['w-sf', `background-color:${D.soft}`],
    ['w-ac', `color:${D.accent}`],
    ['w-pl', `color:${D.accent};border-color:${D.accent};background-color:${D.card}`],
    ['w-bt', `background-color:${D.accent};color:${D.onAccent}`],
    ['w-bx', `border-color:${D.muted};background-color:${D.card}`],
  ];
}

const loud = (decls) => decls.split(';').map((d) => `${d} !important`).join(';');

/** The two stylesheets that repaint an email in its theme's dark colours. */
export function darkStyles(C) {
  const rules = darkRules(C.dark || C);
  const system = rules.map(([cls, decls]) => `.${cls}{${loud(decls)}}`).join('\n');
  const outlook = rules.map(([cls, decls]) => [
    `[data-ogsc] .${cls}`, `[data-ogsb] .${cls}`, `.${cls}[data-ogsc]`, `.${cls}[data-ogsb]`,
  ].join(',') + `{${loud(decls)}}`).join('\n');
  return `<style>
:root{color-scheme:light dark;supported-color-schemes:light dark;}
@media (prefers-color-scheme: dark){
${system}
}
</style>
<style>
${outlook}
</style>`;
}

function frame({ title, preheader, body, footer, C }) {
  // Spacers after the preheader, so an inbox's preview line stops there and
  // does not run on into the email's first words.
  const spacer = '&#847;&zwnj;&nbsp;'.repeat(40);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(title)}</title>
${darkStyles(C)}
</head>
<body class="w-pg" style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}${spacer}</div>
<table role="presentation" class="w-pg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};">
<tr><td align="center" style="padding:24px 10px;">
<table role="presentation" class="w-cd" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:${WIDTH}px;background:${C.card};border:1px solid ${C.line};border-radius:16px;">
${body}
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:${WIDTH}px;">
<tr><td class="w-mu" style="padding:18px 12px;font-family:${SANS};font-size:13px;line-height:20px;color:${C.muted};">${footer}</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

function button(href, label, C) {
  return `<a class="w-bt" href="${esc(href)}" style="display:inline-block;background:${C.accent};color:${C.onAccent};font-family:${SANS};font-size:16px;line-height:20px;font-weight:600;text-decoration:none;padding:14px 26px;border-radius:999px;">${esc(label)}</a>`;
}

/*
 * A smaller button for one thing a block offers (a stop on the map, the
 * packing list): outlined in the accent, which is 4.5:1 on the card, so it
 * reads as something to press and not as the weather's chip beside it. Always
 * on the card, never inside a tinted box, where that has not been checked.
 */
function smallButton(href, label, C) {
  return `<a class="w-pl" href="${esc(href)}" style="display:inline-block;margin:10px 8px 0 0;padding:7px 15px;border:1px solid ${C.accent};border-radius:999px;background:${C.card};color:${C.accent};font-family:${SANS};font-size:14px;line-height:18px;font-weight:600;text-decoration:none;white-space:nowrap;">${esc(label)}</a>`;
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
 * The pictures this email shows: the trip's cover across its head (or, for a
 * trip without one, the day's first place photograph), and beside each stop
 * its own, the first STOP_PICTURES of them. A stop whose photograph is the
 * one at the head does not show it twice. No pictures without the route's
 * address to ask for them at (links.picture).
 */
function picturesFor(model, links) {
  const base = links && links.picture;
  const out = { hero: null, stops: new Map(), google: false };
  if (!base) return out;
  const all = model.stops.flatMap((s) => [s, ...(s.kids || [])]).filter((s) => s.photo);
  const lead = model.cover ? null : all[0] || null;
  const pic = model.cover || (lead && lead.photo);
  if (pic) {
    out.hero = { url: pictureUrl(base, pic, 'cover'), alt: lead ? lead.title : model.tripName };
    if (pic.ref) out.google = true;
  }
  for (const s of all) {
    if (s === lead) continue;
    if (out.stops.size >= STOP_PICTURES) break;
    out.stops.set(s, pictureUrl(base, s.photo, model.stops.includes(s) ? 'stop' : 'kid'));
    out.google = true;
  }
  return out;
}

function picture(url, size, alt, radius, C) {
  const [w, h] = PICTURE_SIZES[size].show;
  return `<img src="${esc(url)}" width="${w}" height="${h}" alt="${esc(alt)}" style="display:block;width:${w}px;height:${h}px;border:0;border-radius:${radius}px;background:${C.soft};font-family:${SANS};font-size:11px;line-height:14px;color:${C.muted};">`;
}

/*
 * One stop: when it is, above its name in the accent; its name, which opens
 * it in Wander; what it says; buttons to it on the map and, for a flight, to
 * its status; its photograph to the right. The stops inside it follow, each
 * set in behind a line down its left.
 */
function stopBlock(stop, nested, C, links, pics) {
  const head = [stop.label, stop.title].filter(Boolean).join(' · ');
  const open = stopUrl(stop, links);
  const onMap = mapUrl(stop, links);
  const when = [stop.time, stop.end].filter(Boolean).join(' – ');
  const size = nested ? 'kid' : 'stop';
  const small = (s, gap = 3) => `<div class="w-mu" style="padding-top:${gap}px;font-family:${SANS};font-size:${nested ? 14 : 15}px;line-height:${nested ? 20 : 22}px;color:${C.muted};">${s}</div>`;
  const lines = [];
  if (when) lines.push(`<div class="w-ac" style="padding-bottom:3px;font-family:${MONO};font-size:14px;line-height:20px;font-weight:600;color:${C.accent};">${esc(when)}</div>`);
  lines.push(`<div class="w-tx" style="font-family:${SANS};font-size:${nested ? 16 : 18}px;line-height:${nested ? 22 : 25}px;font-weight:600;color:${C.text};">${open
    ? `<a class="w-tx" href="${esc(open)}" style="color:${C.text};text-decoration:none;">${esc(head)}</a>`
    : esc(head)}</div>`);
  if (stop.line) lines.push(small(esc(stop.line)));
  if (stop.where) lines.push(small(esc(stop.where)));
  if (stop.ref) lines.push(small(`Ref <span class="w-tx" style="font-family:${MONO};color:${C.text};">${esc(stop.ref)}</span>`));
  if (stop.notes) lines.push(small(esc(stop.notes), 6));
  const buttons = buttonRow([onMap && smallButton(onMap, 'Show on map', C),
    stop.status && smallButton(stop.status, 'Flight status', C)]);
  if (buttons) lines.push(buttons);

  const shot = pics.stops.get(stop);
  const words = `<td valign="top" style="padding:0;">${lines.join('\n')}</td>`;
  const photo = shot
    ? `<td valign="top" width="${PICTURE_SIZES[size].show[0] + 16}" align="right" style="padding:2px 0 0 16px;">${picture(shot, size, stop.title, nested ? 8 : 12, C)}</td>`
    : '';
  const inner = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${words}${photo}</tr></table>`;
  if (nested) {
    return `<tr><td class="w-ln" style="padding:7px 0 7px 16px;border-left:2px solid ${C.line};">${inner}</td></tr>`;
  }
  const kids = (stop.kids || []).map((k) => stopBlock(k, true, C, links, pics)).join('');
  return `<tr><td class="w-ln" style="padding:18px 0;border-top:1px solid ${C.line};">${inner}${kids
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;">${kids}</table>`
    : ''}</td></tr>`;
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

/*
 * A box drawn with a table cell, not a form control (mail apps strip those)
 * and not an empty <div>, which a dark Outlook lost. The empty box has a fill
 * as well as a border, so a dark mode repaints it rather than losing it.
 */
function checkBox(packed, C) {
  const cell = packed
    ? `<td class="w-bt" width="20" height="20" align="center" style="width:20px;height:20px;border-radius:5px;background:${C.accent};color:${C.onAccent};font-family:${SANS};font-size:14px;line-height:20px;font-weight:700;text-align:center;">&#10003;</td>`
    : `<td class="w-bx" width="16" height="16" style="width:16px;height:16px;border:2px solid ${C.muted};border-radius:5px;background:${C.card};font-size:1px;line-height:1px;">&nbsp;</td>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${cell}</tr></table>`;
}

// `html` is ready to go in: escaped, or built from escaped parts.
function checkRow(html, packed, C) {
  const words = packed
    ? `class="w-mu" style="padding:4px 0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.muted};text-decoration:line-through;"`
    : `class="w-tx" style="padding:4px 0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.text};"`;
  return `<tr><td valign="top" width="32" style="padding:6px 12px 4px 0;">${checkBox(packed, C)}</td>`
    + `<td valign="top" ${words}>${html}</td></tr>`;
}

/** A section's heading under a line across the card, and what it amounts to. */
function sectionHead(title, sub, C) {
  return `<div class="w-ln" style="border-top:1px solid ${C.line};padding-top:22px;">`
    + `<div class="w-tx" style="font-family:${SANS};font-size:18px;line-height:25px;color:${C.text};font-weight:600;">${esc(title)}</div>`
    + (sub ? `<div class="w-mu" style="padding-top:2px;font-family:${SANS};font-size:15px;line-height:22px;color:${C.muted};">${esc(sub)}</div>` : '')
    + '</div>';
}

function packingBlock(model, C, links) {
  const p = packingShown(model);
  const more = (n, what) => (n > 0
    ? `<tr><td></td><td class="w-mu" style="padding:4px 0;font-family:${SANS};font-size:15px;line-height:22px;color:${C.muted};">${esc(`and ${n} more ${what}`)}</td></tr>`
    : '');
  return `<tr><td style="padding:22px 28px 0;">
${sectionHead('Packing list', packingSummary(model), C)}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;">
${p.unpacked.map((l) => checkRow(esc(l), false, C)).join('')}${more(p.moreUnpacked, 'to pack')}
${p.packed.map((l) => checkRow(esc(l), true, C)).join('')}${more(p.morePacked, 'packed')}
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
 * The trip notes are Markdown (lib/notesMarkdown.js), drawn here as an email
 * can carry it: inline styles, checklists as the packing list's boxes, links
 * only to the web, mail and phone. HTML in the notes is shown as the text it
 * is. Every word is escaped.
 */
export function notesHtml(md, C) {
  const tree = parseNotes(md);
  const defs = new Map();
  const id = (n) => String(n.identifier || '').toLowerCase();
  (function walk(n) {
    if (n.type === 'definition') defs.set(id(n), n.url);
    (n.children || []).forEach(walk);
  }(tree));
  const link = (url, inner) => {
    const href = safeHref(url);
    return href ? `<a class="w-ac" href="${esc(href)}" style="color:${C.accent};text-decoration:underline;">${inner}</a>` : inner;
  };
  const code = (v) => `<span style="font-family:${MONO};font-size:14px;">${esc(v)}</span>`;
  const inline = (nodes) => (nodes || []).map((n) => {
    switch (n.type) {
      case 'text': return esc(n.value);
      case 'break': return '<br>';
      case 'strong': return `<strong>${inline(n.children)}</strong>`;
      case 'emphasis': return `<em>${inline(n.children)}</em>`;
      case 'delete': return `<s>${inline(n.children)}</s>`;
      case 'inlineCode': return code(n.value);
      case 'link': return link(n.url, inline(n.children));
      case 'linkReference': return link(defs.get(id(n)), inline(n.children));
      case 'image': return link(n.url, esc(n.alt || n.url));
      case 'imageReference': return link(defs.get(id(n)), esc(n.alt || ''));
      case 'footnoteReference': return `<sup>${esc(n.label || n.identifier)}</sup>`;
      case 'html': return esc(n.value);
      default: return n.children ? inline(n.children) : '';
    }
  }).join('');
  const at = (i) => (i ? 'margin:10px 0 0;' : 'margin:0;');
  const flow = (nodes) => (nodes || []).filter((n) => n.type !== 'definition').map((n, i) => block(n, at(i))).join('');
  // An item's first line is its words; anything under it (a second paragraph, a list) follows.
  const itemBody = (item) => item.children.map((c, j) => (
    c.type === 'paragraph' && !j ? inline(c.children) : block(c, 'margin:6px 0 0;')
  )).join('');
  function block(n, m) {
    switch (n.type) {
      case 'paragraph': return `<div style="${m}">${inline(n.children)}</div>`;
      case 'heading': {
        const big = n.depth === 1;
        return `<div style="${m}font-weight:700;font-size:${big ? 18 : 16}px;line-height:${big ? 26 : 24}px;">${inline(n.children)}</div>`;
      }
      case 'blockquote':
        return `<div class="w-mu w-ln" style="${m}border-left:3px solid ${C.line};padding-left:12px;color:${C.muted};">${flow(n.children)}</div>`;
      case 'code':
        return `<div style="${m}font-family:${MONO};font-size:14px;line-height:20px;white-space:pre-wrap;">${esc(n.value)}</div>`;
      case 'thematicBreak':
        return `<div class="w-ln" style="${m}border-top:1px solid ${C.line};height:1px;line-height:1px;font-size:1px;">&nbsp;</div>`;
      case 'list': {
        if (n.children.some((i) => typeof i.checked === 'boolean')) {
          const rows = n.children.map((item) => (typeof item.checked === 'boolean'
            ? checkRow(itemBody(item), item.checked, C)
            : `<tr><td valign="top" width="32" class="w-mu" style="padding:4px 12px 4px 6px;color:${C.muted};">&bull;</td><td valign="top" style="padding:4px 0;">${itemBody(item)}</td></tr>`));
          return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="${m}">${rows.join('')}</table>`;
        }
        const tag = n.ordered ? 'ol' : 'ul';
        const start = n.ordered && Number.isInteger(n.start) && n.start !== 1 ? ` start="${n.start}"` : '';
        const items = n.children.map((item) => `<li style="margin:2px 0;">${itemBody(item)}</li>`).join('');
        return `<${tag}${start} style="${m}padding:0 0 0 24px;">${items}</${tag}>`;
      }
      case 'table': {
        const rows = n.children.map((row, r) => `<tr>${row.children.map((cell) => {
          const weight = r ? '' : 'font-weight:700;';
          return `<td class="w-ln" valign="top" style="border:1px solid ${C.line};padding:4px 8px;font-size:14px;line-height:20px;${weight}">${inline(cell.children)}</td>`;
        }).join('')}</tr>`).join('');
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="${m}border-collapse:collapse;">${rows}</table>`;
      }
      case 'html': return `<div style="${m}white-space:pre-wrap;">${esc(n.value)}</div>`;
      case 'footnoteDefinition':
        return `<div class="w-mu" style="${m}font-size:14px;color:${C.muted};"><sup>${esc(n.label || n.identifier)}</sup> ${flow(n.children)}</div>`;
      default: return n.children ? flow(n.children) : '';
    }
  }
  return flow(tree.children);
}

/*
 * The trip's own notes, formatted (notesHtml), in a tinted box that sets
 * them apart from the day. The button sits under the box, on the card.
 */
function tripNotesBlock(model, C, links) {
  const body = notesHtml(model.tripNotes, C);
  return `<tr><td style="padding:22px 28px 0;">
${sectionHead('Trip notes', '', C)}
<div class="w-sf w-tx" style="margin-top:10px;background:${C.soft};border-radius:12px;padding:14px 16px;font-family:${SANS};font-size:16px;line-height:24px;color:${C.text};">${body}</div>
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
 * The day in a line, for the inbox's preview under the subject: "Flight to
 * Tokyo at 7:05am, then Check-in · Hotel Gracery and 2 more". '' for a day
 * with nothing in it.
 */
export function dayGlance(model) {
  const tops = model.stops;
  if (!tops.length) return '';
  const name = (s) => [s.label, s.title].filter(Boolean).join(' · ');
  const first = `${name(tops[0])}${tops[0].time ? ` at ${tops[0].time}` : ''}`;
  const then = tops[1] ? `, then ${name(tops[1])}` : '';
  const more = tops.length > 2 ? ` and ${tops.length - 2} more` : '';
  return `${first}${then}${more}`;
}

/**
 * The daily briefing. `links` = { trip, map, packing, notes, picture,
 * settings, unsubscribe } (absolute URLs; map, packing, notes and picture may
 * be missing, and their buttons or pictures are then left out); `mode` is
 * 'morning' or 'evening', which only changes the wording; `theme` is a
 * theme's id (lib/notify/themes.js).
 */
export function briefingEmail(model, { links, mode = 'morning', theme }) {
  const C = themeFor(theme);
  const { heading, subject, when } = briefingTitles(model, mode);
  const weather = weatherText(model.weather);
  const kicker = [model.tripName, model.dayCount > 1 && model.dayNumber > 0 ? `${model.dayNumber} of ${model.dayCount}` : '']
    .filter(Boolean).join(' · ');
  const place = model.destination ? `${when}, in ${model.destination}` : when;
  const pics = picturesFor(model, links);
  const [heroW, heroH] = PICTURE_SIZES.cover.show;

  const rows = [];
  if (pics.hero) {
    // As wide as the card and no wider; its height follows, as it was cut to this shape.
    rows.push(`<tr><td style="padding:0;"><img src="${esc(pics.hero.url)}" width="${heroW}" height="${heroH}" alt="${esc(pics.hero.alt)}" style="display:block;width:100%;max-width:${heroW}px;height:auto;border:0;border-radius:15px 15px 0 0;background:${C.soft};font-family:${SANS};font-size:13px;color:${C.muted};"></td></tr>`);
  }
  rows.push(`<tr><td style="padding:${pics.hero ? 24 : 30}px 28px 4px;">
<div class="w-ac" style="font-family:${SANS};font-size:13px;line-height:18px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${C.accent};">${esc(kicker)}</div>
<h1 class="w-tx" style="margin:8px 0 4px;font-family:${SERIF};font-weight:400;font-size:34px;line-height:40px;color:${C.text};">${esc(heading)}</h1>
<div class="w-mu" style="font-family:${SANS};font-size:16px;line-height:24px;color:${C.muted};">${esc(place)}</div>
</td></tr>`);
  if (weather) {
    rows.push(`<tr><td style="padding:16px 28px 0;">${weatherPill(model.weather, C)}</td></tr>`);
  }
  if (model.stops.length) {
    rows.push(`<tr><td style="padding:18px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${model.stops.map((s) => stopBlock(s, false, C, links, pics)).join('')}</table></td></tr>`);
  } else {
    rows.push(`<tr><td class="w-mu" style="padding:20px 28px 0;font-family:${SANS};font-size:16px;line-height:24px;color:${C.muted};">Nothing is planned for this day yet.
${buttonRow([smallButton(links.trip, 'Plan it in Wander', C)])}</td></tr>`);
  }
  const packing = model.unpacked.length + model.packed.length > 0;
  if (packing) rows.push(packingBlock(model, C, links));
  if (model.tripNotes) rows.push(tripNotesBlock(model, C, links));
  rows.push(`<tr><td style="padding:28px 28px 30px;">${button(links.trip, 'Open the trip', C)}</td></tr>`);

  const footer = `You get this because daily briefings are on in Wander. `
    + `<a class="w-mu" href="${esc(links.settings)}" style="color:${C.muted};">Change when it comes or what is in it</a> · `
    + `<a class="w-mu" href="${esc(links.unsubscribe)}" style="color:${C.muted};">Stop these emails</a>`
    + (pics.google ? '<br>Photographs of places from Google.' : '');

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
    html: frame({
      title: subject,
      preheader: [dayGlance(model), weather].filter(Boolean).join(' · ') || place,
      body: rows.join('\n'),
      footer,
      C,
    }),
    text,
  };
}

/** The one email sent before any other: is this address yours, and do you want these? */
export function confirmEmail({ confirmUrl, theme }) {
  const C = themeFor(theme);
  const subject = 'Confirm email notifications from Wander';
  const body = `<tr><td style="padding:30px 28px;">
<h1 class="w-tx" style="margin:0 0 10px;font-family:${SERIF};font-weight:400;font-size:32px;line-height:38px;color:${C.text};">Turn on emails from Wander?</h1>
<p class="w-tx" style="margin:0 0 22px;font-family:${SANS};font-size:16px;line-height:24px;color:${C.text};">Someone signed in to Wander with this address asked for email notifications: a briefing on each day of their trips. Confirm it was you, and they start.</p>
${button(confirmUrl, 'Yes, send them', C)}
<p class="w-mu" style="margin:22px 0 0;font-family:${SANS};font-size:14px;line-height:21px;color:${C.muted};">If it was not you, ignore this email. Nothing is sent to this address until it is confirmed.</p>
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
