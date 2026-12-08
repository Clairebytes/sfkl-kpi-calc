// KPI revision governance (Dec 2026, SFKL policy):
//   Monthly setup: each new month opens with a choice: continue the previous month's KPIs, or request a revision (lib: setup).
//   Revision governance: any KPI revision needs prior written approval from the Process Owner, HOD, Auditor and CEO
//   (as applicable), with an approved copy emailed to IT for system implementation.
// How it works here:
//   1. HR requests a revision for a role (the reason and the month it is for), then uploads the revised JD and sends it for approval.
//   2. The approvers approve in turn, each with their name and the time recorded: Process Owner → HOD → Auditor → CEO.
//      Any of them can send it back with a reason; HR uploads a corrected JD and sends it again (a new round; the old one is kept).
//   3. Once all have approved, the approved JD and the approval record are emailed to IT (setting it_email). With no email
//      set up on the server, HR downloads both, sends them, and marks it as sent.
//   4. Then it is put into the system (HR / IT): the role's JD is replaced by exactly the approved file.
//   While the approval rule is on (setting jd_approval, switched by the administrator), a role's JD and KPIs can't be changed
//   any other way: replacing the JD, editing typed-in KPIs, and taking roles off are refused (guard).
// A JD for a role that has no KPIs yet (a new role, or a role taken off for new JDs) is not a revision and goes in as before.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db, tx, getSetting, setSetting, FILE } = require('./db');
const mail = require('./mail');

db.exec(`CREATE TABLE IF NOT EXISTS jd_revisions (
  id INTEGER PRIMARY KEY, role_id INTEGER, dept TEXT NOT NULL, role_name TEXT NOT NULL,
  period_id INTEGER,                -- the month the revision is for (it applies from that month)
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | pending | returned | approved | applied | withdrawn
  round INTEGER NOT NULL DEFAULT 0,  -- how many times it has been sent for approval
  file_name TEXT, file_path TEXT, sha256 TEXT, changes TEXT, uploaded_at TEXT, uploaded_by TEXT,
  requested_by TEXT, requested_user INTEGER, requested_at TEXT NOT NULL,
  submitted_at TEXT, approved_at TEXT,
  it_to TEXT, it_sent_at TEXT, it_how TEXT, it_by TEXT, it_error TEXT,
  applied_at TEXT, applied_by TEXT, withdrawn_at TEXT, withdrawn_by TEXT)`);
db.exec(`CREATE TABLE IF NOT EXISTS jd_rev_steps (
  id INTEGER PRIMARY KEY, rev_id INTEGER NOT NULL REFERENCES jd_revisions(id) ON DELETE CASCADE, round INTEGER NOT NULL,
  seq INTEGER NOT NULL, step TEXT NOT NULL, who TEXT NOT NULL, names TEXT,
  decision TEXT,                    -- NULL (waiting) | approved | returned | n/a (not applicable, said by HR when sending)
  by_user INTEGER, by_name TEXT, at TEXT, note TEXT)`);
db.exec('CREATE INDEX IF NOT EXISTS jd_rev_steps_rev ON jd_rev_steps (rev_id, round, seq)');
{ const has = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  if (!has('departments').includes('owner_user')) db.exec('ALTER TABLE departments ADD COLUMN owner_user INTEGER'); // the Process Owner
  const p = has('periods');
  for (const c of ['setup', 'setup_by', 'setup_at']) if (!p.includes(c)) db.exec(`ALTER TABLE periods ADD COLUMN ${c} TEXT`); }

const DIR = path.join(path.dirname(FILE), 'jd-revisions'); // next to the database: data/jd-revisions/<request no.>/
const now = () => new Date().toISOString();
const STEPS = [['owner', 'Process Owner'], ['hod', 'Head of department (HOD)'], ['auditor', 'Auditor'], ['ceo', 'CEO']];
const STEP = Object.fromEntries(STEPS);
const SKIPPABLE = ['owner', 'hod']; // "as applicable": HR can say these don't apply; the Auditor and the CEO always approve
const no = r => `R-${String(r.id).padStart(3, '0')}`;
const day = iso => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Nairobi' }) : '';

