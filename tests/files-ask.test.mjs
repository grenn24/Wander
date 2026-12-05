import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  cleanFilesCall, cleanFileName, describeFileChange, emailsNamed, filesByStop, fileTokens, FILES_TOOL,
} from '../lib/filesAsk.js';
import { mailParts, readMessage, mailForModel } from '../lib/gmailText.js';
import { changeNote, attachmentNote, stopTokens, tripContext } from '../lib/tripAsk.js';
import { jpegPdf } from '../lib/jpegPdf.js';
import { pageBreaks } from '../lib/mailPdf.js';

const b64 = (t) => Buffer.from(t).toString('base64url');

const stops = [
  { id: 'aaaaaaaa-1111-4000-8000-000000000001', title: 'Shinkansen to Kyoto', day: '2026-12-12', category: 'transport' },
  { id: 'bbbbbbbb-2222-4000-8000-000000000002', title: 'Hotel Granvia', day: '2026-12-12', category: 'stay' },
];
const files = [
  {
    id: 'cccccccc-3333-4000-8000-000000000003', activity_id: stops[0].id, trip_id: 't', name: 'ticket.pdf', mime: 'application/pdf', size: 1200, path: 't/x.pdf',
  },
];
const stop = stopTokens(stops);
const file = fileTokens(files);

