// Sources of target: the document a KPI's target comes from — the SLA, the policy, the approved budget, the month's sales
// target sheet… The line manager (or HR) attaches it BEFORE that KPI's figures are typed in: from November 2026 (setting
// target_docs_from) a KPI's figure boxes stay locked until it has one.
//
// One document is kept for every month after it, until the JD or the target changes: each upload remembers the JD
// (its reference, version, effective date) and the target (the JD's target cell and source column, and each calculation's
// goal) it was attached for. When any of those change, the old document no longer counts and a new one is asked for.
// A KPI whose target is "the period's target" (set by management each period) changes every month, so it needs one each month.
// Removing a document only hides it (removed_at): the file and who removed it are kept. Files are kept in data/targets/.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db, getSetting } = require('./db');
const { TYPES, MAX_MB } = require('./evidence');

const DIR = path.join(__dirname, '..', 'data', 'targets');
db.exec(`CREATE TABLE IF NOT EXISTS target_docs (
  id INTEGER PRIMARY KEY,
  kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  period_id INTEGER REFERENCES periods(id) ON DELETE CASCADE, -- set only for a target that changes every month
  file_name TEXT NOT NULL, file_path TEXT NOT NULL, size INTEGER, sha256 TEXT,
  fp TEXT NOT NULL,              -- the JD and target it was attached for (see fingerprint)
  target_text TEXT,              -- the target in words when it was attached, to say what changed
  uploaded_by TEXT, uploaded_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT)`);

const from = () => getSetting('target_docs_from', '2026-11-01');
// does this month need a source of target before figures are typed in?
const needed = p => !!p && String(p.start_date) >= from();

const extOf = name => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
const SIGN = { '>=': '≥', '<=': '≤' };
const kpiRow = id => db.prepare(`SELECT k.*, r.doc_ref, r.version, r.effective, r.file AS jd_file FROM kpis k JOIN roles r ON r.id = k.role_id WHERE k.id = ?`).get(+id);
const goalsOf = kpiId => db.prepare('SELECT direction, target, unit, scoring FROM measures WHERE kpi_id = ? ORDER BY no').all(kpiId);
// the target in words: the JD's target cell, then each calculation's goal
const targetText = (k, goals) => [k.target, ...goals.map(g => g.scoring === 'met' ? `${SIGN[g.direction] || ''}${g.target} (met / not met)` : `${SIGN[g.direction] || ''}${g.target}${g.unit === '%' ? '%' : g.unit ? ` ${g.unit}` : ''}`)]
  .filter(Boolean).join(' · ');
// the JD and the target, as one string: a new JD version, a new target, or a new goal makes a different one
const fingerprint = (k, goals) => JSON.stringify([k.doc_ref || '', k.version || '', k.effective || '', String(k.target || '').replace(/\s+/g, ' ').trim(), k.target_source || '',
  goals.map(g => [g.direction, g.target, g.unit || '', g.scoring])]);
// a target "set each period" (the month's sales target…): the JD's own Source of target column, or the JD's wording
function monthly(k) {
  if (k.target_source) return /\b(period|month|monthly|campaign|quarter)/i.test(k.target_source);
  const basis = require('./cycle').basisOf(k);
  return basis.some(b => /period's target/.test(b.label));
}

const docsOf = db.prepare('SELECT * FROM target_docs WHERE kpi_id = ? AND removed_at IS NULL ORDER BY uploaded_at DESC, id DESC');
const out = d => d && { id: d.id, file_name: d.file_name, size: d.size, by: d.uploaded_by, at: d.uploaded_at, target: d.target_text, period_id: d.period_id };
// one KPI for one month: is there a source of target that still counts?
//   ok      — yes (doc); monthly — a new one is needed every month
//   stale   — the newest one was attached for an earlier JD or target (it shows what it was for)
// A target that is not set each month comes from a standing document (an SOP, SLA, policy): that is kept ONCE in the source
// documents (lib/srcdocs.js), where every KPI naming it finds it, and its "Source of target" is checked against it (src).
function statusOf(kpiId, period) {
  const k = kpiRow(kpiId);
  if (!k) return null;
  const goals = goalsOf(k.id), fp = fingerprint(k, goals), each = monthly(k);
  const docs = docsOf.all(k.id);
  const good = docs.find(d => d.fp === fp && (!each || (period && d.period_id === period.id)));
  const stale = !good && docs.find(d => d.fp !== fp);
  const lastMonth = !good && each && docs.find(d => d.fp === fp); // attached for another month
  const src = require('./srcdocs').checkKpi(k);
  const fromSources = !each && src.uploaded; // every document its JD names (or one attached to it) is in the source documents
  return { needed: needed(period), monthly: each, ok: !!good || fromSources, fromSources, doc: out(good), stale: out(stale), other: out(lastMonth), target: targetText(k, goals), jdSource: k.target_source || null, src };
}
// every KPI of a role, by KPI id
const forRole = (roleId, period) => Object.fromEntries(db.prepare('SELECT id FROM kpis WHERE role_id = ? AND active = 1').all(+roleId).map(k => [k.id, statusOf(k.id, period)]));

// figures are not saved for a KPI without its source of target (months from November 2026); clearing a figure is always allowed
function check(periodId, measureId) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!needed(p)) return;
  const k = db.prepare('SELECT k.id, k.no, k.name FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE m.id = ?').get(+measureId);
  if (!k) return;
  const s = statusOf(k.id, p);
  if (!s.ok) throw new Error(`Upload the source of target for KPI ${k.no} (${k.name}) first — ${s.stale ? 'the JD or the target changed since the last one was attached' : s.monthly && s.other ? `its target is set each period, so ${p.label} needs its own` : 'the document its target comes from, e.g. the SLA, the policy or the target sheet'}. Then the figures can be typed in.`);
}

