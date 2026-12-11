import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PACKING_TOOL, PACK_GROUPS, MAX_PACKING_CHANGES, cleanPackingCall, describePackingChange, packingContext, packingFor,
  packingRows, packingSaves,
} from '../lib/packingAsk.js';
import {
  NOTES_TOOL, cleanNotesCall, describeNotesEdit, notesApply, notesContext, notesHash, notesView, notesWith,
} from '../lib/notesAsk.js';
import { changeNote } from '../lib/tripAsk.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const item = (id, o = {}) => ({
  id, label: 'Item', category: 'general', qty: 1, packed: false, ...o,
});
const LIST = [
  item('a1b2c3d4-0000-4000-8000-000000000001', { label: 'Passport', category: 'documents', packed: true }),
  item('b2c3d4e5-0000-4000-8000-000000000002', { label: 'Socks', category: 'clothes', qty: 4 }),
  item('c3d4e5f6-0000-4000-8000-000000000003', { label: 'Umbrella' }),
  item('d4e5f6a7-0000-4000-8000-000000000004', { label: 'Charger', category: 'nonsense' }),
];

/* ------------------------------------------------------------- packing --- */

test('the packing list reads by group, each item with a token', () => {
  const text = packingContext(LIST);
  assert.match(text, /^Packing list: 4 items, 1 packed\./);
  const lines = text.split('\n');
  // In the page's group order; an unknown group reads as general.
  assert.deepEqual(lines.slice(1).map((l) => l.split(':')[0]), ['- general', '- clothes', '- documents']);
  assert.match(text, /- general: \[c3d4e5\] Umbrella; \[d4e5f6\] Charger$/m);
  assert.match(text, /- clothes: \[b2c3d4\] Socks ×4$/m);
  assert.match(text, /\[a1b2c3\] Passport \(packed\)/);
  assert.doesNotMatch(text, /0000-4000/, 'no full ids');
  assert.equal(packingContext([]), 'Packing list: empty.');
  assert.match(packingContext([{ label: 'No id', qty: 2 }]), /- general: No id ×2/);
  assert.equal(packingFor(LIST, 'b2c3d4').label, 'Socks');
  assert.equal(packingFor(LIST, 'b2c3'), null, 'too short to trust');
  assert.equal(PACKING_TOOL.name, 'change_packing');
  assert.deepEqual(PACK_GROUPS, ['general', 'clothes', 'tech', 'documents', 'toiletries', 'meds']);
});

test('change_packing: only real items, the page\'s groups, nothing added twice', () => {
  const out = cleanPackingCall({
    summary: '  Ready for rain  ',
    items: [
      { action: 'add', item: null, label: ' Rain   jacket ', group: 'clothes', qty: null, packed: null },
      { action: 'add', item: null, label: 'sunscreen', group: 'beach', qty: 500, packed: null },
      { action: 'add', item: null, label: 'UMBRELLA', group: null, qty: 1, packed: null },
      { action: 'add', item: null, label: 'Rain Jacket', group: 'clothes', qty: 1, packed: null },
      { action: 'add', item: null, label: '   ', group: null, qty: 1, packed: null },
      { action: 'edit', item: 'b2c3d4', label: null, group: null, qty: 6, packed: true },
      { action: 'edit', item: 'b2c3d4', label: 'Wool socks', group: null, qty: null, packed: null },
      { action: 'edit', item: 'a1b2c3', label: 'Passport', group: 'documents', qty: 1, packed: true },
      { action: 'edit', item: 'ffffff', label: 'Ghost', group: null, qty: null, packed: null },
      { action: 'remove', item: 'c3d4e5', label: null, group: null, qty: null, packed: null },
      { action: 'explode', item: 'c3d4e5', label: null, group: null, qty: null, packed: null },
    ],
  }, { packing: LIST });
  assert.equal(out.type, 'packing');
  assert.equal(out.summary, 'Ready for rain');
  assert.deepEqual(out.items, [
    { action: 'add', label: 'Rain jacket', category: 'clothes', qty: 1 },
    { action: 'add', label: 'sunscreen', category: 'general', qty: 99 },
    {
      action: 'edit', id: LIST[1].id, was: { label: 'Socks', category: 'clothes', qty: 4, packed: false }, qty: 6, packed: true,
    },
    { action: 'remove', id: LIST[2].id, was: { label: 'Umbrella', category: 'general', qty: 1, packed: false } },
  ]);
  // Said why, so the card can too; an edit that changes nothing is simply dropped.
  assert.deepEqual(out.skipped, ['UMBRELLA is already on the list', 'Rain Jacket is already on the list']);
  const many = cleanPackingCall({
    summary: '',
    items: Array.from({ length: 60 }, (_, i) => ({
      action: 'add', item: null, label: `Thing ${i}`, group: null, qty: null, packed: null,
    })),
  }, { packing: [] });
  assert.equal(many.items.length, MAX_PACKING_CHANGES);
  assert.deepEqual(cleanPackingCall(null), { type: 'packing', summary: '', items: [] });
});