// ---------- settings ----------
const on = () => getSetting('jd_approval', '0') === '1';
const itEmail = () => getSetting('it_email', '');
const userRow = id => id ? db.prepare('SELECT id, name, username, role, email, employee_id, active FROM users WHERE id = ?').get(+id) : null;
const emailOf = u => u && (u.email || (u.employee_id && (db.prepare('SELECT email FROM employees WHERE id = ? AND active = 1').get(u.employee_id) || {}).email)) || null;
// the CEO's account: as set by the administrator, else the account of the person at the top of the reporting line with the most people below
function ceoUser() {
  const set = +getSetting('ceo_user', '0');
  if (set) { const u = userRow(set); if (u && u.active) return u; }
  const top = db.prepare(`SELECT u.id FROM employees e JOIN users u ON u.employee_id = e.id AND u.active = 1
    WHERE e.active = 1 AND e.reports_to IS NULL ORDER BY (SELECT COUNT(*) FROM employees x WHERE x.reports_to = e.id AND x.active = 1) DESC LIMIT 1`).get();
  return top ? userRow(top.id) : null;
}
// who may approve each step for a department (accounts), worked out when the request is sent
function approversFor(dept) {
  const d = db.prepare('SELECT * FROM departments WHERE name = ?').get(dept);
  const owner = d && userRow(d.owner_user), ceo = ceoUser();
  const hods = d ? db.prepare(`SELECT u.id, u.name FROM user_depts x JOIN users u ON u.id = x.user_id WHERE x.dept_id = ? AND u.active = 1 AND u.role = 'manager' ORDER BY u.name`).all(d.id) : [];
  const auditors = db.prepare("SELECT id, name FROM users WHERE role = 'management' AND active = 1 AND (protected IS NULL OR protected <> 2) ORDER BY name").all();
  return { owner: owner && owner.active ? [{ id: owner.id, name: owner.name }] : [], hod: hods, auditor: auditors, ceo: ceo ? [{ id: ceo.id, name: ceo.name }] : [] };
}
function setup() {
  const ceo = ceoUser();
  return { on: on(), itEmail: itEmail(), emailOn: mail.on(), ceo: ceo ? { id: ceo.id, name: ceo.name, chosen: !!+getSetting('ceo_user', '0') } : null,
    depts: db.prepare('SELECT name FROM departments ORDER BY name').all().map(d => { const a = approversFor(d.name); return { name: d.name, owner: a.owner[0] || null, hod: a.hod }; }),
    auditors: approversFor('').auditor,
    users: db.prepare("SELECT id, name, username, role FROM users WHERE active = 1 AND role <> 'employee' AND (protected IS NULL OR protected <> 2) ORDER BY name").all() };
}
function saveSettings(b) {
  if (b.on !== undefined) setSetting('jd_approval', b.on ? '1' : '0');
  if (b.itEmail !== undefined) {
    const list = String(b.itEmail || '').split(/[,;\s]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    for (const e of list) if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(e)) throw new Error(`"${e}" doesn't look like an email address.`);
    setSetting('it_email', list.join(', '));
  }
  if (b.ceo !== undefined) {
    if (b.ceo && !(userRow(b.ceo) || {}).active) throw new Error('Pick the CEO\'s account.');
    setSetting('ceo_user', b.ceo ? String(+b.ceo) : '0');
  }
  if (on() && !itEmail()) { setSetting('jd_approval', '0'); throw new Error('Give IT\'s email address first: approved JDs are sent there.'); }
  return setup();
}
function setOwner(dept, userId) {
  const d = db.prepare('SELECT * FROM departments WHERE name = ?').get(String(dept || ''));
  if (!d) throw new Error('Department not found.');
  if (userId && !(userRow(userId) || {}).active) throw new Error('Pick an account.');
  db.prepare('UPDATE departments SET owner_user = ? WHERE id = ?').run(userId ? +userId : null, d.id);
  return setup();
}

