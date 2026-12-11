/*
 * The Assistant and the packing list (components/Packing.jsx): everyone on a
 * trip shares one list of items, each with a group, a quantity and a tick.
 *
 * The model reads the list in the trip context, each item with a token the
 * way stops have them, then asks for changes with change_packing. The server
 * checks what it asked for against the list it read (cleanPackingCall); the
 * page shows the result and saves nothing until the traveller applies it
 * (packingSaves, then TripProvider's applyPacking).
 *
 * Pure, for the server and the page alike.
 */
import { stopTokens } from './tripAsk.js';

// The Packing page's groups, in its order. lib/ai.js keeps the same list for
// the list generator; it is server-only, so the page cannot import it here.
export const PACK_GROUPS = ['general', 'clothes', 'tech', 'documents', 'toiletries', 'meds'];
export const MAX_PACKING_CHANGES = 40;
const MAX_QTY = 99;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const hex = (id) => String(id || '').replace(/-/g, '').toLowerCase();
const same = (a, b) => clip(a, 200).toLowerCase() === clip(b, 200).toLowerCase();

/** The item a token names, if it is still on the list. */
export function packingFor(items, token) {
  const t = String(token || '').toLowerCase().replace(/[^0-9a-f]/g, '');
  if (t.length < 6) return null;
  return (items || []).find((i) => hex(i.id).startsWith(t)) || null;
}

/** The list, for the trip context the Assistant reads: by group, each item with its token. */
export function packingContext(items) {
  const list = (items || []).slice(0, 150);
  if (!list.length) return 'Packing list: empty.';
  const packed = (items || []).filter((i) => i.packed).length;
  const token = stopTokens(list);
  const groups = new Map();
  for (const i of list) {
    const g = PACK_GROUPS.includes(i.category) ? i.category : 'general';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  }
  const lines = [
    `Packing list: ${(items || []).length} items, ${packed} packed. Shared by everyone on the trip. Each item: [token] label ×quantity, "(packed)" once ticked.`,
  ];
  PACK_GROUPS.filter((g) => groups.has(g)).forEach((g) => {
    lines.push(`- ${g}: ${groups.get(g).map((i) => [
      i.id ? `[${token(i)}] ` : '',
      clip(i.label, 80),
      Number(i.qty) > 1 ? ` ×${Number(i.qty)}` : '',
      i.packed ? ' (packed)' : '',
    ].join('')).join('; ')}`);
  });
  if ((items || []).length > list.length) lines.push(`(${items.length - list.length} more items not shown)`);
  return lines.join('\n');
}

/*
 * What changing the list means, in the same words for the Assistant's
 * change_packing and the command bar's packing writer (lib/listEdits.js).
 */
export const PACKING_RULE = `Add items to the packing list, each in a group and with a quantity, and edit items (rename, regroup, change the quantity, tick or untick as packed) or remove them by their token. Never add what is already on the list. Asked to build or fill out a list, add what this trip needs for its weather, length and plans, at most ${MAX_PACKING_CHANGES} items.`;

export const PACKING_TOOL = {
  type: 'function',
  name: 'change_packing',
  description: 'Add, edit, tick or remove items on the trip\'s shared packing list. The app shows the traveller the changes and saves nothing until they approve.',
  strict: true,
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'items'],
    properties: {
      summary: { type: 'string', description: 'One short sentence saying what changes on the list.' },
      items: {
        type: 'array',
        description: `Every change to the list, at most ${MAX_PACKING_CHANGES}.`,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'item', 'label', 'group', 'qty', 'packed'],
          properties: {
            action: { type: 'string', enum: ['add', 'edit', 'remove'] },
            item: { type: ['string', 'null'], description: 'Edit and remove: the item\'s token from the packing list. Null when adding.' },
            label: { type: ['string', 'null'], description: 'The item\'s name, short ("Rain jacket"), when adding or renaming. Null keeps it.' },
            group: { type: ['string', 'null'], enum: [...PACK_GROUPS, null], description: 'The group it goes in. Null keeps it; an added item with null goes in general.' },
            qty: { type: ['integer', 'null'], description: `How many, 1 to ${MAX_QTY}. Null keeps it; an added item with null is 1.` },
            packed: { type: ['boolean', 'null'], description: 'True to tick it as packed, false to untick it. Null keeps it; an added item starts unticked.' },
          },
        },
      },
    },
  },
};

const qtyOf = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_QTY) : null;
};

/**
 * What the model asked for, checked against the list it was shown: items it
 * names must still be there, groups must be the page's, and an item already
 * on the list is not added again. Edits and removals carry the item's full
 * id and what it was, so the card can say what changes and a proposal
 * applied later still points at the right item.
 */