test('the packing card gathers what is added by group', () => {
  const items = [
    { action: 'add', label: 'Sunscreen', category: 'toiletries', qty: 1 },
    { action: 'add', label: 'Toothbrush', category: 'toiletries', qty: 2 },
    { action: 'add', label: 'Rain jacket', category: 'clothes', qty: 1 },
    { action: 'edit', id: 'x', was: { label: 'Socks' }, packed: true },
    { action: 'edit', id: 'y', was: { label: 'Hat' }, label: 'Sun hat', qty: 2, category: 'clothes' },
    { action: 'remove', id: 'z', was: { label: 'Umbrella' } },
  ];
  assert.deepEqual(packingRows(items), [
    { kind: 'add', text: 'Add to clothes: Rain jacket' },
    { kind: 'add', text: 'Add to toiletries: Sunscreen · Toothbrush ×2' },
    { kind: 'tick', text: 'Tick Socks' },
    { kind: 'edit', text: 'Hat: rename to Sun hat, ×1 → ×2, move to clothes' },
    { kind: 'remove', text: 'Remove Umbrella' },
  ]);
  assert.equal(packingRows([{ action: 'edit', was: { label: 'Socks' }, packed: false }])[0].kind, 'untick');
  assert.equal(describePackingChange({ action: 'edit', was: { label: 'Socks' }, packed: false }), 'Untick Socks');
});

test('applying a packing change works on the list as it is by then, and twice is harmless', () => {
  const proposal = {
    items: [
      { action: 'add', label: 'Sunscreen', category: 'toiletries', qty: 1 },
      { action: 'add', label: 'Hat', category: 'clothes', qty: 1 },
      { action: 'edit', id: LIST[1].id, was: { label: 'Socks' }, qty: 6, packed: true },
      { action: 'edit', id: 'gone-since', was: { label: 'Gloves' }, packed: true },
      { action: 'remove', id: LIST[2].id, was: { label: 'Umbrella' } },
      { action: 'remove', id: 'also-gone', was: { label: 'Map' } },
    ],
  };
  // Someone added a hat in the meantime.
  const live = [...LIST, item('e5f6a7b8-0000-4000-8000-000000000005', { label: 'hat' })];
  const saves = packingSaves(proposal, live);
  assert.deepEqual(saves.add, [{ label: 'Sunscreen', category: 'toiletries', qty: 1 }]);
  assert.deepEqual(saves.edit, [{ id: LIST[1].id, patch: { qty: 6, packed: true } }]);
  assert.deepEqual(saves.remove.map((r) => r.label), ['Umbrella'], 'removals carry the row, for Undo');
  assert.equal(saves.skipped, 2, 'the hat already there, the gloves gone');
  // Once applied, again: nothing new to add, the removal already done.
  const after = [...live.filter((i) => i.id !== LIST[2].id), item('f6', { label: 'Sunscreen' })];
  const again = packingSaves(proposal, after);
  assert.deepEqual([again.add, again.remove], [[], []]);
});