// ---------- the rule: no KPI revision without approval ----------
const hasKpis = roleId => !!db.prepare('SELECT 1 FROM kpis k JOIN roles r ON r.id = k.role_id WHERE k.role_id = ? AND k.active = 1 AND r.active = 1').get(+roleId);
const RULE = 'A KPI revision needs approval first (Process Owner, HOD, Auditor and CEO). Open JD revisions and request a revision for this role: once it is approved and sent to IT, it is put in from there.';
function guard(roleId) { if (on() && roleId && hasKpis(roleId)) throw new Error(RULE); }
function guardAll() { if (on()) throw new Error('The KPI revision approval rule is on, so roles can\'t be taken off. Each role\'s new JD goes through a revision request instead (or the administrator switches the rule off first).'); }

// ---------- requests ----------
const get = id => { const r = db.prepare('SELECT * FROM jd_revisions WHERE id = ?').get(+id); if (!r) throw new Error('Revision request not found.'); return r; };
const stepsOf = (r, round = r.round) => db.prepare('SELECT * FROM jd_rev_steps WHERE rev_id = ? AND round = ? ORDER BY seq').all(r.id, round);
const current = r => r.status === 'pending' ? stepsOf(r).find(s => !s.decision) || null : null;
const whoIds = s => JSON.parse(s.who || '[]');