async function add(q, buffer, by) {
  const k = kpiRow(q.kpi);
  if (!k || !k.active || k.role_id !== +q.role) throw new Error('KPI not found in this role.');
  const each = monthly(k);
  // a standing document (not a month's target sheet) goes into the source documents, once, attached to this KPI
  if (!each) { const r = await require('./srcdocs').add({ name: q.name, kpi: k.id }, buffer, by); return { id: r.id, file_name: r.doc.file_name, source: true, check: r.check }; }
  const period = q.period ? db.prepare('SELECT * FROM periods WHERE id = ?').get(+q.period) : null;
  if (each && !period) throw new Error('Pick the month this target is for.');
  if (each && period.closed) throw new Error('This month is closed.');
  const name = path.basename(String(q.name || '').replace(/\\/g, '/')).slice(0, 200), ext = extOf(name);
  if (!TYPES[ext]) throw new Error('That kind of file can\'t be attached. Use a PDF, Excel, Word, PowerPoint, CSV, text, email or picture (JPG, PNG), or put several in a .zip.');
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  if (buffer.length > MAX_MB * 1024 * 1024) throw new Error(`The file is over ${MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const same = db.prepare('SELECT file_path FROM target_docs WHERE sha256 = ? AND size = ?').all(sha, buffer.length).find(x => fs.existsSync(x.file_path));
  let file = same && same.file_path, written = false;
  try {
    if (!file) {
      fs.mkdirSync(DIR, { recursive: true });
      file = path.join(DIR, `${crypto.randomBytes(12).toString('hex')}.${ext}`);
      written = true;
      fs.writeFileSync(file, buffer);
    }
    const goals = goalsOf(k.id);
    const id = Number(db.prepare(`INSERT INTO target_docs (kpi_id, role_id, period_id, file_name, file_path, size, sha256, fp, target_text, uploaded_by, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(k.id, k.role_id, each ? period.id : null, name, file, buffer.length, sha, fingerprint(k, goals), targetText(k, goals), by, new Date().toISOString()).lastInsertRowid);
    return { id, file_name: name };
  } catch (e) {
    if (written) try { fs.unlinkSync(file); } catch { /* nothing was written */ }
    if (/ENOSPC|EDQUOT|disk is full|disk quota/i.test(`${e.code} ${e.message}`)) throw new Error('The server has run out of storage space, so the file was not saved. Tell the system administrator.');
    throw e;
  }
}

function file(id) {
  const d = db.prepare('SELECT * FROM target_docs WHERE id = ? AND removed_at IS NULL').get(+id);
  if (!d || !fs.existsSync(d.file_path)) throw new Error('That source of target was not found.');
  const ext = extOf(d.file_name);
  return { path: d.file_path, name: d.file_name, type: TYPES[ext] || 'application/octet-stream', inline: ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext) };
}

function remove(id, by) {
  const d = db.prepare('SELECT * FROM target_docs WHERE id = ? AND removed_at IS NULL').get(+id);
  if (!d) throw new Error('That source of target was not found.');
  // a document used by a closed month stays: that month's figures were typed in against it
  if (d.period_id && db.prepare('SELECT closed FROM periods WHERE id = ?').get(d.period_id)?.closed) throw new Error('This month is closed.');
  db.prepare('UPDATE target_docs SET removed_at = ?, removed_by = ? WHERE id = ?').run(new Date().toISOString(), by, d.id);
}
const roleOfDoc = id => (db.prepare('SELECT role_id FROM target_docs WHERE id = ?').get(+id) || {}).role_id;

module.exports = { needed, from, statusOf, forRole, check, add, file, remove, roleOfDoc };