/* --------------------------------------------------------------- notes --- */

const NOTES = 'Visa: none needed\n\nJR Pass\n- buy online\n- collect at Narita\n\nWi-Fi: TBC';

test('the notes page reads line by line, numbered, and says when it is cut', () => {
  const text = notesContext(NOTES);
  assert.match(text, /^Trip notes page: plain text/);
  assert.match(text, /^1\| Visa: none needed$/m);
  assert.match(text, /^2\| $/m);
  assert.match(text, /^7\| Wi-Fi: TBC$/m);
  assert.doesNotMatch(text, /more lines not shown/);
  assert.equal(notesContext(''), 'Trip notes page: empty.');
  assert.equal(notesContext('  \n '), 'Trip notes page: empty.');
  const long = Array.from({ length: 400 }, (_, i) => `Line ${i + 1} ${'x'.repeat(40)}`).join('\n');
  const view = notesView(long);
  assert.ok(view.shown < 400 && !view.whole);
  assert.match(notesContext(long), new RegExp(`\\(${400 - view.shown} more lines not shown`));
  // Verbatim: tags and spacing are not tidied away, or the lines would not match.
  assert.match(notesContext('<p>Bring  the JR passes</p>'), /^1\| <p>Bring {2}the JR passes<\/p>$/m);
  assert.equal(NOTES_TOOL.name, 'change_notes');
  assert.equal(notesHash('abc'), notesHash('abc'));
  assert.notEqual(notesHash('abc'), notesHash('abd'));
  assert.notEqual(notesHash(''), notesHash(' '));
});

test('change_notes: lines it was shown, no overlaps, and the exact lines each change takes out', () => {
  const out = cleanNotesCall({
    summary: 'Wi-Fi and the pass',
    edits: [
      { action: 'replace', line: 7, to_line: null, text: 'Wi-Fi: hotel-guest / sakura2026' },
      { action: 'add', line: 5, to_line: null, text: '- activate at the JR office\n' },
      { action: 'remove', line: 4, to_line: 5, text: null },
      { action: 'remove', line: 1, to_line: null, text: null },
      { action: 'replace', line: 3, to_line: 3, text: 'JR Pass' },
      { action: 'add', line: null, to_line: null, text: '\n\nTaxis: GO app' },
      { action: 'add', line: 0, to_line: null, text: 'Emergency: 110' },
      { action: 'add', line: 40, to_line: null, text: 'Past the end' },
      { action: 'replace', line: 9, to_line: 12, text: 'Nowhere' },
      { action: 'add', line: 2, to_line: null, text: '   ' },
    ],
  }, NOTES);
  assert.equal(out.type, 'notes');
  assert.equal(out.base, notesHash(NOTES));
  assert.deepEqual(out.edits, [
    {
      action: 'replace', from: 7, to: 7, was: 'Wi-Fi: TBC', text: 'Wi-Fi: hotel-guest / sakura2026',
    },
    { action: 'add', after: 5, text: '- activate at the JR office', anchor: '- collect at Narita' },
    {
      action: 'remove', from: 4, to: 5, was: '- buy online\n- collect at Narita',
    },
    {
      action: 'remove', from: 1, to: 1, was: 'Visa: none needed',
    },
    { action: 'add', after: null, text: 'Taxis: GO app' },
    { action: 'add', after: 0, text: 'Emergency: 110' },
    // The whole page was shown, so past its last line is its end.
    { action: 'add', after: null, text: 'Past the end' },
  ]);
  // Unchanged text is dropped quietly; what could not be done is said.
  assert.deepEqual(out.skipped, ['No lines 9–12']);
  // An add in the middle of lines being replaced is left out.
  const inside = cleanNotesCall({
    summary: '',
    edits: [
      { action: 'replace', line: 3, to_line: 5, text: 'JR Pass: sorted' },
      { action: 'add', line: 4, to_line: null, text: 'Lost' },
      { action: 'remove', line: 5, to_line: 6, text: null },
    ],
  }, NOTES);
  assert.deepEqual(inside.edits.map((e) => e.action), ['replace']);
  assert.deepEqual(inside.skipped, ['Lines 5–6 were already being changed', 'Text to add inside lines being changed']);
});

