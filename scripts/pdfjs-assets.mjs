/*
 * Copies what pdf.js fetches while it draws a PDF from node_modules into
 * public/pdfjs/<version>/, where the file viewer (components/FileViewer.jsx)
 * points it:
 *
 *   cmaps/           character maps: without them the Japanese, Chinese and
 *                    Korean text of a PDF that does not embed its fonts is blank
 *   standard_fonts/  Helvetica, Times and the rest, for PDFs that only name them
 *   wasm/            decoders for scanned pages (JBIG2, JPEG 2000) and colour profiles
 *   iccs/
 *
 * Generated, never committed (.gitignore). Runs after every npm install and
 * before every build, so it follows the pinned pdfjs-dist on its own; the
 * version in the path means a browser never mixes two versions' files.
 *
 *   node scripts/pdfjs-assets.mjs
 */
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'node_modules', 'pdfjs-dist');
const FOLDERS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];

if (!existsSync(from)) {
  console.log('[pdfjs-assets] pdfjs-dist is not installed; nothing copied.');
} else {
  const { version } = JSON.parse(readFileSync(path.join(from, 'package.json'), 'utf8'));
  const base = path.join(root, 'public', 'pdfjs');
  const to = path.join(base, version);
  if (!FOLDERS.every((f) => existsSync(path.join(to, f)))) {
    rmSync(base, { recursive: true, force: true }); // another version's, or half a copy
    for (const f of FOLDERS) cpSync(path.join(from, f), path.join(to, f), { recursive: true });
    console.log(`[pdfjs-assets] copied ${FOLDERS.join(', ')} to public/pdfjs/${version}/`);
  }
}
