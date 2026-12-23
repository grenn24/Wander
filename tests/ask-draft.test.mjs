import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addressesIn, copiedAnswer, draftBlocks, draftKind, draftText, mailLinks, MAILTO_MAX, parseDraft, readyDrafts, withDraft,
} from '../lib/askDraft.js';
import { draftHtml, draftPlain } from '../lib/draftText.js';
import { changeNote, tripContext } from '../lib/tripAsk.js';
import { cleanReply, replyText, REPLY_SYSTEM } from '../lib/askReply.js';
import { docNotes, notesDoc } from '../lib/notesMarkdown.js';

/*
 * An email or message the Assistant writes for someone to send: found in its
 * answer, edited in place, and written back into the answer.
 */

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const EMAIL = `To: stay@example.com
Subject: Extending our stay, booking 87222754

Hi team,

We would like to arrive on 15 January:

- Check-in: Fri 15 Jan
- Check-out: Sat 23 Jan

Kind regards,
Mei Tan`;
const ANSWER = `I found the booking in your Gmail.\n\n\`\`\`email\n${EMAIL}\n\`\`\`\n\nCheck the rate before you send it.`;

test('an email block reads as its lines and its words, and writes back the same', () => {
  const d = parseDraft(EMAIL);
  assert.equal(d.to, 'stay@example.com');
  assert.equal(d.subject, 'Extending our stay, booking 87222754');
  assert.match(d.body, /^Hi team,\n/);
  assert.match(d.body, /Kind regards,\nMei Tan$/);
  assert.equal(draftText(d), EMAIL);
});

test('headers read plainly however they are dressed, and only at the top', () => {
  const d = parseDraft('**Subject:** Late check-in\nCc: [desk@example.com](mailto:desk@example.com)\nFrom: me@example.com\n\nSubject: to change, we land at 23:00.');
  assert.equal(d.subject, 'Late check-in');
  assert.equal(d.cc, 'desk@example.com');
  assert.equal(d.to, '');
  assert.equal(d.body, 'Subject: to change, we land at 23:00.');
  assert.equal(parseDraft('**Subject: Late check-in**\n\nHi').subject, 'Late check-in');
  // A body that opens like a header survives the round trip without one.
  const odd = { kind: 'email', to: '', cc: '', bcc: '', subject: '', body: 'To: whom it may concern' };
  assert.equal(parseDraft(draftText(odd)).body, odd.body);
  // Links into the app and cited sources are for the answer, not for the hotel.
  assert.equal(parseDraft('Subject: x\n\nAbout [Dinner](#stop-3f9a2c), open late ([tnm.jp](https://tnm.jp/en)). See [our plan](https://x.com/a).').body,
    'About Dinner, open late. See [our plan](https://x.com/a).');
});

test('while it is being written, half a header is not shown as the email', () => {
  const at = (t) => parseDraft(t, 'email', { writing: true });
  assert.equal(at('Sub').body, '');
  assert.equal(at('To: a@b.co\nSubj').body, '');
  assert.equal(at('To: a@b.co\nSubject: Late').subject, 'Late');
  assert.equal(at('Subject: Late\n\nT').body, 'T', 'after the blank line it is words');
  assert.equal(at('Hello').body, 'Hello');
});

test('what a block is comes from its language, or from its subject line', () => {
  assert.equal(draftKind('email', 'Hi'), 'email');
  assert.equal(draftKind('draft', 'Title: To the host\n\nHi'), 'draft');
  assert.equal(draftKind('draft', 'Subject: Hi\n\nHi'), 'email');
  assert.equal(draftKind('', 'To: a@b.co\nSubject: Hi\n\nHi'), 'email');
  assert.equal(draftKind('text', 'just some text'), '');
  assert.equal(draftKind('map', 'Subject: Hi'), '');
  assert.equal(draftKind('json', '{}'), '');
});

