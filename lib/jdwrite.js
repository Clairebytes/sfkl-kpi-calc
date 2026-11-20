// Changes one KPI's wording in a JD Word file: its KPI name, target and/or "how it is measured" cell in the weighted KPI table.
// Only those table cells are rewritten (keeping the cell's own paragraph and text formatting); every other byte of the
// document stays as it was. The result is read back and checked before it is used: the KPI must now read exactly as asked,
// and every other KPI, weight and heading must read exactly as before. If not, nothing is written and an error is thrown.
const AdmZip = require('adm-zip');
const { linesOf, documentXml, docxLines, find, kids } = require('./docx');
const { parseJd } = require('./parse');

const LABEL = { name: 'KPI', target: 'Target', measurement: 'Measurement' };
const escXml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// the way the JD reader sees text: runs of spaces and line breaks are one space
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();

// a cell's new content: its own cell settings, then ONE paragraph with the first paragraph's settings and the first visible
// run's text formatting (font, size, bold…), holding the new text
function newCell(xml, tc, text) {
  const slice = n => n ? xml.slice(n.start, n.end) : '';
  const tcPr = kids(tc, 'w:tcPr')[0], p = kids(tc, 'w:p')[0];
  const pPr = p && kids(p, 'w:pPr')[0];
  let rPr = '';
  (function look(n) {
    for (const c of n.children || []) {
      if (rPr) return;
      if (c.name === 'w:r') { const pr = kids(c, 'w:rPr')[0]; const s = slice(pr); if (!/<w:vanish\b(?![^>]*w:val="(0|false|off)")/.test(s) && find(c, 'w:t')) { rPr = s; return; } }
      else if (c.name !== 'w:pPr') look(c);
    }
  })(p || {});
  rPr = rPr.replace(/<w:vanish\b[^>]*\/>/g, '');
  return `${slice(tcPr)}<w:p${p ? p.attrs : ''}>${slice(pPr)}<w:r>${rPr}<w:t xml:space="preserve">${escXml(text)}</w:t></w:r></w:p>`;
}

// buffer: the JD; no: the KPI's number in the JD; changes: { name?, target?, measurement? } (new wording)
function setKpiWording(buffer, no, changes) {
  let xml = documentXml(buffer);
  const lines = linesOf(xml), before = parseJd(lines.map(l => l.text));
  const k = before.kpis.find(x => x.no === no);
  if (!k) throw new Error(`KPI ${no} was not found in the JD's KPI table.`);
  const row = lines[k.line];
  if (!row || !row.tcs) throw new Error('The KPI table in the JD could not be read for changing.');
  const want = {}, edits = [];
  for (const [f, v] of Object.entries(changes)) {
    if (!LABEL[f]) continue;
    const text = norm(v);
    if (text === norm(k[f])) continue;
    // the KPI table's own cell; or, in the two-table format (v1.1 Sales JDs), the cell in the targets table
    const two = k.at2 && k.at2.cols[f] >= 0 && lines[k.at2.line] && lines[k.at2.line].tcs;
    const col = k.cols[f], tc = col >= 0 ? row.tcs[col] : two ? lines[k.at2.line].tcs[k.at2.cols[f]] : null;
    if (!tc) throw new Error(`The JD's KPI table has no "${LABEL[f]}" column, so that can't be changed here.`);
    want[f] = text; edits.push({ tc, text });
  }
  if (!edits.length) return { buffer, changed: {} };
  // last cell first, so the positions of the others stay right
  for (const e of edits.sort((a, b) => b.tc.start - a.tc.start)) xml = xml.slice(0, e.tc.inner) + newCell(xml, e.tc, e.text) + xml.slice(e.tc.innerEnd);
  const zip = new AdmZip(buffer);
  zip.updateFile('word/document.xml', Buffer.from(xml, 'utf8'));
  const out = zip.toBuffer();

  // read it back: the KPI says what was asked, nothing else moved
  const after = parseJd(docxLines(out));
  const same = (a, b) => norm(a) === norm(b);
  const bad = msg => { throw new Error(`The JD could not be changed safely (${msg}). Nothing was changed. Tell HR.`); };
  if (after.kpis.length !== before.kpis.length) bad('the number of KPIs would change');
  for (const f of ['title', 'docTitle', 'ref', 'version', 'effective', 'statedTotal']) if (String(after[f] ?? '') !== String(before[f] ?? '')) bad(`the ${f} would change`);
  for (const [i, a] of after.kpis.entries()) {
    const b = before.kpis[i];
    if (a.weightText !== b.weightText || a.evidence !== b.evidence || a.frequency !== b.frequency) bad(`KPI ${a.no} would change`);
    for (const f of ['name', 'target', 'measurement']) {
      const expect = a.no === no && f in want ? want[f] : b[f];
      if (!same(a[f], expect)) bad(`KPI ${a.no}'s ${LABEL[f].toLowerCase()} would read "${a[f]}"`);
    }
  }
  return { buffer: out, changed: want };
}

module.exports = { setKpiWording, norm };
