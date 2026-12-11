import test from 'node:test';
import assert from 'node:assert/strict';
import {
  docNotes, notesDoc, notesPlain, notesTree, parseNotes, safeHref,
} from '../lib/notesMarkdown.js';
import { notesHtml } from '../lib/notify/email.js';

const t = (text, marks) => ({ type: 'text', text, ...(marks ? { marks } : {}) });
const br = { type: 'hardBreak' };
const p = (...content) => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const doc = (...content) => ({ type: 'doc', content });
// Out of the editor and back in, as two people editing it two ways would.
const again = (md) => docNotes(notesDoc(md));

const SHOPPING = `Shopping list

Day 1, Sat 12 Dec - Ginza
- Bellroy Lite Daypack - MoMA Design Store, Ginza Loft
- Ralph Lauren - Ralph Lauren Ginza

Day 4, Tue 15 Dec - Akihabara (bring passport for tax-free)
Wi-Fi: abc
Password: 123`;

test('notes written as plain text read as they were written: every line break kept', () => {
  const tree = parseNotes('Wi-Fi: abc\nPassword: 123');
  assert.deepEqual(tree.children[0].children.map((n) => n.type), ['text', 'break', 'text']);
  assert.equal(notesPlain('Wi-Fi: abc\nPassword: 123'), 'Wi-Fi: abc Password: 123');
  const out = again(SHOPPING);
  // A blank line goes in before the list: how it is spelled, not what it says.
  assert.equal(out, SHOPPING.replace('Ginza\n- Bellroy', 'Ginza\n\n- Bellroy'));
  assert.equal(again(out), out);
});

test('what the editor can say comes back out as the same Markdown', () => {
  const md = [
    '# Day 1', '', 'Some **bold**, *italic*, ~~gone~~ and `code`.', 'Next line', '',
    '- [ ] Buy SIM', '- [x] Rail pass', '- a plain point', '', '1. one', '2. two', '',
    '> quote', '', '```js', 'let a = 1;', '```', '', '---', '',
    '- a', '  - nested', '    - deeper', '- b',
  ].join('\n');
  assert.equal(again(md), md);
  const d = notesDoc(md);
  assert.deepEqual(d.content.map((n) => n.type), [
    'heading', 'paragraph', 'taskList', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule', 'bulletList',
  ]);
  assert.deepEqual(d.content[2].content.map((i) => i.attrs.checked), [false, true]);
});

test('an empty checkbox, as while typing it, stays a checkbox both ways', () => {
  assert.equal(parseNotes('- [ ]').children[0].children[0].checked, false);
  assert.equal(parseNotes('- [x]').children[0].children[0].checked, true);
  const md = docNotes(doc({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [p()] }] }));
  assert.equal(md, '- [ ]');
  assert.equal(notesDoc(md).content[0].type, 'taskList');
});

// A list or quote, by type, and what is in it: [type, ...children], text as itself.
const shape = (n) => (n.type === 'text' ? n.value : n.type === 'break' ? '\n'
  : [n.checked == null ? n.type : `${n.type}${n.checked ? '[x]' : '[ ]'}`, ...(n.children || []).map(shape)]);
const blocks = (md) => parseNotes(md).children.map(shape);

