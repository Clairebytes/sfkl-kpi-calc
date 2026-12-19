// Email notifications (Dec 2026): people are told by email when something of theirs moves on, so they don't have to keep checking.
//   - an employee sends their own figures      → their line manager: figures to check
//   - the manager approves / changes / sends back → the employee: ONE email with every KPI (approved / sent back / waiting)
//   - the line manager writes B and C and signs → the HOD (the line manager's manager): write D
//   - HR signs (after the HOD)                  → the employee: your scorecard is ready to read, answer E and sign
//   - final (Internal Audit signed last, from November 2026; before that the employee's agreeing signature) → the employee: your scorecard is final, with the score and level
//   - someone does not agree with their JD, or signs E with "I disagree" → their line manager and their HOD, for information
// Sent only when email is set up on the server (lib/mail.js) and the administrator has not switched notifications off
// (setting email_notify, on by default). Sent to the work email on the person's staff record (People).
// Several things for the same person within a minute (e.g. "Approve all") go out as ONE email, not one per KPI.
const { db, getSetting } = require('./db');
const mail = require('./mail');

const URL = () => (process.env.APP_URL || 'https://kpi.savannafibre.net').replace(/\/$/, '');
const on = () => mail.on() && getSetting('email_notify', '1') === '1';
const WAIT = +process.env.NOTIFY_WAIT_MS || 45e3; // NOTIFY_WAIT_MS only for tests
const pending = new Map();

// the work email and first name of a person on People (active only)
const person = id => db.prepare('SELECT id, name, email, reports_to FROM employees WHERE id = ? AND active = 1').get(+id) || null;
const first = name => String(name || '').split(' ')[0];

// add one line to an email that goes out shortly; the same key within WAIT adds to the same email
function queue(key, to, subject, intro, line, link) {
  if (!on() || !to || !to.email) return;
  let q = pending.get(key);
  if (!q) {
    q = { to, subject, intro, link, lines: [] };
    pending.set(key, q);
    const t = setTimeout(() => flush(key), WAIT); if (t.unref) t.unref();
  }
  if (line && !q.lines.includes(line)) q.lines.push(line);
}
function flush(key) {
  const q = pending.get(key); pending.delete(key);
  if (!q) return;
  const body = `Hello ${first(q.to.name)},\n\n${q.intro}\n${q.lines.length ? '\n' + q.lines.map(l => `  • ${l}`).join('\n') + '\n' : ''}` +
    `\nOpen the KPI system: ${URL()}/${q.link || ''}\n\nThis email was sent by the SFKL KPI System. Please do not reply to it.\nSavanna Fibre (Kenya) Limited · KPI & Performance`;
  mail.send(q.to.email, q.subject, body).catch(e => console.error('notify:', e.message));
}

const periodLabel = id => (db.prepare('SELECT label FROM periods WHERE id = ?').get(+id) || {}).label || '';

// an employee sent figures from their own form → their line manager
function figuresSent(periodId, empId, kpi) {
  const e = person(empId); if (!e || !e.reports_to) return;
  const boss = person(e.reports_to), m = periodLabel(periodId);
  queue(`sent:${boss && boss.id}:${e.id}:${periodId}`, boss, `${e.name} sent ${m} figures for you to check`,
    `${e.name} sent their ${m} figures and evidence for you to check. Approve them, change and approve them, or send them back with a reason:`,
    `KPI ${kpi.no} ${kpi.name}`, '#team/figures');
}
// the manager answered figures an employee sent → the employee: ONE email for all their KPIs (17 Dec 2026, HR: "one email
// instead of many, showing KPI 1 approved, KPI 2 not approved, KPI 3 approved"). Each answer only notes the person and month
// (kept in the database, so a restart loses nothing); the email goes out once nothing they sent is still waiting for an answer
// and no answer has come for CHECKED_QUIET (a manager correcting their mind in between is one email), or — if some KPIs are
// still unanswered — after CHECKED_MAX with no new answer. It lists every KPI of their role, as it stands when it is sent.
const CHECKED_QUIET = +process.env.NOTIFY_CHECKED_QUIET_MS || 2 * 60e3, CHECKED_MAX = +process.env.NOTIFY_CHECKED_MAX_MS || 30 * 60e3;
db.exec(`CREATE TABLE IF NOT EXISTS notify_checked (period_id INTEGER NOT NULL, employee_id INTEGER NOT NULL, by_names TEXT, first_at TEXT NOT NULL,
  last_at TEXT NOT NULL, PRIMARY KEY (period_id, employee_id))`);
