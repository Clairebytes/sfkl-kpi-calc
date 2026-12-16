// Source documents: the SOPs, SLAs, policies and budgets that KPI targets come from — and a check that each KPI's
// "Source of target" (the JD's column, SFKL JD template v1.2) is right.
//
// The JD names its source like this:  "IT Policy & SOP (SFKL-IT-SOP-001 v1.8), Section 12.2.1 … and Section 2 … / Note: …"
// HR (or a line manager, from the KPI on the figures page) uploads each document ONCE; every KPI that names it uses it.
// The system reads the document's text (Word, text PDF, Excel, CSV/text) and, for each KPI, checks:
//   1. the document the JD names is uploaded (matched by its reference code, else by its name), and it is the same version;
//   2. each section the JD names is in it;
//   3. the target's figures (85%, 96 hours…) are written in those sections.
// A scanned PDF or a picture has no text to read: someone opens it and says whether the section states the target
// (kept with their name, and shown as checked by a person, not by the system).
// Nothing here changes a KPI or a figure. Files are kept in data/sources/; removing one only hides it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db } = require('./db');
const { TYPES, MAX_MB } = require('./evidence');
const { NO_SOURCE } = require('./jdcheck');

const DIR = path.join(__dirname, '..', 'data', 'sources');
db.exec(`CREATE TABLE IF NOT EXISTS source_docs (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,           -- what it is called (from the file name; HR can change it)
  ref TEXT, version TEXT,        -- its reference code and version (read from the text or the file name; HR can change them)
  file_name TEXT NOT NULL, file_path TEXT NOT NULL, size INTEGER, sha256 TEXT,
  kind TEXT,                     -- pdf / docx / xlsx / text / other
  readable INTEGER NOT NULL DEFAULT 0, pages INTEGER,
  lines TEXT,                    -- its text: JSON [[page, line], …]
  uploaded_by TEXT, uploaded_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT);
CREATE TABLE IF NOT EXISTS source_links (       -- a document attached to one KPI (its JD does not name it in a way that can be matched)
  id INTEGER PRIMARY KEY, kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE, doc_id INTEGER NOT NULL REFERENCES source_docs(id) ON DELETE CASCADE,
  by TEXT, at TEXT NOT NULL, UNIQUE (kpi_id, doc_id));
CREATE TABLE IF NOT EXISTS source_confirms (    -- a person's answer for a document the system cannot read
  id INTEGER PRIMARY KEY, kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE, doc_id INTEGER NOT NULL REFERENCES source_docs(id) ON DELETE CASCADE,
  fp TEXT NOT NULL,              -- the KPI's target and source when answered: a new target or source asks again
  answer TEXT NOT NULL,          -- yes / no
  page TEXT, note TEXT, by TEXT, at TEXT NOT NULL)`);

// a document picked for a KPI on screen carries the section it names ("IT SOP v1.8, section 3.1")
try { db.exec('ALTER TABLE source_links ADD COLUMN section TEXT'); } catch { /* already there */ }
// each department keeps its own SOPs and SLAs (empty = company-wide, e.g. a company policy)
try { db.exec('ALTER TABLE source_docs ADD COLUMN dept TEXT'); } catch { /* already there */ }

const extOf = name => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
const now = () => new Date().toISOString();

// ---------- reading a document's text ----------
const CODE = /\b[A-Z]{2,6}(?:-[A-Z0-9]{1,8}){1,4}-\d{2,4}\b/;              // SFKL-IT-SOP-001, SFKL-RES-GP-006
const VER = /\b(?:version|ver\.?|rev(?:ision)?\.?|v)\s*[:.]?\s*(\d+(?:\.\d+){0,3})\b/i;
async function readText(name, buffer) {
  const ext = extOf(name);
  try {
    if (ext === 'pdf') { const r = await require('./pdftext').pdfLines(buffer); return { kind: 'pdf', pages: r.pages, lines: r.lines.map(l => [l.page, l.text]) }; }
    if (ext === 'docx') return { kind: 'docx', pages: null, lines: require('./docx').docxLines(buffer).map(t => [1, t.replace(/^ROW\| /, '').split(' || ').join(' | ')]) };
    if (ext === 'xlsx') {
      const ExcelJS = require('exceljs'), wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer);
      const lines = [];
      wb.eachSheet((ws, i) => ws.eachRow(row => { const t = (row.values || []).slice(1).map(v => v && typeof v === 'object' ? (v.text ?? v.result ?? (v.richText ? v.richText.map(x => x.text).join('') : '')) : v).filter(v => v != null && String(v).trim()).join(' | ');
        if (t) lines.push([i, `${ws.name}: ${t}`]); }));
      return { kind: 'xlsx', pages: null, lines };
    }
    if (['txt', 'csv'].includes(ext)) return { kind: 'text', pages: null, lines: buffer.toString('utf8').split(/\r?\n/).map(t => t.trim()).filter(Boolean).map(t => [1, t]) };
  } catch { /* a damaged or locked file: kept, and checked by a person */ }
  return { kind: ext === 'pdf' ? 'pdf' : 'other', pages: null, lines: [] };
}
// a reference code and version: from the first page's text, else the file name
function metaOf(name, lines) {
  const head = lines.slice(0, 60).map(l => l[1]).join('\n'), base = name.replace(/\.[^.]+$/, '');
  const ref = (head.match(CODE) || base.replace(/_/g, '-').match(CODE) || [])[0] || null;
  const version = (head.match(VER) || base.match(/(?:^|[\s_-])v(\d+(?:\.\d+)*)\b/i) || [])[1] || null;
  return { title: base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(), ref, version };
}

