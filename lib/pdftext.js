// Reads the text of a PDF as lines (top to bottom, page by page), with PDF.js (Mozilla, Apache-2.0 licence),
// kept as two files in lib/vendor/pdfjs so nothing has to be installed on the server.
// A scanned PDF (pictures of pages, no text in it) gives no lines: the caller says it can't be read.
const path = require('path');
const { pathToFileURL } = require('url');
const DIR = path.join(__dirname, 'vendor', 'pdfjs');
let lib = null;
async function pdfjs() {
  if (lib) return lib;
  // on loading, PDF.js says it can't draw pages without the "canvas" add-on: only text is read here, so that is left unsaid
  const quiet = f => (...a) => { if (!/Cannot (load "@napi-rs\/canvas"|polyfill)/.test(String(a[0]))) f(...a); };
  const { log, warn } = console;
  console.log = quiet(log); console.warn = quiet(warn);
  try { lib = await import(pathToFileURL(path.join(DIR, 'pdf.min.mjs')).href); } finally { console.log = log; console.warn = warn; }
  lib.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(DIR, 'pdf.worker.min.mjs')).href;
  return lib;
}

// { pages, lines: [{ page, text }] }
async function pdfLines(buffer) {
  const { getDocument } = await pdfjs();
  const doc = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const lines = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let line = '', y = null;
      const push = () => { const t = line.replace(/\s+/g, ' ').trim(); if (t) lines.push({ page: p, text: t }); line = ''; };
      for (const it of tc.items) {
        if (typeof it.str !== 'string') continue;
        const iy = Math.round(it.transform[5]);
        if (y !== null && Math.abs(iy - y) > 2) push();
        line += it.str; y = iy;
        if (it.hasEOL) { push(); y = null; }
      }
      push();
      page.cleanup();
    }
    return { pages: doc.numPages, lines };
  } finally { await doc.destroy(); }
}

module.exports = { pdfLines };