test('a line typed under a list item or a quote, not indented, is a line of its own', () => {
  // Markdown would run it into the item, and tick it off with it.
  assert.deepEqual(blocks('- [x] Rail pass\nWi-Fi: abc\nPassword: 123'), [
    ['list', ['listItem[x]', ['paragraph', 'Rail pass']]],
    ['paragraph', 'Wi-Fi: abc', '\n', 'Password: 123'],
  ]);
  assert.deepEqual(blocks('> Quoted\nMine'), [['blockquote', ['paragraph', 'Quoted']], ['paragraph', 'Mine']]);
  // Indented to the item, it is the item's.
  assert.deepEqual(blocks('- a\n  b'), [['list', ['listItem', ['paragraph', 'a', '\n', 'b']]]]);
  // Out of a list in a list, as far as it is indented.
  assert.deepEqual(blocks('- Day 1\n  - Ginza\nRemember passport')[1], ['paragraph', 'Remember passport']);
  assert.deepEqual(blocks('- Day 1\n  - Ginza\n  Shibuya')[0][1].slice(-1), [['paragraph', 'Shibuya']]);
  // The list goes on after it, numbered on.
  const split = parseNotes('1. a\nnote\n2. b').children;
  assert.deepEqual(split.map((n) => n.type), ['list', 'paragraph', 'list']);
  assert.equal(split[2].start, 2);
  // An empty checkbox, then a line.
  assert.deepEqual(blocks('- [ ]\nfoo'), [['list', ['listItem[ ]']], ['paragraph', 'foo']]);
  // A line that ends inside bold is left as Markdown reads it.
  assert.equal(parseNotes('- a **b\nc**').children.length, 1);
  // Written back, each reads the same again.
  for (const md of ['- [x] Rail pass\nWi-Fi: abc', '> Quoted\nMine', '- Day 1\n  - Ginza\nRemember', '1. a\nnote\n2. b', '- [ ]\nfoo']) {
    const out = again(md);
    assert.equal(again(out), out, md);
    assert.deepEqual(blocks(out), blocks(md), md);
  }
  assert.equal(again('- [x] Rail pass\nWi-Fi: abc'), '- [x] Rail pass\n\nWi-Fi: abc');
});

test('the editor\'s text is escaped only where Markdown would misread it', () => {
  const plain = 'B&B, Q&A, 2 * 3 = 6, a _ b, snake_case, 50% off, <3, C:\\Users\\x, #hashtag, [booked] today';
  assert.equal(docNotes(doc(p(t(plain)))), plain);
  // These would change what it says, so they keep their backslash.
  assert.equal(docNotes(doc(p(t('&amp; and *star*')))), '\\&amp; and \\*star\\*');
  // After a line break, a line that would start a heading, a list or a quote.
  assert.equal(
    docNotes(doc(p(t('Price'), br, t('# 1'), br, t('- x'), br, t('1. y'), br, t('> q')))),
    'Price\n\\# 1\n\\- x\n1\\. y\n\\> q',
  );
});

test('marks: spaces outside them, code beside code as one span, bare links stay bare', () => {
  const bold = [{ type: 'bold' }];
  const code = [{ type: 'code' }];
  assert.equal(docNotes(doc(p(t('a '), t('bold ', bold), t('b')))), 'a **bold** b');
  assert.equal(docNotes(doc(p(t('ab', code), t('cd', [...code, ...bold])))), '`ab`**`cd`**');
  const link = (href) => [{ type: 'link', attrs: { href } }];
  assert.equal(docNotes(doc(p(t('see '), t('https://x.com/a_b', link('https://x.com/a_b')), t(' now')))), 'see https://x.com/a_b now');
  // Glued to a word, a bare address would take the word with it.
  assert.equal(docNotes(doc(p(t('https://x.com', link('https://x.com')), t('end')))), '[https://x.com](https://x.com)end');
  assert.equal(docNotes(doc(p(t('site', link('https://x.com'))))), '[site](https://x.com)');
  // Line ends are trimmed: Markdown would lose the spaces or spell them &#x20;.
  assert.equal(docNotes(doc(p(t('  hello  '), br, t('  there ')))), 'hello\nthere');
});

test('what the editor has no form for travels through it as written', () => {
  const table = '| a  | b |\n|:---|---|\n| 1  | 2 |';
  const md = [
    'Intro', '', table, '', 'An ![photo](https://i.test/p.png) and <b>html</b>, [ref][r] and [js](javascript:alert(1)).', '',
    '[r]: https://ref.test', '', '1. [ ] numbered', '2. [x] checklist',
  ].join('\n');
  const d = notesDoc(md);
  assert.equal(d.content[1].type, 'notesRaw');
  assert.equal(d.content[1].attrs.markdown, table);
  const inline = d.content[2].content.filter((n) => n.type === 'notesRawInline').map((n) => n.attrs.markdown);
  assert.deepEqual(inline, ['![photo](https://i.test/p.png)', '<b>', '</b>', '[ref][r]', '[js](javascript:alert(1))']);
  assert.equal(again(md), md);
  // Inside a list, written out again and indented by the list.
  const nested = '- item\n\n  | a | b |\n  | - | - |\n  | 1 | 2 |';
  assert.equal(again(nested), nested);
});

