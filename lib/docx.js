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

// A Word equation (Insert → Equation, stored as OMML <m:oMath>) written out as plain text, so a measurement typed as an
// equation is read like one typed in words (Dec 2026: the IT JDs' Measurement column was all equations and read as blank):
//   a fraction → (top ÷ bottom), brackets → ( … ), lines stacked inside a fraction → one line, ∑ / √ / x² / x₁ kept in words
const mval = (node, prop, name) => { const p = find(kids(node, prop)[0] || {}, name); const v = p && (p.attrs || '').match(/m:val="([^"]*)"/); return v ? decode(v[1]) : null; };
const opIn = s => /[+\-−×÷/*]/.test(s.replace(/^\(.*\)$/, ''));
function omml(n) {
  const all = x => (x.children || []).map(omml).join('');
  const part = (x, name) => { const p = kids(x, name)[0]; return p ? all(p).replace(/\s+/g, ' ').trim() : ''; };
  switch (n.name) {
    case '#text': return '';
    case 'm:t': return (n.children || []).map(t => t.text || '').join('');
    case 'm:f': { const a = part(n, 'm:num'), b = part(n, 'm:den'); return `(${opIn(a) ? `(${a})` : a} ÷ ${opIn(b) ? `(${b})` : b})`; }
    case 'm:d': { const beg = mval(n, 'm:dPr', 'm:begChr') ?? '(', end = mval(n, 'm:dPr', 'm:endChr') ?? ')', sep = mval(n, 'm:dPr', 'm:sepChr') ?? ', ';
      const inner = kids(n, 'm:e').map(e => all(e).trim()).join(sep);
      return /^\(.*\)$/.test(inner) && beg === '(' && end === ')' && balancedP(inner.slice(1, -1)) ? inner : `${beg}${inner}${end}`; }
    case 'm:eqArr': return kids(n, 'm:e').map(e => all(e).trim()).join(' ');
    case 'm:nary': return `${mval(n, 'm:naryPr', 'm:chr') ?? '∫'}${part(n, 'm:sub') ? `[${part(n, 'm:sub')}]` : ''}(${part(n, 'm:e')})`;
    case 'm:rad': return `√(${part(n, 'm:e')})`;
    case 'm:sSup': return `${part(n, 'm:e')}^${part(n, 'm:sup')}`;
    case 'm:sSub': return `${part(n, 'm:e')} ${part(n, 'm:sub')}`;
    case 'm:sSubSup': return `${part(n, 'm:e')} ${part(n, 'm:sub')}^${part(n, 'm:sup')}`;
    default: return /Pr$/.test(n.name) ? '' : all(n);
  }
}
function balancedP(s) { let d = 0; for (const ch of s) { if (ch === '(') d++; if (ch === ')' && --d < 0) return false; } return d === 0; }
const ommlText = n => ' ' + omml(n).replace(/\s*-\s+|\s+-\s*/g, ' − ').replace(/\s*([×÷])\s*/g, ' $1 ').replace(/\s+/g, ' ').trim() + ' ';

function text(node) {
  let out = '';
  (function walk(n) {
    for (const c of n.children || []) {
      if (c.name === 'w:r' && hidden(c)) continue;
      if (c.name === 'm:oMath') out += ommlText(c);
      else if (c.name === 'w:t') out += c.children.map(t => t.text || '').join('');
      else if (c.name === 'w:tab' || c.name === 'w:br' || c.name === 'w:cr') out += ' '; // a line break (Shift+Enter) separates words
      else walk(c);
    }
  })(node);
  return out.replace(/\s+/g, ' ').trim();
}

// A table cell's text: its paragraphs (joined with " / "), and any table inside it. Dec 2026: the Web Developer JD draws each
// formula as a small table inside the Measurement cell — "(" | top line over bottom line | ")" | "× 100" — which was read as
// blank. A cell of such a table holding two lines, the first underlined by a border (the fraction bar) or between "(" and ")",
// is a fraction: "top ÷ bottom".
const bottomBorder = p => { const b = find(kids(p, 'w:pPr')[0] || {}, 'w:pBdr'); return !!b && !!find(b, 'w:bottom'); };
function cellText(tc) {
  const out = [];
  for (const c of tc.children || []) {
    if (c.name === 'w:p') { const t = text(c); if (t) out.push(t); }
    else if (c.name === 'w:tbl') { const t = innerTable(c); if (t) out.push(t); }
    else if (c.name === 'w:sdt') { const s = kids(c, 'w:sdtContent')[0]; if (s) { const t = cellText(s); if (t) out.push(t); } }
  }
  return out.join(' / ');
}
function innerTable(tbl) {
  return kids(tbl, 'w:tr').map(tr => {
    const tcs = kids(tr, 'w:tc'), plain = tcs.map(tc => kids(tc, 'w:p').map(text).filter(Boolean));
    const parens = plain.some(l => l.join('') === '(') && plain.some(l => l.join('') === ')');
    return tcs.map((tc, i) => {
      const ps = kids(tc, 'w:p').filter(p => text(p));
      if (!kids(tc, 'w:tbl').length && ps.length === 2 && (bottomBorder(ps[0]) || parens)) return `${text(ps[0])} ÷ ${text(ps[1])}`;
      return cellText(tc);
    }).filter(Boolean).join(' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  }).filter(Boolean).join(' / ');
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
          const tcs = kids(tr, 'w:tc'), cells = tcs.map(cellText);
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