// ---------- what the JD names ----------
// "IT Policy & SOP (SFKL-IT-SOP-001 v1.8), Section 12.2.1 IT Hardware Failure (…) and Section 2 Roles (IT/Systems). / Data Protection … / Note: …"
// → [{ text, name, ref, version, sections: ['12.2.1', '2'] }, …], with the notes, and whether the JD says the target is its own
const SEC = /\b(?:sections?|sec\.?|clauses?|paragraphs?|para\.?|§)\s*(\d+(?:\.\d+)*)((?:\s*(?:,|and|&|\/)\s*\d+(?:\.\d+)*)*)/gi;
const GENERIC = /^(the\s+)?(sla|sop|policy|polic(y|ies)|budget|contract|standards?|approved budget|company policy|agreed sla)$/i;
function citationsOf(text) {
  const t = String(text || '').trim();
  if (!t || NO_SOURCE.test(t)) return { none: true, noSourceYet: /no source/i.test(t), cites: [], notes: [] };
  const parts = t.split(/\s\/\s|\n|;\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean), cites = [], notes = [];
  for (const p of parts) {
    if (/^note\b/i.test(p)) { notes.push(p.replace(/^note\s*:?\s*/i, '')); continue; }
    const sections = [], titles = {};
    for (const m of p.matchAll(SEC)) {
      const nos = [m[1], ...[...(m[2] || '').matchAll(/\d+(?:\.\d+)*/g)].map(x => x[0])];
      sections.push(...nos);
      // the section's title as the person wrote it ("Section 16.2.1 IT Hardware Failure (…)"): checked against the document's heading
      const t = (p.slice(m.index + m[0].length).match(/^\s*[:\-–]?\s*([A-Za-z][^()\/,;]*?)(?=\s*(?:\(|,|;|\/|\.(?:\s|$)|$|\s+and\s+(?:section|sec\b|clause)))/i) || [])[1];
      if (t && t.trim().length >= 3) titles[nos[nos.length - 1]] = t.trim().slice(0, 90);
    }
    const name = p.split(/\s*[(,]|\s+v\d|\s+version\b|\s+(?:section|sec\.?|clause|§)\s*\d/i)[0].replace(/[.:;]+$/, '').trim();
    cites.push({ text: p, name, ref: (p.match(CODE) || [])[0] || null, version: (p.match(VER) || [])[1] || null, sections: [...new Set(sections)], titles });
  }
  const own = [...notes, t].some(x => /set by (this|the) (jd|job description)|not in any (policy|sop|sla)|no (policy|sop|sla)\b[^.]*\b(sets?|in the folder)/i.test(x));
  return { none: !cites.length, noSourceYet: false, cites, notes, jdOwn: own };
}

// the target's figures, to look for in the document: "≥ 85%" → 85 %; "within 96 hours" → 96 h; "60 calls/day" → 60 calls
const UNIT = [[/^(%|percent|per\s*cent)/i, '%'], [/^(h|hrs?|hours?)\b/i, 'h'], [/^(min|mins|minutes?)\b/i, 'min'], [/^(days?|d)\b/i, 'day'],
  [/^(weeks?|wks?)\b/i, 'week'], [/^(months?)\b/i, 'month'], [/^(seconds?|secs?|s)\b/i, 's']];
function figuresOf(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*([A-Za-z%]+(?:\s*cent)?)?/g)) {
    const n = m[1], rest = (m[2] || '').trim();
    if (/^\d{4}$/.test(n) && +n > 1900) continue;           // a year
    const u = UNIT.find(([re]) => re.test(rest));
    if (u) out.push({ n, unit: u[1], word: `${n}${u[1] === '%' ? '%' : ` ${u[1]}`}` });
    else if (rest && /^[a-z]{3,}/i.test(rest) && !/^(of|and|the|to|in|on|per|or|by|for|with|within|than|at|each)$/i.test(rest)) out.push({ n, unit: rest.toLowerCase().slice(0, 4), word: `${n} ${rest}` });
  }
  return out.filter((f, i) => out.findIndex(x => x.n === f.n && x.unit === f.unit) === i);
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const UNIT_RE = { '%': '\\s*(?:%|percent|per\\s*cent)', h: '\\s*(?:h|hrs?|hours?)\\b', min: '\\s*(?:min|mins|minutes?)\\b', day: '\\s*(?:days?|d)\\b',
  week: '\\s*(?:weeks?|wks?)\\b', month: '\\s*months?\\b', s: '\\s*(?:s|secs?|seconds?)\\b' };
const figRe = f => new RegExp(`(?<![\\d.])${esc(f.n)}(?:\\.0+)?${UNIT_RE[f.unit] || `\\s*${esc(f.unit)}`}`, 'i');

// ---------- finding a section in a document ----------
const HEAD = /^(?:section|clause|§|sec\.?|part)?\s*(\d+(?:\.\d+)*)\.?(?:\s|:|\)|$)/i;
const numsOf = s => s.split('.').map(Number);
const isUnder = (a, c) => a.length > c.length && c.every((x, i) => a[i] === x);
const after = (a, c) => { for (let i = 0; i < Math.max(a.length, c.length); i++) { const x = a[i] ?? -1, y = c[i] ?? -1; if (x !== y) return x > y; } return false; };
function sectionOf(lines, no) {
  const c = numsOf(no), re = new RegExp(`^(?:section|clause|§|sec\\.?|part)?\\s*${esc(no)}(?![\\d])\\.?(?:\\s|:|\\)|$)`, 'i');
  // the section runs from its heading to the next heading that is not inside it (3.1.1 runs to 3.1.2; 3.1 takes in 3.1.1, 3.1.2…)
  const bodyFrom = at => {
    let end = at + 1;
    for (; end < lines.length && end - at < 120; end++) {
      const m = lines[end][1].length <= 140 && lines[end][1].match(HEAD);
      if (m) { const h = numsOf(m[1]); if (!isUnder(h, c) && after(h, c)) break; }
    }
    return lines.slice(at, end);
  };
  // every line that starts with the number: headings (short lines) first. A document's table of contents lists the same
  // heading ("16.2.1 IT Hardware Failure 16") with nothing under it, so the one with the most text under it is the section.
  let at = lines.map((l, i) => re.test(l[1]) && l[1].length <= 140 ? i : -1).filter(i => i >= 0);
  if (!at.length) at = lines.map((l, i) => re.test(l[1]) ? i : -1).filter(i => i >= 0);
  if (!at.length) return null;
  let best = null;
  for (const i of at) { const b = bodyFrom(i), n = b.reduce((a, l) => a + l[1].length, 0); if (!best || n >= best.n) best = { i, b, n }; }
  return { page: lines[best.i][0], text: best.b.map(l => l[1]).join(' '), heading: lines[best.i][1].slice(0, 140) };
}

