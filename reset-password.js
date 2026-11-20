// Forgotten password, when nobody who can reset it on the screens can sign in (e.g. the only administrator).
// Run it on the computer the KPI system runs on — having this computer's files is what allows it:
//   node reset-password.js            (or double-click reset-password.bat)
// It asks for the username and a new password (not shown as you type), signs that person out everywhere,
// unlocks the account, and notes the reset in the activity log. Nothing is sent anywhere.
const readline = require('readline');
const crypto = require('crypto');
const { db } = require('./lib/db');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let hidden = false;
rl._writeToOutput = s => rl.output.write(hidden && !/^\r?\n$/.test(s) ? (/^\r/.test(s) ? '' : '*'.repeat(s.length)) : s);
const ask = (q, hide = false) => new Promise(res => { hidden = false; rl.output.write(q); hidden = hide; rl.question('', a => { hidden = false; res(a); }); });

(async () => {
  const users = db.prepare('SELECT username, name, role, active FROM users ORDER BY role, name').all();
  if (!users.length) { console.log('There are no accounts yet. Open the KPI system and set up the first administrator.'); return rl.close(); }
  console.log('\nAccounts:'); for (const u of users) console.log(`  ${u.username.padEnd(20)} ${u.name} (${u.role})${u.active ? '' : ' — access off'}`);
  const username = (await ask('\nUsername to reset: ')).trim().toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u) { console.log('No account with that username. Nothing was changed.'); return rl.close(); }
  const pw = await ask('New password (at least 8 characters): ', true);
  const again = await ask('\nType it again: ', true);
  console.log('');
  if (pw !== again) { console.log('The two passwords are not the same. Nothing was changed.'); return rl.close(); }
  if (pw.length < 8) { console.log('Use at least 8 characters. Nothing was changed.'); return rl.close(); }
  if (pw.toLowerCase().includes(username)) { console.log('Do not put the username in the password. Nothing was changed.'); return rl.close(); }
  const salt = crypto.randomBytes(16);
  db.prepare('UPDATE users SET pass_hash = ?, must_change = 0, failed = 0, locked_until = NULL, active = 1 WHERE id = ?')
    .run(`scrypt$${salt.toString('hex')}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`, u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, ?, ?, ?, ?)').run(new Date().toISOString(), u.id, u.name, 'Password reset on the server computer', `username "${u.username}"`);
  console.log(`Done. ${u.name} can now sign in with the new password. They were signed out everywhere.`);
  rl.close();
})();
