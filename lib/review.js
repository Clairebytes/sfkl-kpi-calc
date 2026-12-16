// Review comments on a person's monthly scorecard, in HR's order (16 Dec 2026):
//   1. the employee enters their figures and evidence; the line manager checks and approves them (lib/own.js)
//   A. Employee self-reflection & achievements                 — the employee; needed, and written before B and C
//   B. Manager appraisal summary & strengths                   — their line manager only (not HR, not an administrator)
//   C. Areas for performance improvement & action plan         — line manager. Submitting B and C is the line manager's signature.
//   D. HOD final recommendation + justification                — the HOD: the line manager's own manager (when the line manager
//      reports to nobody, the line manager writes D too). Written after the line manager has signed; submitting D is the HOD's signature.
//   HR signs next (HR's part is to grow).
//   E. Employee response to the rating: agree / disagree + comments — the employee, LAST, after HR has signed, as part of signing
//      (disagree needs reasons; they may appeal within 5 working days of HR's signature — when their turn starts)
// A disagreement is ESCALATED TO HR, with an alert (Dashboard Follow up, HR signatures, the scorecard, an email to HR). HR follows it up and
// writes a reply, with the outcome — the rating stands (then the scorecard is final), or it goes back to the line manager
// (every signature is taken back: line manager, HOD, HR and the employee).
// From November 2026 (setting comments_from) a scorecard is final only once A, B, C and D are written and all four have signed.
// Earlier months (September, October 2026) are not affected.
const { db, getSetting } = require('./db');

const RECS = { continue: 'Continue in role', development: 'Development / PIP plan', promotion: 'Promotion / bench succession', other: 'Other' };
const VIEWS = { agree: 'I agree with the rating', disagree: 'I disagree' };
const APPEAL_DAYS = 5; // working days (Monday to Friday) from HR's signature (the employee answers E after HR, so their time starts then)
const OUTCOMES = { stands: 'The rating stands', back: 'Sent back to the line manager to change' };
const MAX = 4000; // characters per box
const from = () => getSetting('comments_from', '2026-11-01');
// does this month need the manager's comments before a scorecard is final?
const needed = p => !!p && String(p.start_date) >= from();

const filled = v => !!String(v || '').trim();
// signed with "I disagree", and HR has not replied since: waiting for HR's follow-up
// open until HR replies or HR signs
// (HR signs before the employee now, so an escalation is open until HR replies)
const escalated = c => !!c && !!c.emp_signed_at && c.emp_view === 'disagree' && !(c.hr_reply_at && c.hr_reply_at > c.emp_signed_at);
const selfDone = c => !!c && filled(c.self_text);
const mgrDone = c => !!c && filled(c.strengths) && filled(c.improve); // B and C: the line manager
const hodDone = c => !!c && !!RECS[c.rec] && filled(c.rec_why); // D and its justification: the HOD
// the HOD who writes D: the line manager's own manager — or the line manager, when they report to nobody (e.g. the CEO)
function hodOf(empId) {
  const e = db.prepare('SELECT reports_to FROM employees WHERE id = ?').get(+empId);
  if (!e || !e.reports_to) return null;
  const m = db.prepare('SELECT id, reports_to FROM employees WHERE id = ?').get(e.reports_to);
  return m ? m.reports_to || m.id : null;
}
const nameOf = id => id ? (db.prepare('SELECT name FROM employees WHERE id = ?').get(+id) || {}).name || null : null;

// signatures, in order: line manager (with B and C), HOD (with D), HR, then the employee (with E)
{ const have = db.prepare('PRAGMA table_info(review_comments)').all().map(c => c.name);
  for (const c of ['emp_signed_by', 'emp_signed_at', 'mgr_signed_by', 'mgr_signed_at', 'hr_signed_by', 'hr_signed_at', 'emp_view', 'emp_view_text', 'emp_view_at', 'hr_reply', 'hr_reply_by', 'hr_reply_at', 'hr_outcome', 'hod_by', 'hod_at', 'hod_signed_by', 'hod_signed_at']) if (!have.includes(c)) db.exec(`ALTER TABLE review_comments ADD COLUMN ${c} TEXT`); }
