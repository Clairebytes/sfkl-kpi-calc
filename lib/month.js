// Month-end: fill results from the data sources, then read the scores back through the database views.
// measure result -> measure score -> KPI score (average) -> × weight -> role total out of 100 -> rating level.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { db, tx, getSetting, FILE } = require('./db');
const { SOURCES, figure } = require('./helpdesk');
const sources = require('./sources');
const review = require('./review');
const targets = require('./targets');
const kpirules = require('./kpirules');
const scoring = require('./scoring');

// SFKL 5-point performance rating (from the appraisal scorecard template). The bands (lowest % of each level) and the
// levels' short names are settings (lib/scoring.js); LEVEL_INFO below is what each level means.
// what each level means — the "Savanna Fibre 5-point performance rating & reward matrix" on the appraisal scorecard
// (COMMERCIAL SCORE CARD.xlsx): shown on every scorecard so everyone can see what their level means
const LEVEL_INFO = {
  5: { range: '90% – 100%', title: 'Outstanding Performance', merit: 'Yes (top tier)',
    meaning: 'Consistently delivers exceptional organizational impact significantly surpassing all assigned KPIs and strategic goals; operates with complete autonomy, drives innovation, models company values, and elevates departmental performance.',
    action: 'CEO / Board commendation; priority fast-track promotion bench; leadership & technical certification sponsorship.' },
  4: { range: '80% – 89%', title: 'Exceeds Expectations', merit: 'Yes (above average)',
    meaning: 'Reliably exceeds standard performance requirements and core job specifications; frequently completes goals ahead of deadlines or above quality standards, independently takes on additional duties, and demonstrates proactive problem-solving.',
    action: 'Departmental Star Performer recognition; advanced specialized skill training; priority consideration for lateral mobility.' },
  3: { range: '71% – 79%', title: 'Meets Expectations (baseline benchmark)', merit: 'Standard adjustment',
    meaning: 'The baseline benchmark for successful performance within the organization; fully, competently, and consistently satisfies all core job responsibilities, meets established targets, and adheres to operational timelines and quality metrics without requiring excessive oversight.',
    action: 'Role continuation in full standing; access to standard in-house training; target setting for the next review cycle.' },
  2: { range: '60% – 70%', title: 'Needs Development', merit: 'No (salary frozen)',
    meaning: 'Performance is inconsistent; partially failed to meet critical job requirements or KPIs. Baseline expectations are met in certain areas, but immediate, targeted managerial coaching and documented skill development are mandatory to bridge gaps.',
    action: 'Disqualified from incentives; mandatory 60-day Performance Improvement Plan (PIP); bi-weekly structured supervisory reviews.' },
  1: { range: '0% – 59%', title: 'Does Not Meet Expectations', merit: 'No (salary frozen)',
    meaning: 'Performance falls significantly and consistently below acceptable organizational standards; failed to meet critical targets and job requirements. Mandates immediate corrective disciplinary action or a formal statutory Performance Improvement Plan (PIP).',
    action: 'Disqualified from all incentive schemes; immediate 30-day final PIP; initiation of capability termination proceedings under the Employment Act (2007).' }
};
// each level with its range from the bands now set ("80% – 89%"), not the matrix's own wording
const levelsOut = () => scoring.ranges(scoring.levels()).map(l => ({ ...LEVEL_INFO[l.level], ...l }));
// the total rounded to a whole %, then read against the bands (70.6 → 71% → Level 3)
const levelOf = score => scoring.levelOf(score);

const period = id => { const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(id); if (!p) throw new Error('Month not found'); return p; };
// with who they report to (their line manager and that person's role), for the scorecard
const employeesOf = roleId => db.prepare(`SELECT e.*, b.name AS boss_name, br.name AS boss_role FROM employees e
  LEFT JOIN employees b ON b.id = e.reports_to LEFT JOIN roles br ON br.id = b.role_id
  WHERE e.role_id = ? AND e.active = 1 ORDER BY e.name`).all(roleId);
const bossOf = db.prepare(`SELECT b.name, br.name AS role FROM employees e JOIN employees b ON b.id = e.reports_to LEFT JOIN roles br ON br.id = b.role_id WHERE e.id = ?`);
const measuresOf = roleId => db.prepare(`SELECT m.*, k.no AS kpi_no, k.name AS kpi_name, k.weight, k.id AS kpi_id, k.data_from, k.source_id, k.source_other FROM measures m JOIN kpis k ON k.id = m.kpi_id
  WHERE k.role_id = ? AND k.active = 1 ORDER BY k.no, m.no`).all(roleId);

