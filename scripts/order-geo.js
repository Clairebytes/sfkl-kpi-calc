// 6 Nov 2026: Teresa's team list (Geo-Marketing) shows Samuel and his people first, then Caroline and hers,
// instead of A–Z. Sets employees.sort_order for the two; everyone else stays A–Z.
//   npm run order-check   → only shows what would change
//   npm run order-apply   → changes it
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const ORDER = ['SFKL0029', 'SFKL0032']; // Samuel Mwaura Mungai, then Caroline Wangari Muriithi
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'kpi-calc.db'));
db.exec('PRAGMA busy_timeout = 10000;');
const say = (...x) => console.log(...x);
// the app adds this column when it starts; added here too in case the script runs first
if (!db.prepare('PRAGMA table_info(employees)').all().some(c => c.name === 'sort_order')) {
  if (!APPLY) { say('The app has not been restarted with the new files yet: restart it, then run order-check again.'); process.exit(1); }
  db.exec('ALTER TABLE employees ADD COLUMN sort_order INTEGER');
}

say(APPLY ? '=== CHANGING ===' : '=== CHECK ONLY — nothing is changed ===');
const people = ORDER.map(no => db.prepare(`SELECT e.id, e.name, e.staff_no, e.reports_to, b.name AS boss,
  (SELECT COUNT(*) FROM employees x WHERE x.reports_to = e.id AND x.active = 1) AS team FROM employees e LEFT JOIN employees b ON b.id = e.reports_to WHERE UPPER(e.staff_no) = ? AND e.active = 1`).get(no));
if (people.some(p => !p)) { say('PROBLEM: one of them is not on the staff list. Nothing was changed. Send this to Claude.'); process.exit(1); }
if (people[0].reports_to !== people[1].reports_to) { say(`PROBLEM: they no longer report to the same person (${people.map(p => `${p.name} → ${p.boss}`).join('; ')}). Nothing was changed. Send this to Claude.`); process.exit(1); }
people.forEach((p, i) => say(`   ${i + 1}. ${p.name} (${p.staff_no}) and the ${p.team} people under them`));
say(`   in ${people[0].boss}'s team list.`);
if (!APPLY) { say('\nNothing was changed. If this is right, run order-apply.'); process.exit(0); }
db.exec('BEGIN');
people.forEach((p, i) => db.prepare('UPDATE employees SET sort_order = ? WHERE id = ?').run(i + 1, p.id));
db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
  .run(new Date().toISOString(), 'Server script', 'Set the order of a team list', `${people[0].boss}: ${people.map(p => p.name).join(', then ')}`);
db.exec('COMMIT');
say(`\nDone. ${people[0].boss} sees ${people[0].name.split(' ')[0]}'s team first, then ${people[1].name.split(' ')[0]}'s. Press Ctrl+Shift+R on the page.`);