const SIGN = { manager: 'mgr', hod: 'hod', hr: 'hr', employee: 'emp' }; // in the order they sign
const ORDER = Object.keys(SIGN);
const WHO = { manager: 'the line manager', hod: 'the HOD', hr: 'HR', employee: 'the employee' };
const one = db.prepare('SELECT * FROM review_comments WHERE period_id = ? AND employee_id = ?');
// the last day to appeal: 5 working days after HR signed (weekends skipped; public holidays are not known here)
function appealBy(signedAt) {
  if (!signedAt) return null;
  const d = new Date(signedAt); if (isNaN(d)) return null;
  d.setUTCHours(d.getUTCHours() + 3); // Nairobi time, so a late-evening signature counts on its own day
  for (let n = 0; n < APPEAL_DAYS;) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++; }
  return d.toISOString().slice(0, 10);
}
// as people read it: "Tuesday 15 December 2026"
const dayWords = iso => iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(',', '') : null;
const withAppeal = c => c && { ...c, appeal_by: dayWords(appealBy(c.hr_signed_at)) };
const get = (periodId, empId) => withAppeal(one.get(+periodId, +empId)) || null;
// everyone's comments for a month, by person
function forPeople(periodId, ids) {
  if (!ids.length) return {};
  const rows = db.prepare('SELECT * FROM review_comments WHERE period_id = ? AND employee_id IN (SELECT value FROM json_each(?))').all(+periodId, JSON.stringify(ids));
  return Object.fromEntries(rows.map(r => [r.employee_id, withAppeal(r)]));
}
// the short form each scorecard carries
// signed: who has signed; done: A–D written, all four signatures in, and no disagreement waiting for HR (then the scorecard can be final)
// hodId: the person who writes D (their employee id), so a manager's lists show "Write D" on the right scorecards
const flags = (p, c, empId) => { const signed = Object.fromEntries(ORDER.map(k => [k, !!(c && c[`${SIGN[k]}_signed_at`])]));
  return { needed: needed(p), employee: selfDone(c), manager: mgrDone(c), hod: hodDone(c), signed, view: (c && c.emp_view) || null, escalated: escalated(c),
    hodId: empId ? hodOf(empId) : null, done: selfDone(c) && mgrDone(c) && hodDone(c) && ORDER.every(k => signed[k]) && !escalated(c) }; };