// as the JD's formula says: A ÷ B × 100 for a %, A ÷ B for an average, and 100 − A ÷ B × 100 for "100% − (A ÷ B) × 100"
const valueOf = (m, num, den) => den ? (require('./formula').isInverse(m) ? 100 - 100 * num / den : m.unit === '%' || m.kind === 'percent' || m.kind === 'availability' ? 100 * num / den : num / den) : null;

const AUTO_BY = 'Calculated from IT Helpdesk';
const existing = db.prepare('SELECT * FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?');

// fill every automatic measure for everyone in the role. Figures typed in by hand are left as entered —
// including one typed in for a system measure because the system or its API was not working that month.
function calculate(periodId, roleId) {
  const p = period(periodId);
  if (p.closed) throw new Error('This month is closed.');
  // from November 2026 a KPI's target source comes first: a KPI still waiting for it gets no figures from the system either
  const tdocs = targets.needed(p) ? targets.forRole(roleId, p) : {};
  const all = measuresOf(roleId).filter(m => SOURCES[m.source_key]);
  const auto = all.filter(m => !tdocs[m.kpi_id] || tdocs[m.kpi_id].ok), locked = all.length - auto.length;
  const people = employeesOf(roleId);
  const up = db.prepare(`INSERT INTO results (measure_id, period_id, employee_id, numerator, denominator, value, evidence_ref, entered_by, entered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(measure_id, period_id, employee_id) DO UPDATE SET numerator = excluded.numerator, denominator = excluded.denominator, value = excluded.value,
      evidence_ref = excluded.evidence_ref, entered_by = excluded.entered_by, entered_at = excluded.entered_at`);
  const del = db.prepare('DELETE FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?');
  let filled = 0, kept = 0;
  tx(() => {
    for (const e of people) for (const m of auto) {
      const was = existing.get(m.id, p.id, e.id);
      if (was && was.entered_by !== AUTO_BY) { kept++; continue; } // typed in by hand: keep it
      const f = figure(m.source_key, e.name, p);
      if (!f.denominator) { del.run(m.id, p.id, e.id); continue; } // no tickets: no data, not zero
      up.run(m.id, p.id, e.id, f.numerator, f.denominator, valueOf(m, f.numerator, f.denominator), `${f.denominator} ticket(s) from the IT Helpdesk`, AUTO_BY, new Date().toISOString());
      filled++;
    }
  });
  return { people: people.length, measures: auto.length, filled, kept, locked };
}

// go back to the system's figure for a measure that was typed in by hand
function useSystem(periodId, employeeId, measureId) {
  const p = period(periodId);
  if (p.closed) throw new Error('This month is closed.');
  const m = db.prepare('SELECT m.*, k.role_id FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE m.id = ?').get(measureId);
  if (!m || !SOURCES[m.source_key]) throw new Error('This figure has no system behind it.');
  db.prepare('DELETE FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?').run(measureId, p.id, employeeId);
  return calculate(p.id, m.role_id);
}

// a figure typed in by hand (numerator/denominator, or the value itself), or read from an Excel sheet
function enter(periodId, employeeId, measureId, body, by = 'Entered by hand') {
  const p = period(periodId);
  if (p.closed) throw new Error('This month is closed.');
  const m = db.prepare('SELECT * FROM measures WHERE id = ?').get(measureId);
  if (!m) throw new Error('Measure not found');
  const n = v => v === '' || v == null ? null : Number(v);
  const num = n(body.numerator), den = n(body.denominator);
  let value = n(body.value);
  if (num != null && den != null) { if (!den) throw new Error('"Out of" cannot be 0.'); value = valueOf(m, num, den); }
  if ([num, den, value].some(x => x != null && !Number.isFinite(x))) throw new Error('Numbers only.');
  if (value == null) { db.prepare('DELETE FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?').run(m.id, p.id, employeeId); return; }
  kpirules.check(p, db.prepare('SELECT role_id FROM kpis WHERE id = ?').get(m.kpi_id).role_id); // from November 2026: 3 to 5 KPIs adding up to 100%, or the role is locked
  targets.check(p.id, m.id); // from November 2026: the KPI's source of target comes first, then its figures
  const ref = String(body.evidence_ref || '').trim() || null;
  if (SOURCES[m.source_key] && by === 'Entered by hand' && !ref) throw new Error('This figure normally comes from the system — say why it is typed in (e.g. "Helpdesk export not available").');
  db.prepare(`INSERT INTO results (measure_id, period_id, employee_id, numerator, denominator, value, evidence_ref, entered_by, entered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(measure_id, period_id, employee_id) DO UPDATE SET numerator = excluded.numerator, denominator = excluded.denominator, value = excluded.value,
      evidence_ref = excluded.evidence_ref, entered_by = excluded.entered_by, entered_at = excluded.entered_at`)
    .run(m.id, p.id, employeeId, num, den, value, ref, by, new Date().toISOString());
}

