// 7 Nov 2026: make one Administrator account the hidden "owner" account.
// On every screen it stays an ordinary Administrator — nothing tells anyone it is different. But in the system:
//   - no other administrator can switch it off, reset its password, change its role, or remove it;
//     if they try, they are told it is done (and it drops off the user list) while the account keeps working;
//   - only the owner account can add or remove other administrators;
//   - it is never locked out by wrong passwords.
// Run it again any time to put the account back on the list after someone "removed" it.
//   npm run super-check            → shows what would change (changes nothing)
//   npm run super-apply            → makes it the owner account (defaults to the only admin, else name one)
//   npm run super-apply -- claire  → names the account (its username) to make the owner
const path = require('path');
const { DatabaseSync, backup } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const arg = process.argv.slice(2).find(a => !a.startsWith('-'));         // an optional username
const db = new DatabaseSync(path.join(__dirname, '..', 'data', 'kpi-calc.db'));
db.exec('PRAGMA busy_timeout = 10000;');
const say = (...x) => console.log(...x);

// the column the app adds on start; added here too in case this runs first
if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'protected')) {
  if (!APPLY) { say('The app has not been restarted with the new files yet: restart it, then run super-check again.'); process.exit(1); }
  db.exec('ALTER TABLE users ADD COLUMN protected INTEGER');
}

say(APPLY ? '=== MAKING THE OWNER ACCOUNT ===' : '=== CHECK ONLY — nothing is changed ===');
const already = db.prepare('SELECT username, name, protected FROM users WHERE protected IN (1, 2)').all();
if (already.length) say(`Already owner account(s): ${already.map(a => `${a.name} (${a.username})${a.protected === 2 ? ' — hidden from the list right now' : ''}`).join('; ')}`);

const admins = db.prepare("SELECT id, username, name FROM users WHERE role = 'admin' AND active = 1 ORDER BY name").all();
let target;
if (arg) {
  target = admins.find(a => a.username === String(arg).trim().toLowerCase());
  if (!target) { say(`PROBLEM: no active Administrator has the username "${arg}". Active admins: ${admins.map(a => a.username).join(', ') || 'none'}. Nothing was changed.`); process.exit(1); }
} else if (admins.length === 1) {
  target = admins[0];
} else {
  say(`There ${admins.length === 0 ? 'are no active administrators' : `are ${admins.length} administrators (${admins.map(a => a.username).join(', ')})`}: run super-apply with the username, e.g. npm run super-apply -- ${admins[0] ? admins[0].username : 'username'}. Nothing was changed.`);
  process.exit(admins.length === 1 ? 0 : 1);
}

say(`\nOwner account → ${target.name} (${target.username})`);
if (!APPLY) { say('\nNothing was changed. If this is right, run super-apply.'); process.exit(0); }

const copy = path.join(__dirname, '..', 'data', `kpi-calc.before-super-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.db`);
backup(db, copy).then(() => {
  say(`Copy of the database saved: data/${path.basename(copy)}`);
  db.exec('BEGIN');
  db.prepare('UPDATE users SET protected = 1, failed = 0, locked_until = NULL WHERE id = ?').run(target.id);
  db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, NULL, ?, ?, ?)')
    .run(new Date().toISOString(), 'Server script', 'Set the owner account', `${target.name} (${target.username})`);
  db.exec('COMMIT');
  say(`\nDone. ${target.name} is now the owner account — an ordinary Administrator on screen, protected underneath.`);
}).catch(e => { say('Stopped before any change: ' + e.message); process.exit(1); });