const booking = {
  id: '18c2f0a9b7e4d3c1',
  from: 'JR-WEST <noreply@jr-west.jp>',
  subject: 'Your reservation is confirmed',
  date: 'Tue, 3 Nov 2026 10:00:00 +0900',
  attachments: [
    { name: 'e-ticket.pdf', mime: 'application/octet-stream', size: 90000, part: '1' },
    { name: 'terms.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 30000, part: '2' },
    { name: 'video.mp4', mime: 'video/mp4', size: 3000, part: '3' },
  ],
};

test('an email keeps its own files and leaves out the pictures in its body', () => {
  const m = mailParts({
    id: '18c2f0a9b7e4d3c1',
    payload: {
      mimeType: 'multipart/mixed',
      headers: [{ name: 'Subject', value: 'Booking' }, { name: 'To', value: 'me@x.com' }],
      parts: [
        {
          mimeType: 'multipart/related',
          parts: [
            { partId: '0.0', mimeType: 'text/html', body: { data: b64('<p>Hi <img src="cid:logo1"></p>') } },
            {
              partId: '0.1', mimeType: 'image/png', filename: 'image001.png', body: { attachmentId: 'x', size: 900 },
              headers: [{ name: 'Content-ID', value: '<logo1>' }, { name: 'Content-Disposition', value: 'inline; filename="image001.png"' }],
            },
          ],
        },
        {
          partId: '1', mimeType: 'application/pdf', filename: 'ticket.pdf', body: { attachmentId: 'y', size: 5000 },
          headers: [{ name: 'Content-Disposition', value: 'inline; filename="ticket.pdf"' }],
        },
        {
          partId: '2', mimeType: 'image/jpeg', filename: 'qr.jpg', body: { attachmentId: 'z', size: 700 },
          headers: [{ name: 'Content-Disposition', value: 'attachment; filename="qr.jpg"' }, { name: 'Content-ID', value: '<qr>' }],
        },
      ],
    },
  });
  assert.equal(m.to, 'me@x.com');
  assert.deepEqual(m.inline.map((p) => p.cid), ['logo1']);
  // An inline PDF is still a file; a picture sent as an attachment is too.
  assert.deepEqual(m.attachments.map((a) => [a.name, a.part]), [['ticket.pdf', '1'], ['qr.jpg', '2']]);
  assert.match(m.html, /cid:logo1/);

  const e = readMessage({ id: 'abc123def4567890', payload: { headers: [], parts: [{ partId: '1', filename: 'v.pdf', mimeType: 'application/pdf', body: { size: 2048 } }] } });
  assert.deepEqual(e.attachments, [{ name: 'v.pdf', mime: 'application/pdf', size: 2048, part: '1' }]);
  const out = mailForModel('q', [e]);
  assert.match(out, /Email id: abc123def4567890/);
  assert.match(out, /Attachments \(not read\): v\.pdf \(PDF, 2 KB\)/);
});

test('file names: no folders, the extension they need, not too long', () => {
  assert.equal(cleanFileName('JR booking: Tokyo/Kyoto', 'pdf'), 'JR booking Tokyo Kyoto.pdf');
  assert.equal(cleanFileName('ticket.PDF', 'pdf'), 'ticket.PDF');
  assert.equal(cleanFileName('', 'pdf'), '');
  assert.equal(cleanFileName('...', 'pdf'), '');
  assert.equal(cleanFileName('.pdf', 'pdf'), '');
  const long = cleanFileName('x'.repeat(300), 'pdf');
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.pdf'));
});

test('the trip context lists each stop\'s files with a token', () => {
  const by = filesByStop(files);
  assert.deepEqual(by.get(stops[0].id), [`"ticket.pdf" (PDF, file ${file(files[0])})`]);
  const text = tripContext({
    trip: { name: 'Japan', start_date: '2026-12-12', end_date: '2026-12-13' }, activities: stops, stopFiles: by,
  });
  assert.match(text, /Shinkansen to Kyoto.*files: "ticket\.pdf" \(PDF, file [0-9a-f]{6}\)/);
  assert.doesNotMatch(text.split('\n').find((l) => l.includes('Hotel Granvia')), /files:/);
});

test('change_files: real stops, files and emails only, each with a reason when left out', () => {
  assert.equal(FILES_TOOL.name, 'change_files');
  const emails = new Map([[booking.id, booking]]);
  const blank = { stop: '', file: '', sent: '', email: '', attachment: '', name: '' };
  const call = {
    summary: 'Booking and ticket on the train',
    changes: [
      { ...blank, action: 'attach_email', stop: stop(stops[0]), email: booking.id, name: 'JR booking, Tokyo to Kyoto' },
      { ...blank, action: 'attach_email_file', stop: stop(stops[0]), email: booking.id, attachment: 'e-ticket.pdf' },
      { ...blank, action: 'attach_email_file', stop: stop(stops[0]), email: booking.id, attachment: 'video.mp4' },
      { ...blank, action: 'attach_email_file', stop: stop(stops[0]), email: booking.id, attachment: 'missing.pdf' },
      { ...blank, action: 'attach_email', stop: stop(stops[0]), email: 'ffffffffffffffff' },
      { ...blank, action: 'attach_sent', stop: stop(stops[1]), sent: 'IMG_0042.jpg' },
      { ...blank, action: 'rename', file: file(files[0]), name: 'Seat 7A' },
      { ...blank, action: 'move', file: file(files[0]), stop: 'abcdef' },
      { ...blank, action: 'remove', file: '999999' },
    ],
  };
  assert.deepEqual(emailsNamed(call), [booking.id, 'ffffffffffffffff']);
  const out = cleanFilesCall(call, { activities: stops, files, emails });
  assert.equal(out.type, 'files');
  assert.deepEqual(out.items.map((it) => [it.action, it.source || '', it.name || '']), [
    ['attach', 'email', 'JR booking, Tokyo to Kyoto.pdf'],
    ['attach', 'email_file', 'e-ticket.pdf'],
    ['attach', 'sent', 'IMG_0042.jpg'],
    ['rename', '', 'Seat 7A.pdf'],
  ]);
  // The octet-stream PDF is stored as what it is.
  assert.equal(out.items[1].mime, 'application/pdf');
  assert.equal(out.items[1].part, '1');
  assert.equal(out.items[0].stop.id, stops[0].id);
  // The move of a file already renamed in this call is dropped without a word.
  assert.equal(out.skipped.length, 4);
  assert.match(out.skipped.join('|'), /video\.mp4: that kind of file can't be attached/);
  assert.match(out.skipped.join('|'), /missing\.pdf: not on that email/);
  assert.match(out.skipped.join('|'), /An email that could not be found/);

  assert.equal(describeFileChange(out.items[0]), 'Attach the email “Your reservation is confirmed” as a PDF to “Shinkansen to Kyoto”');
  assert.equal(describeFileChange(out.items[3]), 'Rename “ticket.pdf” to “Seat 7A.pdf”');

  // A move, and the same file twice is one change.
  const moved = cleanFilesCall({
    changes: [
      { ...blank, action: 'move', file: file(files[0]), stop: stop(stops[1]) },
      { ...blank, action: 'remove', file: file(files[0]) },
    ],
  }, { activities: stops, files });
  assert.equal(moved.items.length, 1);
  assert.equal(describeFileChange(moved.items[0]), 'Move “ticket.pdf” from “Shinkansen to Kyoto” to “Hotel Granvia”');
});

test('the chat remembers what became of a file change', () => {
  const p = { summary: 'Ticket on the train', items: [{}], state: 'applied' };
  assert.equal(changeNote({ filesProposal: p }), '[Proposed file change: Ticket on the train. the traveller applied it]');
  assert.match(changeNote({ filesProposal: { ...p, state: 'discarded' } }), /discarded it/);
  assert.match(changeNote({ filesProposal: { items: [] } }), /change_files: nothing to change/);
  assert.equal(attachmentNote([{ kind: 'image', name: 'IMG_1.jpg' }, { kind: 'image' }]), '[Attached: photo "IMG_1.jpg", a photo]');
});

test('pages end above a line of text, not through it', () => {
  const lines = [];
  for (let y = 0; y < 3000; y += 20) lines.push({ top: y + 2, bottom: y + 18 });
  const cuts = pageBreaks(3000, lines, 1043);
  for (const [, to] of cuts.slice(0, -1)) {
    assert.ok(!lines.some((l) => l.top < to - 0.5 && l.bottom > to + 0.5), `cut at ${to} goes through a line`);
  }
  assert.equal(cuts[0][0], 0);
  assert.equal(cuts[cuts.length - 1][1], 3000);
  cuts.slice(1).forEach(([from], i) => assert.equal(from, cuts[i][1]));
  // A picture taller than half a page under the cut: cut through it rather than leave a page half empty.
  assert.deepEqual(pageBreaks(2000, [{ top: 300, bottom: 1200 }], 1000)[0], [0, 1000]);
  assert.ok(pageBreaks(1e6, [], 1000, 20).length === 20);
});

test('a PDF of JPEG pages opens in pdf.js', async () => {
  const jpeg = await sharp({
    create: {
      width: 40, height: 56, channels: 3, background: { r: 200, g: 30, b: 30 },
    },
  }).jpeg().toBuffer();
  const bytes = jpegPdf([
    { jpeg: new Uint8Array(jpeg), width: 40, height: 56 },
    { jpeg: new Uint8Array(jpeg), width: 40, height: 56 },
  ], { title: '予約の確認 — Booking' });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  assert.equal(doc.numPages, 2);
  const page = await doc.getPage(2);
  const [, , w, h] = page.view;
  assert.equal(Math.round(w), 595);
  assert.equal(Math.round(h), 842);
  const ops = await page.getOperatorList();
  assert.ok(ops.fnArray.includes(pdfjs.OPS.paintImageXObject));
  const meta = await doc.getMetadata();
  assert.equal(meta.info.Title, '予約の確認 — Booking');
  await (doc.destroy ? doc.destroy() : doc.cleanup());
});