// everything the month-end screen shows, straight from the score views — or, for a closed month, the scorecards saved when it was closed
const saved = db.prepare('SELECT data FROM month_cards WHERE period_id = ? AND role_id = ?');
function scores(periodId, roleId) {
  const p = period(periodId);
  if (!p.closed) return live(p, roleId);
  const row = saved.get(p.id, roleId);
  // a role nobody was in when the month was closed: its KPIs as they are now, with nobody to score
  if (!row) return { ...live(p, roleId), people: [] };
  // saved with who each person reported to then; a month closed before that was saved shows who they report to now
  const s = JSON.parse(row.data);
  for (const x of s.people) if (!('reports_to' in x)) x.reports_to = bossOf.get(x.id) || null;
  // the bands saved with the month, with what each level means (the same words every month)
  return { ...s, period: p, levels: (s.levels || levelsOut()).map(l => ({ ...LEVEL_INFO[l.level], ...l })) };
}
// the roles scored in a month: for a closed month the ones saved, otherwise every role someone is in now
const rolesIn = periodId => period(periodId).closed
  ? db.prepare('SELECT role_id AS id FROM month_cards WHERE period_id = ?').all(periodId).map(r => r.id)
  : db.prepare('SELECT DISTINCT role_id AS id FROM employees WHERE active = 1 AND role_id IS NOT NULL').all().map(r => r.id);
// the role a person was scored in for a month (someone moved since a month was closed keeps their old role for it)
function roleOf(periodId, employeeId) {
  const p = period(periodId);
  if (!p.closed) return (db.prepare('SELECT role_id FROM employees WHERE id = ?').get(employeeId) || {}).role_id || null;
  const r = db.prepare(`SELECT c.role_id FROM month_cards c, json_each(c.data, '$.people') j WHERE c.period_id = ? AND json_extract(j.value, '$.id') = ?`).get(p.id, +employeeId);
  return r ? r.role_id : null;
}
// how far a month has got, over every role: figures in vs expected, scorecards final vs not final
function progress(periodId) {
  const out = { roles: 0, people: 0, expected: 0, figures: 0, final: 0, notFinal: 0, byDept: {}, byRole: {} }; // the same counts per department (Overview) and per role (a department's page)
  for (const id of rolesIn(periodId)) {
    const s = scores(periodId, id), ms = s.kpis.flatMap(k => k.measures);
    if (!ms.length || !s.people.length) continue;
    const d = out.byDept[s.role.dept] ||= { people: 0, expected: 0, figures: 0, final: 0 };
    const r = out.byRole[id] = { people: s.people.length, expected: ms.length * s.people.length, figures: 0, final: 0 };
    out.roles++; out.people += s.people.length; out.expected += ms.length * s.people.length;
    d.people += s.people.length; d.expected += ms.length * s.people.length;
    for (const p of s.people) { const n = ms.filter(m => p.results[m.id]).length; out.figures += n; d.figures += n; r.figures += n; p.rating ? (out.final++, d.final++, r.final++) : out.notFinal++; }
  }
  return out;
}
// everyone's scorecard for the month, one line each (the same people progress() counts): the lists behind the Overview's cards
function cards(periodId) {
  const out = [];
  for (const id of rolesIn(periodId)) {
    const s = scores(periodId, id), ms = s.kpis.flatMap(k => k.measures);
    if (!ms.length || !s.people.length) continue;
    for (const p of s.people) out.push({ id: p.id, name: p.name, staff_no: p.staff_no, role_id: s.role.id, role: s.role.name, dept: s.role.dept, roleWeight: s.roleWeight,
      figures: ms.filter(m => p.results[m.id]).length, expected: ms.length, earned: p.earned, withData: p.withData, rating: p.rating, comments: p.comments || null, srcGap: p.srcGap || 0, locked: p.locked || null });
  }
  return out;
}
// closing: every role's scorecards are saved as they are now; figures and evidence can no longer be changed
function close(periodId, by) {
  const p = period(periodId);
  if (p.closed) throw new Error(`${p.label} is already closed.`);
  return tx(() => {
    const ins = db.prepare('INSERT INTO month_cards (period_id, role_id, data, saved_at) VALUES (?, ?, ?, ?)'), at = new Date().toISOString();
    db.prepare('DELETE FROM month_cards WHERE period_id = ?').run(p.id);
    for (const id of rolesIn(p.id)) {
      const s = live(p, id);
      if (s.kpis.length && s.people.length) { s.jd = keepJd(p, id); ins.run(p.id, id, JSON.stringify(s), at); }
    }
    db.prepare('UPDATE periods SET closed = 1, closed_at = ?, closed_by = ? WHERE id = ?').run(at, by, p.id);
    return { label: p.label, ...progress(p.id) };
  });
}
// a closed month is kept for good (Dec 2026: "everything is locked"): its scorecards, KPIs, figures, evidence and JDs
// can't be changed, and it can't be reopened
function reopen(periodId) {
  const p = period(periodId);
  if (!p.closed) throw new Error(`${p.label} is not closed.`);
  throw new Error(`${p.label} is closed for good. Its scorecards, KPIs, figures, evidence and JDs are kept exactly as they were when it was closed.`);
}
// the role's JD as it was when the month was closed: a copy is kept with the month (data/archive/<month id>/<role id>/),
// so a later JD for the role does not change what that month was scored against
const ARCHIVE = path.join(path.dirname(FILE), 'archive');
function keepJd(p, roleId) {
  const r = db.prepare('SELECT file, doc_ref, version, effective, doc_title FROM roles WHERE id = ?').get(roleId);
  if (!r || !r.file || r.file.startsWith('manual:')) return null;
  const out = { name: path.basename(r.file), doc_ref: r.doc_ref || null, version: r.version || null, effective: r.effective || null, title: r.doc_title || null, kept: false };
  try {
    const from = path.join(getSetting('folder') || '', r.file);
    if (!fs.existsSync(from)) return out;
    const dir = path.join(ARCHIVE, String(p.id), String(roleId));
    fs.mkdirSync(dir, { recursive: true });
    const buf = fs.readFileSync(from);
    fs.writeFileSync(path.join(dir, out.name), buf);
    out.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    out.kept = true;
  } catch { /* the scorecards are still saved; the JD copy is just missing */ }
  return out;
}
// the kept JD file of a closed month's role, or null
function keptJd(periodId, roleId) {
  const p = period(periodId), row = p.closed && saved.get(p.id, +roleId);
  const jd = row && JSON.parse(row.data).jd;
  if (!jd || !jd.kept) return null;
  const full = path.join(ARCHIVE, String(p.id), String(+roleId), jd.name);
  return fs.existsSync(full) ? { full, name: jd.name } : null;
}

