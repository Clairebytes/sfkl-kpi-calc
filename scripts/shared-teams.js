// 6 Nov 2026: managers who look after the same people (HR's instruction):
//   Outbound & Retention: Christine (SFKL0169) and Erick (SFKL0035)
//   Inbound Customer Experience: Martin Mwangi (SFKL0033), James Martin (SFKL0036) and Eden (SFKL0043)
// Each of them then sees, and enters figures for, everyone below any of them. Who each person reports to is not changed.
// Their accounts are made manager accounts if they are not already (Martin Mwangi had nobody under him, so his was an employee account).
//   npm run teams-check   → only shows what would change
//   npm run teams-apply   → changes it
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const GROUPS = { 'Outbound & Retention': ['SFKL0169', 'SFKL0035'], 'Inbound Customer Experience': ['SFKL0033', 'SFKL0036', 'SFKL0043'] };
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'kpi-calc.db'));
db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;');
const say = (...x) => console.log(...x);
// the app adds this column when it starts; added here too in case the script runs first
if (!db.prepare('PRAGMA table_info(employees)').all().some(c => c.name === 'team_group')) {
  if (!APPLY) say('(The app has not been restarted with the new files yet: restart it first, or this run adds the missing column.)');
  else db.exec('ALTER TABLE employees ADD COLUMN team_group TEXT');
}
const hasCol = db.prepare('PRAGMA table_info(employees)').all().some(c => c.name === 'team_group');
const below = id => db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM employees WHERE reports_to = ? AND active = 1
  UNION SELECT e.id FROM employees e JOIN t ON e.reports_to = t.id WHERE e.active = 1) SELECT COUNT(*) AS n FROM t`).get(id).n;

say(APPLY ? '=== CHANGING ===' : '=== CHECK ONLY — nothing is changed ===');
const plan = [];
let problems = 0;
for (const [group, nos] of Object.entries(GROUPS)) {
  say(`\n${group}`);
  let all = 0;
  for (const no of nos) {
    const e = db.prepare(`SELECT e.id, e.staff_no, e.name, e.active, ${hasCol ? 'e.team_group' : 'NULL AS team_group'}, r.name AS role, b.name AS boss
      FROM employees e LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN employees b ON b.id = e.reports_to WHERE UPPER(e.staff_no) = ?`).get(no);
    if (!e || !e.active) { say(`   ${no}: PROBLEM — not on the staff list${e ? ' (marked as left)' : ''}`); problems++; continue; }
    const accts = db.prepare('SELECT id, username, role, active, must_change FROM users WHERE employee_id = ?').all(e.id);
    const acct = accts.find(a => a.active) || null;
    const n = below(e.id); all += n;
    let line = `   ${e.name} (${e.staff_no}), ${e.role || 'no KPI role'}, reports to ${e.boss || 'nobody'}: ${n} below them now`;
    if (!acct) line += ' · NO ACCOUNT linked to this person — add one on Users & access';
    else if (!['manager', 'employee'].includes(acct.role)) line += ` · account ${acct.username} is ${acct.role} — left as it is`;
    else line += ` · account ${acct.username}${acct.role === 'manager' ? ' (manager)' : ' → will become a MANAGER account'}${acct.must_change ? ', first sign-in without a password' : ''}`;
    say(line);
    plan.push({ e, acct, group });
  }
  say(`   Together they will each see the people below any of them (the ${all} above, less any counted twice).`);
}
if (problems) { say(`\n${problems} problem(s) above: nothing was changed. Send this to Claude.`); process.exit(1); }
if (!APPLY) { say('\nNothing was changed. If this is right, run teams-apply.'); process.exit(0); }

const now = new Date().toISOString();
db.exec('BEGIN');
try {
  for (const { e, acct, group } of plan) {
    db.prepare('UPDATE employees SET team_group = ? WHERE id = ?').run(group, e.id);
    if (acct && acct.role === 'employee') {
      db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").run(acct.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(acct.id); // they sign in again as a manager
    }
    db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
      .run(now, 'Server script', 'Put a manager in a shared team', `${e.name} (${e.staff_no}) → ${group}${acct && acct.role === 'employee' ? '; account made a manager account' : ''}`);
  }
  db.exec('COMMIT');
} catch (err) { db.exec('ROLLBACK'); say('Nothing was changed: ' + err.message); process.exit(1); }
say(`\nDone: ${plan.length} people put in ${Object.keys(GROUPS).length} shared teams. Restart the app if you have not since uploading the files.`);
