// 16 Dec 2026: D moved to the head of the department (update34). Two November scorecards had already been submitted by their line
// manager (B and C) before that, so their new HOD — Timothy Makumi Nyaga — never got the "write D" email. This sends it, once.
//   npm run tell-hod        (cPanel → Setup Node.js App → Run JS script) — only LOOKS: who, which scorecards, the email
//   npm run tell-hod-send   — sends the one email to Timothy
// It sends only for scorecards whose line manager has signed, whose D is not signed yet, and whose HOD is Timothy.
const review = require('../lib/review'), mail = require('../lib/mail');
const { db } = require('../lib/db');
const SEND = process.argv.includes('--send');
const URL = (process.env.APP_URL || 'https://kpi.savannafibre.net').replace(/\/$/, '');
const say = (...x) => console.log(...x);

const one = n => db.prepare("SELECT id, name, email FROM employees WHERE active = 1 AND name LIKE ?").all(`%${n}%`);
const [hod] = one('Timothy Makumi Nyaga');
const p = db.prepare("SELECT id, label FROM periods WHERE label = 'November 2026'").get();
if (!hod || !p) { say('Not found:', !hod ? 'Timothy Makumi Nyaga' : 'November 2026'); process.exit(1); }
const people = ['Claire Wambui', 'Lynnete Wangechi'].flatMap(one);
const ready = [];
for (const e of people) {
  const c = review.get(p.id, e.id) || {}, h = review.hodOf(e.id);
  const roleId = require('../lib/month').roleOf(p.id, e.id);
  const ok = !!c.mgr_signed_at && !c.hod_signed_at && h === hod.id;
  say(`${e.name}: line manager signed ${c.mgr_signed_at ? 'yes, by ' + c.mgr_signed_by : 'NO'}; D signed ${c.hod_signed_at ? 'YES' : 'no'}; HOD now ${review.nameOf(h)} → ${ok ? 'include' : 'SKIP'}`);
  if (ok) ready.push({ e, by: c.mgr_signed_by, link: roleId ? `#card/${p.id}/${roleId}/${e.id}` : '#team' });
}
say(`\nTo: ${hod.name} <${hod.email || 'NO EMAIL ON HIS STAFF RECORD'}>`);
if (!ready.length) { say('Nothing to send.'); process.exit(0); }
const names = ready.map(x => x.e.name);
const subject = `${names.join(' and ')}: ${p.label} scorecards ready for your recommendation (D)`;
const body = `Hello ${hod.name.split(' ')[0]},

The scorecards below have been written and signed by the line manager (comments B and C). As head of the department (HOD), please check the figures, the evidence and the comments, then write D (your final recommendation) and sign. HR signs next, then the employee answers E and signs last.

${ready.map(x => `  • ${x.e.name} — B and C by ${x.by || 'the line manager'}: ${URL}/${x.link}`).join('\n')}

These came to you because the HOD who writes D is now the head of the person's department.

Open the KPI system: ${URL}/#team

This email was sent by the SFKL KPI System. Please do not reply to it.
Savanna Fibre (Kenya) Limited · KPI & Performance`;
say(`Subject: ${subject}\n\n${body}\n`);
if (!SEND) { say('Only looked. To send it: npm run tell-hod-send'); process.exit(0); }
if (!mail.on()) { say('Email is not set up on this server (SMTP_HOST missing) — not sent.'); process.exit(1); }
if (!hod.email) { say('Timothy has no email on his staff record — not sent.'); process.exit(1); }
mail.send(hod.email, subject, body).then(() => say(`SENT to ${hod.email} at ${new Date().toISOString()}`)).catch(e => { say('NOT SENT:', mail.why ? mail.why(e) : e.message); process.exit(1); });