// ---------- the documents ----------
// a document's text is read from the database once and kept (it never changes: a new file is a new document)
const linesCache = new Map();
const linesOfDoc = d => { if (!linesCache.has(d.id)) { const r = db.prepare('SELECT lines FROM source_docs WHERE id = ?').get(d.id); linesCache.set(d.id, r && r.lines ? JSON.parse(r.lines) : []); } return linesCache.get(d.id); };
const docsAll = () => db.prepare('SELECT id, title, ref, version, dept, file_name, size, kind, readable, pages, uploaded_by, uploaded_at FROM source_docs WHERE removed_at IS NULL ORDER BY title').all();
const pub = d => d && { id: d.id, title: d.title, ref: d.ref, version: d.version, dept: d.dept || null, file_name: d.file_name, size: d.size, kind: d.kind, readable: !!d.readable, pages: d.pages, by: d.uploaded_by, at: d.uploaded_at };
const words = s => new Set(String(s || '').toLowerCase().replace(/&/g, ' ').split(/[^a-z0-9]+/).filter(w => w.length > 1 && !['and', 'the', 'of', 'for', 'sfkl', 'savanna', 'fibre', 'kenya', 'ltd', 'limited', 'pdf', 'docx', 'doc', 'test', 'copy', 'final'].includes(w) && !/^v?\d+$/.test(w)));
// ---------- section titles: "Section 16.2.1 IT Hardware Failure" ----------
const cleanHead = h => String(h || '').replace(/\s+\d{1,3}$/, '').trim();  // a heading without a contents page number
// the title written is the heading (most of its words are in it): "Roles" matches "2 Roles and Responsibilities"
const sameTitle = (want, heading) => { const w = words(want), h = words(heading); return !w.size || [...w].filter(x => h.has(x)).length / w.size >= 0.6; };
// where a title is in the document: the numbered heading with that title (the real section, not its contents line)
function titleIn(lines, want) {
  const w = words(want); if (!w.size) return null;
  const nos = [...new Set(lines.filter(l => l[1].length <= 140 && HEAD.test(l[1])).filter(l => { const h = words(l[1]); return [...w].filter(x => h.has(x)).length / w.size >= 0.75; }).map(l => l[1].match(HEAD)[1]))];
  for (const no of nos) { const s = sectionOf(lines, no); if (s && sameTitle(want, s.heading)) return { no, heading: cleanHead(s.heading) }; }
  return null;
}
// the numbered heading a line sits under
function headingBefore(lines, i) {
  for (let j = i; j >= 0; j--) if (lines[j][1].length <= 140 && HEAD.test(lines[j][1])) return cleanHead(lines[j][1]);
  return null;
}
const normRef = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const normVer = s => String(s || '').split('.').map(Number).filter(x => !Number.isNaN(x)).join('.').replace(/(\.0)+$/, '');
// the uploaded document a citation names: the same reference code, else most of its name's words (not a bare "SLA" or "policy")
function docFor(cite, docs) {
  if (cite.ref) { const r = docs.filter(d => normRef(d.ref) === normRef(cite.ref) || normRef(d.file_name).includes(normRef(cite.ref)));
    if (r.length) return r.find(d => cite.version && normVer(d.version) === normVer(cite.version)) || r[0]; }
  if (!cite.name || GENERIC.test(cite.name)) return null;
  const w = words(cite.name);
  if (w.size < 2) return null;
  let best = null, bestShare = 0;
  for (const d of docs) {
    const dw = words(`${d.title} ${d.file_name} ${d.ref || ''}`), share = [...w].filter(x => dw.has(x)).length / w.size;
    if (share > bestShare || (share === bestShare && best && cite.version && normVer(d.version) === normVer(cite.version))) { best = d; bestShare = share; }
  }
  return bestShare >= 0.75 ? best : null;
}

