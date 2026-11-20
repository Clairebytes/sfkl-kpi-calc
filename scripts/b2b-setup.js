// 7 Nov 2026: the B2B team (Commercial). Everything HR would do on the screens, in one go:
//   1. its 3 JDs saved into the department folder "COMMERCIAL B2B" in the JD folder, and read (department, roles, KPIs)
//   2. its 5 people from the staff file, each in their role; Kennedy, James, Cicilia and Rahab report to Steward Tamba
//   3. a manager account for Steward (sfkl0248): he signs in with no password and chooses his own (while that is switched on)
// The 4 employees' accounts are made on Users & access → Accounts for staff, so their temporary passwords only ever
// appear on that private sign-in list.
//   npm run b2b-check   → only shows what would happen; changes nothing
//   npm run b2b-apply   → copies the database first, then does it (safe to run again: what is already there is left alone)
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db, tx, getSetting } = require('../lib/db');
db.exec('PRAGMA busy_timeout = 10000');
const { backup } = require('node:sqlite');
const { parseJd } = require('../lib/parse');
const { docxLines } = require('../lib/docx');

const APPLY = process.argv.includes('--apply');
const DEPT = 'COMMERCIAL B2B', HERE = path.join(__dirname, 'b2b'), BOSS = 'SFKL0248';
const say = (...x) => console.log(...x);

(async () => {
  say(APPLY ? '=== SETTING UP B2B ===' : '=== CHECK ONLY — nothing is changed ===');
  const root = getSetting('folder', '');
  if (!root || !fs.existsSync(root)) { say(`PROBLEM: the JD folder (${root || 'not set'}) was not found. Nothing was changed. Send this to Claude.`); process.exit(1); }
  const jds = fs.readdirSync(HERE).filter(f => /\.docx$/i.test(f));

  // 1. the JDs
  say(`\n1. JDs → ${DEPT} (in ${root})`);
  let bad = 0;
  for (const f of jds) {
    const jd = parseJd(docxLines(fs.readFileSync(path.join(HERE, f))));
    const total = jd.kpis.reduce((a, k) => a + (k.weight || 0), 0), there = fs.existsSync(path.join(root, DEPT, f));
    say(`   ${jd.docTitle || jd.title}: ${jd.kpis.length} KPIs, ${total}%${there ? ' — already in the folder, left as it is' : ''}`);
    if (!jd.kpis.length || Math.round(total) !== 100) bad++;
  }
  if (!/^Team Head/.test(parseJd(docxLines(fs.readFileSync(path.join(HERE, 'Team Head SME Enterprise Sales.docx')))).docTitle)) {
    say('   PROBLEM: the new lib/parse.js is not in place (the Team Head role would lose "Team Head"). Extract the zip again, restart, then run b2b-check.'); bad++;
  }

  // 2. the people
  const people = require('../lib/people');
  const file = await people.read(fs.readFileSync(path.join(HERE, 'B2B staff.xlsx')));
  say('\n2. People');
  for (const p of file.people) {
    const e = db.prepare('SELECT e.name, r.name AS role FROM employees e LEFT JOIN roles r ON r.id = e.role_id WHERE UPPER(e.staff_no) = ?').get(String(p.staff_no).toUpperCase());
    say(`   ${p.staff_no} ${p.name} — ${p.designation}${p.reports_to ? `, reports to ${p.reports_to}` : ', reports to nobody yet'}${e ? `  (already in the system${e.role ? ` as ${e.role}` : ''}: updated)` : ''}`);
  }

  // 3. Steward's account
  say('\n3. Accounts');
  const acct = db.prepare('SELECT u.username, u.role FROM users u JOIN employees e ON e.id = u.employee_id WHERE UPPER(e.staff_no) = ?').get(BOSS);
  const taken = db.prepare('SELECT name FROM users WHERE username = ?').get(BOSS.toLowerCase());
  if (acct) say(`   Steward already has an account (${acct.username}, ${acct.role}) — left as it is`);
  else if (taken) { say(`   PROBLEM: the username ${BOSS.toLowerCase()} is already used by ${taken.name}. Send this to Claude.`); bad++; }
  else say(`   Steward Tamba: manager account ${BOSS.toLowerCase()}, first sign-in without a password (switched ${getSetting('first_login_open', '0') === '1' ? 'ON' : 'OFF — switch it on, or reset his password on Users & access'})`);
  say('   Kennedy, James, Cicilia and Rahab: afterwards, Users & access → Accounts for staff (their temporary passwords are on the sign-in list it gives)');

  if (bad) { say(`\n${bad} problem(s) above: nothing was changed.`); process.exit(1); }
  if (!APPLY) { say('\nNothing was changed. If this is right, run b2b-apply.'); process.exit(0); }

  // --- doing it ---
  const copy = path.join(__dirname, '..', 'data', `kpi-calc.before-b2b-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
  await backup(db, copy);
  say(`\nCopy of the database saved: data/${path.basename(copy)}`);

  fs.mkdirSync(path.join(root, DEPT), { recursive: true });
  for (const f of jds) if (!fs.existsSync(path.join(root, DEPT, f))) fs.copyFileSync(path.join(HERE, f), path.join(root, DEPT, f));
  const { scan } = require('../lib/sync');
  const s = scan();
  if (s && s.errors && s.errors.length) say('   ⚠ ' + s.errors.map(x => `${x.file}: ${x.error}`).join('; '));
  const roles = db.prepare('SELECT r.id, r.name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE d.name = ? AND r.active = 1').all(DEPT);
  say(`JDs read: ${DEPT} has ${roles.length} roles (${roles.map(r => r.name).join(', ')})`);

  // each designation in the staff file is the role's own name
  const map = Object.fromEntries(file.designations.map(d => { const r = roles.find(x => people.key(x.name) === d.key); return [d.key, r ? r.id : '']; }));
  const x = people.save({ people: file.people, map, departments: file.departments.map(d => d.name) });
  say(`People: ${x.added} added, ${x.updated} updated; ${x.withRole} with a role; ${x.lines} reporting lines set${x.warnings && x.warnings.length ? `; ⚠ ${x.warnings.join('; ')}` : ''}`);

  const steward = db.prepare('SELECT id, name FROM employees WHERE UPPER(staff_no) = ?').get(BOSS);
  tx(() => {
    if (steward && !db.prepare('SELECT 1 FROM users WHERE employee_id = ?').get(steward.id)) {
      // the same password format as lib/auth.js; a random password nobody ever sees, so only the first sign-in (or a reset) gets him in
      const salt = crypto.randomBytes(16), pass = `scrypt$${salt.toString('hex')}$${crypto.scryptSync(crypto.randomBytes(18).toString('hex'), salt, 64).toString('hex')}`;
      db.prepare("INSERT INTO users (username, name, role, pass_hash, must_change, created_at, employee_id) VALUES (?, ?, 'manager', ?, 1, ?, ?)")
        .run(BOSS.toLowerCase(), steward.name, pass, new Date().toISOString(), steward.id);
      say(`Account: ${BOSS.toLowerCase()} (${steward.name}), manager`);
    }
    db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
      .run(new Date().toISOString(), 'Server script', 'Set up the B2B team', `${DEPT}: ${roles.length} roles; ${x.added + x.updated} people; Steward Tamba's account`);
  });
  say('\nDone. Next: Users & access → Accounts for staff (for the 4 employees), and on each B2B role page HR agrees how each KPI is worked out.');
})().catch(e => { console.log('Stopped: ' + e.message); process.exit(1); });