function figuresChecked(periodId, empId, kpi, action, note, byName) {
  if (!on()) return;
  const e = person(empId); if (!e || !e.email) return;
  const was = db.prepare('SELECT by_names FROM notify_checked WHERE period_id = ? AND employee_id = ?').get(+periodId, e.id);
  const names = [...new Set([...JSON.parse((was && was.by_names) || '[]'), byName || 'Your line manager'])];
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO notify_checked (period_id, employee_id, by_names, first_at, last_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(period_id, employee_id) DO UPDATE SET by_names = excluded.by_names, last_at = excluded.last_at`).run(+periodId, e.id, JSON.stringify(names), at, at);
}
// the email: every KPI of their role, what happened to it
function checkedMail(periodId, e, names) {
  const own = require('./own'), m = periodLabel(periodId);
  const role = db.prepare('SELECT role_id FROM employees WHERE id = ?').get(e.id) || {};
  const ks = role.role_id ? db.prepare('SELECT id, no, name FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(role.role_id) : [];
  const rv = own.reviewsFor(periodId, [e.id])[e.id] || {};
  const n = { approved: 0, rejected: 0, waiting: 0 };
  const lines = ks.map(k => { const x = rv[k.id]; if (x && n[x.state] != null) n[x.state]++;
    const what = !x ? 'Not sent yet'
      : x.state === 'approved' ? (x.changes && x.changes.length ? `✓ Approved, with a change: ${x.changes.map(c => `${c.from ?? '—'} → ${c.to}`).join('; ')}` : '✓ Approved')
      : x.state === 'rejected' ? `✕ Not approved — sent back to correct${x.note ? `: "${x.note}"` : ''}`
      : '⏳ Still waiting for an answer';
    return `KPI ${k.no} ${k.name}: ${what}${x && x.state === 'approved' && x.note ? ` (comment: "${x.note}")` : ''}`; });
  const who = names.length ? names.join(' and ') : 'Your line manager';
  const subject = `Your ${m} figures were checked: ${[n.approved && `${n.approved} approved`, n.rejected && `${n.rejected} sent back`, n.waiting && `${n.waiting} still waiting`].filter(Boolean).join(', ') || 'see the result'}`;
  const next = n.rejected ? `\nPlease correct the ${n.rejected === 1 ? 'KPI' : `${n.rejected} KPIs`} sent back and send ${n.rejected === 1 ? 'it' : 'them'} again from My figures & evidence.\n` : '';
  const body = `Hello ${first(e.name)},\n\n${who} checked the ${m} figures you sent. Here is where each of your KPIs stands:\n\n${lines.map(l => `  • ${l}`).join('\n')}\n${next}` +
    `\nAn approved figure now counts on your scorecard.\n\nOpen the KPI system: ${URL()}/#mine/figures\n\nThis email was sent by the SFKL KPI System. Please do not reply to it.\nSavanna Fibre (Kenya) Limited · KPI & Performance`;
  return { subject, body, waiting: n.waiting };
}
// every minute: send the emails that are ready (force: send everything now — tests)
function checkedTick(force = false) {
  if (!on()) return 0;
  let sent = 0;
  for (const row of db.prepare('SELECT * FROM notify_checked').all()) {
    try {
      const e = person(row.employee_id), quiet = Date.now() - Date.parse(row.last_at);
      if (!e || !e.email) { db.prepare('DELETE FROM notify_checked WHERE period_id = ? AND employee_id = ?').run(row.period_id, row.employee_id); continue; }
      const x = checkedMail(row.period_id, e, JSON.parse(row.by_names || '[]'));
      if (!force && !(quiet >= CHECKED_MAX || (!x.waiting && quiet >= CHECKED_QUIET))) continue;
      db.prepare('DELETE FROM notify_checked WHERE period_id = ? AND employee_id = ?').run(row.period_id, row.employee_id);
      mail.send(e.email, x.subject, x.body).catch(err => console.error('notify:', err.message));
      sent++;
    } catch (err) { console.error('notify (checked):', err.message); }
  }
  return sent;
}
{ const t = setInterval(() => checkedTick(), 60e3); if (t.unref) t.unref(); }
// the line manager wrote B and C and signed → the HOD (the head of the person's department) writes D
function hodToWrite(periodId, empId, hodId, byName) {
  const e = person(empId), h = person(hodId); if (!e || !h) return;
  const m = periodLabel(periodId), roleId = require('./month').roleOf(periodId, empId);
  queue(`hod:${h.id}:${e.id}:${periodId}`, h, `${e.name}'s ${m} scorecard is ready for your recommendation (D)`,
    `${byName || 'The line manager'} has written comments B and C on ${e.name}'s ${m} scorecard and signed it. As HOD, please check the figures, the evidence and the comments, then write D (your final recommendation) and sign. HR signs next, then ${first(e.name)} answers last.`,
    null, roleId ? `#card/${periodId}/${roleId}/${e.id}` : '#team');
}
// the line manager signed B and C before the employee wrote their self-reflection (A) → the employee is asked to write it
function writeSelf(periodId, empId, byName) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId);
  queue(`self:${e.id}:${periodId}`, e, `Please write your ${m} self-reflection (A)`,
    `${byName || 'Your line manager'} has written comments B and C on your ${m} scorecard. You have not written your self-reflection (A) yet. Please write it now — your main achievements, the challenges you met, and any tools or support you need. The HOD and HR read it with your scorecard. You can add it any time before you sign your scorecard.`,
    null, `#mine/${periodId}`);
}
// HR signed (after the line manager and the HOD) → the employee reads, answers E and signs last
function readyToSign(periodId, empId, byName) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId);
  queue(`sign:${e.id}:${periodId}`, e, `Your ${m} scorecard is ready to read and sign`,
    `Your line manager (B and C), the HOD (D) and HR${byName ? ` (${byName})` : ''} have signed your ${m} scorecard. Please read it and the comments, answer E (do you agree with the rating?), then sign it. If you agree, Internal Audit checks the evidence and signs last, and then it is final. If you disagree, write your reasons in E: HR follows it up.`,
    (c => c && c.appeal_by ? `You may disagree or appeal until ${c.appeal_by} (5 working days from HR's signature).` : null)(require('./review').get(periodId, empId)), `#mine/${periodId}`);
}
// the scorecard is final: Internal Audit signed last (or, in months before Internal Audit signs, the employee agreed)
function finalCard(periodId, empId) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId);
  let line = null;
  try {
    const month = require('./month'), roleId = month.roleOf(periodId, empId), s = roleId && month.scores(periodId, roleId), p = s && s.people.find(x => x.id === e.id);
    if (p && p.rating) line = `Score: ${Math.round(p.earned * 10) / 10} out of 100 — Level ${p.rating.level} of 5, ${p.rating.label}`;
  } catch { /* the email still says it is final */ }
  queue(`final:${e.id}:${periodId}`, e, `Your ${m} scorecard is final`,
    `Your ${m} KPI scorecard has been signed by your line manager, the HOD, HR and you${require('./review').iaNeeded(db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId)) ? ', and Internal Audit has verified the evidence' : ''}, so it is now final.`, line, `#mine/${periodId}`);
}