test('a line break before raw Markdown stays a line break', () => {
  const md = 'Look\n![a](https://i.test/a.png)';
  assert.equal(again(md), md);
});

test('links open only to the web, mail and phone', () => {
  assert.equal(safeHref('https://x.com'), 'https://x.com');
  assert.equal(safeHref('mailto:a@b.c'), 'mailto:a@b.c');
  assert.equal(safeHref('tel:+65123'), 'tel:+65123');
  assert.equal(safeHref('javascript:alert(1)'), '');
  assert.equal(safeHref('data:text/html,x'), '');
  const linked = notesDoc('[a](https://x.com) [b](javascript:x)').content[0].content;
  assert.ok(linked.some((n) => n.marks && n.marks[0].type === 'link'));
  assert.ok(linked.some((n) => n.type === 'notesRawInline' && n.attrs.markdown === '[b](javascript:x)'));
});

test('plain words, and the offline copy\'s tree', () => {
  assert.equal(notesPlain('# Tokyo\n- [ ] **SIM** card\n- [x] [Rail](https://x.com) pass'), 'Tokyo SIM card Rail pass');
  assert.equal(notesTree('  \n'), null);
  const tree = notesTree('- [x] Done');
  assert.equal(JSON.stringify(tree).includes('position'), false);
  assert.equal(tree.children[0].children[0].checked, true);
});

// Text and marks of every kind, in random pieces: what goes out comes back.
test('random text and marks come back as they went out', () => {
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const chars = 'ab  *_[]()&#;!<>`~-+1.:|\\=x^"\''.split('');
  const marks = [[], [], [{ type: 'bold' }], [{ type: 'italic' }], [{ type: 'strike' }], [{ type: 'code' }],
    [{ type: 'link', attrs: { href: 'https://e.test/x' } }], [{ type: 'bold' }, { type: 'italic' }]];
  // Each character with its marks (none counted on spaces), line by line, trimmed.
  const canon = (d) => {
    const lines = [];
    let line = [];
    const flush = () => {
      while (line.length && /\s/.test(line[0][0])) line.shift();
      while (line.length && /\s/.test(line[line.length - 1][0])) line.pop();
      if (line.length) lines.push(line.map(([c, m]) => (/\s/.test(c) ? c : c + m)).join(''));
      line = [];
    };
    // Two line breaks in a row are a blank line, and so two paragraphs: the same words.
    for (const para of d.content) {
      for (const n of para.content || []) {
        if (n.type === 'hardBreak') { flush(); continue; }
        const m = (n.marks || []).map((k) => k.type).sort().join(',');
        for (const ch of n.text || '') line.push([ch, m ? `{${m}}` : '']);
      }
      flush();
    }
    return lines.join('\n');
  };
  for (let k = 0; k < 600; k += 1) {
    const content = [];
    for (let j = 1 + Math.floor(rnd() * 4); j > 0; j -= 1) {
      if (rnd() < 0.15) { content.push(br); continue; }
      let text = '';
      for (let i = 1 + Math.floor(rnd() * 8); i > 0; i -= 1) text += pick(chars);
      const m = pick(marks);
      content.push(t(text, m.length ? m : undefined));
    }
    const d = doc(p(...content));
    const md = docNotes(d);
    assert.equal(canon(notesDoc(md)), canon(d), `through ${JSON.stringify(md)}`);
  }
});

test('the briefing email draws the notes: checklists as boxes, nothing run, links only to the web', () => {
  const C = { accent: '#a', line: '#l', muted: '#m', text: '#t', card: '#c', soft: '#s', onAccent: '#o' };
  const html = notesHtml('## Shop\n- [ ] Daypack **Bellroy**\n- [x] SIM\n\n<script>x</script>\n\n[site](https://x.com) [bad](javascript:1)', C);
  assert.ok(html.includes('font-weight:700;font-size:16px;line-height:24px;">Shop</div>'));
  assert.ok(html.includes('Daypack <strong>Bellroy</strong></td>'));
  assert.ok(html.includes('text-decoration:line-through;">SIM</td>'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;') && !html.includes('<script>'));
  assert.ok(html.includes('<a class="w-ac" href="https://x.com"'));
  assert.ok(html.includes('</a> bad</div>') && !html.includes('javascript'));
});