const rowsOf = db.prepare(`SELECT r.*, s.score, s.kpi_id AS s_kpi FROM results r JOIN v_measure_scores s ON s.result_id = r.id
  WHERE r.period_id = ? AND r.employee_id IN (SELECT id FROM employees WHERE role_id = ? AND active = 1)`);
// SQL's SUM / AVG: blanks are left out, and nothing at all gives a blank
const sum = vs => { const v = vs.filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
// v_kpi_scores for one person: a KPI of the role with at least one figure → average of its measure scores, × weight
function kpiScoresOf(p, empId, roleId, kpis, rows) {
  const out = [];
  for (const k of kpis) {
    const mine = rows.filter(y => y.kpi === k.id);
    if (!mine.length) continue;
    const sc = mine.map(y => y.x.score).filter(v => v != null), avg = sc.length ? sum(sc) / sc.length : null;
    out.push({ period_id: p.id, employee_id: empId, role_id: roleId, kpi_id: k.id, weight: k.weight, kpi_score: avg,
      weighted_score: avg == null || k.weight == null ? null : avg * k.weight / 100, measures_with_data: sc.length, measures_total: k.measures.length });
  }
  return out;
}
// v_role_scores: the points and the weight that has figures, over the KPIs with figures (none → no total)
const roleTotal = ks => ks.length ? { total_score: sum(ks.map(k => k.weighted_score)), weight_with_data: sum(ks.map(k => k.weight)) } : null;

function live(p, roleId) {
  const people = employeesOf(roleId), ms = measuresOf(roleId);
  const kpis = [];
  for (const m of ms) { let k = kpis.find(x => x.id === m.kpi_id); if (!k) kpis.push(k = { id: m.kpi_id, no: m.kpi_no, name: m.kpi_name, weight: m.weight, data_from: m.data_from, source_id: m.source_id, source_other: m.source_other, measures: [] }); k.measures.push(m); }
  for (const k of kpis) { const src = k.source_id ? sources.byId(k.source_id) : null; k.source = src ? src.name : k.source_other || null; k.status = sources.status(k, k.measures, src); }
  // every figure of everyone in the role for the month, in one read, each with its score from the v_measure_scores view.
  // The KPI scores and totals are then added up here exactly as v_kpi_scores and v_role_scores do (asking those views
  // person by person re-read every figure in the database each time, which made pages slow as figures piled up).
  const byPerson = new Map();
  for (const { s_kpi, ...x } of rowsOf.all(p.id, roleId)) { if (!byPerson.has(x.employee_id)) byPerson.set(x.employee_id, []); byPerson.get(x.employee_id).push({ kpi: s_kpi, x }); }
  // helpdesk tickets of the people in this role
  const tickets = db.prepare(`SELECT COUNT(*) AS n FROM tickets WHERE created_at >= ? AND created_at <= ?
    AND lower(agent) IN (SELECT lower(name) FROM employees WHERE role_id = ? AND active = 1)`).get(p.start_date, `${p.end_date} 23:59`, roleId).n;
  const roleWeight = kpis.reduce((a, k) => a + (k.weight || 0), 0);
  const role = db.prepare('SELECT r.id, r.name, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(roleId);
  const imported = db.prepare('SELECT MAX(imported_at) AS at FROM tickets').get().at;
  // review comments (lib/review.js): from November 2026 a scorecard is final only once the line manager has written B, C and D
  const notes = review.forPeople(p.id, people.map(e => e.id));
  const tdocs = targets.forRole(roleId, p);
  // KPIs whose source of target is not uploaded yet (needed from November 2026): until then no scorecard in the role is final
  const srcGap = targets.needed(p) ? kpis.filter(k => tdocs[k.id] && !tdocs[k.id].ok).length : 0;
  // the role's KPI set against HR's JD template (3 to 5 KPIs, 100%): a role that breaks it is locked from November 2026 (lib/kpirules.js)
  const rule = kpirules.forPeriod(p, roleId), locked = rule && rule.locked ? rule.problems.join(', and ') : null;
  return {
    period: p, role, tickets, imported, roleWeight, levels: levelsOut(), cap: scoring.cap(), rule,
    sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, { label: v.label, explain: v.explain }])),
    excel: kpis.some(k => k.data_from === 'excel'), autoBy: AUTO_BY,
    // tdoc: the KPI's source of target (lib/targets.js) — attached before its figures are typed in
    kpis: kpis.map(k => ({ id: k.id, no: k.no, name: k.name, weight: k.weight, data_from: k.data_from, source: k.source, status: k.status, tdoc: tdocs[k.id] || null, measures: k.measures.map(m => ({ id: m.id, no: m.no, name: m.name, kind: m.kind, direction: m.direction, target: m.target, unit: m.unit, scoring: m.scoring, numerator: m.numerator, denominator: m.denominator, formula: m.formula, source_key: m.source_key })) })),
    people: people.map(e => {
      const rows = byPerson.get(e.id) || [], r = rows.map(y => y.x), ks = kpiScoresOf(p, e.id, roleId, kpis, rows), t = roleTotal(ks);
      const earned = t ? t.total_score : 0, withData = t ? t.weight_with_data : 0;
      const complete = Math.abs(withData - 100) < 0.001 && Math.abs(roleWeight - 100) < 0.001;
      const comments = review.flags(p, notes[e.id]); // { needed, employee, manager, signed, done }
      return {
        id: e.id, name: e.name, staff_no: e.staff_no, reports_to: e.boss_name ? { name: e.boss_name, role: e.boss_role } : null,
        results: Object.fromEntries(r.map(x => [x.measure_id, x])),
        kpis: Object.fromEntries(ks.map(x => [x.kpi_id, x])),
        earned, withData, complete, comments, srcGap, locked,
        ofAvailable: withData ? 100 * earned / withData : null, // how well they did on the KPIs that have data so far
        // final: every figure in, the sources of target given, and (from November 2026) B–D written and signed by the employee, line manager and HR
        rating: complete && !srcGap && !locked && (!comments.needed || comments.done) ? levelOf(earned) : null
      };
    })
  };
}

function ticketsBehind(periodId, employeeId, measureId) {
  const p = period(periodId), e = db.prepare('SELECT * FROM employees WHERE id = ?').get(employeeId), m = db.prepare('SELECT * FROM measures WHERE id = ?').get(measureId);
  if (!e || !m || !SOURCES[m.source_key]) throw new Error('No ticket list for this figure.');
  return { source: SOURCES[m.source_key].label, ...figure(m.source_key, e.name, p) };
}

module.exports = { calculate, useSystem, enter, scores, rolesIn, roleOf, progress, cards, close, reopen, keptJd, ticketsBehind, LEVEL_INFO, levelsOut, levelOf, AUTO_BY };
