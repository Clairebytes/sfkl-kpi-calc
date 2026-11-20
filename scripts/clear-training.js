// After the managers' training (6 Nov 2026): clear the figures and evidence keyed in, and put every manager back on
// "first sign-in" (type the username, leave the password empty, choose their own password).
//   npm run training-check   → only lists what is there; changes nothing
//   npm run training-clear   → copies the database first, then clears it
// Kept: JDs, roles, KPIs, how each KPI is worked out, people, reporting lines, months, accounts and the activity log.
// Evidence files are moved to data/removed-<date>/evidence, not deleted.
const fs = require('fs'), path = require('path');
const { DatabaseSync, backup: copyDb } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const DATA = path.join(__dirname, '..', 'data');
const db = new DatabaseSync(path.join(DATA, 'kpi-calc.db'));
db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;');
const all = (sql, ...a) => db.prepare(sql).all(...a), one = (sql, ...a) => db.prepare(sql).get(...a);
const setting = (k, d) => { const r = one('SELECT value FROM settings WHERE key = ?', k); return r ? r.value : d; };
const say = (...x) => console.log(...x);

say(APPLY ? '=== CLEARING ===' : '=== CHECK ONLY — nothing is changed ===');

// 1. figures, per month → role → person
say('\n1. Figures keyed in');
const figs = all(`SELECT p.label AS month, p.closed_at, r.name AS role, e.name AS person, COUNT(*) AS n
  FROM results x JOIN periods p ON p.id = x.period_id JOIN measures m ON m.id = x.measure_id JOIN kpis k ON k.id = m.kpi_id JOIN roles r ON r.id = k.role_id
  LEFT JOIN employees e ON e.id = x.employee_id GROUP BY p.id, r.id, e.id ORDER BY p.start_date, r.name, e.name`);
// a long list is shown per role, so it still fits on the screen
const rows = figs.length <= 40 ? figs : Object.values(figs.reduce((o, f) => { const k = f.month + '|' + f.role, x = o[k] || (o[k] = { ...f, n: 0, people: 0 }); x.n += f.n; x.people++; return o; }, {}));
let month = '';
for (const f of rows) {
  if (f.month !== month) { month = f.month; say(`   ${month}${f.closed_at ? '  (CLOSED — will not be touched)' : ''}`); }
  say(`      ${f.role} · ${f.people ? f.people + ' people' : f.person || '(no person)'}: ${f.n}`);
}
const figTotal = figs.reduce((s, f) => s + f.n, 0);
say(`   Total: ${figTotal} figure(s)`);
const keyedBy = all(`SELECT who, COUNT(*) AS n, MIN(at) AS first, MAX(at) AS last FROM audit WHERE action IN ('Saved a figure', 'Deleted a figure') GROUP BY who ORDER BY n DESC`);
if (keyedBy.length) say('   Keyed in by (from the activity log): ' + keyedBy.map(k => `${k.who} ${k.n}× (${k.first.slice(0, 10)} to ${k.last.slice(0, 10)})`).join('; '));

// 2. evidence
say('\n2. Evidence attached');
const ev = all(`SELECT x.id, x.file_path, x.removed_at, x.uploaded_by, p.label AS month, p.closed_at, r.name AS role, e.name AS person
  FROM evidence x JOIN periods p ON p.id = x.period_id JOIN roles r ON r.id = x.role_id LEFT JOIN employees e ON e.id = x.employee_id ORDER BY p.start_date, r.name`);
const evGroups = {};
for (const x of ev) { const k = `${x.month} · ${x.role} · ${x.person || 'everyone in the role'} · by ${x.uploaded_by || 'unknown'}${x.removed_at ? ' (already removed)' : ''}`; evGroups[k] = (evGroups[k] || 0) + 1; }
for (const [k, n] of Object.entries(evGroups)) say(`      ${k}: ${n}`);
say(`   Total: ${ev.length} document(s)`);

const tickets = one('SELECT COUNT(*) AS n FROM tickets').n;
if (tickets) say(`\n   (Also ${tickets} helpdesk ticket(s) imported — these are NOT cleared.)`);

