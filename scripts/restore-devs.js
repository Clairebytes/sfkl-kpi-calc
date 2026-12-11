// 11 Dec 2026: Duncan Wanjohi Ndungu (SFKL0008) and Kenneth Komu Njoroge (SFKL0239) were deleted when the "Web Developer"
// role was removed (Remove role used to delete the people in the role — fixed in update21: they now stay, with no role).
// This brings them back exactly as they were in the backup taken on 10 Dec before update19, and puts them on the
// System Developer role (the new JD of the same job, as the user asked):
//   1. their staff records, with the same ids (so their "I agree" to the JD and anything else kept by id still points at them)
//   2. their sign-in accounts linked to them again (removing them had left the accounts with no staff record)
//   3. anyone who reported to them reports to them again
//   npm run devs-check   → only shows what would happen; changes nothing
//   npm run devs-apply   → copies the database first, then does it (safe to run again)
const fs = require('fs'), path = require('path');
const { db, tx } = require('../lib/db');
db.exec('PRAGMA busy_timeout = 10000');
const { backup, DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const WHO = ['SFKL0008', 'SFKL0239'];
const ROLE = 'System Developer';
const OLD = process.env.OLD_DB || '/home/savannaf/sfkl-kpi-backup-20261210-u19/data/kpi-calc.db';
const say = (...x) => console.log(...x);

(async () => {
  say(APPLY ? '=== BRINGING BACK DUNCAN AND KENNETH ===' : '=== CHECK ONLY — nothing is changed ===');
  if (!fs.existsSync(OLD)) { say(`PROBLEM: the backup ${OLD} is not there. Nothing was changed. Send this to Claude.`); process.exit(1); }
  const old = new DatabaseSync(OLD, { readOnly: true });
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
  const oldCols = new Set(old.prepare('PRAGMA table_info(employees)').all().map(c => c.name));
  const ecols = cols('employees').filter(c => oldCols.has(c));

  const role = db.prepare(`SELECT r.id, r.name, d.name AS dept FROM roles r LEFT JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 AND r.name = ?`).all(ROLE);
  if (role.length !== 1) { say(`PROBLEM: found ${role.length} active roles called "${ROLE}". Nothing was changed. Send this to Claude.`); process.exit(1); }
  say(`\nRole: ${role[0].name} (${role[0].dept}, id ${role[0].id})`);

  const plan = [];
  let bad = 0;
  for (const no of WHO) {
    const was = old.prepare('SELECT * FROM employees WHERE UPPER(staff_no) = ?').get(no);
    const now = db.prepare('SELECT * FROM employees WHERE UPPER(staff_no) = ?').get(no);
    if (!was && !now) { say(`\n${no}: PROBLEM — not in the backup and not in the system`); bad++; continue; }
    const p = { no, was, now, users: [], reports: [] };
    say(`\n${no} ${(now || was).name}`);
    if (now) say(`   in the system already (id ${now.id}) — only the role is set to ${ROLE}`);
    else {
      const clash = db.prepare('SELECT name FROM employees WHERE id = ?').get(was.id);
      if (clash) { say(`   PROBLEM: id ${was.id} is now used by ${clash.name}`); bad++; continue; }
      const boss = was.reports_to && db.prepare('SELECT name FROM employees WHERE id = ?').get(was.reports_to);
      say(`   will be brought back: id ${was.id}, ${was.designation || '-'}, ${was.department || '-'}, reports to ${boss ? boss.name : 'nobody'}${was.reports_to && !boss ? ' (that manager is not in the system — left blank)' : ''}`);
      if (was.reports_to && !boss) was.reports_to = null;
    }
    // accounts that were linked to them in the backup and now have no staff record
    p.users = old.prepare('SELECT id, username FROM users WHERE employee_id = ?').all(was ? was.id : -1)
      .filter(u => { const x = db.prepare('SELECT employee_id FROM users WHERE id = ?').get(u.id); return x && x.employee_id == null; });
    for (const u of p.users) say(`   sign-in account ${u.username} → linked to them again`);
    // people who reported to them and now report to nobody
    p.reports = old.prepare('SELECT id, name FROM employees WHERE reports_to = ?').all(was ? was.id : -1)
      .filter(e => { const x = db.prepare('SELECT reports_to FROM employees WHERE id = ? AND active = 1').get(e.id); return x && x.reports_to == null; });
    for (const e of p.reports) say(`   ${e.name} → reports to them again`);
    const acks = db.prepare('SELECT COUNT(*) n FROM jd_acks WHERE employee_id = ?').get(was ? was.id : now.id).n;
    say(`   their JD sign-offs kept: ${acks}`);
    plan.push(p);
  }

  // anyone else in the backup who is no longer in the system at all (a check only — nothing is done about them here)
  const gone = old.prepare('SELECT id, staff_no, name FROM employees WHERE active = 1').all()
    .filter(e => !WHO.includes(String(e.staff_no || '').toUpperCase()) && !db.prepare('SELECT 1 FROM employees WHERE id = ? OR UPPER(staff_no) = UPPER(?)').get(e.id, e.staff_no || ''));
  say(`\nOthers in the 10 Dec backup who are no longer in the system: ${gone.length ? gone.map(e => `${e.staff_no} ${e.name}`).join(', ') : 'none'}`);

  if (bad) { say('\nNothing was changed. Send this to Claude.'); process.exit(1); }
  if (!APPLY) { say('\nCheck only. Run devs-apply to do it.'); return; }

  const copy = path.join(path.dirname(require('../lib/db').FILE || path.join(__dirname, '..', 'data', 'x')), `kpi-calc.before-restore-devs-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.db`);
  await backup(db, copy);
  say(`\nDatabase copied to ${copy}`);
  tx(() => {
    for (const p of plan) {
      let id;
      if (p.now) { id = p.now.id; db.prepare('UPDATE employees SET role_id = ?, active = 1 WHERE id = ?').run(role[0].id, id); }
      else {
        const row = { ...p.was, role_id: role[0].id, active: 1, old_role_id: null }; id = row.id;
        db.prepare(`INSERT INTO employees (${ecols.join(', ')}) VALUES (${ecols.map(() => '?').join(', ')})`).run(...ecols.map(c => row[c] ?? null));
      }
      for (const u of p.users) db.prepare('UPDATE users SET employee_id = ? WHERE id = ? AND employee_id IS NULL').run(id, u.id);
      for (const e of p.reports) db.prepare('UPDATE employees SET reports_to = ? WHERE id = ? AND reports_to IS NULL').run(id, e.id);
      db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
        .run(new Date().toISOString(), 'Script', 'Brought back a person', `${p.no} ${(p.now || p.was).name} → ${ROLE} (deleted when Web Developer was removed)`);
    }
  });
  for (const no of WHO) { const e = db.prepare('SELECT e.name, r.name AS role FROM employees e LEFT JOIN roles r ON r.id = e.role_id WHERE UPPER(e.staff_no) = ?').get(no); say(`Done: ${no} ${e && e.name} — ${e && e.role}`); }
})().catch(e => { console.error('PROBLEM:', e.message); process.exit(1); });
