// A role's KPI set must follow HR's JD template (v1.2): 3 to 5 KPIs, with weights adding up to 100%.
// From December 2026 (setting kpi_rules_from; the user: November is not locked, managers upload new JDs during it) a role that breaks this is LOCKED for the month: nobody can type in its figures,
// write comments A–D or sign its scorecards, and no scorecard in it is final, until a corrected JD is uploaded.
// Months before that (November and earlier) only show a warning that the role will be locked.
const { db, getSetting } = require('./db');

const MIN = 3, MAX = 5;
const from = () => getSetting('kpi_rules_from', '2026-12-01');
// does this month have to follow the rule?
const applies = p => !!p && String(p.start_date) >= from();
// months before the lock that already WARN that the role will be locked (setting kpi_rules_warn_from): November 2026
const warnFrom = () => getSetting('kpi_rules_warn_from', '2026-11-01');

const countOf = db.prepare('SELECT COUNT(*) AS n, ROUND(COALESCE(SUM(weight), 0), 2) AS w FROM kpis WHERE role_id = ? AND active = 1');
// the role's KPI set against the rule, whatever the month: { kpis, total, ok, problems[] } (problems in plain words)
function ofRole(roleId) {
  const r = countOf.get(+roleId), problems = [];
  if (r.n < MIN || r.n > MAX) problems.push(`has ${r.n} KPI${r.n === 1 ? '' : 's'} — HR's JD template allows ${MIN} to ${MAX}`);
  if (Math.abs(r.w - 100) > 0.001) problems.push(`has KPI weights adding up to ${r.w}%, not 100%`);
  return { kpis: r.n, total: r.w, min: MIN, max: MAX, ok: !problems.length, problems, from: from() };
}
// for one month: null when the month is before the rule (and before the warning); else the role's state, with locked = true when it breaks the rule,
// or (a month before the lock, e.g. November) soon = true: a warning only — nothing is locked
function forPeriod(p, roleId) {
  if (!p) return null;
  if (!applies(p)) { if (String(p.start_date) < warnFrom()) return null; const s = ofRole(roleId); return s.ok ? null : { ...s, locked: false, soon: true }; }
  const s = ofRole(roleId);
  return { ...s, locked: !s.ok };
}
const lockWords = (name, s) => `${name ? `The ${name} role` : 'This role'} is locked: its JD ${s.problems.join(', and ')}. Upload a corrected JD (on HR's JD template), then its figures and scorecards open.`;
// refuse a save for a locked role (figures, comments, signatures)
function check(p, roleId, name) {
  const s = forPeriod(p, roleId);
  if (s && s.locked) throw new Error(lockWords(name || (db.prepare('SELECT name FROM roles WHERE id = ?').get(+roleId) || {}).name, s));
}
// the same, for a person (their current role)
function checkPerson(p, empId) {
  const e = db.prepare('SELECT role_id FROM employees WHERE id = ?').get(+empId);
  if (e && e.role_id) check(p, e.role_id);
}

module.exports = { MIN, MAX, from, applies, ofRole, forPeriod, check, checkPerson, lockWords };