export function cleanPackingCall(args, { packing = [] } = {}) {
  const asked = Array.isArray(args && args.items) ? args.items.slice(0, MAX_PACKING_CHANGES) : [];
  const out = [];
  const skipped = [];
  const adding = [];
  const touched = new Set();
  for (const a of asked) {
    if (!a || !['add', 'edit', 'remove'].includes(a.action)) continue;
    const label = clip(a.label, 80);
    const group = PACK_GROUPS.includes(a.group) ? a.group : null;
    const qty = qtyOf(a.qty);
    if (a.action === 'add') {
      if (!label) continue;
      if (packing.some((i) => same(i.label, label)) || adding.some((l) => same(l, label))) {
        skipped.push(`${label} is already on the list`);
        continue;
      }
      adding.push(label);
      out.push({
        action: 'add', label, category: group || 'general', qty: qty || 1, ...(a.packed === true ? { packed: true } : {}),
      });
      continue;
    }
    const item = packingFor(packing, a.item);
    if (!item || touched.has(item.id)) continue;
    touched.add(item.id);
    const was = {
      label: clip(item.label, 80), category: item.category || 'general', qty: Number(item.qty) || 1, packed: !!item.packed,
    };
    if (a.action === 'remove') { out.push({ action: 'remove', id: item.id, was }); continue; }
    const edit = { action: 'edit', id: item.id, was };
    if (label && label !== was.label) edit.label = label;
    if (group && group !== was.category) edit.category = group;
    if (qty && qty !== was.qty) edit.qty = qty;
    if (typeof a.packed === 'boolean' && a.packed !== was.packed) edit.packed = a.packed;
    if (Object.keys(edit).length > 3) out.push(edit);
  }
  return {
    type: 'packing', summary: clip(args && args.summary, 300), items: out, ...(skipped.length ? { skipped } : {}),
  };
}

const named = (label, qty) => `${label}${qty > 1 ? ` ×${qty}` : ''}`;

/** How an edit or removal reads on the card. */
export function describePackingChange(it) {
  const was = it.was || {};
  if (it.action === 'remove') return `Remove ${was.label || 'an item'}`;
  if (it.action === 'add') return `Add ${named(it.label, it.qty)}`;
  const only = Object.keys(it).filter((k) => !['action', 'id', 'was'].includes(k));
  if (only.length === 1 && only[0] === 'packed') return `${it.packed ? 'Tick' : 'Untick'} ${was.label}`;
  const bits = [];
  if (it.label) bits.push(`rename to ${it.label}`);
  if (it.qty) bits.push(`×${was.qty || 1} → ×${it.qty}`);
  if (it.category) bits.push(`move to ${it.category}`);
  if (it.packed === true) bits.push('tick');
  if (it.packed === false) bits.push('untick');
  return `${was.label}: ${bits.join(', ')}`;
}

/**
 * The card's rows: added items gathered by group ("Add to toiletries:
 * Sunscreen · Toothbrush ×2" — a dot, since labels have commas of their
 * own), then each edit and removal on its own; a tick alone is a tick.
 */
export function packingRows(items) {
  return packingGroups(items).map(({ kind, text }) => ({ kind, text }));
}

/**
 * The same rows, each with the changes it stands for (`at`, their places in
 * `items`) and an added row's group, so a row can be edited or left out.
 */
export function packingGroups(items) {
  const list = Array.isArray(items) ? items : [];
  const adds = new Map();
  const rows = [];
  list.forEach((it, i) => {
    if (it.action !== 'add') {
      const text = describePackingChange(it);
      const ticked = it.action === 'edit' && /^(Tick|Untick) /.test(text);
      rows.push({ kind: ticked ? (it.packed ? 'tick' : 'untick') : it.action, text, at: [i] });
      return;
    }
    const group = PACK_GROUPS.includes(it.category) ? it.category : 'general';
    if (!adds.has(group)) adds.set(group, []);
    adds.get(group).push(i);
  });
  const added = PACK_GROUPS.filter((g) => adds.has(g)).map((g) => ({
    kind: 'add',
    group: g,
    at: adds.get(g),
    text: `Add to ${g}: ${adds.get(g).map((i) => named(list[i].label, list[i].qty)).join(' · ')}`,
  }));
  return [...added, ...rows];
}

/**
 * The saves that apply a proposal to the list as it is now (`live`): items
 * already there are not added twice, an item since removed is not edited,
 * and one already gone needs no removing. Safe to run again after a failure.
 */
export function packingSaves(proposal, live = []) {
  const add = [];
  const edit = [];
  const remove = [];
  let skipped = 0;
  for (const it of (proposal && proposal.items) || []) {
    if (it.action === 'add') {
      if (live.some((i) => same(i.label, it.label)) || add.some((i) => same(i.label, it.label))) { skipped += 1; continue; }
      add.push({
        label: it.label, category: it.category || 'general', qty: it.qty || 1, ...(it.packed ? { packed: true } : {}),
      });
      continue;
    }
    const item = live.find((i) => i.id === it.id);
    if (it.action === 'remove') {
      if (item) remove.push(item);
      continue;
    }
    if (!item) { skipped += 1; continue; }
    const patch = {};
    ['label', 'category', 'qty', 'packed'].forEach((k) => { if (it[k] !== undefined) patch[k] = it[k]; });
    if (Object.keys(patch).length) edit.push({ id: item.id, patch });
  }
  return {
    add, edit, remove, skipped,
  };
}