// 3. manager accounts
say('\n3. Manager accounts');
const keep = (() => { try { return JSON.parse(setting('first_login_keep', '[]')); } catch { return []; } })();
const mgrs = all(`SELECT id, username, name, must_change, active, last_login FROM users WHERE role = 'manager' ORDER BY name`);
const own = mgrs.filter(u => u.active && !u.must_change), kept = mgrs.filter(u => keep.includes(u.id));
say(`   First sign-in without a password is switched ${setting('first_login_open', '0') === '1' ? 'ON' : 'OFF'}`);
say(`   ${mgrs.filter(u => u.active).length} active manager account(s); ${mgrs.filter(u => u.active && u.must_change).length} already waiting for their first sign-in`);
say(`   Chose their own password already (will be asked to choose again): ${own.map(u => `${u.name} (${u.username})`).join(', ') || 'none'}`);
say(`   On "Always need their password": ${kept.map(u => u.name).join(', ') || 'nobody'}`);
const others = all(`SELECT name, username, role, must_change FROM users WHERE role <> 'manager' AND (name LIKE '%Hillary%' OR name LIKE '%Christine%' OR name LIKE '%Jonathan%' OR name LIKE '%Selina%')`);
for (const u of others) say(`   Note: ${u.name} (${u.username}) is a ${u.role} account — first sign-in without a password is for managers only, so this one is not changed.`);

if (!APPLY) { say('\nNothing was changed. If this list is right, run training-clear.'); process.exit(0); }

// --- clearing ---
(async () => {
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const backup = path.join(DATA, `kpi-calc.before-training-clear-${stamp}.db`);
// SQLite's own backup, page by page straight into data/ (VACUUM INTO needs temporary space the server doesn't have)
try { await copyDb(db, backup); }
catch (err) { try { fs.unlinkSync(backup); } catch { /* nothing was written */ } say(`\nNothing was cleared: the copy of the database could not be saved (${err.message}).`); process.exit(1); }
say(`\nCopy of the database saved: data/${path.basename(backup)} (${Math.round(fs.statSync(backup).size / 1024)} KB)`);

const now = new Date().toISOString();
let r, e, u;
db.exec('BEGIN');
try {
  r = db.prepare('DELETE FROM results WHERE period_id IN (SELECT id FROM periods WHERE closed_at IS NULL)').run().changes;
  e = db.prepare('DELETE FROM evidence WHERE period_id IN (SELECT id FROM periods WHERE closed_at IS NULL)').run().changes;
  u = db.prepare(`UPDATE users SET must_change = 1, failed = 0, locked_until = NULL WHERE role = 'manager' AND active = 1`).run().changes;
  db.prepare("INSERT INTO settings (key, value) VALUES ('first_login_keep', '[]') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  db.prepare("INSERT INTO settings (key, value) VALUES ('first_login_open', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
    .run(now, 'Server script', 'Cleared the training figures and evidence; managers back to first sign-in', `${r} figure(s), ${e} document(s), ${u} manager account(s)`);
  db.exec('COMMIT');
} catch (err) { db.exec('ROLLBACK'); say('Nothing was cleared: ' + err.message); process.exit(1); }

// the files go after the database change, so a failed clear leaves every document in place
const moveTo = path.join(DATA, `removed-${stamp.slice(0, 10)}`, 'evidence');
const open = x => !x.closed_at;
let moved = 0;
for (const x of ev.filter(open)) {
  if (!x.file_path || !fs.existsSync(x.file_path)) continue;
  fs.mkdirSync(moveTo, { recursive: true });
  fs.renameSync(x.file_path, path.join(moveTo, path.basename(x.file_path)));
  moved++;
}

say(`Cleared ${r} figure(s) and ${e} document(s) (${moved} file(s) moved to data/${path.relative(DATA, moveTo).replace(/\\/g, '/')}).`);
say(`${u} manager account(s) now just type their username and click Sign in, then choose their own password.`);
say('"Always need their password" is now empty, and first sign-in without a password is ON.');
say('Remember to switch it off on Users & access once the managers have chosen their passwords.');
})();
