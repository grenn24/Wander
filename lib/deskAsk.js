/*
 * The Assistant and the planning desk: the sticky notes everyone on a trip
 * keeps beside the itinerary (components/PlanningDesk.jsx), which are not the
 * trip's notes page.
 *
 * The model reads the desk in the trip context, then asks for changes with
 * change_desk. The server checks what it asked for against the desk it read
 * (cleanDeskCall) and finds the photographs (lib/realPhotos.js); the page
 * shows the result and saves nothing until the traveller applies it
 * (deskSaves, then lib/sharedPlanningDesk.js).
 *
 * Pure, for the server and the page alike.
 */
import { stopTokens } from './tripAsk.js';

export const PAPER_COLOURS = ['sand', 'sage', 'rose', 'sky', 'lavender', 'peach'];
export const MAX_DESK_NOTES = 12;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const hex = (id) => String(id || '').replace(/-/g, '').toLowerCase();

/** The desk as rows come back from trip_desk_items: one note per live row. */
export const deskNotes = (rows) => (rows || [])
  .filter((r) => r && r.id && !r.deleted)
  .map((r) => ({ ...(r.payload || {}), id: r.id }));

/** A note's token, the way stops have them (lib/tripAsk.js, stopTokens). */
export const deskTokens = (notes) => stopTokens(notes);