test('an edit goes back into the answer, and only that draft changes', () => {
  const two = `${ANSWER}\n\n\`\`\`map\n{"places": []}\n\`\`\`\n\n\`\`\`draft\nTitle: To the host\n\nHello.\n\`\`\``;
  assert.deepEqual(draftBlocks(two).map((b) => b.kind), ['email', 'draft']);
  const next = withDraft(two, 1, { ...parseDraft('Title: To the host\n\nHello.', 'draft'), body: 'Hello there.' });
  assert.match(next, /```draft\nTitle: To the host\n\nHello there\.\n```$/);
  assert.ok(next.startsWith(ANSWER));
  const first = withDraft(two, 0, { ...parseDraft(EMAIL), subject: 'Two more nights' });
  assert.equal(parseDraft(draftBlocks(first)[0].text).subject, 'Two more nights');
  assert.match(first, /Check the rate before you send it\./);
  assert.match(first, /```map/);
  assert.equal(withDraft(two, 5, parseDraft(EMAIL)), two, 'no such draft, no change');
});

test('a draft survives a fence inside it, a list around it and an answer cut short', () => {
  const coded = withDraft(ANSWER, 0, { ...parseDraft(EMAIL), body: 'Before\n\n```\ncode\n```\n\nAfter' });
  assert.equal(draftBlocks(coded).length, 1);
  assert.equal(parseDraft(draftBlocks(coded)[0].text).body, 'Before\n\n```\ncode\n```\n\nAfter');
  assert.match(coded, /Check the rate before you send it\.$/);

  const listed = '1. The hotel:\n   ```email\n   Subject: A\n\n   Hi\n   ```\n2. Then wait.';
  const [b] = draftBlocks(listed);
  assert.equal(b.text, 'Subject: A\n\nHi');
  const back = withDraft(listed, 0, { ...parseDraft(b.text), body: 'Hi\nthere' });
  assert.equal(back, '1. The hotel:\n   ```email\n   Subject: A\n\n   Hi\n   there\n   ```\n2. Then wait.');

  const cut = 'Here:\n\n```email\nSubject: A\n\nHi, we wou';
  assert.equal(parseDraft(draftBlocks(cut)[0].text).body, 'Hi, we wou');
  assert.match(withDraft(cut, 0, parseDraft('Subject: A\n\nHi')), /```email\nSubject: A\n\nHi\n```$/);
});

// The answer the feature was asked for over: the email written into the prose.
const PROSE = `I found the original reservation in your Gmail: **Navan**.

- **Hotel:** Embassy Suites
- **Room:** Suite

I'd send this to the hotel, and also make the change through **Navan** if the booking is corporate.

**Subject:** Request to extend stay — confirmation 87222754

Hi Embassy Suites team,

I have an upcoming reservation under the name **Di Heng Hoo**.

My current booking is:

- **Confirmation number:** 87222754
- **Check-in:** Sunday, 17 January 2027

Could you please tell me the rate?

Thank you,
Di Heng Hoo

If they say no, I can look for somewhere else.`;

test('an email written into the prose becomes a draft, with the words around it left alone', () => {
  const out = readyDrafts(PROSE);
  const [b, ...more] = draftBlocks(out);
  assert.equal(more.length, 0);
  const d = parseDraft(b.text, b.kind);
  assert.equal(d.subject, 'Request to extend stay — confirmation 87222754');
  assert.match(d.body, /^Hi Embassy Suites team,/);
  assert.match(d.body, /Thank you,\nDi Heng Hoo$/);
  assert.match(out, /if the booking is corporate\.\n\n```email/);
  assert.match(out, /```\n+If they say no, I can look/);
  assert.equal(readyDrafts(out), out, 'once is enough');
  // The first edit keeps it as a block from then on.
  assert.equal(draftBlocks(withDraft(PROSE, 0, { ...d, body: 'Hi' })).length, 1);
});

test('a name below its sign-off is part of it, and a rule can end an email that has no sign-off', () => {
  const apart = 'Send them this:\n\n**Subject:** Hello\n\nDear team,\n\nWe are late.\n\n**Kind regards,**\n\nMei Tan\n+65 1234 5678\n\nThat should do it.';
  const d = draftBlocks(readyDrafts(apart));
  assert.match(parseDraft(d[0].text).body, /\+65 1234 5678$/);
  // Rules drawn round it go: the card has a frame of its own.
  for (const close of ['', '\n\nThanks,\nMei']) {
    const ruled = readyDrafts(`Here is a draft:\n\n---\n\nSubject: Hello\n\nHi,\n\nWe are late.${close}\n\n---\n\nAnything else?`);
    assert.equal(parseDraft(draftBlocks(ruled)[0].text).body, `Hi,\n\nWe are late.${close}`);
    assert.doesNotMatch(ruled, /^---$/m);
    assert.match(ruled, /^Here is a draft:\n\n```email\n[\s\S]*\n```\n+Anything else\?$/);
  }
  const offered = 'You could send:\n\nSubject: Hello\n\nHi,\n\nWe are late.\n\n---\n\nAnything else?';
  assert.equal(parseDraft(draftBlocks(readyDrafts(offered))[0].text).body, 'Hi,\n\nWe are late.');
});

test('an email that is only quoted, or only looks like one, stays words', () => {
  const same = (t) => assert.equal(readyDrafts(t), t);
  same('The hotel wrote:\n\n**Subject:** Your booking\n\nDear Mr Hoo,\n\nYou are confirmed.\n\nKind regards,\nThe hotel');
  same('Send this:\n\n**Subject:** Your booking is confirmed, dated 16 Dec.\n\nThe hotel is near the airport.');
  same('Draft:\n\n**Subject:** Hello\n\nHi team,\n\nNo sign-off here, so no telling where it ends.');
  same('Send this:\n\n```js\nSubject: Hello\n\nHi,\n\nx\n\nThanks,\nMe\n```');
  same('No email here at all.');
});

test('copying the answer gives the email as text, not as a code block', () => {
  assert.equal(copiedAnswer(ANSWER), `I found the booking in your Gmail.\n\n${EMAIL}\n\nCheck the rate before you send it.`);
  assert.equal(copiedAnswer('Nothing to send.'), 'Nothing to send.');
});

test('the words leave as plain text and as simple HTML', () => {
  const md = 'Hi **team**,\n\n- One\n- Two\n  - Under\n\n1. First\n2. [Our plan](https://x.com/a)\n\nKind regards,\nMei & <Tan>';
  assert.equal(draftPlain(md), 'Hi team,\n\n- One\n- Two\n  - Under\n\n1. First\n2. Our plan (https://x.com/a)\n\nKind regards,\nMei & <Tan>');
  assert.equal(draftPlain('Write to stay@example.com or https://x.com/a'), 'Write to stay@example.com or https://x.com/a');
  const html = draftHtml(md);
  assert.match(html, /<p>Hi <strong>team<\/strong>,<\/p><ul><li>One<\/li><li>Two<ul><li>Under<\/li><\/ul><\/li><\/ul>/);
  assert.match(html, /Kind regards,<br>Mei &amp; &lt;Tan&gt;/);
  assert.doesNotMatch(draftHtml('[x](javascript:alert(1)) <img src=x onerror=alert(1)>'), /<img|<a /);
});

test('the editor\'s own spelling of the words is the same email', () => {
  const { body } = parseDraft(EMAIL);
  assert.equal(draftPlain(docNotes(notesDoc(body))), draftPlain(body));
});

test('mail links carry the addresses, the subject and the words', () => {
  const d = parseDraft('To: Front desk <stay+sf@example.com>, b@example.co.uk\nSubject: Rates & dates?\n\nHi\nthere');
  assert.deepEqual(addressesIn(d.to), ['stay+sf@example.com', 'b@example.co.uk']);
  const { gmail, mailto } = mailLinks(d, 'Hi\nthere & you');
  const g = new URL(gmail.href);
  assert.equal(g.origin, 'https://mail.google.com');
  assert.equal(g.searchParams.get('to'), 'stay+sf@example.com,b@example.co.uk');
  assert.equal(g.searchParams.get('su'), 'Rates & dates?');
  assert.equal(g.searchParams.get('body'), 'Hi\nthere & you');
  assert.equal(mailto.href, 'mailto:stay%2Bsf@example.com,b@example.co.uk?subject=Rates%20%26%20dates%3F&body=Hi%0D%0Athere%20%26%20you');
  // A name with no address goes nowhere, rather than to the wrong place.
  assert.equal(mailLinks({ to: 'Front desk', subject: '' }, '').mailto.href, 'mailto:');
});

test('words too long for a link are left out of it, and it says so', () => {
  const d = parseDraft(EMAIL);
  const long = 'A long line of the email. '.repeat(100);
  assert.equal(mailLinks(d, long).mailto.cut, false);
  const win = mailLinks(d, long, { windows: true });
  assert.equal(win.mailto.cut, true);
  assert.ok(win.mailto.href.length < MAILTO_MAX.windows);
  assert.doesNotMatch(win.mailto.href, /body=/);
  assert.equal(win.gmail.cut, false);
  assert.equal(mailLinks(d, long.repeat(5)).gmail.cut, true);
});

test('the next question is asked about the draft as they left it, by the one who is asking', () => {
  assert.match(changeNote({ draftEdited: true }), /edited the draft/);
  assert.equal(changeNote({}), '');
  const members = [{ user_id: 'u1', display_name: 'Mei Tan' }, { user_id: 'u2', display_name: 'Sam' }];
  assert.match(tripContext({ trip: { name: 'x' }, members, asker: 'u1' }), /^Asking: Mei Tan\.$/m);
  assert.doesNotMatch(tripContext({ trip: { name: 'x' }, members }), /^Asking:/m);
});

test('no reply asks the Assistant to send what it cannot', () => {
  assert.equal(cleanReply('Yes, send it'), '');
  assert.equal(cleanReply('Please send the email'), '');
  assert.equal(cleanReply('Send it to the planning desk'), 'Send it to the planning desk');
  assert.equal(cleanReply('Make it shorter'), 'Make it shorter');
  assert.match(REPLY_SYSTEM, /cannot send one/);
  const text = replyText(ANSWER);
  assert.match(text, /\[An email for them to send, shown in an editor\]/);
  assert.doesNotMatch(text, /Hi team/);
  assert.match(replyText(PROSE), /\[An email for them to send/);
});

test('the Assistant is told how to write one, and that it cannot send it', () => {
  const route = read('app/api/trips/ask/route.js');
  assert.match(route, /in the language "email"/);
  assert.match(route, /in the language "draft"/);
  assert.match(route, /You cannot send an email or a message/);
  assert.match(route, /asker: user\.id/);
  // The example it is given is one the page reads.
  const example = route.replace(/\\`/g, '`').match(/```email\n[\s\S]*?\n```/)[0];
  const [b] = draftBlocks(example);
  assert.equal(parseDraft(b.text, b.kind).to, 'stay@example.com');
  assert.match(parseDraft(b.text, b.kind).body, /Mei Tan$/);
});
