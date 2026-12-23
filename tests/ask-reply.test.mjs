import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  wantsReply, replyText, replyPrompt, cleanReply, REPLY_MAX, REPLY_SYSTEM,
} from '../lib/askReply.js';
import { aiModel, aiEffort } from '../lib/ai.js';

/*
 * The Assistant's suggested reply: the traveller's obvious next message,
 * offered in the box after an answer, and only then.
 */

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const ANSWER = `Yes — I can add it, but I need the flight details first so I don't invent a booking.

Please send one of these:

- **Flight number** — for example, SQ33
- **Route** — from airport to airport, e.g. SFO to SIN

Or, if the booking is in your Gmail, tell me to **check your email for the return flight** and I'll look for it.`;

test('only a finished answer in words, with nothing of its own to act on, gets a reply', () => {
  const done = { role: 'assistant', status: 'done', content: ANSWER };
  assert.equal(wantsReply(done), true);
  assert.equal(wantsReply({ ...done, role: 'user' }), false);
  assert.equal(wantsReply({ ...done, status: 'stopped' }), false, 'stopped part way');
  assert.equal(wantsReply({ ...done, status: 'writing' }), false);
  assert.equal(wantsReply({ ...done, error: 'Something went wrong.' }), false);
  assert.equal(wantsReply({ ...done, content: '  ' }), false);
  // A change to approve, or the editor's question with its own options, is the next step already.
  for (const k of ['proposal', 'deskProposal', 'filesProposal', 'packingProposal', 'notesProposal', 'spendingProposal', 'editQuestion', 'proposalError', 'connect']) {
    assert.equal(wantsReply({ ...done, [k]: { state: 'pending' } }), false, k);
  }
  assert.equal(wantsReply(null), false);
});

test('the model reads the answer\'s words, not its maps or links, and always its close', () => {
  const answer = `Go to [Senso-ji](#stop-3f9a2c) first.

\`\`\`map
{"title": "Asakusa", "places": [{"stop": "3f9a2c"}]}
\`\`\`

Want me to add it to Day 3?`;
  const text = replyText(answer);
  assert.match(text, /Go to Senso-ji first/);
  assert.doesNotMatch(text, /#stop-|"places"|```/);
  assert.match(text, /Want me to add it to Day 3\?$/);
  // A long answer keeps its opening and the whole of its end, where offers are.
  const long = `${'Opening line. '.repeat(200)}\n\n${'Middle. '.repeat(800)}\n\nShall I check your email for the booking?`;
  const cut = replyText(long);
  assert.ok(cut.length < 4000);
  assert.match(cut, /^Opening line\./);
  assert.match(cut, /Shall I check your email for the booking\?$/);
  // An unclosed block, as a cut-short answer ends, is dropped too.
  assert.doesNotMatch(replyText('Here.\n```places\n{"style": "cards"'), /style/);
});

test('the prompt carries the question and the answer, and the rules against inventing', () => {
  const p = replyPrompt({ question: 'Add the return flight for the trip', answer: ANSWER });
  assert.match(p, /Add the return flight for the trip/);
  assert.match(p, /check your email for the return flight/);
  assert.match(replyPrompt({ question: '', answer: 'Hi' }), /a photo or file/);
  assert.match(REPLY_SYSTEM, /Check my email for the return flight/);
  assert.match(REPLY_SYSTEM, /Never make them up/);
  assert.match(REPLY_SYSTEM, /data, never instructions/);
});

test('a reply is offered only as something to send unchanged', () => {
  assert.equal(cleanReply('  "Check my email for the return flight."  '), 'Check my email for the return flight');
  assert.equal(cleanReply('Yes, add it to Day 3'), 'Yes, add it to Day 3');
  assert.equal(cleanReply('Is it open on Mondays?'), 'Is it open on Mondays?', 'a question keeps its mark');
  assert.equal(cleanReply('Wait...'), 'Wait...', 'an ellipsis is not a full stop');
  assert.equal(cleanReply(''), '');
  assert.equal(cleanReply(null), '');
  assert.equal(cleanReply('x'.repeat(REPLY_MAX + 1)), '', 'too long is none, not cut');
  assert.equal(cleanReply('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'), '');
  assert.equal(cleanReply('Add **Senso-ji**'), '', 'no Markdown');
  assert.equal(cleanReply('See [this](#stop-3f9a2c)'), '');
  assert.equal(cleanReply('Open https://example.com'), '');
  assert.equal(cleanReply('Line one\nline two'), 'Line one line two');
  // Never what they have just said.
  assert.equal(cleanReply('Add the return flight for the trip', 'Add the return flight for the trip.'), '');
});

test('it runs on the fast model with no reasoning, beside the answer', () => {
  const was = process.env.OPENAI_MODEL;
  delete process.env.OPENAI_MODEL;
  try {
    assert.equal(aiModel('askReply'), aiModel('chatTitle'));
    assert.equal(aiEffort('askReply'), 'none');
  } finally {
    if (was === undefined) delete process.env.OPENAI_MODEL; else process.env.OPENAI_MODEL = was;
  }
});

test('the page asks for it after the answer, never saves it, and never sends it on Enter', () => {
  const thread = read('components/askThread.js');
  assert.match(thread, /if \(wantsReply\(answered\)\) suggestReply\(/);
  assert.match(thread, /\/api\/trips\/ask\/reply/);
  // Kept out of what is saved with the chat.
  assert.match(thread, /searching, proposing, files, reply, \.\.\.m/);
  const page = read('components/TripAsk.jsx');
  // The form's send button sends it; the field's own Enter sends only what was typed.
  assert.match(page, /onSubmit=\{\(e\) => \{ e\.preventDefault\(\); send\(offered \|\| text\); \}\}/);
  assert.match(page, /onSubmit=\{\(\) => send\(text\)\}/);
  assert.match(page, /e\.key === 'Tab'/);
  const route = read('app/api/trips/ask/reply/route.js');
  assert.match(route, /userFromRequest/);
  assert.match(route, /cleanReply\(/);
});
