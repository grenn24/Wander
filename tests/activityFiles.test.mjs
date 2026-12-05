import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkFiles, fileKind, fileSize, fileType, parseCsv, viewKind, MAX_FILE_BYTES,
} from '../lib/activityFiles.js';

const file = (name, type = '', size = 100) => ({ name, type, size });

test('fileType trusts a known type, else goes by extension', () => {
  assert.equal(fileType(file('ticket.pdf', 'application/pdf')), 'application/pdf');
  // Windows gives a .docx or a .heic no type at all.
  assert.equal(fileType(file('Booking.DOCX')), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(fileType(file('IMG_0001.heic')), 'image/heic');
  assert.equal(fileType(file('setup.exe', 'application/x-msdownload')), '');
  assert.equal(fileType(file('README')), '');
  assert.equal(fileType(null), '');
});

test('checkFiles keeps what can be attached and says why the rest cannot', () => {
  const { ok, why } = checkFiles([
    file('ticket.pdf', 'application/pdf'),
    file('setup.exe'),
  ]);
  assert.deepEqual(ok.map((f) => f.name), ['ticket.pdf']);
  assert.equal(why, ".exe files can't be attached.");

  assert.equal(checkFiles([file('scan.pdf', 'application/pdf', MAX_FILE_BYTES + 1)]).why, '“scan.pdf” is over 20 MB.');
  assert.equal(checkFiles([file('blank.txt', 'text/plain', 0)]).why, '“blank.txt” is empty.');
  assert.equal(checkFiles([file('Makefile')]).why, '“Makefile” can\'t be attached.');
  assert.deepEqual(checkFiles(null), { ok: [], why: '' });
});

test('viewKind: pictures, PDFs, text and CSV open in the app; the rest download', () => {
  assert.equal(viewKind({ mime: 'image/png' }), 'picture');
  assert.equal(viewKind({ mime: 'image/jpeg' }), 'picture');
  assert.equal(viewKind({ mime: 'application/pdf' }), 'pdf');
  assert.equal(viewKind({ mime: 'text/plain' }), 'text');
  assert.equal(viewKind({ mime: 'text/csv' }), 'csv');
  assert.equal(viewKind({ mime: 'image/heic' }), 'heic');
  assert.equal(viewKind({ mime: 'image/heif' }), 'heic');
  for (const mime of ['text/calendar', 'application/msword', 'application/vnd.apple.pkpass', 'message/rfc822', '']) {
    assert.equal(viewKind({ mime }), 'none', mime);
  }
  // A picked file, before it is stored, has a type and no mime.
  assert.equal(viewKind({ type: 'application/pdf' }), 'pdf');
  assert.equal(viewKind(null), 'none');
});

test('fileKind and fileSize, as people say them', () => {
  assert.equal(fileKind({ name: 'Boarding pass.jpeg' }), 'JPG');
  assert.equal(fileKind({ name: 'Booking.docx' }), 'DOCX');
  assert.equal(fileKind({ name: 'notes' }), 'File');
  assert.equal(fileSize(512), '512 B');
  assert.equal(fileSize(2048), '2 KB');
  assert.equal(fileSize(1.5 * 1024 * 1024), '1.5 MB');
  assert.equal(fileSize(12 * 1024 * 1024), '12 MB');
  assert.equal(fileSize(undefined), '0 B');
});

test('parseCsv: quotes, commas and line breaks inside cells, CRLF, a BOM', () => {
  const text = '﻿Who,What,Amount\r\nAiko,"Dinner, Shinjuku",4800\r\nBen,"Said ""thanks""",0\r\nCara,"Two\nlines",12\r\n';
  const { rows, more } = parseCsv(text);
  assert.equal(more, false);
  assert.deepEqual(rows, [
    ['Who', 'What', 'Amount'],
    ['Aiko', 'Dinner, Shinjuku', '4800'],
    ['Ben', 'Said "thanks"', '0'],
    ['Cara', 'Two\nlines', '12'],
  ]);
});

test('parseCsv keeps a last line with no line break, and empty cells', () => {
  assert.deepEqual(parseCsv('a,b\n1,').rows, [['a', 'b'], ['1', '']]);
  assert.deepEqual(parseCsv('').rows, []);
});

test('parseCsv stops at max rows and says whether there were more', () => {
  const text = 'h\n1\n2\n3\n';
  assert.deepEqual(parseCsv(text, 2), { rows: [['h'], ['1']], more: true });
  // Exactly max rows is not "more", with or without a closing line break.
  assert.deepEqual(parseCsv(text, 4), { rows: [['h'], ['1'], ['2'], ['3']], more: false });
  assert.deepEqual(parseCsv('h\r\n1\r\n', 2), { rows: [['h'], ['1']], more: false });
});