// ---------- the check, for one KPI ----------
const fpOf = k => JSON.stringify([String(k.target || '').replace(/\s+/g, ' ').trim(), k.target_source || '']);
const linksOf = db.prepare('SELECT doc_id, section FROM source_links WHERE kpi_id = ? ORDER BY at');
const secsOf = s => String(s || '').match(/\d+(?:\.\d+)*/g) || [];
const confirmOf = db.prepare('SELECT * FROM source_confirms WHERE kpi_id = ? AND doc_id = ? AND fp = ? ORDER BY at DESC, id DESC LIMIT 1');
// level: ok (green) · info (the JD says the target is its own) · warn (to look at) · bad (wrong or missing) · none (nothing named)
function checkKpi(k, docs = docsAll()) {
  const c = citationsOf(k.target_source), targetText = [k.target, ...db.prepare('SELECT target, unit, direction FROM measures WHERE kpi_id = ?').all(k.id).map(m => m.target != null ? `${m.target}${m.unit === '%' ? '%' : m.unit ? ` ${m.unit}` : ''}` : '')].join(' ');
  const figs = figuresOf(targetText), fp = fpOf(k);
  const links = linksOf.all(k.id), linked = links.map(x => docs.find(d => d.id === x.doc_id)).filter(Boolean);
  // the section typed on screen, read like the JD's column: "16.2.1 IT Hardware Failure" → section 16.2.1, its title checked too
  const typed = d => { const s = (links.find(x => x.doc_id === d.id) || {}).section; return s ? (citationsOf(`X, section ${s}`).cites[0] || { sections: secsOf(s), titles: {} }) : { sections: [], titles: {} }; };
  const cites = c.cites.map(x => ({ ...x, doc: docFor(x, docs) }));
  // a document attached to the KPI stands in for the ones that could not be matched (or for a JD that names none)
  const spare = linked.filter(d => !cites.some(x => x.doc && x.doc.id === d.id));
  for (const x of cites) if (!x.doc && spare.length) { x.doc = spare.shift(); x.linked = true; const t = typed(x.doc); if (t.sections.length) Object.assign(x, { sections: t.sections, titles: t.titles }); } // the section picked on screen, else the JD's
  // picked on screen: "IT SOP v1.8, section 3.1" — checked like a citation in the JD
  // the section comes from the JD's Source of target column (7 Dec 2026: only the document is picked on screen); none in the JD = the whole document
  const jdSecs = { sections: [...new Set(c.cites.flatMap(x => x.sections || []))], titles: Object.assign({}, ...c.cites.map(x => x.titles || {})) };
  for (const d of spare) { const t0 = typed(d), t = t0.sections.length ? t0 : jdSecs, raw = (links.find(x => x.doc_id === d.id) || {}).section; cites.push({ text: `${d.title}${d.version ? ` v${d.version}` : ''}${raw ? `, section ${raw}` : ''}`, name: d.title, ref: d.ref, version: d.version, sections: t.sections, titles: t.titles, doc: d, linked: true, attachedOnly: true, picked: true, raw }); }

  const out = cites.map(x => {
    const r = { text: x.text, name: x.name, ref: x.ref, version: x.version, sections: x.sections, doc: pub(x.doc), linked: !!x.linked, attachedOnly: !!x.attachedOnly, picked: !!x.picked, raw: x.raw || null };
    if (!x.doc) return { ...r, state: 'upload' };
    r.versionOk = !x.version || !x.doc.version || normVer(x.version) === normVer(x.doc.version);
    if (!x.doc.readable) {
      const a = confirmOf.get(k.id, x.doc.id, fp);
      return { ...r, state: a ? (a.answer === 'yes' ? 'person-yes' : 'person-no') : 'unread', confirm: a && { answer: a.answer, page: a.page, note: a.note, by: a.by, at: a.at } };
    }
    const lines = linesOfDoc(x.doc), all = lines.map(l => l[1]).join(' ');
    r.secs = x.sections.map(no => {
      const s = sectionOf(lines, no), want = (x.titles || {})[no];
      if (!s) return { no, found: false, title: want || null, titleAt: want ? titleIn(lines, want) : null };
      const out = { no, found: true, page: s.page, heading: cleanHead(s.heading), excerpt: s.text.slice(0, 600), has: figs.filter(f => figRe(f).test(s.text)).map(f => f.word) };
      // the title the person wrote must be this section's heading: a renumbered document moves sections ("12.2.1" is now "16.2.1")
      if (want && !sameTitle(want, s.heading)) Object.assign(out, { title: want, titleOk: false, titleAt: titleIn(lines, want) });
      return out;
    });
    r.inDoc = figs.filter(f => figRe(f).test(all)).map(f => f.word);
    // where in the document the figures are, when not in the sections named: the line, and the section it is under
    r.where = r.inDoc.map(w => { const f = figs.find(x => x.word === w), i = lines.findIndex(y => figRe(f).test(y[1])); return i >= 0 ? { word: w, page: lines[i][0], line: lines[i][1].slice(0, 200), under: headingBefore(lines, i) } : null; }).filter(Boolean);
    const inSecs = [...new Set(r.secs.flatMap(s => s.has || []))];
    r.state = !r.versionOk ? 'version' : r.secs.some(s => !s.found) ? 'nosection' : r.secs.some(s => s.titleOk === false) ? 'wrongtitle'
      : figs.length && (r.secs.length ? inSecs.length === figs.length : r.inDoc.length === figs.length) ? 'ok'
      : figs.length && (r.secs.length ? inSecs.length : r.inDoc.length) ? 'part'
      : !figs.length ? 'nofigure' : r.inDoc.length ? 'elsewhere' : 'notarget';
    r.found = r.secs.length ? inSecs : r.inDoc;
    return r;
  });

  // the KPI as a whole
  const has = s => out.some(x => x.state === s), figWords = figs.map(f => f.word);
  let level, state, text;
  if (!out.length) { level = 'none'; state = 'none'; text = c.noSourceYet ? 'The JD says "No source yet" — the Head of Department is to give one' : 'The JD names no source document for this target'; }
  else if (has('upload')) { level = 'bad'; state = 'upload'; text = `Not uploaded yet: ${out.filter(x => x.state === 'upload').map(x => x.ref ? `${x.name} (${x.ref}${x.version ? ` v${x.version}` : ''})` : x.name).join('; ')}`; }
  else if (has('version')) { const x = out.find(y => y.state === 'version'); level = 'bad'; state = 'version'; text = `The JD names version ${x.version} of ${x.name}; the uploaded one is version ${x.doc.version}`; }
  else if (has('person-no')) { const x = out.find(y => y.state === 'person-no'); level = 'bad'; state = 'person-no'; text = `${x.confirm.by} checked ${x.doc.title}: it does not state the target`; }
  else if (has('nosection')) { const x = out.find(y => y.state === 'nosection'), miss = x.secs.filter(s => !s.found), moved = miss.find(s => s.titleAt);
    level = 'bad'; state = 'nosection'; text = `Not found in ${x.doc.title}: section ${miss.map(s => s.no).join(', ')}${moved ? ` — “${moved.title}” is section ${moved.titleAt.no} in it` : ''}`; }
  else if (has('wrongtitle')) { const x = out.find(y => y.state === 'wrongtitle'), s = x.secs.find(y => y.titleOk === false);
    level = 'bad'; state = 'wrongtitle'; text = `In ${x.doc.title}, section ${s.no} is “${s.heading.replace(/^\S+\s+/, '')}”, not “${s.title}”${s.titleAt ? ` — “${s.title}” is section ${s.titleAt.no} (the document may have been renumbered)` : ` — no heading called “${s.title}” was found in it`}`; }
  else if (has('unread')) { level = 'warn'; state = 'unread'; text = `The system cannot read ${out.filter(x => x.state === 'unread').map(x => x.doc.title).join(', ')} (scanned) — someone must check it`; }
  else if (has('ok')) { // one of the documents it names states the target: that is its source
    level = 'ok'; state = 'ok';
    const x = out.find(y => y.state === 'ok');
    text = `Checked: ${x.secs.length ? `section ${x.secs.map(s => s.no).join(', ')} of ` : ''}${x.doc.title} states ${x.found.join(', ')}`;
  }
  else if (has('person-yes') && !has('part') && !has('elsewhere')) { const x = out.find(y => y.state === 'person-yes'); level = 'ok'; state = 'person-yes'; text = `Checked by ${x.confirm.by}: ${x.doc.title} states the target${x.confirm.page ? ` (page ${x.confirm.page})` : ''}`; }
  else if (has('part')) { const x = out.find(y => y.state === 'part'); level = 'warn'; state = 'part'; text = `Partly: ${x.doc.title} states ${x.found.join(', ')} but not ${figWords.filter(w => !x.found.includes(w)).join(', ')}`; }
  else if (has('elsewhere')) { const x = out.find(y => y.state === 'elsewhere'); level = 'warn'; state = 'elsewhere'; text = `${x.doc.title} states ${x.inDoc.join(', ')}, but not in the section named${x.where[0] ? ` (it is ${x.where[0].under ? `under “${x.where[0].under}”` : 'elsewhere'}${x.doc.kind === 'pdf' ? `, page ${x.where[0].page}` : ''})` : ''}`; }
  else if (c.jdOwn) { level = 'info'; state = 'jd-own'; text = `Sections found, but they do not state ${figWords.join(', ') || 'the target'} — the JD itself says the target is set by the JD`; }
  else if (has('nofigure')) { level = 'warn'; state = 'nofigure'; text = 'The target has no figure to look for — check the document by eye'; }
  else { level = 'warn'; state = 'notarget'; text = `The sections are there, but they do not state ${figWords.join(', ') || 'the target'}`; }
  // the documents are all uploaded (what lets the figures be typed in: lib/targets.js)
  const uploaded = out.length > 0 && !has('upload');
  // the document picked from the list for this KPI (and its section), to show it picked in the dropdown
  const last = links[links.length - 1], pick = last && docs.some(d => d.id === last.doc_id) ? { doc: last.doc_id, section: last.section || '' } : null;
  return { level, state, text, uploaded, cites: out, notes: c.notes, jdOwn: !!c.jdOwn, targets: figWords, fp, pick };
}
const checkById = id => { const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(+id); return k ? checkKpi(k) : null; };