test('change_notes: a rewrite only of a page shown whole, and then nothing else', () => {
  const out = cleanNotesCall({
    summary: 'Tidied',
    edits: [
      { action: 'add', line: null, to_line: null, text: 'Ignored' },
      { action: 'rewrite', line: null, to_line: null, text: 'Visa: none\nJR Pass: online\n' },
    ],
  }, NOTES);
  assert.deepEqual(out.edits, [{ action: 'rewrite', text: 'Visa: none\nJR Pass: online', lines: 7 }]);
  const long = Array.from({ length: 400 }, (_, i) => `Line ${i + 1} ${'x'.repeat(40)}`).join('\n');
  const refused = cleanNotesCall({
    summary: '',
    edits: [
      { action: 'rewrite', line: null, to_line: null, text: 'Short now' },
      { action: 'add', line: null, to_line: null, text: 'Still added' },
      { action: 'replace', line: 399, to_line: null, text: 'Not shown' },
    ],
  }, long);
  assert.deepEqual(refused.edits, [{ action: 'add', after: null, text: 'Still added' }]);
  assert.equal(refused.skipped[0], 'The notes are too long to rewrite whole');
  assert.match(refused.skipped[1], /^No lines 399/);
});

test('the notes with the edits made, by the numbers they were made for', () => {
  const { edits } = cleanNotesCall({
    summary: '',
    edits: [
      { action: 'replace', line: 7, to_line: null, text: 'Wi-Fi: sakura2026' },
      { action: 'add', line: 3, to_line: null, text: '(7-day, green car)' },
      { action: 'remove', line: 4, to_line: null, text: null },
      { action: 'add', line: 0, to_line: null, text: 'Emergency: 110' },
      { action: 'add', line: null, to_line: null, text: 'Taxis: GO app' },
      { action: 'add', line: null, to_line: null, text: 'Cash: 30,000 yen' },
    ],
  }, NOTES);
  assert.equal(notesWith(NOTES, edits), [
    'Emergency: 110', 'Visa: none needed', '', 'JR Pass', '(7-day, green car)', '- collect at Narita', '',
    'Wi-Fi: sakura2026', '', 'Taxis: GO app', '', 'Cash: 30,000 yen',
  ].join('\n'));
  // Two adds after one line keep the order they were asked in.
  assert.equal(notesWith('A\nB', [{ action: 'add', after: 1, text: 'x' }, { action: 'add', after: 1, text: 'y' }]), 'A\nx\ny\nB');
  // Empty notes simply become the text.
  assert.equal(notesWith('', [{ action: 'add', after: null, text: 'First' }]), 'First');
  // Already ending on a blank line: no second one.
  assert.equal(notesWith('Ends blank\n', [{ action: 'add', after: null, text: 'Next' }]), 'Ends blank\n\nNext');
  assert.equal(notesWith(NOTES, [{ action: 'rewrite', text: 'All new' }]), 'All new');
});

test('applying to notes changed since: only what is added at the end', () => {
  const proposal = cleanNotesCall({
    summary: '',
    edits: [
      { action: 'replace', line: 7, to_line: null, text: 'Wi-Fi: sakura2026' },
      { action: 'add', line: null, to_line: null, text: 'Taxis: GO app' },
    ],
  }, NOTES);
  assert.deepEqual(notesApply(proposal, NOTES), {
    text: NOTES.replace('Wi-Fi: TBC', 'Wi-Fi: sakura2026\n\nTaxis: GO app'), done: 2, skipped: 0,
  });
  // A co-traveller added a line at the top meanwhile: line 7 is no longer the Wi-Fi.
  const theirs = `Hotel: Celestine\n${NOTES}`;
  assert.deepEqual(notesApply(proposal, theirs), { text: `${theirs}\n\nTaxis: GO app`, done: 1, skipped: 1 });
  const only = cleanNotesCall({ summary: '', edits: [{ action: 'remove', line: 1, to_line: null, text: null }] }, NOTES);
  assert.deepEqual(notesApply(only, theirs), { text: theirs, done: 0, skipped: 1 });
});