// the person's KPIs whose source of target is not uploaded yet for this month (lib/targets.js; from November 2026).
// Until every one is in, nobody fills in their scorecard: no figures, and no comments A–D.
function sourcesMissing(p, empId) {
  const targets = require('./targets');
  if (!targets.needed(p)) return [];
  const e = db.prepare('SELECT role_id FROM employees WHERE id = ?').get(+empId);
  if (!e || !e.role_id) return [];
  const st = targets.forRole(e.role_id, p);
  return db.prepare('SELECT id, no, name FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(e.role_id).filter(k => st[k.id] && !st[k.id].ok).map(k => ({ id: k.id, no: k.no, name: k.name }));
}
const missingWords = ks => `KPI ${ks.map(k => k.no).join(', ')}`;

// part 'employee' = box A (and E); part 'manager' = boxes B and C; part 'hod' = box D. Who may write which is checked in lib/auth.js.
function save(periodId, empId, part, body, by) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error('This month is closed, so its comments can no longer be changed.');
  if (!db.prepare('SELECT 1 FROM employees WHERE id = ?').get(+empId)) throw new Error('Person not found.');
  require('./kpirules').checkPerson(p, empId); // a role with too few / too many KPIs, or weights not at 100%: locked
  const gap = sourcesMissing(p, empId);
  if (gap.length) throw new Error(`The scorecard can't be filled in yet: upload the source of target for ${missingWords(gap)} first (the SOP, SLA, policy or target sheet each target comes from). Then the figures and comments open.`);
  const t = v => { const s = String(v ?? '').trim(); if (s.length > MAX) throw new Error(`Please keep each box under ${MAX} characters.`); return s || null; };
  const at = new Date().toISOString();
  db.prepare('INSERT INTO review_comments (period_id, employee_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(p.id, +empId);
  const was = get(p.id, empId) || {};
  if (part === 'employee' && was.emp_signed_at) throw new Error('You have signed your scorecard (E). Take your signature back first to change it.');
  if (part === 'manager' && was.mgr_signed_at) throw new Error('You have signed comments B and C. Take your signature back first to change them.');
  if (part === 'hod' && was.hod_signed_at) throw new Error('You have signed D. Take your signature back first to change it.');
  if (part === 'employee') {
    // A (sent only by the A box; the E box sends E alone): the line manager writes B and C after reading it, so it is locked once they sign
    if ('self_text' in body && was.mgr_signed_at) throw new Error('Your line manager has read your self-reflection (A) and signed B and C. Ask them to take their signature back if A has to change.');
    if ('self_text' in body) db.prepare('UPDATE review_comments SET self_text = ?, self_by = ?, self_at = ? WHERE period_id = ? AND employee_id = ?').run(t(body.self_text), by, at, p.id, +empId);
    // E. their response to the rating: only once the line manager has signed (there is no rating to answer before that)
    if ('view' in body || 'view_text' in body) {
      const view = body.view ? String(body.view) : null;
      if (view && !VIEWS[view]) throw new Error('In E, tick "I agree with the rating" or "I disagree".');
      if ((view || filled(body.view_text)) && !was.hr_signed_at) throw new Error('You answer E (your response to the rating) last: after your line manager (B and C), the HOD (D) and HR have signed.');
      db.prepare('UPDATE review_comments SET emp_view = ?, emp_view_text = ?, emp_view_at = ? WHERE period_id = ? AND employee_id = ?').run(view, t(body.view_text), view || filled(body.view_text) ? at : null, p.id, +empId);
    }
  } else if (part === 'manager') {
    // B and C come after the employee's self-reflection (A)
    if (needed(p) && !selfDone(was) && (filled(body.strengths) || filled(body.improve))) throw new Error('The employee writes their self-reflection (A) first. Then you read it and write B and C.');
    db.prepare('UPDATE review_comments SET strengths = ?, improve = ?, mgr_by = ?, mgr_at = ? WHERE period_id = ? AND employee_id = ?')
      .run(t(body.strengths), t(body.improve), by, at, p.id, +empId);
  } else if (part === 'hod') {
    const rec = body.rec ? String(body.rec) : null;
    if (rec && !RECS[rec]) throw new Error('Pick one recommendation.');
    if (!was.mgr_signed_at) throw new Error('The HOD writes D after the line manager has written and signed B and C.');
    db.prepare('UPDATE review_comments SET rec = ?, rec_why = ?, hod_by = ?, hod_at = ? WHERE period_id = ? AND employee_id = ?').run(rec, t(body.rec_why), by, at, p.id, +empId);
  } else throw new Error('Unknown part.');
  return get(p.id, empId);
}

// every figure in for the month (the scorecard can be signed only then), from the same scores as everywhere else
function figuresIn(p, empId) {
  const e = db.prepare('SELECT role_id FROM employees WHERE id = ?').get(+empId);
  if (!e || !e.role_id) return false;
  const x = require('./month').scores(p.id, e.role_id).people.find(q => q.id === +empId);
  return !!x && x.complete;
}
// sign one line of the scorecard: part = manager | hod | hr | employee (who may sign which is checked in lib/auth.js)
function sign(periodId, empId, part, by) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error('This month is closed, so its scorecards can no longer be signed.');
  if (!SIGN[part]) throw new Error('Unknown signature.');
  require('./kpirules').checkPerson(p, empId);
  const gap = sourcesMissing(p, empId);
  if (gap.length) throw new Error(`The scorecard can't be signed yet: the source of target is missing for ${missingWords(gap)}.`);
  if (!figuresIn(p, empId)) throw new Error("The scorecard can't be signed yet: some of this month's figures are still missing.");
  const c = get(p.id, empId) || {};
  // the order: the line manager (B, C), the HOD (D), HR, then the employee (E) last
  if (part === 'manager' && needed(p) && !selfDone(c)) throw new Error('The employee writes their self-reflection (A) first. Then you read it, write B and C, and sign.');
  if (part === 'manager' && !mgrDone(c)) throw new Error('Write comments B and C first, then sign.');
  if (part === 'hod' && !c.mgr_signed_at) throw new Error('The line manager signs first (with B and C). Then the HOD writes D and signs.');
  if (part === 'hod' && !hodDone(c)) throw new Error('Pick the recommendation in D and write the justification first, then sign.');
  if (part === 'hr' && !c.hod_signed_at) throw new Error(`HR signs after the line manager and the HOD: ${!c.mgr_signed_at ? 'the line manager has' : 'the HOD has'} not signed yet.`);
  if (part === 'employee' && !c.hr_signed_at) throw new Error('You sign last: once your line manager (B and C), the HOD (D) and HR have signed, read the scorecard, answer E, then sign.');
  if (part === 'employee' && !VIEWS[c.emp_view]) throw new Error('In E, tick "I agree with the rating" or "I disagree" first, then sign.');
  if (part === 'employee' && c.emp_view === 'disagree' && String(c.emp_view_text || '').trim().length < 10) throw new Error('You ticked "I disagree": in E, write your reasons (what you disagree with, and why), then sign.');
  if (c[`${SIGN[part]}_signed_at`]) return c; // already signed
  db.prepare('INSERT INTO review_comments (period_id, employee_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(p.id, +empId);
  db.prepare(`UPDATE review_comments SET ${SIGN[part]}_signed_by = ?, ${SIGN[part]}_signed_at = ? WHERE period_id = ? AND employee_id = ?`).run(by, new Date().toISOString(), p.id, +empId);
  // by email (lib/notify.js): the line manager signed → the HOD writes D; HR signed → the employee reads, answers E and signs;
  // the employee signed and agrees → final
  try { const notify = require('./notify');
    if (part === 'manager') { const h = hodOf(empId), lm = (db.prepare('SELECT reports_to FROM employees WHERE id = ?').get(+empId) || {}).reports_to; if (h && h !== lm) notify.hodToWrite(p.id, empId, h, by); }
    else if (part === 'hr') notify.readyToSign(p.id, empId, by);
    else if (part === 'employee' && c.emp_view !== 'disagree') notify.finalCard(p.id, empId); } catch (e) { console.error(e); }
  // they disagree with the rating: HR (HR accounts only, not administrators) is told by email (the HR signatures list shows it too)
  if (part === 'employee' && c.emp_view === 'disagree') tellHr(p, empId, c);
  return get(p.id, empId);
}
function tellHr(p, empId, c) {
  try {
    const mail = require('./mail');
    if (!mail.on()) return;
    const e = db.prepare('SELECT e.name, r.name AS role, d.name AS dept FROM employees e LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN departments d ON d.id = r.dept_id WHERE e.id = ?').get(+empId) || {};
    const to = [...new Set(db.prepare(`SELECT COALESCE(NULLIF(u.email, ''), e.email) AS email FROM users u LEFT JOIN employees e ON e.id = u.employee_id
      WHERE u.active = 1 AND u.role = 'hr' AND (u.protected IS NULL OR u.protected <> 2)`).all().map(x => x.email).filter(Boolean))];
    if (to.length) mail.sendRatingDisagree(to, e.name || 'An employee', e.role, e.dept, p.label, c.emp_view_text, dayWords(appealBy(c.hr_signed_at))).catch(x => console.error('Rating disagreement email not sent:', x.message));
  } catch (x) { console.error(x); }
}
// HR's reply to an escalation (the employee disagrees with the rating). outcome: stands | back
function reply(periodId, empId, body, by) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error('This month is closed, so its scorecards can no longer be changed.');
  const c = get(p.id, empId);
  if (!escalated(c)) throw new Error('There is nothing to reply to: this scorecard is not escalated to HR (the employee has not signed with "I disagree").');
  const text = String(body.reply ?? '').trim(), outcome = String(body.outcome || '');
  if (text.length < 10) throw new Error('Write HR’s reply: what you found when you followed it up, and what was agreed.');
  if (text.length > MAX) throw new Error(`Please keep the reply under ${MAX} characters.`);
  if (!OUTCOMES[outcome]) throw new Error('Pick the outcome: the rating stands, or send it back to the line manager.');
  const at = new Date().toISOString();
  db.prepare('UPDATE review_comments SET hr_reply = ?, hr_reply_by = ?, hr_reply_at = ?, hr_outcome = ? WHERE period_id = ? AND employee_id = ?').run(text, by, at, outcome, p.id, +empId);
  // back: every signature is taken back; the line manager changes B and C (or the figures) and signs again, then the HOD, HR and the employee
  if (outcome === 'back') db.prepare(`UPDATE review_comments SET ${ORDER.map(k => `${SIGN[k]}_signed_by = NULL, ${SIGN[k]}_signed_at = NULL`).join(', ')} WHERE period_id = ? AND employee_id = ?`).run(p.id, +empId);
  try { require('./notify').hrReplied(p.id, empId, outcome, text, by); } catch (e) { console.error(e); }
  return get(p.id, empId);
}
// every scorecard escalated to HR in the open months (HR's Follow up on the Dashboard)
function escalations() {
  return db.prepare(`SELECT c.*, p.label AS month, e.name, e.role_id, r.name AS role FROM review_comments c JOIN periods p ON p.id = c.period_id AND p.closed = 0
      JOIN employees e ON e.id = c.employee_id LEFT JOIN roles r ON r.id = e.role_id
    WHERE c.emp_view = 'disagree' AND c.emp_signed_at IS NOT NULL AND (c.hr_reply_at IS NULL OR c.hr_reply_at < c.emp_signed_at) ORDER BY c.emp_signed_at`).all()
    .map(x => ({ period: x.period_id, employee: x.employee_id, roleId: x.role_id, name: x.name, role: x.role, month: x.month, reason: x.emp_view_text, at: x.emp_signed_at, appeal_by: dayWords(appealBy(x.hr_signed_at)) }));
}
// take a signature back (to change what was written): possible until the next person has signed (line manager → HOD → HR → employee)
function unsign(periodId, empId, part) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error('This month is closed, so its signatures can no longer be changed.');
  if (!SIGN[part]) throw new Error('Unknown signature.');
  const c = get(p.id, empId) || {};
  const next = ORDER.slice(ORDER.indexOf(part) + 1).find(k => c[`${SIGN[k]}_signed_at`]);
  if (next) throw new Error(`${WHO[next][0].toUpperCase()}${WHO[next].slice(1)} has already signed after you. Ask ${next === 'employee' ? 'them' : WHO[next]} to take their signature back first.`);
  db.prepare(`UPDATE review_comments SET ${SIGN[part]}_signed_by = NULL, ${SIGN[part]}_signed_at = NULL WHERE period_id = ? AND employee_id = ?`).run(p.id, +empId);
  return get(p.id, empId);
}

module.exports = { RECS, VIEWS, OUTCOMES, escalated, reply, escalations, APPEAL_DAYS, appealBy, needed, selfDone, mgrDone, hodDone, hodOf, nameOf, get, forPeople, flags, save, sourcesMissing, sign, unsign };
