// 6 Nov 2026: the training accounts christine, jonathan and selina get their SFKL number as their username, like every
// other manager, and choose their own password at their next sign-in (no password needed while first sign-in is on).
//   npm run usernames-check   → only shows what would change
//   npm run usernames-apply   → changes it
// The new username comes from the staff record each account is linked to, not typed here.
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const OLD = ['christine', 'jonathan', 'selina'];
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'kpi-calc.db'));
db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;');
const say = (...x) => console.log(...x);

say(APPLY ? '=== CHANGING ===' : '=== CHECK ONLY — nothing is changed ===');
const plan = [];
let problems = 0;
for (const old of OLD) {
  const u = db.prepare(`SELECT u.id, u.username, u.name, u.role, u.active, u.must_change, e.staff_no, e.name AS person
    FROM users u LEFT JOIN employees e ON e.id = u.employee_id WHERE u.username = ?`).get(old);
  if (!u) { say(`   ${old}: no account with this username (already changed?) — skipped`); continue; }
  if (!u.staff_no) { say(`   ${old}: PROBLEM — this account is not linked to a person, so there is no SFKL number to use`); problems++; continue; }
  const next = String(u.staff_no).trim().toLowerCase();
  const clash = db.prepare('SELECT username, name FROM users WHERE username = ? AND id <> ?').get(next, u.id);
  if (clash) { say(`   ${old}: PROBLEM — the username ${next} is already used by ${clash.name}`); problems++; continue; }
  say(`   ${old} (${u.person}, ${u.role}) → ${next}${u.must_change ? '' : '  (will also be asked to choose a new password)'}`);
  plan.push({ ...u, next });
}

if (problems) { say(`\n${problems} problem(s) above: nothing was changed. Send this to Claude.`); process.exit(1); }
if (!APPLY) { say(plan.length ? '\nNothing was changed. If this is right, run usernames-apply.' : '\nNothing to change.'); process.exit(0); }

const now = new Date().toISOString();
db.exec('BEGIN');
try {
  for (const u of plan) {
    db.prepare('UPDATE users SET username = ?, must_change = 1, failed = 0, locked_until = NULL WHERE id = ?').run(u.next, u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); // signed out everywhere: they sign in again with the new username
    db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
      .run(now, 'Server script', 'Changed a username to the SFKL number', `${u.name}: ${u.username} → ${u.next}`);
  }
  db.exec('COMMIT');
} catch (err) { db.exec('ROLLBACK'); say('Nothing was changed: ' + err.message); process.exit(1); }
say(`\nDone: ${plan.length} username(s) changed. They type their SFKL number, leave the password empty, click Sign in, then choose their own password.`);
