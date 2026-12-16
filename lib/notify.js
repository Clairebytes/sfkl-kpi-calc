// Email notifications (Dec 2026): people are told by email when something of theirs moves on, so they don't have to keep checking.
//   - an employee sends their own figures      → their line manager: figures to check
//   - the manager approves / changes / sends back → the employee: what happened to each KPI
//   - the line manager writes B and C and signs → the HOD (the line manager's manager): write D
//   - HR signs (after the HOD)                  → the employee: your scorecard is ready to read, answer E and sign
//   - the employee signs last, agreeing (final) → the employee: your scorecard is final, with the score and level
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
// the manager answered figures an employee sent → the employee
function figuresChecked(periodId, empId, kpi, action, note, byName) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId);
  const what = action === 'reject' ? `sent back to correct${note ? `: "${note}"` : ''}` : action === 'changed' ? 'changed and approved' : 'approved';
  queue(`checked:${e.id}:${periodId}`, e, `Your ${m} figures were checked`,
    `${byName || 'Your line manager'} checked the ${m} figures you sent:`, `KPI ${kpi.no} ${kpi.name}: ${what}`, '#mine/figures');
}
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
    `Your line manager (B and C), the HOD (D) and HR${byName ? ` (${byName})` : ''} have signed your ${m} scorecard. Please read it and the comments, answer E (do you agree with the rating?), then sign it. If you agree, it is then final. If you disagree, write your reasons in E: HR follows it up.`,
    (c => c && c.appeal_by ? `You may disagree or appeal until ${c.appeal_by} (5 working days from HR's signature).` : null)(require('./review').get(periodId, empId)), `#mine/${periodId}`);
}
// the employee signed last, agreeing with the rating → the scorecard is final
function finalCard(periodId, empId) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId);
  let line = null;
  try {
    const month = require('./month'), roleId = month.roleOf(periodId, empId), s = roleId && month.scores(periodId, roleId), p = s && s.people.find(x => x.id === e.id);
    if (p && p.rating) line = `Score: ${Math.round(p.earned * 10) / 10} out of 100 — Level ${p.rating.level} of 5, ${p.rating.label}`;
  } catch { /* the email still says it is final */ }
  queue(`final:${e.id}:${periodId}`, e, `Your ${m} scorecard is final`,
    `Your ${m} KPI scorecard has been signed by your line manager, the HOD, HR and you, so it is now final.`, line, `#mine/${periodId}`);
}

// HR followed up a disagreement with the rating (lib/review.js) → the employee; when sent back, their line manager too
function hrReplied(periodId, empId, outcome, text, byName) {
  const e = person(empId); if (!e) return;
  const m = periodLabel(periodId), back = outcome === 'back';
  queue(`hrreply:${e.id}:${periodId}`, e, `HR has replied about your ${m} rating`,
    `${byName || 'HR'} followed up your disagreement with your ${m} rating. ${back ? 'Your scorecard goes back to your line manager to change. Once they, the HOD and HR have signed it again, read it and sign it again.' : 'The rating stands, so your scorecard is now final.'}

HR's reply:`, text, `#mine/${periodId}`);
  if (back && e.reports_to) { const boss = person(e.reports_to);
    queue(`hrback:${boss && boss.id}:${e.id}:${periodId}`, boss, `${e.name}'s ${m} scorecard is back with you`,
      `${e.name} did not agree with their ${m} rating. ${byName || 'HR'} followed it up and sent the scorecard back to you: every signature is taken back. Change comments B and C (or the figures) as agreed, then sign again. The HOD, HR and ${first(e.name)} sign after you.

HR's reply:`, text, '#team'); }
}

module.exports = { writeSelf, on, figuresSent, figuresChecked, hodToWrite, readyToSign, finalCard, hrReplied, _flushAll: () => [...pending.keys()].forEach(flush) };
