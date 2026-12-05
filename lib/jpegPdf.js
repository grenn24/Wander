/*
 * A PDF made of pictures: one JPEG per page, each filling its page. What an
 * email drawn in the browser (lib/mailPdf.js) is saved as.
 *
 * Written by hand because it is small: a catalogue, the pages, and for each
 * page an image and the one line that paints it. JPEG goes into a PDF as it
 * is (DCTDecode), so nothing is decoded or compressed again here.
 */

const enc = new TextEncoder();

/** A PDF text string: plain when it is printable ASCII, else UTF-16 with its mark. */
function pdfString(s) {
  const t = String(s || '');
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(t)) return `(${t.replace(/[\\()]/g, (c) => `\\${c}`)})`;
  let hex = 'FEFF';
  for (let i = 0; i < t.length; i += 1) hex += t.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/**
 * The PDF's bytes. `pages` are { jpeg: Uint8Array, width, height } in pixels;
 * each page is A4 (in points) unless `size` says otherwise, and its picture
 * is stretched to fill it, so give pictures of the page's proportions.
 */
export function jpegPdf(pages, { title = '', size = [595.28, 841.89] } = {}) {
  const [w, h] = size.map((n) => Number(n.toFixed(2)));
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    body();
    push('\nendobj\n');
  };

  // Objects: 1 catalogue, 2 page tree, 3 information, then three per page.
  const first = 4;
  const kids = pages.map((_, i) => `${first + i * 3} 0 R`).join(' ');
  // The second line's bytes above 127 mark the file as binary.
  push(new Uint8Array([...enc.encode('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`));
  object(3, () => push(`<< /Title ${pdfString(title)} /Producer (Wander) >>`));
  pages.forEach((p, i) => {
    const page = first + i * 3;
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    object(page, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`));
    object(page + 1, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    object(page + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push('\nendstream');
    });
  });

  const count = first + pages.length * 3;
  const xref = length;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n += 1) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  chunks.forEach((c) => { out.set(c, at); at += c.length; });
  return out;
}
