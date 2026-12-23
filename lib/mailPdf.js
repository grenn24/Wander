import { jpegPdf } from './jpegPdf.js';

/*
 * An email as a PDF, made in the browser: what "attach the email" saves on a
 * stop when the traveller approves the Assistant's proposal (AskFiles).
 *
 * The browser draws it because the browser has the fonts. A PDF written on
 * the server would need a typeface for every script a booking might come in —
 * Japanese, Korean, Thai — and a text-only copy would lose the tables and the
 * QR code that make a confirmation worth keeping.
 *
 * So: the email (from /api/google/mail/print) is cleaned of anything that
 * could run or reach out, laid out on an A4-wide page in a frame of its own
 * with no scripts allowed, and drawn a page at a time, each page ending above
 * a line of text rather than through it. Only its own pictures (by
 * Content-ID) are shown; a picture from anywhere else would tell the sender
 * it was opened, and is left out.
 */

const PAGE_W = 794; // A4 at 96 px to the inch
const PAGE_H = 1123;
const MARGIN = 40;
const ROOM = PAGE_H - MARGIN * 2; // what one page holds
const SCALE = 2;
export const MAX_PAGES = 20;

const FONTS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", Meiryo, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans", "Noto Sans CJK JP", sans-serif';

const OWN_STYLE = `
html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
body { width: ${PAGE_W}px !important; min-width: 0 !important; color: #1a1a1a; }
.wm-page { width: ${PAGE_W}px; box-sizing: border-box; padding: 0 ${MARGIN}px; }
.wm-head { font: 13px/1.5 ${FONTS}; color: #333; padding: 0 0 14px; margin: 0 0 18px; border-bottom: 1px solid #d9d9d9; }
.wm-head h1 { font: 600 19px/1.3 ${FONTS}; color: #111; margin: 0 0 10px; }
.wm-head div { margin: 0; overflow-wrap: anywhere; }
.wm-head b { font-weight: 600; color: #555; }
.wm-body { overflow-wrap: anywhere; }
.wm-body img { max-width: 100%; height: auto; }
.wm-text { white-space: pre-wrap; font: 13px/1.55 ${FONTS}; margin: 0; }
`;

