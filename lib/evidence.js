// Evidence for the month's figures: the report, sheet, document or photo each figure was taken from (any kind of file).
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
// Evidence may be any kind of file (user, 10 Dec 2026): a type not in TYPES is kept as it is and always DOWNLOADED, never opened
// in the browser (application/octet-stream + attachment + nosniff), so even a web page or script file can do nothing here.
// A photo or screenshot must say what it shows: a picture alone does not tell HR which figure it backs up.
const PICTURES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'avif', 'jfif']);
const isPicture = name => PICTURES.has(extOf(name));
const DESC_MAX = 500;
// the uploader's description, sent URL-encoded in a header (X-Evidence-Desc) so it never sits in a web address or a server log
const descOf = v => { let t = String(v || ''); try { t = decodeURIComponent(t); } catch { /* sent plain */ } return t.replace(/\s+/g, ' ').trim(); };

function list(periodId, roleId) {
  return db.prepare(`SELECT e.id, e.kpi_id, e.employee_id, x.name AS person, e.file_name, e.description, e.size, e.uploaded_by, e.uploaded_at
    FROM evidence e LEFT JOIN employees x ON x.id = e.employee_id
    WHERE e.period_id = ? AND e.role_id = ? AND e.removed_at IS NULL ORDER BY e.uploaded_at`).all(periodId, roleId);
}

function add(q, buffer, by, desc) {
  const period = db.prepare('SELECT * FROM periods WHERE id = ?').get(+q.period);
  if (!period) throw new Error('Month not found.');
  if (period.closed) throw new Error('This month is closed.');
  const kpi = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+q.kpi, +q.role);
  if (!kpi) throw new Error('KPI not found in this role.');
  const emp = q.employee ? db.prepare('SELECT * FROM employees WHERE id = ? AND role_id = ? AND active = 1').get(+q.employee, +q.role) : null;
  if (q.employee && !emp) throw new Error('That person is not in this role.');
  const name = path.basename(String(q.name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f]/g, '').trim().slice(0, 200) || 'evidence';
  // the stored copy's own extension: the file's, if it is a plain short one, else .bin (it is only ever downloaded)
  const ext = extOf(name), keep = ext && ext.length <= 10 ? ext : 'bin';
  const description = descOf(desc);
  if (description.length > DESC_MAX) throw new Error(`Keep the description under ${DESC_MAX} characters.`);
  if (isPicture(name) && !description) throw new Error('A photo or screenshot needs a description: say what it shows (e.g. "NMS screen showing uptime for October").');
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
      file = path.join(dir, `${crypto.randomBytes(12).toString('hex')}.${keep}`);
      written = true;
      fs.writeFileSync(file, buffer);
    }
    const id = Number(db.prepare(`INSERT INTO evidence (period_id, role_id, kpi_id, employee_id, file_name, file_path, size, sha256, uploaded_by, uploaded_at, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(period.id, kpi.role_id, kpi.id, emp ? emp.id : null, name, file, buffer.length, sha, by, new Date().toISOString(), description || null).lastInsertRowid);
    return { id, file_name: name, description };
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

module.exports = { list, add, file, remove, MAX_MB, TYPES, isPicture, DESC_MAX };