// ---------- the library page: every document, which KPIs use it, and the ones JDs name that are not uploaded yet ----------
function list() {
  const docs = docsAll();
  const ks = db.prepare(`SELECT k.*, r.name AS role, r.id AS rid, d.name AS dept FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id
    WHERE k.active = 1 AND r.active = 1 AND (k.target_source IS NOT NULL OR k.id IN (SELECT kpi_id FROM source_links)) ORDER BY d.name, r.name, k.no`).all();
  const used = new Map(docs.map(d => [d.id, []])), missing = new Map();
  const kpis = ks.map(k => {
    const c = checkKpi(k, docs), row = { id: k.id, no: k.no, name: k.name, role: k.role, role_id: k.rid, dept: k.dept, target: k.target, source: k.target_source, check: c };
    for (const x of c.cites) {
      if (x.doc) used.get(x.doc.id)?.push({ id: k.id, no: k.no, name: k.name, role: k.role, dept: k.dept, level: c.level, state: x.state });
      else { const key = x.ref ? normRef(x.ref) : x.name.toLowerCase(); if (!missing.has(key)) missing.set(key, { name: x.name, ref: x.ref, versions: new Set(), kpis: [] });
        const m = missing.get(key); if (x.version) m.versions.add(x.version); m.kpis.push({ id: k.id, no: k.no, name: k.name, role: k.role, role_id: k.rid, dept: k.dept }); }
    }
    return row;
  });
  const depts = db.prepare('SELECT DISTINCT d.name FROM departments d JOIN roles r ON r.dept_id = d.id WHERE r.active = 1 ORDER BY d.name').all().map(x => x.name);
  // every role, with how many of its KPIs name a source of target in the JD (the page lists each department's roles)
  const roles = db.prepare(`SELECT r.id, r.name, d.name AS dept, COUNT(k.id) AS kpis, SUM(CASE WHEN k.target_source IS NOT NULL AND trim(k.target_source) <> '' THEN 1 ELSE 0 END) AS named,
      (SELECT COUNT(*) FROM employees e WHERE e.role_id = r.id AND e.active = 1) AS people
    FROM roles r JOIN departments d ON d.id = r.dept_id LEFT JOIN kpis k ON k.role_id = r.id AND k.active = 1 WHERE r.active = 1 GROUP BY r.id ORDER BY d.name, r.name`).all();
  return { depts, roles, docs: docs.map(d => ({ ...pub(d), kpis: used.get(d.id) })), missing: [...missing.values()].map(m => ({ ...m, versions: [...m.versions] })), kpis };
}