/** The note a token names, if it is still on the desk. */
export function deskFor(notes, token) {
  const t = String(token || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (t.length < 6) return null;
  return (notes || []).find((n) => hex(n.id).startsWith(t)) || null;
}

const dayLabel = (day, days) => {
  const i = (days || []).indexOf(day);
  return i >= 0 ? `Day ${i + 1} (${day})` : 'Whole trip';
};

/** The desk, for the trip context the Assistant reads. */
export function deskContext(notes, days = []) {
  const head = 'Planning desk: the sticky notes everyone on the trip keeps beside the itinerary (not the trip notes). Each: [token] day, text, picture.';
  if (!notes || !notes.length) return `${head}\nThe planning desk is empty.`;
  const token = deskTokens(notes);
  const lines = notes.slice(0, 80).map((n) => {
    const picture = n.photo && n.photo.ref ? `photo of ${clip(n.photo.place, 80) || 'a place'}`
      : n.picture || n.blob ? 'a picture someone added' : '';
    return [`- [${token(n)}] ${dayLabel(n.day, days)}`, `"${clip(n.text, 300)}"`, picture].filter(Boolean).join(' · ');
  });
  return [head, ...lines].join('\n');
}

export const DESK_TOOL = {
  type: 'function',
  name: 'change_desk',
  description: 'Add, edit or remove notes on the trip\'s planning desk — the sticky notes everyone on the trip keeps beside the itinerary — each optionally with a photograph of a real place. The app finds the photographs, shows the traveller the notes and saves nothing until they approve.',
  strict: true,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'notes'],
    properties: {
      summary: { type: 'string', description: 'One short sentence saying what changes on the desk.' },
      notes: {
        type: 'array',
        description: `Every change to the desk, at most ${MAX_DESK_NOTES}.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'note', 'text', 'day', 'colour', 'stop', 'photo', 'remove_photo'],
          properties: {
            action: { type: 'string', enum: ['add', 'edit', 'remove'] },
            note: { type: ['string', 'null'], description: 'Edit and remove: the note\'s token from the planning desk. Null when adding.' },
            text: { type: ['string', 'null'], description: 'The note\'s whole text, when adding or rewriting it. Null keeps the text.' },
            day: { type: ['string', 'null'], description: 'The day to pin the note to, as its date YYYY-MM-DD, or "trip" for the whole trip. Null keeps the day; an added note with null is for the whole trip.' },
            colour: { type: ['string', 'null'], enum: [...PAPER_COLOURS, null], description: 'Paper colour. Null keeps it, or lets the app choose.' },
            stop: { type: ['string', 'null'], description: 'To show a planned stop’s photograph: that stop’s token from the itinerary. Its own photo is used. Null otherwise.' },
            photo: { type: ['string', 'null'], description: 'Instead, for a place that is not a planned stop: a real, specific place to show a photograph of: its exact name, area and city, e.g. "MoMA Design Store, Ginza Loft, Tokyo". Null for no new photograph.' },
            remove_photo: { type: 'boolean', description: 'True to take the note\'s picture off.' },
          },
        },
      },
    },
  },
};

/**
 * What the model asked for, checked against the desk it was shown: notes it
 * names must still be there, days must be the trip's, and an added note must
 * say or show something. Edits and removals carry the note's full id, so a
 * proposal applied days later still points at the right note.
 */
export function cleanDeskCall(args, { notes = [], days = [] } = {}) {
  const asked = Array.isArray(args && args.notes) ? args.notes.slice(0, MAX_DESK_NOTES) : [];
  const out = [];
  for (const a of asked) {
    if (!a || !['add', 'edit', 'remove'].includes(a.action)) continue;
    const text = a.text == null ? null : String(a.text).trim().slice(0, 1000);
    const query = clip(a.photo, 160);
    const stop = String(a.stop || '').toLowerCase().replace(/[^0-9a-f]/g, '').slice(0, 32);
    const pictured = stop.length >= 6 ? { stop } : query ? { query } : {};
    let day;
    if (a.day === 'trip') day = null;
    else if (DAY.test(a.day || '') && days.includes(a.day)) day = a.day;
    const colour = PAPER_COLOURS.includes(a.colour) ? a.colour : undefined;
    if (a.action === 'add') {
      if (!text && !pictured.stop && !pictured.query) continue;
      out.push({ action: 'add', text: text || '', day: day ?? null, ...(colour ? { colour } : {}), ...pictured });
      continue;
    }
    const note = deskFor(notes, a.note);
    if (!note) continue;
    const was = { text: clip(note.text, 300), day: note.day ?? null };
    if (a.action === 'remove') { out.push({ action: 'remove', id: note.id, was }); continue; }
    const edit = { action: 'edit', id: note.id, was };
    if (text != null && text !== (note.text || '')) edit.text = text;
    if (day !== undefined && day !== (note.day ?? null)) edit.day = day;
    if (colour && colour !== note.colour) edit.colour = colour;
    if (pictured.stop || pictured.query) Object.assign(edit, pictured);
    else if (a.remove_photo && (note.photo || note.picture)) edit.removePhoto = true;
    if (Object.keys(edit).length > 3) out.push(edit);
  }
  return { summary: clip(args && args.summary, 300), notes: out };
}

/** How a note reads in the proposal: what it does to the desk. */
export function describeDeskNote(n, days = []) {
  const quote = (t) => `“${clip(t, 70)}${clip(t, 71).length > 70 ? '…' : ''}”`;
  if (n.action === 'remove') return `Remove ${n.was && n.was.text ? quote(n.was.text) : 'a note'}`;
  if (n.action === 'add') return n.text ? `Add ${quote(n.text)}` : 'Add a photo note';
  const bits = [];
  if (n.text != null) bits.push(`text to ${quote(n.text)}`);
  if (n.day !== undefined) bits.push(`move to ${dayLabel(n.day, days).replace(/ \(.*\)$/, '')}`);
  if (n.colour) bits.push(`${n.colour} paper`);
  if (n.query || n.stop || n.photo) bits.push('new photo');
  if (n.removePhoto) bits.push('take the picture off');
  return `Edit ${n.was && n.was.text ? quote(n.was.text) : 'a note'}: ${bits.join(', ')}`;
}

/**
 * The saves that apply a proposal to the desk as it is now (`live`, read
 * just before): new notes placed the way the desk places its own, edits and
 * removals only for notes still there. A note deleted since the proposal is
 * skipped, never brought back.
 */
export function deskSaves(proposal, live = [], newId = () => crypto.randomUUID()) {
  const placed = [...live];
  const changes = [];
  let skipped = 0;
  for (const n of (proposal && proposal.notes) || []) {
    if (n.action === 'add') {
      const side = placed.length % 2 ? 'right' : 'left';
      const day = n.day ?? null;
      const siblings = placed.filter((item) => item.side === side && (item.day ?? null) === day).length;
      const item = {
        id: newId(n), kind: 'note', text: n.text || '', side, day, x: 0.3, y: 60 + siblings * 45,
        width: 224, height: n.photo ? 300 : 190, rotation: side === 'left' ? -2 : 2,
        colour: n.colour || ['sand', 'sage', 'rose'][placed.length % 3],
        ...(n.photo ? { photo: n.photo } : {}),
      };
      placed.push(item);
      const { id, ...patch } = item;
      changes.push({ id, create: true, patch });
      continue;
    }
    const note = live.find((item) => item.id === n.id);
    if (!note) { skipped += 1; continue; }
    if (n.action === 'remove') { changes.push({ id: n.id, patch: {}, remove: true }); continue; }
    const patch = {};
    if (n.text != null) patch.text = n.text;
    if (n.day !== undefined) Object.assign(patch, { day: n.day, y: 50 });
    if (n.colour) patch.colour = n.colour;
    if (n.photo) Object.assign(patch, { photo: n.photo, picture: null, height: Math.max(Number(note.height) || 0, 300) });
    else if (n.removePhoto) Object.assign(patch, { photo: null, picture: null });
    if (Object.keys(patch).length) changes.push({ id: n.id, patch });
  }
  return { changes, skipped };
}