test('the notes card names each change by where it is', () => {
  assert.equal(describeNotesEdit({ action: 'add', after: null }), 'Add at the end');
  assert.equal(describeNotesEdit({ action: 'add', after: 0 }), 'Add at the top');
  assert.equal(describeNotesEdit({ action: 'add', after: 5, anchor: '- collect at Narita' }), 'Add after “- collect at Narita”');
  assert.equal(describeNotesEdit({ action: 'replace', from: 7, to: 7 }), 'Change line 7');
  assert.equal(describeNotesEdit({ action: 'remove', from: 4, to: 5 }), 'Remove lines 4–5');
  assert.equal(describeNotesEdit({ action: 'rewrite' }), 'Rewrite the notes');
});

/* --------------------------------------------------------- the history --- */

test('an earlier packing or notes change reads in the history with what became of it', () => {
  assert.equal(
    changeNote({ packingProposal: { summary: 'Rain gear', items: [{}, {}], state: 'applied' } }),
    '[Proposed packing list change: Rain gear. the traveller applied it]',
  );
  assert.equal(
    changeNote({ notesProposal: { summary: 'Wi-Fi', edits: [{}], state: 'applied', leftOut: 1 } }),
    '[Proposed notes page change: Wi-Fi. the traveller applied it, but 1 of the changes were left out]',
  );
  assert.match(changeNote({ notesProposal: { edits: [], summary: 'Already there' } }), /^\[change_notes: nothing needed changing\. Already there\]$/);
  assert.match(changeNote({ packingProposal: { items: [{}], state: 'discarded' } }), /discarded it, so nothing changed/);
});

/* ----------------------------------------------------------- the wiring --- */

test('the Assistant is offered both tools, reads item ids, and saves nothing itself', () => {
  const route = read('app/api/trips/ask/route.js');
  // Without ids no item can be named (the read_file bug was a missing column).
  assert.match(route, /from\('packing_items'\)\.select\('id, label, category, qty, packed'\)/);
  assert.match(route, /PACKING_TOOL, NOTES_TOOL/);
  assert.match(route, /'change_packing', 'change_notes', 'change_spending'\]/);
  assert.match(route, /cleanPackingCall\(packingCall, \{ packing \}\)/);
  assert.match(route, /cleanNotesCall\(notesCall, trip\.data\.notes \|\| ''\)/);
  assert.match(route, /\$\{packingContext\(packing\)\}/);
  assert.match(route, /\$\{notesContext\(trip\.data\.notes\)\}/);
  assert.match(route, /change_trip, change_desk, change_files, change_packing, change_notes and change_spending, never two/);
  assert.doesNotMatch(route, /\.from\([^)]*\)\s*\.(insert|update|delete|upsert)\(/);

  const thread = read('components/askThread.js');
  // A reply that is only a card must still be kept with the chat.
  assert.match(thread, /m\.packingProposal \|\| m\.notesProposal/);
  assert.match(thread, /ev\.type === 'packing' \|\| ev\.type === 'notes'/);
  // The answer's review marks each kind on its own field (lib/askProposals.js).
  const fields = read('lib/askProposals.js');
  assert.match(fields, /packing: 'packingProposal'/);
  assert.match(fields, /notes: 'notesProposal'/);
  assert.match(read('components/AskReview.jsx'), /onMark\(id, patch, PROPOSAL_FIELDS\[kind\]\)/);
  // The notes are read again just before they are saved.
  const card = read('components/AskNotes.jsx');
  assert.match(card, /from\('trips'\)\.select\('notes'\)/);
  assert.match(card, /notesApply\(p, live\)/);
});
