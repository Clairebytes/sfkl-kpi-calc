// Reads a .docx and returns its body as text lines, in document order.
// Paragraphs become one line each; table rows become "ROW| cell1 || cell2 ...".
const AdmZip = require('adm-zip');

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));

// Minimal XML parser: builds a tree of {name, children[], text}.
function parseXml(xml) {
  const root = { name: '#root', children: [] }, stack = [root];
  const re = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    if (m[5] !== undefined) { stack[stack.length - 1].children.push({ name: '#text', text: decode(m[5]) }); continue; }
    if (m[2].startsWith('?') || m[2].startsWith('!')) continue;
    // where each element sits in the XML (start / end of the whole element, and of what is inside it): lib/jdwrite.js
    // uses these to change one table cell of a JD and leave every other byte of the file as it was
    if (m[1]) { const n = stack.pop(); n.innerEnd = m.index; n.end = re.lastIndex; continue; }
    const node = { name: m[2], attrs: m[3], children: [], start: m.index, inner: re.lastIndex };
    stack[stack.length - 1].children.push(node);
    if (!m[4]) stack.push(node); else { node.innerEnd = node.end = re.lastIndex; }
  }
  return root;
}

const find = (node, name) => { for (const c of node.children || []) { if (c.name === name) return c; const f = find(c, name); if (f) return f; } return null; };
const kids = (node, name) => (node.children || []).filter(c => c.name === name);
// a run formatted as Hidden text (w:vanish) — not shown in Word, so not read
const hidden = r => { const v = find(kids(r, 'w:rPr')[0] || {}, 'w:vanish'); return !!v && !/w:val="(0|false|off)"/.test(v.attrs || ''); };

function text(node) {
  let out = '';
  (function walk(n) {
    for (const c of n.children || []) {
      if (c.name === 'w:r' && hidden(c)) continue;
      if (c.name === 'w:t') out += c.children.map(t => t.text || '').join('');
      else if (c.name === 'w:tab' || c.name === 'w:br' || c.name === 'w:cr') out += ' '; // a line break (Shift+Enter) separates words
      else walk(c);
    }
  })(node);
  return out.replace(/\s+/g, ' ').trim();
}

// the body's lines, each with the table row it came from (for writing back: lib/jdwrite.js)
function linesOf(xml) {
  const body = find(parseXml(xml), 'w:body');
  const lines = [];
  (function walk(parent) {
    for (const n of parent.children || []) {
      if (n.name === 'w:p') { const t = text(n); if (t) lines.push({ text: t }); }
      else if (n.name === 'w:tbl') {
        for (const tr of kids(n, 'w:tr')) {
          const tcs = kids(tr, 'w:tc'), cells = tcs.map(tc => kids(tc, 'w:p').map(text).filter(Boolean).join(' / '));
          lines.push({ text: 'ROW| ' + cells.join(' || '), tcs });
        }
      } else if (n.name === 'w:sdt') { const c = kids(n, 'w:sdtContent')[0]; if (c) walk(c); }
    }
  })(body);
  return lines;
}
const documentXml = buffer => {
  const entry = new AdmZip(buffer).getEntry('word/document.xml');
  if (!entry) throw new Error('Not a Word document (word/document.xml missing)');
  return entry.getData().toString('utf8');
};
const docxLines = buffer => linesOf(documentXml(buffer)).map(l => l.text);

module.exports = { docxLines, linesOf, documentXml, parseXml, find, kids };
