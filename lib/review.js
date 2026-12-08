// Review comments on a person's monthly scorecard.
//   A. Employee self-reflection & achievements                 — written by the employee
//   B. Manager appraisal summary & strengths                   — written by their line manager only (not HR, not an administrator)
//   C. Areas for performance improvement & action plan         — line manager
//   D. Manager final recommendation + justification            — line manager
// From November 2026 (setting comments_from) a scorecard is final only once B, C and D are written; A is optional.
// Earlier months (September, October 2026) are not affected.
const { db, getSetting } = require('./db');

const RECS = { continue: 'Continue in role', development: 'Development / PIP plan', promotion: 'Promotion / bench succession', other: 'Other' };
const MAX = 4000; // characters per box
const from = () => getSetting('comments_from', '2026-11-01');
// does this month need the manager's comments before a scorecard is final?
const needed = p => !!p && String(p.start_date) >= from();

const filled = v => !!String(v || '').trim();
const selfDone = c => !!c && filled(c.self_text);
const mgrDone = c => !!c && filled(c.strengths) && filled(c.improve) && !!RECS[c.rec] && filled(c.rec_why);

// signatures (click to sign): who signed each line and when — employee (after A), line manager (after B–D), HR last
{ const have = db.prepare('PRAGMA table_info(review_comments)').all().map(c => c.name);
  for (const c of ['emp_signed_by', 'emp_signed_at', 'mgr_signed_by', 'mgr_signed_at', 'hr_signed_by', 'hr_signed_at']) if (!have.includes(c)) db.exec(`ALTER TABLE review_comments ADD COLUMN ${c} TEXT`); }
const SIGN = { employee: 'emp', manager: 'mgr', hr: 'hr' };
const one = db.prepare('SELECT * FROM review_comments WHERE period_id = ? AND employee_id = ?');
const get = (periodId, empId) => one.get(+periodId, +empId) || null;
// everyone's comments for a month, by person
function forPeople(periodId, ids) {
  if (!ids.length) return {};
  const rows = db.prepare('SELECT * FROM review_comments WHERE period_id = ? AND employee_id IN (SELECT value FROM json_each(?))').all(+periodId, JSON.stringify(ids));
  return Object.fromEntries(rows.map(r => [r.employee_id, r]));
}
// the short form each scorecard carries
// signed: who has signed; done: B–D written and all three signatures in (then the scorecard can be final)
const flags = (p, c) => { const signed = { employee: !!(c && c.emp_signed_at), manager: !!(c && c.mgr_signed_at), hr: !!(c && c.hr_signed_at) };
  return { needed: needed(p), employee: selfDone(c), manager: mgrDone(c), signed, done: mgrDone(c) && signed.employee && signed.manager && signed.hr }; };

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

// part 'employee' = box A; part 'manager' = boxes B, C, D. Who may write which is checked in lib/auth.js.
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
  if (part === 'employee' && was.emp_signed_at) throw new Error('You have signed your self-reflection (A). Take your signature back first to change it.');
  if (part === 'manager' && was.mgr_signed_at) throw new Error('You have signed comments B, C and D. Take your signature back first to change them.');
  if (part === 'employee') {
    db.prepare('UPDATE review_comments SET self_text = ?, self_by = ?, self_at = ? WHERE period_id = ? AND employee_id = ?').run(t(body.self_text), by, at, p.id, +empId);
  } else if (part === 'manager') {
    const rec = body.rec ? String(body.rec) : null;
    if (rec && !RECS[rec]) throw new Error('Pick one recommendation.');
    db.prepare('UPDATE review_comments SET strengths = ?, improve = ?, rec = ?, rec_why = ?, mgr_by = ?, mgr_at = ? WHERE period_id = ? AND employee_id = ?')
      .run(t(body.strengths), t(body.improve), rec, t(body.rec_why), by, at, p.id, +empId);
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
// sign one line of the scorecard: part = employee | manager | hr (who may sign which is checked in lib/auth.js)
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
  // the order: the line manager writes B–D and signs, then the employee signs (having read them), then HR signs last
  if (part === 'manager' && !mgrDone(c)) throw new Error('Write comments B, C, D and the justification first, then sign.');
  if (part === 'employee' && !c.mgr_signed_at) throw new Error('Your line manager signs first: once they have written and signed comments B, C and D, read them, then sign.');
  if (part === 'hr' && (!c.mgr_signed_at || !c.emp_signed_at)) throw new Error(`HR signs last: ${[!c.mgr_signed_at && 'the line manager', !c.emp_signed_at && 'the employee'].filter(Boolean).join(' and ')} ${!c.emp_signed_at && !c.mgr_signed_at ? 'have' : 'has'} not signed yet.`);
  if (c[`${SIGN[part]}_signed_at`]) return c; // already signed
  db.prepare('INSERT INTO review_comments (period_id, employee_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(p.id, +empId);
  db.prepare(`UPDATE review_comments SET ${SIGN[part]}_signed_by = ?, ${SIGN[part]}_signed_at = ? WHERE period_id = ? AND employee_id = ?`).run(by, new Date().toISOString(), p.id, +empId);
  // the employee is told by email (lib/notify.js): their line manager signed (read and sign), or HR signed last (final)
  try { const notify = require('./notify'); if (part === 'manager') notify.readyToSign(p.id, empId, by); else if (part === 'hr') notify.finalCard(p.id, empId); } catch (e) { console.error(e); }
  return get(p.id, empId);
}
// take a signature back (to change what was written): possible until the next person has signed (manager → employee → HR); HR can take back its own
function unsign(periodId, empId, part) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error('This month is closed, so its signatures can no longer be changed.');
  if (!SIGN[part]) throw new Error('Unknown signature.');
  const c = get(p.id, empId) || {};
  if (part !== 'hr' && c.hr_signed_at) throw new Error('HR has already signed this scorecard. Ask HR to take their signature back first.');
  if (part === 'manager' && c.emp_signed_at) throw new Error('The employee has already signed after reading your comments. Ask them to take their signature back first, then change B, C, D.');
  db.prepare(`UPDATE review_comments SET ${SIGN[part]}_signed_by = NULL, ${SIGN[part]}_signed_at = NULL WHERE period_id = ? AND employee_id = ?`).run(p.id, +empId);
  return get(p.id, empId);
}

module.exports = { RECS, needed, selfDone, mgrDone, get, forPeople, flags, save, sourcesMissing, sign, unsign };