// A stylesheet's references to anything outside the email go; its own pictures stay.
const REMOTE_URL = /url\(\s*(['"]?)(?!data:|cid:)[^)]*\1\s*\)/gi;
const cleanCss = (css) => String(css || '')
  .replace(/@import[^;]*;?/gi, '')
  .replace(REMOTE_URL, 'none');

/**
 * The email's HTML, safe to lay out: DOMPurify takes away scripts, event
 * handlers, forms and frames; then every picture that is not the email's own
 * is removed, and its own are put in place of their cid: links.
 */
export function cleanMail(html, pictures, purify) {
  const doc = purify.sanitize(String(html || ''), {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'iframe', 'frame', 'frameset',
      'object', 'embed', 'link', 'meta', 'base', 'video', 'audio', 'source', 'track', 'picture', 'title'],
    FORBID_ATTR: ['srcset', 'action', 'formaction', 'ping'],
    ALLOW_DATA_ATTR: false,
    ADD_URI_SAFE_ATTR: [],
  });
  const own = (src) => {
    const s = String(src || '').trim();
    if (/^data:image\/(png|jpe?g|gif|webp|bmp);/i.test(s)) return s;
    const m = /^cid:(.+)$/i.exec(s);
    if (!m) return '';
    const id = decodeURIComponent(m[1]).replace(/^<|>$/g, '');
    return (pictures && pictures[id]) || '';
  };
  doc.querySelectorAll('img').forEach((img) => {
    const src = own(img.getAttribute('src'));
    if (src) img.setAttribute('src', src);
    else img.remove();
  });
  doc.querySelectorAll('[background]').forEach((el) => {
    const src = own(el.getAttribute('background'));
    if (src) el.setAttribute('background', src); else el.removeAttribute('background');
  });
  doc.querySelectorAll('[style]').forEach((el) => {
    el.setAttribute('style', cleanCss(el.getAttribute('style')).replace(/url\(\s*(['"]?)cid:([^'")]+)\1\s*\)/gi,
      (all, q, id) => (own(`cid:${id}`) ? `url("${own(`cid:${id}`)}")` : 'none')));
  });
  const styles = [...doc.querySelectorAll('style')].map((st) => {
    const css = cleanCss(st.textContent);
    st.remove();
    return css;
  });
  const body = doc.querySelector('body');
  return { styles, body: body ? body.innerHTML : doc.innerHTML };
}

const until = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** A frame of its own, off screen, where nothing in it can run. */
async function openFrame() {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-${PAGE_W * 3}px;top:0;width:${PAGE_W}px;height:${PAGE_H}px;border:0;pointer-events:none`;
  const loaded = new Promise((r) => { frame.addEventListener('load', r, { once: true }); });
  frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
  document.body.appendChild(frame);
  await Promise.race([loaded, until(3000)]);
  return frame;
}

/** The page laid out: our header, then the email as it was written. */
function layOut(doc, mail, cleaned) {
  const head = doc.head;
  const style = doc.createElement('style');
  style.textContent = OWN_STYLE;
  head.appendChild(style);
  (cleaned ? cleaned.styles : []).forEach((css) => {
    const st = doc.createElement('style');
    st.textContent = css;
    head.appendChild(st);
  });
  doc.body.textContent = '';
  const body = doc.createElement('div');
  body.className = 'wm-page';
  doc.body.appendChild(body);
  const top = doc.createElement('header');
  top.className = 'wm-head';
  const h1 = doc.createElement('h1');
  h1.textContent = mail.subject || '(no subject)';
  top.appendChild(h1);
  const line = (label, value) => {
    if (!value) return;
    const d = doc.createElement('div');
    const b = doc.createElement('b');
    b.textContent = `${label} `;
    d.appendChild(b);
    d.appendChild(doc.createTextNode(value));
    top.appendChild(d);
  };
  line('From', mail.from);
  line('To', mail.to);
  line('Cc', mail.cc);
  line('Date', mail.date);
  if (Array.isArray(mail.files) && mail.files.length) line('Attachments', mail.files.join(', '));
  body.appendChild(top);
  const main = doc.createElement('div');
  main.className = 'wm-body';
  if (cleaned) {
    main.innerHTML = cleaned.body;
  } else {
    const pre = doc.createElement('pre');
    pre.className = 'wm-text';
    pre.textContent = mail.text || '';
    main.appendChild(pre);
  }
  body.appendChild(main);
}

/**
 * Where each page ends: at most a page further down, moved up above any line
 * of text or picture the cut would go through — unless that would leave the
 * page less than half full (a picture taller than a page is cut anyway).
 */
export function pageBreaks(height, boxes, room = ROOM, max = MAX_PAGES) {
  const sorted = boxes.filter((b) => b.bottom - b.top < room).sort((a, b) => a.top - b.top);
  const cuts = [];
  let top = 0;
  while (top < height - 1 && cuts.length < max) {
    let cut = top + room;
    if (cut >= height) { cuts.push([top, height]); break; }
    for (let guard = 0; guard < 50; guard += 1) {
      const c = cut;
      const through = sorted.filter((b) => b.top < c - 0.5 && b.bottom > c + 0.5);
      if (!through.length) break;
      const higher = Math.min(...through.map((b) => b.top));
      if (higher <= top + room * 0.5) { cut = top + room; break; }
      cut = Math.floor(higher);
    }
    cuts.push([top, cut]);
    top = cut;
  }
  return cuts;
}

/** Every line of text and every picture on the page, as top and bottom. */
function boxesIn(doc) {
  const out = [];
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue || !n.nodeValue.trim()) continue;
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.height > 0 && r.width > 0) out.push({ top: r.top, bottom: r.bottom });
    }
  }
  doc.body.querySelectorAll('img').forEach((img) => {
    const r = img.getBoundingClientRect();
    if (r.height > 0) out.push({ top: r.top, bottom: r.bottom });
  });
  return out;
}

const jpegOf = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The page could not be drawn.'))), 'image/jpeg', 0.88);
});

/**
 * The email as a PDF File named `name`. `token` is the asker's Supabase
 * access token: the email is read from their own Gmail.
 */
export async function emailPdf({ id, name, token, signal }) {
  const res = await fetch('/api/google/mail/print', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ id }),
  });
  const mail = await res.json().catch(() => ({}));
  // 'reconnect': their Gmail needs connecting again, which the card offers to do.
  if (!res.ok) throw Object.assign(new Error(mail.error || 'That email could not be read.'), { code: mail.code });

  const [{ default: purify }, { default: html2canvas }] = await Promise.all([
    import('dompurify'),
    import('html2canvas-pro'),
  ]);
  const frame = await openFrame();
  try {
    const doc = frame.contentDocument;
    if (!doc || !doc.body) throw new Error('The email could not be laid out.');
    layOut(doc, mail, mail.html ? cleanMail(mail.html, mail.pictures, purify) : null);
    // Its own pictures are data, so they arrive at once; fonts may take a moment.
    await Promise.all([...doc.images].map((img) => (img.decode ? img.decode().catch(() => {}) : null)));
    if (doc.fonts && doc.fonts.ready) await Promise.race([doc.fonts.ready, until(2000)]);

    const height = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight);
    const cuts = pageBreaks(height, boxesIn(doc));
    const pages = [];
    const sheet = document.createElement('canvas');
    sheet.width = PAGE_W * SCALE;
    sheet.height = PAGE_H * SCALE;
    const pen = sheet.getContext('2d');
    for (const [from, to] of cuts) {
      if (signal && signal.aborted) throw new DOMException('Stopped', 'AbortError');
      // eslint-disable-next-line no-await-in-loop
      const slice = await html2canvas(doc.body, {
        x: 0,
        y: from,
        width: PAGE_W,
        height: Math.max(1, to - from),
        windowWidth: PAGE_W,
        windowHeight: PAGE_H,
        scale: SCALE,
        backgroundColor: '#ffffff',
        useCORS: false,
        allowTaint: false,
        logging: false,
        imageTimeout: 4000,
      });
      pen.fillStyle = '#ffffff';
      pen.fillRect(0, 0, sheet.width, sheet.height);
      pen.drawImage(slice, 0, MARGIN * SCALE);
      slice.width = 0; slice.height = 0; // let go of its memory now (Safari keeps it otherwise)
      // eslint-disable-next-line no-await-in-loop
      const blob = await jpegOf(sheet);
      // eslint-disable-next-line no-await-in-loop
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: sheet.width, height: sheet.height });
    }
    sheet.width = 0; sheet.height = 0;
    if (!pages.length) throw new Error('The email came out empty.');
    const bytes = jpegPdf(pages, { title: mail.subject || name });
    return new File([bytes], name, { type: 'application/pdf' });
  } finally {
    frame.remove();
  }
}
