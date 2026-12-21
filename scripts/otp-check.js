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

// Other people: type their name or username in "Specify parameters" (several: separate with commas), e.g. Timothy Makumi
const who = process.argv.slice(2).join(' ').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
say('Also looking for:', who.length ? who.join(' | ') : '(nobody else — type a name in "Specify parameters")');
const like = who.map(() => "(lower(name) LIKE ? OR lower(username) LIKE ?)").join(' OR ');
const likeArgs = who.flatMap(w => ['%' + w + '%', '%' + w + '%']);
const emps = who.length ? db.prepare(`SELECT id, name, email, active FROM employees WHERE ${who.map(() => "lower(name) LIKE ?").join(' OR ')}`).all(...who.map(w => '%' + w + '%')) : [];
for (const e of emps) say(`  staff record #${e.id} ${e.name}, ${e.active ? 'active' : 'NOT active'}, email ${e.email || '(none)'}`);
// every code asked for in the last 2 hours with an email like the name (also emails on nobody's staff record: those get no code)
for (const c of who.length ? db.prepare(`SELECT email, kind, created_at, sends, used, code_hash IS NOT NULL real FROM login_codes WHERE ${who.flatMap(w => w.split(/\s+/)).map(() => 'lower(email) LIKE ?').join(' OR ')} ORDER BY created_at DESC LIMIT 10`).all(...who.flatMap(w => w.split(/\s+/)).map(w => '%' + w + '%')) : [])
  say(`  code asked ${c.created_at.slice(0, 19)} for ${c.email}: ${c.real ? `code emailed ${c.sends}×, ${c.used ? 'USED' : 'not used'}` : 'NOT SENT — no active staff record or account has this email'}`);
const where = (cols.includes('protected') ? "protected = 1 OR " : '') + (who.length ? "lower(name) LIKE '%claire%' OR lower(username) LIKE '%claire%' OR " + like : "lower(name) LIKE '%claire%' OR lower(username) LIKE '%claire%'")
  + (emps.length ? ` OR employee_id IN (${emps.map(e => e.id).join(',')})` : '');
const us = db.prepare(`SELECT * FROM users WHERE ${where} ORDER BY id`).all(...likeArgs);
say('\nAccounts:');
for (const u of us) {
  const to = emailOf(u);
  const n = to ? db.prepare('SELECT COALESCE(SUM(sends), 0) n FROM login_codes WHERE email = ? AND created_at > ?').get(to, since(1)).n : 0;
  say(`  #${u.id} ${u.username} — ${u.name}, ${u.role}${u.protected ? ', OWNER' : ''}, ${u.active ? 'active' : 'TURNED OFF'}, password ${u.pass_hash ? 'set' : 'NONE (code only)'}`
    + `, wrong tries ${u.failed}${u.locked_until && Date.parse(u.locked_until) > Date.now() ? `, LOCKED until ${u.locked_until}` : ''}, last sign-in ${u.last_login || 'never'}`);
  say(`      code goes to: ${to || '(no email — no code is asked)'}   codes sent to it in the last hour: ${n} of 5`);
  if (to) for (const c of db.prepare('SELECT kind, created_at, expires_at, sends, tries, used FROM login_codes WHERE email = ? OR user_id = ? ORDER BY created_at DESC LIMIT 6').all(to, u.id))
    say(`        code ${c.created_at.slice(0, 19)} (${c.kind}): emailed ${c.sends}×, wrong tries ${c.tries}, ${c.used ? 'USED' : Date.parse(c.expires_at) < Date.now() ? 'expired unused' : 'still open'}`);
}

const ids = us.map(u => u.id), names = us.map(u => u.name);
const mine = db.prepare(`SELECT at, who, action, detail FROM audit WHERE at > ? AND (user_id IN (${ids.map(() => '?').join(',') || 'NULL'}) OR who IN (${names.map(() => '?').join(',') || 'NULL'}) OR lower(detail) LIKE '%claire%'${who.map(() => " OR lower(detail) LIKE ? OR lower(who) LIKE ?").join('')}) ORDER BY id DESC LIMIT 30`).all(since(72), ...ids, ...names, ...likeArgs);
say(`\nTheir activity, last 3 days (newest first, ${mine.length}):`);
for (const r of mine) say(`  ${r.at.slice(0, 19)}  ${r.who || ''}: ${r.action}${r.detail ? ' — ' + r.detail : ''}`);

const tally = db.prepare("SELECT action, COUNT(*) n, MAX(at) last FROM audit WHERE at > ? AND (action LIKE '%code%' OR action LIKE 'Sign-in%' OR action LIKE 'Password right%') GROUP BY action ORDER BY n DESC").all(since(24));
say('\nEveryone, last 24 hours:');
for (const r of tally) say(`  ${r.n} × ${r.action}   (last ${r.last.slice(0, 19)})`);
const fails = db.prepare("SELECT at, who, detail FROM audit WHERE action LIKE '%could not be emailed%' AND at > ? ORDER BY id DESC LIMIT 8").all(since(72));
const bad = db.prepare("SELECT at, who, action, detail FROM audit WHERE (action LIKE 'Sign-in failed%' OR action LIKE '%wrong%' OR action LIKE '%locked%') AND at > ? ORDER BY id DESC LIMIT 8").all(since(24));
say(`\nFailed sign-ins, last 24 hours (${bad.length}):`);
for (const r of bad) say(`  ${r.at.slice(0, 19)}  ${r.who || ''}: ${r.action}${r.detail ? ' — ' + r.detail : ''}`);
say(`\nLatest "could not be emailed", last 3 days (${fails.length} shown, max 8):`);
for (const r of fails) say(`  ${r.at.slice(0, 19)}  ${r.who || ''}: ${r.detail || ''}`);

if (!mail.on()) process.exit(0);
mail.mailer().verify().then(() => say(`\nMailbox sign-in WORKS (${process.env.SMTP_USER}).`))
  .catch(e => { say(`\nMailbox sign-in FAILED: ${mail.why(e)}`); process.exitCode = 1; })
  .finally(() => say('\nSend this to Claude.'));
