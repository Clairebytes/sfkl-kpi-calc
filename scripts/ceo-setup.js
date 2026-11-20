// 12 Nov 2026: George Njenga, the CEO, added as the manager of Selina, Steward and Morris. He fills in their KPI figures.
//   1. George (SFKL0001, CEO, Executive Management) added to the staff list — no KPI role of his own (nobody scores the CEO here)
//   2. Selina (SFKL0015), Steward (SFKL0248) and Morris (SFKL0028) now report to him; everyone below them stays where they are
//   3. a manager account for George (sfkl0001): he signs in with no password and chooses his own (while that is switched on),
//      or HR resets his password on Users & access
//   npm run ceo-check   → only shows what would happen; changes nothing
//   npm run ceo-apply   → copies the database first, then does it (safe to run again: what is already there is left alone)
const path = require('path'), crypto = require('crypto');
const { db, tx, getSetting } = require('../lib/db');
db.exec('PRAGMA busy_timeout = 10000');
const { backup } = require('node:sqlite');
const { checkLine } = require('../lib/admin');

const APPLY = process.argv.includes('--apply');
const CEO = { staff_no: 'SFKL0001', name: 'George Nganga Muhia Njenga', designation: 'CEO', department: 'Executive Management' };
const UNDER = ['SFKL0015', 'SFKL0248', 'SFKL0028']; // Selina, Steward, Morris
const say = (...x) => console.log(...x);
const byNo = no => db.prepare(`SELECT e.*, r.name AS role, b.name AS boss FROM employees e LEFT JOIN roles r ON r.id = e.role_id
  LEFT JOIN employees b ON b.id = e.reports_to WHERE UPPER(e.staff_no) = ?`).get(no);
const below = id => db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM employees WHERE reports_to = ? AND active = 1 UNION SELECT e.id FROM employees e JOIN t ON e.reports_to = t.id WHERE e.active = 1) SELECT COUNT(*) AS n FROM t`).get(id).n;

(async () => {
  say(APPLY ? '=== ADDING GEORGE NJENGA (CEO) ===' : '=== CHECK ONLY — nothing is changed ===');
  let bad = 0;

  // 1. George
  say('\n1. George');
  const g = byNo(CEO.staff_no);
  if (!g) say(`   ${CEO.staff_no} ${CEO.name} — ${CEO.designation}, ${CEO.department}: will be added (no KPI role, reports to nobody)`);
  else if (!g.active) say(`   ${CEO.staff_no} ${g.name} was removed earlier — will be brought back as ${CEO.designation}`);
  else say(`   ${CEO.staff_no} ${g.name} is already in the staff list${g.role ? ` (KPI role ${g.role})` : ''}${g.boss ? `, reports to ${g.boss}` : ''} — left as he is`);

  // 2. the three who report to him
  say('\n2. Report to George');
  const people = UNDER.map(no => {
    const e = byNo(no);
    if (!e || !e.active) { say(`   PROBLEM: ${no} is not in the staff list. Nothing was changed. Send this to Claude.`); bad++; return null; }
    say(`   ${no} ${e.name}${e.role ? ` (${e.role})` : ' (no KPI role — nothing for George to fill in for them)'}: reports to ${e.boss || 'nobody'} now${g && e.reports_to === g.id ? ' — already George' : ' → George'}; ${below(e.id)} people below them stay with them`);
    return e;
  }).filter(Boolean);
  if (g && g.active) for (const e of people) { try { checkLine(e.id, g.id); } catch (err) { say(`   PROBLEM: ${err.message}`); bad++; } }

  // 3. George's account
  say('\n3. Account');
  const acct = g && db.prepare('SELECT username, role, active FROM users WHERE employee_id = ?').get(g.id);
  const taken = db.prepare('SELECT name, employee_id FROM users WHERE username = ?').get(CEO.staff_no.toLowerCase());
  const open = getSetting('first_login_open', '0') === '1';
  if (acct) say(`   George already has an account (${acct.username}, ${acct.role}${acct.active ? '' : ', switched off'})${acct.role === 'employee' ? ' — will become a manager account' : ' — left as it is'}`);
  else if (taken && (!g || taken.employee_id !== g.id)) { say(`   PROBLEM: the username ${CEO.staff_no.toLowerCase()} is already used by ${taken.name}. Send this to Claude.`); bad++; }
  else say(`   Manager account ${CEO.staff_no.toLowerCase()}: first sign-in without a password is ${open ? 'ON — he types sfkl0001, leaves the password empty and chooses his own' : 'OFF — reset his password on Users & access to get a temporary one'}`);

  if (bad) { say(`\n${bad} problem(s) above: nothing was changed.`); process.exit(1); }
  // run again after it was done: nothing left to do, so no copy and no log line
  if (g && g.active && people.every(e => e.reports_to === g.id) && acct && acct.role !== 'employee') { say('\nAlready done — nothing to change.'); process.exit(0); }
  if (!APPLY) { say('\nNothing was changed. If this is right, run ceo-apply.'); process.exit(0); }

  // --- doing it ---
  const copy = path.join(process.env.KPI_DB ? path.dirname(process.env.KPI_DB) : path.join(__dirname, '..', 'data'), `kpi-calc.before-ceo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  await backup(db, copy);
  say(`\nCopy of the database saved: data/${path.basename(copy)}`);

  tx(() => {
    let id;
    if (!g) id = Number(db.prepare('INSERT INTO employees (staff_no, name, designation, department, active) VALUES (?, ?, ?, ?, 1)').run(CEO.staff_no, CEO.name, CEO.designation, CEO.department).lastInsertRowid);
    else { id = g.id; if (!g.active) db.prepare('UPDATE employees SET active = 1, designation = ?, department = ? WHERE id = ?').run(CEO.designation, CEO.department, id); }
    for (const e of people) { checkLine(e.id, id); db.prepare('UPDATE employees SET reports_to = ? WHERE id = ?').run(id, e.id); }
    const a = db.prepare('SELECT id, role FROM users WHERE employee_id = ?').get(id);
    if (!a) {
      // the same password format as lib/auth.js; a random password nobody ever sees, so only the first sign-in (or a reset) gets him in
      const salt = crypto.randomBytes(16), pass = `scrypt$${salt.toString('hex')}$${crypto.scryptSync(crypto.randomBytes(18).toString('hex'), salt, 64).toString('hex')}`;
      db.prepare("INSERT INTO users (username, name, role, pass_hash, must_change, created_at, employee_id) VALUES (?, ?, 'manager', ?, 1, ?, ?)")
        .run(CEO.staff_no.toLowerCase(), CEO.name, pass, new Date().toISOString(), id);
    } else if (a.role === 'employee') { db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").run(a.id); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(a.id); }
    db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
      .run(new Date().toISOString(), 'Server script', 'Added the CEO', `${CEO.name} (${CEO.staff_no}); ${people.map(e => e.name).join(', ')} report to him`);
  });
  const now = byNo(CEO.staff_no);
  say(`Done: ${now.name} (${now.staff_no}) added; ${people.map(e => e.name).join(', ')} report to him; ${below(now.id)} people in all are below him.`);
  say(`Account: ${CEO.staff_no.toLowerCase()} (manager). ${open ? 'He signs in with sfkl0001 and an empty password, then chooses his own.' : 'Reset his password on Users & access to give him a temporary one.'}`);
})().catch(e => { console.log('Stopped: ' + e.message); process.exit(1); });
