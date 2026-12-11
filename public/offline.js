import { listDownloads, removeDownload } from '/offline-store.js';
import { tripNow, validZone } from '/trip-time.js';
import { clockStamp, clockText, clockTime, storedClock } from '/clock.js';

// 12- or 24-hour time, as the app last showed it on this device.
const clock = storedClock();

const root = document.getElementById('reader');
const fromPath = location.pathname.match(/^\/trips\/([^/]+)/)?.[1];
let selected = new URLSearchParams(location.search).get('trip') || fromPath || '';
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
function button(text, action) { const b = el('button', text); b.onclick = action; return b; }
function link(text, href, className = 'button') { const a = el('a', text, className); a.href = href; return a; }
function card(a) {
  const box = el('article', null, 'card');
  box.append(el('p', [a.start_time, a.end_time].map((t) => clockTime(t, clock)).filter(Boolean).join(' – '), 'time'), el('h3', a.title));
  if (a.location) box.append(el('p', a.location));
  if (a.booking_ref) box.append(el('p', `Booking: ${a.booking_ref}`));
  for (const [key, value] of Object.entries(a.details || {})) {
    if (value) box.append(el('p', `${key.replaceAll('_', ' ')}: ${clockText(String(value), clock)}`, 'muted'));
  }
  if (a.notes) box.append(el('p', clockText(a.notes, clock), 'notes'));
  if (a.location || (a.lat != null && a.lng != null)) {
    const destination = a.lat != null && a.lng != null ? `${a.lat},${a.lng}` : a.location;
    box.append(link('Directions · connection needed', `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`));
  }
  return box;
}
/*
 * The trip notes are Markdown. A download keeps them as their syntax tree
 * (trip.notes_tree, made by the app with lib/notesMarkdown.js), drawn here
 * with the page's own elements: nothing in the notes is ever run as HTML.
 * Downloads from before have only the text, shown as it was.
 */
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
const PHRASING = new Set(['paragraph', 'heading', 'emphasis', 'strong', 'delete', 'link', 'linkReference', 'tableCell']);
function notesKids(n, into, defs) {
  for (const c of n.children || []) {
    const d = notesDraw(c, defs, PHRASING.has(n.type));
    if (d) into.append(d);
  }
  return into;
}
function notesLink(url, n, defs) {
  if (!SAFE_LINK.test(String(url || ''))) return notesKids(n, el('span'), defs);
  const a = el('a');
  a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return notesKids(n, a, defs);
}
function notesDraw(n, defs, inline) {
  const key = String(n.identifier || '').toLowerCase();
  switch (n.type) {
    case 'text': return document.createTextNode(clockText(n.value, clock));
    case 'break': return el('br');
    case 'paragraph': return notesKids(n, el('p'), defs);
    case 'heading': { const h = el(`h${Math.min(6, n.depth + 2)}`); h.dataset.level = n.depth; return notesKids(n, h, defs); }
    case 'strong': return notesKids(n, el('strong'), defs);
    case 'emphasis': return notesKids(n, el('em'), defs);
    case 'delete': return notesKids(n, el('del'), defs);
    case 'inlineCode': return el('code', n.value);
    case 'link': return notesLink(n.url, n, defs);
    case 'linkReference': return notesLink(defs.get(key), n, defs);
    case 'image': case 'imageReference': return el('span', n.alt || '');
    case 'footnoteReference': return el('sup', n.label || n.identifier);
    case 'list': {
      const list = el(n.ordered ? 'ol' : 'ul');
      if (n.ordered && n.start > 1) list.start = n.start;
      for (const item of n.children) {
        const li = el('li');
        if (typeof item.checked === 'boolean') {
          li.className = 'task'; li.dataset.checked = item.checked;
          li.append(el('span', item.checked ? '✓' : '○', 'tick'), notesKids(item, el('div'), defs));
        } else notesKids(item, li, defs);
        list.append(li);
      }
      return list;
    }
    case 'blockquote': return notesKids(n, el('blockquote'), defs);
    case 'code': { const pre = el('pre'); pre.append(el('code', n.value)); return pre; }
    case 'thematicBreak': return el('hr');
    case 'table': {
      const table = el('table');
      n.children.forEach((row, r) => {
        const tr = el('tr');
        row.children.forEach((cell) => tr.append(notesKids(cell, el(r ? 'td' : 'th'), defs)));
        table.append(tr);
      });
      return table;
    }
    case 'html': return inline ? document.createTextNode(n.value) : el('p', n.value, 'asis');
    case 'definition': return null;
    default: return n.children ? notesKids(n, el(inline ? 'span' : 'div'), defs) : null;
  }
}
function tripNotes(trip) {
  const tree = trip.notes_tree;
  if (!tree || !Array.isArray(tree.children)) return el('p', clockText(trip.notes, clock), 'card notes');
  const defs = new Map();
  (function walk(n) {
    if (n.type === 'definition') defs.set(String(n.identifier || '').toLowerCase(), n.url);
    (n.children || []).forEach(walk);
  }(tree));
  return notesKids(tree, el('div', null, 'card notes-md'), defs);
}
async function render() {
  try {
    const saved = await listDownloads();
    const snapshot = saved.find((s) => s.id === selected);
    root.replaceChildren();
    root.append(el('p', 'Saved on this device · read only', 'tag'));
    if (!snapshot) {
      root.append(el('h1', 'Your downloaded trips'));
      if (!saved.length) root.append(el('p', 'No trips downloaded here. Connect to the internet, open a trip and choose Download for offline.'));
      else if (selected) root.append(el('p', 'This trip has not been downloaded. Your other saved trips are below.'));
      for (const s of saved) {
        const box = el('section', null, 'card');
        box.append(el('h2', s.trip.name), el('p', s.trip.destination), el('p', `Saved ${clockStamp(s.savedAt, clock)}`, 'muted'));
        box.append(button('Open saved trip', () => { selected = s.id; history.replaceState(null, '', `/offline.html?trip=${encodeURIComponent(s.id)}`); render(); }));
        root.append(box);
      }
      return;
    }
    const { trip, activities, packing } = snapshot;
    root.append(link('← All downloads', '/offline.html'), el('h1', trip.name), el('p', `${trip.destination || ''} · ${trip.start_date} – ${trip.end_date}`));
    root.append(el('p', `Saved ${clockStamp(snapshot.savedAt, clock)}. Changes made afterwards are not included.`, 'muted'));
    root.append(el('p', validZone(trip.timezone) ? `Local times in ${trip.timezone}. Flights show their endpoint time zones.` : 'Destination time zone has not been set. Check local times before travelling.', 'muted'));
    const state = tripNow(trip, activities);
    const lead = state.now || state.next;
    if (state.live && lead) {
      const box = card(lead); box.classList.add('today');
      box.prepend(el('p', `Today · ${state.now ? 'Now' : 'Up next'}`, 'tag')); root.append(box);
    }
    const ordered = activities.slice().sort((a, b) => a.day.localeCompare(b.day) || (a.start_time || '99').localeCompare(b.start_time || '99') || (a.sort_order || 0) - (b.sort_order || 0));
    let day;
    for (const a of ordered) { if (a.day !== day) { day = a.day; root.append(el('h2', day)); } root.append(card(a)); }
    if (trip.notes) root.append(el('h2', 'Trip notes'), tripNotes(trip));
    if (packing.length) {
      root.append(el('h2', 'Packing list')); const list = el('ul', null, 'packing');
      packing.forEach((p) => list.append(el('li', `${p.packed ? '✓' : '○'} ${p.label}${p.qty > 1 ? ` × ${p.qty}` : ''}`))); root.append(list);
    }
    const actions = el('div', null, 'actions');
    actions.append(link('Open live trip', `/trips/${trip.id}`), button('Remove download', async () => {
      await removeDownload(trip.id); selected = ''; await render();
    })); root.append(actions);
    root.append(el('p', 'Anyone using this browser can read downloaded trips. Signing out of Wander removes them. Browser storage can be cleared by your device; keep a PDF for essential bookings.', 'muted'));
  } catch (e) { root.replaceChildren(el('h1', 'Could not open downloads'), el('p', e.message)); }
}
render();
// Keep Today current without interrupting scrolling or keyboard focus.
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
window.addEventListener('storage', (event) => { if (event.key === 'wander.offline.owner') render(); });
