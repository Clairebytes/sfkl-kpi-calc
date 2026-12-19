// "I have read and understood my JD": everyone signed in with a staff record agrees to their role's JD before they use the
// system. Each agreement is kept against the exact JD file (its SHA-256), so when HR uploads a new or changed JD for a role,
// everyone in that role is asked to read and agree again at their next sign-in (or within two minutes if already signed in).
// Only HR and the administrator upload JDs (lib/auth.js); this file only reads them.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db, getSetting } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS jd_acks (
  id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL, role_id INTEGER NOT NULL,
  file TEXT, hash TEXT NOT NULL, version TEXT, user_id INTEGER, by_name TEXT, at TEXT NOT NULL)`);
db.exec('CREATE INDEX IF NOT EXISTS jd_acks_emp ON jd_acks (employee_id, role_id)');
// "I don't agree" (5 Dec 2026): the answer, their reason, and HR's reply (after which they are asked to read the JD again)
{ const have = db.prepare('PRAGMA table_info(jd_acks)').all().map(c => c.name);
  for (const [c, t] of [['answer', "TEXT NOT NULL DEFAULT 'agree'"], ['reason', 'TEXT'], ['hr_reply', 'TEXT'], ['hr_by', 'TEXT'], ['hr_at', 'TEXT']])
    if (!have.includes(c)) db.exec(`ALTER TABLE jd_acks ADD COLUMN ${c} ${t}`); }

// the hash of a JD file, worked out again only when the file itself changes (size or time)
const HASHES = new Map();
function hashOf(full) {
  const st = fs.statSync(full), was = HASHES.get(full);
  if (was && was.mtime === st.mtimeMs && was.size === st.size) return was.hash;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  HASHES.set(full, { mtime: st.mtimeMs, size: st.size, hash });
  return hash;
}
// a role's JD as it is now in the JD folder (null: typed-in role with no JD, or the file is missing)
function jdOf(roleId) {
  const r = db.prepare('SELECT r.*, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(+roleId);
  if (!r || r.file.startsWith('manual:')) return null;
  const full = path.join(getSetting('folder') || '', r.file);
  if (!fs.existsSync(full)) return null;
  return { roleId: r.id, role: r.name, dept: r.dept, file: r.file, name: path.basename(r.file), full, version: r.version, docRef: r.doc_ref, effective: r.effective,
    hash: hashOf(full), changedAt: fs.statSync(full).mtime.toISOString() };
}
const lastFor = (empId, roleId) => db.prepare('SELECT * FROM jd_acks WHERE employee_id = ? AND role_id = ? ORDER BY id DESC LIMIT 1').get(+empId, +roleId);
const lastAny = empId => db.prepare('SELECT * FROM jd_acks WHERE employee_id = ? ORDER BY id DESC LIMIT 1').get(+empId);
const shownJd = jd => jd && { roleId: jd.roleId, role: jd.role, dept: jd.dept, name: jd.name, version: jd.version, docRef: jd.docRef, effective: jd.effective, hash: jd.hash };

// one person: does their role have a JD, and have they agreed to this exact version of it?
// why: 'first' (never agreed to a JD), 'changed' (agreed to an earlier version of this role's JD), 'newrole' (agreed to another role's JD)
function personStatus(empId) {
  const e = empId && db.prepare('SELECT id, name, role_id FROM employees WHERE id = ? AND active = 1').get(+empId);
  if (!e || !e.role_id) return { needed: false, reason: 'no role' };
  const jd = jdOf(e.role_id);
  if (!jd) return { needed: false, reason: 'no JD' };
  const mine = lastFor(e.id, e.role_id), any = lastAny(e.id), same = !!mine && mine.hash === jd.hash;
  // they disagreed with this version: not asked again until HR replies (then they read it again) or uploads a new version
  if (same && mine.answer === 'disagree') return mine.hr_at
    ? { needed: true, why: 'reply', jd: shownJd(jd), reply: { text: mine.hr_reply, by: mine.hr_by, at: mine.hr_at }, disagreed: { at: mine.at, reason: mine.reason } }
    : { needed: false, jd: shownJd(jd), disagreed: { at: mine.at, reason: mine.reason } };
  return { needed: !same, why: same ? null : mine ? 'changed' : any ? 'newrole' : 'first', jd: shownJd(jd),
    agreedAt: same ? mine.at : null, before: !same && mine ? { at: mine.at, version: mine.version, answer: mine.answer } : null };
}
// the signed-in person's own JD (a preview shows the previewed person's; they cannot agree in a preview)
function status(u) { return u.person ? personStatus(u.person.id) : { needed: false, reason: 'no staff record' }; }

// the JD's text, to read on screen: paragraphs, and tables (rows of cells) as they are in the Word file
function content(u) {
  const s = status(u);
  if (!s.jd) throw new Error('There is no JD for your role yet.');
  const { docxLines } = require('./docx');
  const blocks = [];
  for (const line of docxLines(fs.readFileSync(jdOf(s.jd.roleId).full))) {
    if (line.startsWith('ROW| ')) {
      const cells = line.slice(5).split(' || ');
      const last = blocks[blocks.length - 1];
      if (last && last.rows) last.rows.push(cells); else blocks.push({ rows: [cells] });
    } else blocks.push({ p: line });
  }
  return { ...s, blocks };
}
// the file of the signed-in person's own JD, to download
function fileOf(u) {
  const s = status(u);
  if (!s.jd) throw new Error('There is no JD for your role yet.');
  return jdOf(s.jd.roleId).full;
}
// "I have read and understood" — or "I don't agree", with their reason: kept against the version they read (hash).
// A JD replaced while they were reading is refused. A disagreement goes to HR (Dashboard Follow up, and email when it is set up).
function agree(u, hash, answer = 'agree', reason = '') {
  if (u.preview) throw new Error('This is a preview: nothing can be agreed while you preview.');
  if (!u.person) throw new Error('Your account is not linked to a staff record, so there is no JD to agree to.');
  const s = personStatus(u.person.id);
  if (!s.jd) throw new Error('There is no JD for your role yet.');
  if (String(hash || '') !== s.jd.hash) throw new Error('HR has just uploaded a newer version of your JD. Please read the new version, then answer.');
  if (!s.needed) return { ok: true, already: true };
  const no = answer === 'disagree', why = String(reason || '').trim().slice(0, 2000);
  if (no && why.length < 10) throw new Error('Say what you disagree with in your JD, and why, so HR can look at it.');
  const at = new Date().toISOString();
  db.prepare('INSERT INTO jd_acks (employee_id, role_id, file, hash, version, user_id, by_name, at, answer, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u.person.id, s.jd.roleId, s.jd.name, s.jd.hash, s.jd.version || null, u.id, u.name, at, no ? 'disagree' : 'agree', no ? why : null);
  if (no) { tellHr(u.person.name || u.name, s.jd, why);
    // and their line manager and HOD, for information (lib/notify.js)
    try { require('./notify').jdDisagreed(u.person.id, s.jd, why); } catch (e) { console.error(e); } }
  return { ok: true, answer: no ? 'disagree' : 'agree' };
}
// HR hears about a disagreement: on the Dashboard (Follow up, outstanding() below) and, when email is set up, by email;
// the Auditors named below get a copy for information (18 Dec 2026, the user: "let Justine and Bina only receive as auditors")
// accounts copied, by user id: setting audit_copy_users (comma-separated), default Bina (189) and Justine (190) on the live system
const auditCopy = () => JSON.stringify(String(getSetting('audit_copy_users', '189,190')).split(',').map(Number).filter(Boolean));
function tellHr(name, jd, reason) {
  const mail = require('./mail');
  if (!mail.on()) return;
  const to = [...new Set(db.prepare(`SELECT COALESCE(NULLIF(u.email, ''), e.email) AS email FROM users u LEFT JOIN employees e ON e.id = u.employee_id
    WHERE u.active = 1 AND (u.role IN ('hr', 'admin') OR u.id IN (SELECT value FROM json_each(?))) AND (u.protected IS NULL OR u.protected <> 2)`).all(auditCopy()).map(x => x.email).filter(Boolean))];
  if (!to.length) return;
  mail.sendJdDisagree(to, name, jd, reason).catch(e => console.error('JD disagreement email not sent:', e.message));
}
// HR's reply to a disagreement: the person sees it and is asked to read the JD again (agree, or disagree again)
function reply(u, id, text) {
  const a = db.prepare('SELECT * FROM jd_acks WHERE id = ?').get(+id);
  if (!a || a.answer !== 'disagree') throw new Error('That disagreement was not found. Reload the page.');
  if (a.hr_at) throw new Error('HR has already replied to this one.');
  const t = String(text || '').trim().slice(0, 2000);
  if (t.length < 5) throw new Error('Write your reply to them first.');
  db.prepare('UPDATE jd_acks SET hr_reply = ?, hr_by = ?, hr_at = ? WHERE id = ?').run(t, u.name, new Date().toISOString(), a.id);
  return { ok: true };
}
// everyone in a role (or a list of people), with whether they have agreed to the role's current JD
// state: agreed / disagreed (waiting for HR) / replied (HR answered; they read it again at sign-in) / old (JD changed since) / not (never answered) / nojd// reasons = their reason and HR's reply: for HR and management only (a line manager sees that someone disagreed, not why)
function people(where, args, reasons = true) {
  const rows = db.prepare(`SELECT e.id, e.name, e.staff_no, e.role_id FROM employees e WHERE e.active = 1 AND ${where} ORDER BY e.name`).all(...args);
  const jds = new Map();
  return rows.map(e => {
    if (!jds.has(e.role_id)) jds.set(e.role_id, e.role_id ? jdOf(e.role_id) : null);
    const jd = jds.get(e.role_id), mine = jd && lastFor(e.id, e.role_id), same = !!mine && mine.hash === jd.hash;
    const account = !!db.prepare('SELECT 1 FROM users WHERE employee_id = ? AND active = 1').get(e.id);
    const state = !jd ? 'nojd' : same ? (mine.answer === 'disagree' ? (mine.hr_at ? 'replied' : 'disagreed') : 'agreed') : mine ? 'old' : 'not';
    return { id: e.id, name: e.name, staff_no: e.staff_no, roleId: e.role_id, account, state, at: mine ? mine.at : null, version: mine ? mine.version : null,
      ...(reasons && same && mine.answer === 'disagree' ? { ackId: mine.id, reason: mine.reason, reply: mine.hr_reply, replyBy: mine.hr_by, replyAt: mine.hr_at } : {}) };
  });
}
function forRole(roleId, reasons = true) {
  const jd = jdOf(roleId), list = people('e.role_id = ?', [+roleId], reasons);
  return { jd: shownJd(jd), people: list, agreed: list.filter(x => x.state === 'agreed').length, disagreed: list.filter(x => x.state === 'disagreed').length, of: list.length };
}
const forPeople = ids => ids.length ? people('e.id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)], false) : [];
// for HR's Dashboard: people (with an account) who still have to answer, by role; and every disagreement waiting for HR's reply
function outstanding() {
  const all = people('e.id IN (SELECT employee_id FROM users WHERE active = 1 AND employee_id IS NOT NULL)', []);
  const list = all.filter(x => x.state === 'not' || x.state === 'old' || x.state === 'replied');
  const roleName = id => (db.prepare('SELECT name FROM roles WHERE id = ?').get(id) || {}).name;
  const roles = new Map();
  for (const x of list) { const r = roles.get(x.roleId) || { roleId: x.roleId, name: roleName(x.roleId), not: 0, old: 0, replied: 0 }; r[x.state]++; roles.set(x.roleId, r); }
  // disagreements: anyone in the role, account or not (they answered, so they have one)
  const disagreed = people("e.id IN (SELECT employee_id FROM jd_acks WHERE answer = 'disagree' AND hr_at IS NULL)", []).filter(x => x.state === 'disagreed')
    .map(x => ({ ...x, role: roleName(x.roleId) }));
  // people on the staff list with no KPI role, so no JD at all (e.g. their new JD is not uploaded yet): by department
  return { n: list.length, roles: [...roles.values()].sort((a, b) => (b.not + b.old) - (a.not + a.old)), disagreed, noJd: require('./people').noRoleByDept(),
    // sent to HR by their HOD or line manager (lib/jdpick.js): not in their department, or none of its JDs fits
    sentToHr: db.prepare("SELECT id, name, staff_no, designation, department, jd_to_hr AS by, jd_to_hr_why AS why FROM employees WHERE active = 1 AND role_id IS NULL AND jd_to_hr IS NOT NULL ORDER BY department, name").all(),
    revisions: require('./revisions').hrTodo(), // KPI revisions still open: HR's part in each (lib/revisions.js)
    escalations: require('./review').escalations() }; // signed with "I disagree" with the rating, waiting for HR's reply (lib/review.js)
}

// Disagreements overview (Auditors, HR, administrator): every "I don't agree" with a JD, and every "I disagree" with a rating, in all
// months — open ones and ones HR has already answered — with the reason, HR's reply and where each one stands now.
function disagreements() {
  const jd = db.prepare(`SELECT a.*, e.name, e.staff_no, r.name AS role, d.name AS dept FROM jd_acks a JOIN employees e ON e.id = a.employee_id
      LEFT JOIN roles r ON r.id = a.role_id LEFT JOIN departments d ON d.id = r.dept_id WHERE a.answer = 'disagree' ORDER BY a.at DESC`).all()
    .map(a => {
      const later = db.prepare('SELECT answer, at FROM jd_acks WHERE employee_id = ? AND role_id = ? AND id > ? ORDER BY id DESC LIMIT 1').get(a.employee_id, a.role_id, a.id);
      // waiting: HR has not replied · replied: HR replied, they read the JD again at sign-in · agreed: they agreed afterwards · again: they disagreed again (a newer line)
      const state = later ? (later.answer === 'agree' ? 'agreed' : 'again') : a.hr_at ? 'replied' : 'waiting';
      return { id: a.id, employee: a.employee_id, name: a.name, staff_no: a.staff_no, role: a.role, dept: a.dept, version: a.version, at: a.at, reason: a.reason,
        reply: a.hr_reply, replyBy: a.hr_by, replyAt: a.hr_at, state, laterAt: later ? later.at : null };
    });
  const month = require('./month');
  const rating = db.prepare(`SELECT c.*, p.label AS month, p.closed, e.name, e.staff_no, e.role_id FROM review_comments c JOIN periods p ON p.id = c.period_id
      JOIN employees e ON e.id = c.employee_id
    WHERE (c.emp_view = 'disagree' AND c.emp_signed_at IS NOT NULL) OR c.hr_reply_at IS NOT NULL ORDER BY p.start_date DESC, COALESCE(c.emp_signed_at, c.hr_reply_at) DESC`).all()
    .map(c => {
      let roleId = c.role_id; try { roleId = month.roleOf(c.period_id, c.employee_id) || c.role_id; } catch { /* their current role */ }
      const r = db.prepare('SELECT r.name AS role, d.name AS dept FROM roles r LEFT JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(roleId) || {};
      const open = c.emp_view === 'disagree' && c.emp_signed_at && !(c.hr_reply_at && c.hr_reply_at > c.emp_signed_at);
      // waiting: HR has not replied yet · stands: HR replied, the rating stands · back: sent back to the line manager to change (and signed again since)
      const state = open ? 'waiting' : c.hr_outcome === 'back' ? (c.emp_signed_at ? 'back-signed' : 'back') : 'stands';
      return { period: c.period_id, month: c.month, closed: !!c.closed, employee: c.employee_id, roleId, name: c.name, staff_no: c.staff_no, role: r.role, dept: r.dept,
        at: c.emp_signed_at, reason: c.emp_view_text, view: c.emp_view, reply: c.hr_reply, replyBy: c.hr_reply_by, replyAt: c.hr_reply_at, outcome: c.hr_outcome, state };
    });
  return { jd, rating };
}

module.exports = { status, personStatus, content, fileOf, agree, reply, forRole, forPeople, outstanding, disagreements };