// ---------- uploading, changing, removing, a person's check ----------
async function add(q, buffer, by) {
  const name = path.basename(String(q.name || '').replace(/\\/g, '/')).slice(0, 200), ext = extOf(name);
  if (!TYPES[ext]) throw new Error('That kind of file can\'t be uploaded. Use a PDF, Word, Excel, CSV, text or picture file.');
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  if (buffer.length > MAX_MB * 1024 * 1024) throw new Error(`The file is over ${MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and upload that.`);
  const k = q.kpi ? db.prepare('SELECT * FROM kpis WHERE id = ? AND active = 1').get(+q.kpi) : null;
  if (q.kpi && !k) throw new Error('KPI not found.');
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  // the same file again: nothing new is stored (it is only attached to the KPI, if one was given)
  let d = db.prepare('SELECT * FROM source_docs WHERE sha256 = ? AND size = ? AND removed_at IS NULL').get(sha, buffer.length);
  let fresh = false;
  if (!d) {
    const t = await readText(name, buffer), meta = metaOf(name, t.lines);
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${crypto.randomBytes(12).toString('hex')}.${ext}`);
    try { fs.writeFileSync(file, buffer); }
    catch (e) { if (/ENOSPC|EDQUOT/i.test(e.code)) throw new Error('The server has run out of storage space, so the file was not saved. Tell the system administrator.'); throw e; }
    const id = Number(db.prepare(`INSERT INTO source_docs (title, ref, version, dept, file_name, file_path, size, sha256, kind, readable, pages, lines, uploaded_by, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(meta.title, meta.ref, meta.version, String(q.dept || '').trim().slice(0, 120) || (k ? (db.prepare('SELECT d.name FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id WHERE k.id = ?').get(k.id) || {}).name || null : null), name, file, buffer.length, sha, t.kind, t.lines.length >= 3 ? 1 : 0, t.pages, JSON.stringify(t.lines), by, now()).lastInsertRowid);
    d = db.prepare('SELECT * FROM source_docs WHERE id = ?').get(id); fresh = true;
  }
  // from a KPI: attach it there too, unless the KPI's JD already names it (then it is matched by itself)
  if (k && !checkKpi(k).cites.some(x => x.doc && x.doc.id === d.id && !x.linked))
    db.prepare('INSERT OR IGNORE INTO source_links (kpi_id, doc_id, by, at) VALUES (?, ?, ?, ?)').run(k.id, d.id, by, now());
  return { id: d.id, fresh, doc: pub(d), check: k ? checkKpi(k) : null };
}
function edit(id, body) {
  const d = db.prepare('SELECT * FROM source_docs WHERE id = ? AND removed_at IS NULL').get(+id);
  if (!d) throw new Error('That document was not found.');
  const t = v => (v == null ? null : String(v).trim().slice(0, 200) || null);
  const title = t(body.title) || d.title;
  db.prepare('UPDATE source_docs SET title = ?, ref = ?, version = ?, dept = ? WHERE id = ?').run(title, 'ref' in body ? t(body.ref) : d.ref, 'version' in body ? t(body.version) : d.version, 'dept' in body ? t(body.dept) : d.dept, d.id);
  return pub(db.prepare('SELECT * FROM source_docs WHERE id = ?').get(d.id));
}
function remove(id, by) {
  const d = db.prepare('SELECT * FROM source_docs WHERE id = ? AND removed_at IS NULL').get(+id);
  if (!d) throw new Error('That document was not found.');
  db.prepare('UPDATE source_docs SET removed_at = ?, removed_by = ? WHERE id = ?').run(now(), by, d.id);
}
// a KPI's source of target, picked from the uploaded documents, with the section it is in (e.g. 3.1)
function pick(body, by) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND active = 1').get(+body.kpi), d = db.prepare('SELECT * FROM source_docs WHERE id = ? AND removed_at IS NULL').get(+body.doc);
  if (!k) throw new Error('KPI not found.');
  if (!d) throw new Error('Pick one of the uploaded documents. If it is not in the list, upload it on Source documents first.');
  // a department's KPIs use its own documents, or company-wide ones (an IT KPI never an HR SOP)
  const kd = (db.prepare('SELECT d.name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(k.role_id) || {}).name;
  if (d.dept && kd && d.dept !== kd) throw new Error(`${d.title} belongs to ${d.dept}. Pick one of ${kd}'s documents or a company-wide one.`);
  const section = String(body.section || '').trim().replace(/^(section|sec\.?|clause|§)\s*/i, '').slice(0, 160) || null;
  if (section && !secsOf(section).length) throw new Error('Write the section as its number, e.g. 3.1 (several: 3.1, 4.2).');
  // one picked source per KPI: picking again replaces the earlier pick
  db.prepare('DELETE FROM source_links WHERE kpi_id = ? AND doc_id != ?').run(k.id, d.id);
  db.prepare('INSERT INTO source_links (kpi_id, doc_id, by, at, section) VALUES (?, ?, ?, ?, ?) ON CONFLICT (kpi_id, doc_id) DO UPDATE SET section = excluded.section, by = excluded.by, at = excluded.at').run(k.id, d.id, by, now(), section);
  return checkKpi(k);
}
// the uploaded documents, for the pick-a-document list
const names = () => docsAll().map(d => ({ id: d.id, title: d.title, ref: d.ref, version: d.version, dept: d.dept || null, readable: !!d.readable }));
function unlink(kpiId, docId) { db.prepare('DELETE FROM source_links WHERE kpi_id = ? AND doc_id = ?').run(+kpiId, +docId); }
function confirm(body, by) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND active = 1').get(+body.kpi), d = db.prepare('SELECT * FROM source_docs WHERE id = ? AND removed_at IS NULL').get(+body.doc);
  if (!k || !d) throw new Error('KPI or document not found.');
  if (!['yes', 'no'].includes(body.answer)) throw new Error('Say yes or no.');
  db.prepare('INSERT INTO source_confirms (kpi_id, doc_id, fp, answer, page, note, by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(k.id, d.id, fpOf(k), body.answer, String(body.page || '').trim().slice(0, 40) || null, String(body.note || '').trim().slice(0, 300) || null, by, now());
  return checkKpi(k);
}
function file(id) {
  const d = db.prepare('SELECT * FROM source_docs WHERE id = ? AND removed_at IS NULL').get(+id);
  if (!d || !fs.existsSync(d.file_path)) throw new Error('That document was not found.');
  const ext = extOf(d.file_name);
  return { path: d.file_path, name: d.file_name, type: TYPES[ext] || 'application/octet-stream', inline: ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'txt'].includes(ext) };
}
// the roles a document is used in (a line manager may open it when it is used in a role they have people in)
const rolesOfDoc = id => { const l = list(); return [...new Set(l.kpis.filter(k => k.check.cites.some(x => x.doc && x.doc.id === +id)).map(k => k.role_id))]; };

module.exports = { add, edit, remove, unlink, pick, names, confirm, file, list, checkKpi, checkById, citationsOf, figuresOf, sectionOf, rolesOfDoc, readText, metaOf };
