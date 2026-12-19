// 18 Dec 2026: Claire (the owner account) could not get a sign-in code. This only LOOKS; nothing is changed.
//   npm run otp-check   (cPanel → Setup Node.js App → Run JS script)
// Shows the owner / Claire accounts and the email their code goes to, the recent sign-in lines for them, every recent
// "could not be emailed" line, how many codes went to that email in the last hour (5 an hour is the limit), and whether
// the app can sign in to the noreply@ mailbox.
const { db } = require('../lib/db');
const mail = require('../lib/mail');
const say = (...x) => console.log(...x);
const since = h => new Date(Date.now() - h * 3600e3).toISOString();
const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
const emailOf = u => (cols.includes('email') && u.email) || (u.employee_id && (db.prepare('SELECT email FROM employees WHERE id = ?').get(u.employee_id) || {}).email) || null;

say('=== CHECK ONLY — nothing is changed ===  now', new Date().toISOString(), '(UTC)\n');
say('Email set up (SMTP_HOST):', mail.on() ? `yes (${process.env.SMTP_HOST}:${process.env.SMTP_PORT || 465}, from ${process.env.SMTP_USER})` : 'NO');

const where = cols.includes('protected') ? "protected = 1 OR lower(name) LIKE '%claire%' OR lower(username) LIKE '%claire%'" : "lower(name) LIKE '%claire%' OR lower(username) LIKE '%claire%'";
const us = db.prepare(`SELECT * FROM users WHERE ${where} ORDER BY id`).all();
say('\nAccounts:');
for (const u of us) {
  const to = emailOf(u);
  const n = to ? db.prepare('SELECT COALESCE(SUM(sends), 0) n FROM login_codes WHERE email = ? AND created_at > ?').get(to, since(1)).n : 0;
  say(`  #${u.id} ${u.username} — ${u.name}, ${u.role}${u.protected ? ', OWNER' : ''}, ${u.active ? 'active' : 'TURNED OFF'}, password ${u.pass_hash ? 'set' : 'NONE (code only)'}`
    + `, wrong tries ${u.failed}${u.locked_until && Date.parse(u.locked_until) > Date.now() ? `, LOCKED until ${u.locked_until}` : ''}, last sign-in ${u.last_login || 'never'}`);
  say(`      code goes to: ${to || '(no email — no code is asked)'}   codes sent to it in the last hour: ${n} of 5`);
}

const ids = us.map(u => u.id), names = us.map(u => u.name);
const mine = db.prepare(`SELECT at, who, action, detail FROM audit WHERE at > ? AND (user_id IN (${ids.map(() => '?').join(',') || 'NULL'}) OR who IN (${names.map(() => '?').join(',') || 'NULL'}) OR lower(detail) LIKE '%claire%') ORDER BY id DESC LIMIT 25`).all(since(72), ...ids, ...names);
say(`\nTheir activity, last 3 days (newest first, ${mine.length}):`);
for (const r of mine) say(`  ${r.at.slice(0, 19)}  ${r.who || ''}: ${r.action}${r.detail ? ' — ' + r.detail : ''}`);

const tally = db.prepare("SELECT action, COUNT(*) n, MAX(at) last FROM audit WHERE at > ? AND (action LIKE '%code%' OR action LIKE 'Sign-in%' OR action LIKE 'Password right%') GROUP BY action ORDER BY n DESC").all(since(24));
say('\nEveryone, last 24 hours:');
for (const r of tally) say(`  ${r.n} × ${r.action}   (last ${r.last.slice(0, 19)})`);
const fails = db.prepare("SELECT at, who, detail FROM audit WHERE action LIKE '%could not be emailed%' AND at > ? ORDER BY id DESC LIMIT 8").all(since(72));
say(`\nLatest "could not be emailed", last 3 days (${fails.length} shown, max 8):`);
for (const r of fails) say(`  ${r.at.slice(0, 19)}  ${r.who || ''}: ${r.detail || ''}`);

if (!mail.on()) process.exit(0);
mail.mailer().verify().then(() => say(`\nMailbox sign-in WORKS (${process.env.SMTP_USER}).`))
  .catch(e => { say(`\nMailbox sign-in FAILED: ${mail.why(e)}`); process.exitCode = 1; })
  .finally(() => say('\nSend this to Claude.'));
