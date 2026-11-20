// Evidence for the month's figures: the report, sheet, document or photo each figure was taken from.
// A file is attached to one KPI for one month — for everyone in the role, or for one person — so HR can check
// the figures were not guessed. Files are saved in data/evidence/ under a random name; removing one only hides it.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db } = require('./db');

const DIR = path.join(__dirname, '..', 'data', 'evidence');
const MAX_MB = 20; // team reports in Excel run to ~16 MB; photos are made smaller in the browser before they are sent (app.js shrinkPicture)
// what can be attached, and how it is sent back: pictures and PDFs open in the browser, everything else downloads
const TYPES = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12', xls: 'application/vnd.ms-excel', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', txt: 'text/plain',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint', msg: 'application/vnd.ms-outlook', eml: 'message/rfc822',
  zip: 'application/zip' // several files in one; always downloaded, never opened in the browser
};
const OPENS = new Set(['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp']);
const extOf = name => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();

function list(periodId, roleId) {
  return db.prepare(`SELECT e.id, e.kpi_id, e.employee_id, x.name AS person, e.file_name, e.size, e.uploaded_by, e.uploaded_at
    FROM evidence e LEFT JOIN employees x ON x.id = e.employee_id
    WHERE e.period_id = ? AND e.role_id = ? AND e.removed_at IS NULL ORDER BY e.uploaded_at`).all(periodId, roleId);
}

function add(q, buffer, by) {
  const period = db.prepare('SELECT * FROM periods WHERE id = ?').get(+q.period);
  if (!period) throw new Error('Month not found.');
  if (period.closed) throw new Error('This month is closed.');
  const kpi = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+q.kpi, +q.role);
  if (!kpi) throw new Error('KPI not found in this role.');
  const emp = q.employee ? db.prepare('SELECT * FROM employees WHERE id = ? AND role_id = ? AND active = 1').get(+q.employee, +q.role) : null;
  if (q.employee && !emp) throw new Error('That person is not in this role.');
  const name = path.basename(String(q.name || '').replace(/\\/g, '/')).slice(0, 200), ext = extOf(name);
  if (!TYPES[ext]) throw new Error('That kind of file can\'t be attached. Use a PDF, Excel, Word, PowerPoint, CSV, text, email or picture (JPG, PNG), or put several in a .zip.');
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  if (buffer.length > MAX_MB * 1024 * 1024) throw new Error(`The file is over ${MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
  // the same file attached again (e.g. one team report for each person) is stored once and shared
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const same = db.prepare('SELECT file_path FROM evidence WHERE sha256 = ? AND size = ?').all(sha, buffer.length).find(x => fs.existsSync(x.file_path));
  let file = same && same.file_path, written = false;
  try {
    if (!file) {
      const dir = path.join(DIR, String(period.id));
      fs.mkdirSync(dir, { recursive: true });
      file = path.join(dir, `${crypto.randomBytes(12).toString('hex')}.${ext}`);
      written = true;
      fs.writeFileSync(file, buffer);
    }
    const id = Number(db.prepare(`INSERT INTO evidence (period_id, role_id, kpi_id, employee_id, file_name, file_path, size, sha256, uploaded_by, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(period.id, kpi.role_id, kpi.id, emp ? emp.id : null, name, file, buffer.length, sha, by, new Date().toISOString()).lastInsertRowid);
    return { id, file_name: name };
  } catch (e) {
    if (written) try { fs.unlinkSync(file); } catch { /* nothing was written */ } // never leave half a file behind
    if (/ENOSPC|EDQUOT|disk is full|disk quota/i.test(`${e.code} ${e.message}`)) throw new Error('The server has run out of storage space, so the file was not saved. Tell the system administrator.');
    throw e;
  }
}

// for downloading or viewing: the file, its name, its type, and whether the browser may open it
function file(id) {
  const e = db.prepare('SELECT * FROM evidence WHERE id = ? AND removed_at IS NULL').get(id);
  if (!e || !fs.existsSync(e.file_path)) throw new Error('That evidence file was not found.');
  const ext = extOf(e.file_name);
  return { path: e.file_path, name: e.file_name, type: TYPES[ext] || 'application/octet-stream', inline: OPENS.has(ext) };
}

function remove(id, by) {
  const e = db.prepare('SELECT e.*, p.closed FROM evidence e JOIN periods p ON p.id = e.period_id WHERE e.id = ? AND e.removed_at IS NULL').get(id);
  if (!e) throw new Error('That evidence file was not found.');
  if (e.closed) throw new Error('This month is closed.');
  db.prepare('UPDATE evidence SET removed_at = ?, removed_by = ? WHERE id = ?').run(new Date().toISOString(), by, id);
}

module.exports = { list, add, file, remove, MAX_MB, TYPES };