// HR asks for a revision of one or more roles, for a month (from Add a month, or from JD revisions)
function request(u, b) {
  const reason = String(b.reason || '').trim();
  if (!reason) throw new Error('Say why the KPIs need revising (what should change, and why).');
  if (reason.length > 2000) throw new Error('Please keep the reason under 2,000 characters.');
  const ids = [...new Set((Array.isArray(b.roles) ? b.roles : [b.role]).map(Number).filter(Boolean))];
  if (!ids.length) throw new Error('Pick the role(s) whose KPIs need revising.');
  const period = b.period ? db.prepare('SELECT * FROM periods WHERE id = ?').get(+b.period) : null;
  if (b.period && !period) throw new Error('Month not found.');
  if (period && period.closed) throw new Error(`${period.label} is closed, so it can't be revised.`);
  const made = [];
  tx(() => {
    for (const id of ids) {
      const r = db.prepare('SELECT r.id, r.name, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ? AND r.active = 1').get(id);
      if (!r) throw new Error('One of the roles was not found (it may have been taken off). Reload the page.');
      const open = db.prepare("SELECT id FROM jd_revisions WHERE role_id = ? AND status IN ('draft', 'pending', 'returned', 'approved')").get(r.id);
      if (open) throw new Error(`${r.name} already has a revision request open (${no(open)}). Carry on with that one.`);
      made.push(Number(db.prepare('INSERT INTO jd_revisions (role_id, dept, role_name, period_id, reason, requested_by, requested_user, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(r.id, r.dept, r.name, period ? period.id : null, reason, u.name, u.id, now()).lastInsertRowid));
    }
  });
  return { made: made.length, ids: made };
}

// the revised JD (a Word file), uploaded by HR before sending: read and compared with the role's JD now
function upload(u, id, fileName, buffer) {
  const r = get(id);
  if (!['draft', 'returned'].includes(r.status)) throw new Error(r.status === 'pending' ? 'This request is with the approvers. To change the JD, ask one of them to send it back, or withdraw it.' : 'This request is finished, so its JD can\'t be changed.');
  const admin = require('./admin');
  const p = admin.jdPreview({ name: fileName, role: r.role_id }, buffer); // throws for a file that isn't a readable Word JD
  if (!p.count) throw new Error(`${p.file}: no KPI table was found in this JD.`);
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const dir = path.join(DIR, String(r.id)); fs.mkdirSync(dir, { recursive: true });
  const stored = path.join(dir, `${r.round + 1}-${p.file}`);
  fs.writeFileSync(stored, buffer);
  const changes = { title: p.title, count: p.count, total: p.total, kpis: p.kpis, gone: p.gone, check: p.check && { missing: p.check.missing, items: (p.check.items || []).filter(i => i.level === 'missing').map(i => i.text) } };
  db.prepare("UPDATE jd_revisions SET file_name = ?, file_path = ?, sha256 = ?, changes = ?, uploaded_at = ?, uploaded_by = ?, status = 'draft' WHERE id = ?")
    .run(p.file, path.relative(path.dirname(FILE), stored), sha, JSON.stringify(changes), now(), u.name, r.id);
  return view(get(r.id), u);
}
const fullPath = r => r.file_path ? path.join(path.dirname(FILE), r.file_path) : null;

// sent for approval: the steps of this round, with who may approve each (skip: the steps HR says do not apply)
function submit(u, id, skip = []) {
  const r = get(id);
  if (!['draft', 'returned'].includes(r.status)) throw new Error('Only a request that is not with the approvers yet can be sent.');
  if (!r.file_path || !fs.existsSync(fullPath(r))) throw new Error('Upload the revised JD first.');
  if (r.status === 'returned' && r.uploaded_at < (db.prepare("SELECT MAX(at) at FROM jd_rev_steps WHERE rev_id = ? AND decision = 'returned'").get(r.id).at || '')) throw new Error('It was sent back: upload the corrected JD first.');
  const ch = JSON.parse(r.changes || '{}');
  if (ch.total != null && Math.abs(ch.total - 100) > 0.01) throw new Error(`The revised JD's KPI weights add up to ${ch.total}%, not 100%. Correct the JD and upload it again.`);
  const a = approversFor(r.dept), round = r.round + 1, at = now(), skipSet = new Set(skip.filter(s => SKIPPABLE.includes(s)));
  const missing = STEPS.filter(([k]) => !skipSet.has(k) && !a[k].length).map(([, label]) => label);
  if (missing.length) throw new Error(`Nobody can approve as ${missing.join(' or ')} for ${r.dept} yet. ${missing.includes('Auditor') ? 'The administrator adds an Auditor account on Users & access. ' : ''}${missing.includes('CEO') ? 'The administrator picks the CEO\'s account under Approvers. ' : ''}${missing.some(m => /Process|HOD/.test(m)) ? 'Name them under Approvers on JD revisions, or tick "Does not apply" for that step.' : ''}`.trim());
  tx(() => {
    STEPS.forEach(([k], i) => {
      const na = skipSet.has(k);
      db.prepare('INSERT INTO jd_rev_steps (rev_id, round, seq, step, who, names, decision, by_user, by_name, at, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(r.id, round, i + 1, k, JSON.stringify(na ? [] : a[k].map(x => x.id)), a[k].map(x => x.name).join(', '), na ? 'n/a' : null, na ? u.id : null, na ? u.name : null, na ? at : null, na ? 'Does not apply (said by HR when sending)' : null);
    });
    db.prepare("UPDATE jd_revisions SET status = 'pending', round = ?, submitted_at = ?, approved_at = NULL, it_sent_at = NULL, it_how = NULL, it_by = NULL, it_to = NULL, it_error = NULL WHERE id = ?").run(round, at, r.id);
  });
  tellNext(get(r.id));
  return view(get(r.id), u);
}

// the approver whose turn it is: approve (with an optional note), or send back with a reason
function decide(u, id, approve, note) {
  if (u.preview) throw new Error('This is a preview, so changes are switched off.');
  const r = get(id), s = current(r);
  if (!s) throw new Error(r.status === 'pending' ? 'Nothing is waiting here.' : 'This request is not waiting for approval.');
  if (!whoIds(s).includes(u.id)) throw new Error(`This is waiting for the ${STEP[s.step]} (${s.names || 'nobody named'}), not you.`);
  note = String(note || '').trim().slice(0, 2000);
  if (!approve && !note) throw new Error('Say why you are sending it back, so HR knows what to correct.');
  const at = now();
  let last = s;
  tx(() => {
    if (!approve) {
      db.prepare("UPDATE jd_rev_steps SET decision = 'returned', by_user = ?, by_name = ?, at = ?, note = ? WHERE id = ?").run(u.id, u.name, at, note, s.id);
      db.prepare("UPDATE jd_revisions SET status = 'returned' WHERE id = ?").run(r.id);
      return;
    }
    // the same person may hold the next step too (e.g. Process Owner and HOD): one approval covers each step they hold in a row
    for (const x of stepsOf(r).filter(x => x.seq >= s.seq)) {
      if (x.decision) continue;
      if (!whoIds(x).includes(u.id)) break;
      db.prepare("UPDATE jd_rev_steps SET decision = 'approved', by_user = ?, by_name = ?, at = ?, note = ? WHERE id = ?").run(u.id, u.name, at, note || null, x.id);
      last = x;
    }
    if (!stepsOf(r).some(x => !x.decision)) db.prepare("UPDATE jd_revisions SET status = 'approved', approved_at = ? WHERE id = ?").run(at, r.id);
  });
  const after = get(r.id);
  if (!approve) tellHr(after, `${u.name} sent back the JD revision for ${r.role_name}`, `${u.name} (${STEP[s.step]}) sent back the KPI revision ${no(r)} for ${r.role_name} (${r.dept}).\n\nTheir reason:\n\n    ${note.replace(/\n/g, '\n    ')}\n\nUpload a corrected JD on JD revisions and send it again.`);
  else if (after.status === 'approved') sendToIt(after, u);
  else tellNext(after);
  return { ...view(after, u), approvedAs: STEP[last.step] };
}

// ---------- the approval record and IT ----------
function recordText(r) {
  const ch = JSON.parse(r.changes || '{}'), p = r.period_id && db.prepare('SELECT label FROM periods WHERE id = ?').get(r.period_id);
  const kp = (ch.kpis || []).map(k => `  ${k.no}. ${k.name} — ${k.weight ?? '—'}%${k.state === 'new' ? ' (new KPI)' : k.state === 'changed' ? ` (changed: ${(k.what || []).join(', ')})` : ''}`);
  const gone = (ch.gone || []).map(k => `  – ${k.name} (${k.weight ?? '—'}%) is taken out`);
  const lines = stepsOf(r).map(s => `  ${s.seq}. ${STEP[s.step]}: ${s.decision === 'approved' ? `APPROVED by ${s.by_name} on ${day(s.at)}${s.note ? ` — "${s.note}"` : ''}`
    : s.decision === 'n/a' ? `does not apply (said by ${s.by_name} on ${day(s.at)})` : s.decision === 'returned' ? `SENT BACK by ${s.by_name} on ${day(s.at)} — "${s.note}"` : `waiting (${s.names || 'nobody named'})`}`);
  return [`SFKL KPI System — KPI revision approval record`, ``, `Request:        ${no(r)}${r.round > 1 ? ` (sent for approval ${r.round} times; this is the last round)` : ''}`,
    `Role:           ${r.role_name} (${r.dept})`, `For the month:  ${p ? p.label : '—'}`, `Requested by:   ${r.requested_by} on ${day(r.requested_at)}`, ``, `Reason:`, `  ${r.reason.replace(/\n/g, '\n  ')}`, ``,
    `Revised JD:     ${r.file_name}`, `SHA-256:        ${r.sha256}`, `  (the file attached; the system puts in only a file with exactly this fingerprint)`, ``,
    `KPIs in the revised JD (${ch.count ?? '?'} KPIs, weights adding up to ${ch.total ?? '?'}%):`, ...kp, ...gone, ``,
    `Approvals:`, ...lines, ``, r.approved_at ? `Fully approved on ${day(r.approved_at)}.` : 'Not fully approved yet.',
    r.it_sent_at ? `Sent to IT (${r.it_how === 'email' ? `emailed to ${r.it_to}` : `by hand, marked by ${r.it_by}`}) on ${day(r.it_sent_at)}.` : '',
    r.applied_at ? `Put into the KPI system by ${r.applied_by} on ${day(r.applied_at)}.` : '', ``, 'Savanna Fibre (Kenya) Limited · KPI & Performance'].join('\n');
}
const recordName = r => `${no(r)} approval record - ${r.role_name.replace(/[\\/:*?"<>|]/g, ' ')}.txt`;
// emailed to IT as soon as the last approval is in (when email is set up on the server)
function sendToIt(r, u) {
  const to = itEmail();
  if (!mail.on() || !to) { db.prepare('UPDATE jd_revisions SET it_error = ? WHERE id = ?').run(!to ? 'IT\'s email address is not set.' : 'Email is not set up on the server.', r.id); return; }
  const file = fullPath(r);
  mail.send(to, `Approved KPI revision ${no(r)}: ${r.role_name} (${r.dept})`,
    `The KPI revision below is fully approved. Its approved JD and the approval record are attached, for system implementation.\n\n${recordText(r)}`,
    [{ filename: r.file_name, path: file }, { filename: recordName(r), content: recordText(r) }])
    .then(() => db.prepare("UPDATE jd_revisions SET it_to = ?, it_sent_at = ?, it_how = 'email', it_by = ?, it_error = NULL WHERE id = ?").run(to, now(), u ? u.name : 'the system', r.id))
    .catch(e => db.prepare('UPDATE jd_revisions SET it_error = ? WHERE id = ?').run(`The email to IT could not be sent (${String(e.message || e).slice(0, 200)}).`, r.id));
}
// HR: email IT again, or say it was sent by hand (no email on the server)
function toIt(u, id, how) {
  const r = get(id);
  if (r.status !== 'approved') throw new Error('Only a fully approved revision is sent to IT.');
  if (how === 'hand') { db.prepare("UPDATE jd_revisions SET it_sent_at = ?, it_how = 'hand', it_by = ?, it_to = NULL, it_error = NULL WHERE id = ?").run(now(), u.name, r.id); return view(get(r.id), u); }
  if (!mail.on()) throw new Error('Email is not set up on the server. Download the approved JD and the approval record, send them to IT yourself, then click "Sent to IT by hand".');
  if (!itEmail()) throw new Error('IT\'s email address is not set. The administrator adds it under Approvers.');
  sendToIt(r, u);
  return view(get(r.id), u);
}
// before the approved JD is put in: everything checks out (exactly the approved file, sent to IT, the month still open)
function readyToApply(id) {
  const r = get(id);
  if (r.status !== 'approved') throw new Error('Only a fully approved revision can be put in.');
  if (!r.it_sent_at) throw new Error('Send the approved copy to IT first.');
  const file = fullPath(r);
  if (!file || !fs.existsSync(file)) throw new Error('The approved JD file is missing. Nothing was changed.');
  const buffer = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(buffer).digest('hex') !== r.sha256) throw new Error('The approved JD file has changed since it was approved, so it was not put in.');
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(r.role_id);
  if (!role || !role.active) throw new Error(`${r.role_name} is no longer a role in the system, so the revision can't be put in.`);
  if (r.period_id) {
    const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(r.period_id);
    if (p && p.closed) throw new Error(`${p.label} is already closed, so a revision for it can't be put in. Request it for the next month.`);
    const before = p && db.prepare('SELECT label FROM periods WHERE closed = 0 AND start_date < ? ORDER BY start_date LIMIT 1').get(p.start_date);
    if (before) throw new Error(`This revision is for ${p.label}, but ${before.label} is still open: putting it in now would change ${before.label}'s KPIs too. Close ${before.label} first.`);
  }
  return { r, buffer };
}
function applied(u, id) {
  db.prepare("UPDATE jd_revisions SET status = 'applied', applied_at = ?, applied_by = ? WHERE id = ?").run(now(), u.name, +id);
  tellHr(get(id), null);
  return view(get(id), u);
}
function withdraw(u, id) {
  const r = get(id);
  if (['applied', 'withdrawn'].includes(r.status)) throw new Error('This request is already finished.');
  db.prepare("UPDATE jd_revisions SET status = 'withdrawn', withdrawn_at = ?, withdrawn_by = ? WHERE id = ?").run(now(), u.name, r.id);
  return view(get(r.id), u);
}

// ---------- emails (only when email is set up; the screens show the same) ----------
const sendQuiet = (to, subject, text) => { if (!mail.on() || !to) return; mail.send(to, subject, text).catch(e => console.error('revision email:', e.message)); };
function tellNext(r) {
  const s = current(r); if (!s) return;
  const to = whoIds(s).map(userRow).map(emailOf).filter(Boolean);
  sendQuiet(to.join(', '), `Please approve: KPI revision ${no(r)} for ${r.role_name}`,
    `A KPI revision is waiting for your approval as ${STEP[s.step]}.\n\nRole: ${r.role_name} (${r.dept})\nReason: ${r.reason}\n\nOpen the KPI system and go to JD revisions to read the revised JD and what changes, then approve it or send it back.\n\nSavanna Fibre (Kenya) Limited · KPI & Performance`);
}
function tellHr(r, subject, text) {
  if (!subject) return;
  const to = db.prepare("SELECT id, email, employee_id FROM users WHERE role IN ('hr', 'admin') AND active = 1 AND (protected IS NULL OR protected <> 2)").all().map(emailOf).filter(Boolean);
  sendQuiet(to.join(', '), subject, `${text}\n\nSavanna Fibre (Kenya) Limited · KPI & Performance`);
}

// ---------- what the screens show ----------
function view(r, u) {
  const p = r.period_id && db.prepare('SELECT id, label, closed FROM periods WHERE id = ?').get(r.period_id), s = current(r);
  const rounds = r.round ? Array.from({ length: r.round }, (_, i) => ({ round: i + 1, steps: stepsOf(r, i + 1).map(x => ({ step: x.step, label: STEP[x.step], names: x.names, decision: x.decision, by: x.by_name, at: x.at, note: x.note })) })) : [];
  return { id: r.id, no: no(r), roleId: r.role_id, role: r.role_name, dept: r.dept, reason: r.reason, status: r.status, round: r.round,
    period: p ? { id: p.id, label: p.label, closed: !!p.closed } : null, file: r.file_name ? { name: r.file_name, sha: r.sha256, at: r.uploaded_at, by: r.uploaded_by } : null,
    changes: r.changes ? JSON.parse(r.changes) : null, requestedBy: r.requested_by, requestedAt: r.requested_at, submittedAt: r.submitted_at, approvedAt: r.approved_at,
    it: { to: r.it_to, at: r.it_sent_at, how: r.it_how, by: r.it_by, error: r.it_error }, appliedAt: r.applied_at, appliedBy: r.applied_by, withdrawnAt: r.withdrawn_at, withdrawnBy: r.withdrawn_by,
    waiting: s ? { step: s.step, label: STEP[s.step], names: s.names } : null, mine: !!(s && u && whoIds(s).includes(u.id)), rounds };
}
// someone's part in a request: they are (or were) one of its approvers
const involves = (r, userId) => db.prepare('SELECT who FROM jd_rev_steps WHERE rev_id = ?').all(r.id).some(s => whoIds(s).includes(userId));
const sees = u => ['admin', 'hr', 'management'].includes(u.role);
function list(u) {
  const all = db.prepare('SELECT * FROM jd_revisions ORDER BY id DESC').all();
  const mine = sees(u) ? all : all.filter(r => involves(r, u.id));
  return { items: mine.map(r => view(r, u)), on: on(), emailOn: mail.on(), itEmail: sees(u) ? itEmail() : undefined,
    roles: ['admin', 'hr'].includes(u.role) ? db.prepare(`SELECT r.id, r.name, d.name AS dept, (SELECT COUNT(*) FROM kpis k WHERE k.role_id = r.id AND k.active = 1) AS kpis
      FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 ORDER BY d.name, r.name`).all() : undefined };
}
// may this account open a request's files (the revised JD, the record)?
const mayOpen = (u, id) => sees(u) || involves(get(id), u.id);
// how many requests are waiting for this account now (the menu badge and the Overview)
function waitingFor(userId) {
  if (!userId) return 0;
  return db.prepare("SELECT s.who FROM jd_rev_steps s JOIN jd_revisions r ON r.id = s.rev_id AND r.status = 'pending' AND s.round = r.round WHERE s.decision IS NULL AND s.seq = (SELECT MIN(seq) FROM jd_rev_steps x WHERE x.rev_id = r.id AND x.round = r.round AND x.decision IS NULL)")
    .all().filter(s => whoIds(s).includes(userId)).length;
}
// is this account an approver at all (named for any step now, or in any request)? Then they get JD revisions in their menu
function isApprover(userId) {
  if (!userId) return false;
  if (db.prepare('SELECT 1 FROM departments WHERE owner_user = ?').get(userId)) return true;
  const ceo = ceoUser(); if (ceo && ceo.id === userId) return true;
  if (db.prepare("SELECT 1 FROM user_depts x JOIN users u ON u.id = x.user_id AND u.role = 'manager' WHERE x.user_id = ?").get(userId) && db.prepare('SELECT 1 FROM jd_revisions LIMIT 1').get()) return true;
  return db.prepare('SELECT who FROM jd_rev_steps').all().some(s => whoIds(s).includes(userId));
}
// HR's to-do: drafts without their JD, sent back, approved but not yet with IT or not yet put in
function hrTodo() {
  const rs = db.prepare("SELECT * FROM jd_revisions WHERE status IN ('draft', 'returned', 'pending', 'approved') ORDER BY id").all();
  return rs.map(r => ({ id: r.id, no: no(r), role: r.role_name, dept: r.dept, status: r.status, file: !!r.file_path, itSent: !!r.it_sent_at, itError: r.it_error, waiting: (current(r) || {}).step ? STEP[current(r).step] : null }));
}

// ---------- monthly setup: when a month is added, continue last month's KPIs or request a revision ----------
function setupMonth(u, period, b) {
  const how = b.setup === 'revise' ? 'revise' : 'continue';
  let made = 0;
  if (how === 'revise') made = request(u, { roles: b.roles, reason: b.reason, period: period.id }).made;
  db.prepare('UPDATE periods SET setup = ?, setup_by = ?, setup_at = ? WHERE id = ?').run(how, u.name, now(), period.id);
  return { setup: how, requested: made };
}
function monthSetup(periodId) {
  const p = db.prepare('SELECT setup, setup_by, setup_at FROM periods WHERE id = ?').get(+periodId);
  if (!p) return null;
  const rs = db.prepare('SELECT id, role_name, status FROM jd_revisions WHERE period_id = ? ORDER BY id').all(+periodId);
  return { setup: p.setup, by: p.setup_by, at: p.setup_at, revisions: rs.map(r => ({ id: r.id, no: no(r), role: r.role_name, status: r.status })) };
}

module.exports = { STEPS, on, setup, saveSettings, setOwner, guard, guardAll, request, upload, submit, decide, toIt, readyToApply, applied, withdraw,
  list, view, get, mayOpen, fullPath, recordText, recordName, waitingFor, isApprover, hrTodo, setupMonth, monthSetup };