// someone does not agree with their JD (lib/jdack.js) or with their rating (lib/review.js, E) → their line manager and their HOD
// (the head of the department, lib/review.js hodOf), for information: HR follows it up (19 Dec 2026, the user). One email each,
// and one only when the line manager is also the HOD.
function bosses(e) {
  const ids = [e.reports_to, require('./review').hodOf(e.id)].filter(Boolean);
  return [...new Set(ids)].map(person).filter(b => b && b.id !== e.id).map(b => ({ b, lm: b.id === e.reports_to }));
}
const reasonLine = r => `Their reason: "${String(r || '').replace(/\s+/g, ' ').trim().slice(0, 600)}"`;
function jdDisagreed(empId, jd, reason) {
  const e = person(empId); if (!e || !jd) return;
  for (const { b, lm } of bosses(e))
    queue(`jdno:${b.id}:${e.id}`, b, `${e.name} does not agree with their JD (${jd.role})`,
      `${e.name}${lm ? ', who reports to you,' : ', in your department,'} read the job description for ${jd.role}${jd.version ? ` (version ${jd.version})` : ''} and does not agree with it. HR has been told and follows it up: HR replies to them, or uploads a corrected JD. This email is for your information — you may want to talk to ${first(e.name)} about it.`,
      reasonLine(reason), '#team/jds');
}
function ratingDisagreed(periodId, empId, reason) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId), roleId = require('./month').roleOf(periodId, empId);
  for (const { b, lm } of bosses(e))
    queue(`rateno:${b.id}:${e.id}:${periodId}`, b, `${e.name} does not agree with their ${m} rating`,
      `${e.name}${lm ? ', who reports to you,' : ', in your department,'} signed their ${m} scorecard and ticked "I disagree" in E (response to the rating). HR has been told and follows it up: either the rating stands, or the scorecard comes back to the line manager to change (every signature is then taken back). This email is for your information.`,
      reasonLine(reason), roleId ? `#card/${periodId}/${roleId}/${e.id}` : '#team');
}

// HR followed up a disagreement with the rating (lib/review.js) → the employee; when sent back, their line manager too
function hrReplied(periodId, empId, outcome, text, byName) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId), back = outcome === 'back';
  queue(`hrreply:${e.id}:${periodId}`, e, `HR has replied about your ${m} rating`,
    `${byName || 'HR'} followed up your disagreement with your ${m} rating. ${back ? 'Your scorecard goes back to your line manager to change. Once they, the HOD and HR have signed it again, read it and sign it again.' : 'The rating stands. Internal Audit checks the evidence and signs last; then your scorecard is final.'}

HR's reply:`, text, `#mine/${periodId}`);
  if (back && e.reports_to) { const boss = person(e.reports_to);
    queue(`hrback:${boss && boss.id}:${e.id}:${periodId}`, boss, `${e.name}'s ${m} scorecard is back with you`,
      `${e.name} did not agree with their ${m} rating. ${byName || 'HR'} followed it up and sent the scorecard back to you: every signature is taken back. Change comments B and C (or the figures) as agreed, then sign again. The HOD, HR and ${first(e.name)} sign after you.

HR's reply:`, text, '#team'); }
}

module.exports = { jdDisagreed, ratingDisagreed, writeSelf, on, figuresSent, figuresChecked, checkedTick, checkedMail, hodToWrite, readyToSign, finalCard, hrReplied, _flushAll: () => [...pending.keys()].forEach(flush) };
