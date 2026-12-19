// Scorecards (HR, administrators, management): the scorecard cycle in three tabs.
//   1. Pre-scorecard     — every role's KPIs and targets as the JD states them, where each target comes from (an SLA, a policy,
//                          the period's target…), and the figures to be filled each month with where they come from
//   2. Scorecard filling — the month's progress: each figure, who entered it and from where, its evidence, and the review comments
//   3. Post-scorecard    — the finished scorecards, with their evidence files (by name) and comments
const path = require('path');
const { db } = require('./db');
const month = require('./month');
const evidence = require('./evidence');
const review = require('./review');
const sources = require('./sources');

// ---------- where a target comes from ----------
// JDs from late 2026 have a "Source of target" column (e.g. "SLA"): that is shown as it is (kpis.target_source).
// For a JD without it, the source is looked for in the JD's own words:
// Each rule looks through the KPI name, its target, how it is measured and its evidence (the JD's KPI table), in that order,
// and reports what it found and in which column. HR can type the basis by hand when the JD names none (kpis.target_basis).
const COLS = [['name', 'KPI'], ['target', 'Target'], ['measurement', 'How it is measured'], ['evidence', 'Evidence']];
const RULES = [
  [/\bSD\s*SLA\b(?:\s*[—–-]?\s*\d{1,2}\s+[A-Z][a-z]{2,8}\s+\d{4})?/, m => `Service Delivery SLA (${m.replace(/\s+/g, ' ').trim()})`],
  [/\bP1\s*[–-]\s*P4\b|\bpriority matrix\b|\bescalat\w* matrix\b|\bwithin matrix\b/i, () => 'Incident priority matrix (P1–P4)'],
  [/\b(?:agreed|contractual)\s+SLA\b[^;.]{0,25}/i, m => `Agreed SLA — "${m.trim()}"`],
  [/\bSLA\b/, () => 'SLA (service level agreement)'],
  [/\bpolicy\s*\d+\b|\(policy\s*\d+\)/i, m => `Company policy (${m.replace(/[()]/g, '').trim()})`],
  [/\bpolic(?:y|ies)\b/i, () => 'Company policy'],
  [/\bSOPs?\b/, () => 'Standard operating procedure (SOP)'],
  [/\bapproved technical standards?\b|\btechnical standards?\b/i, () => 'Approved technical standards'],
  [/\bcontract(?:ual)?\b/i, () => 'Contract / contractual terms'],
  [/\bstatutory\b|\bdata protection\b|\bregulat\w+\b|\blicensed\b/i, () => 'Law / regulation'],
  [/\bbudget\b|\bapproved variance\b/i, () => 'Approved budget'],
  [/\b(?:of|vs\.?|against)\s+(?:the\s+)?(?:period|campaign|monthly|zone|regional|sales)?\s*targets?\b|\bperiod target\b/i, () => 'The period\'s target (set by management each period)']
];
function basisOf(k) {
  const found = [];
  for (const [re, label] of RULES) {
    for (const [col, colName] of COLS) {
      const m = String(k[col] || '').match(re);
      if (!m) continue;
      const l = label(m[0]);
      if (!found.some(f => f.label === l) && !(l.startsWith('SLA (') && found.some(f => /SLA/.test(f.label)))) found.push({ label: l, col: colName, text: m[0].trim() });
      break; // the first column it appears in is enough
    }
  }
  return found;
}

const DATA_FROM = { manual: 'Entered by hand by the manager', excel: 'From an Excel sheet', system: 'From a work system', unsure: 'Manager not sure yet' };
// what has to be typed in each month for one measure, in words
function fillOf(m) {
  if (m.scoring === 'met') return 'Yes / No';
  if (m.numerator && m.denominator) return `two numbers: ${m.numerator}, out of ${m.denominator}`;
  return `One figure${m.unit ? ` (${m.unit})` : ''}`;
}
const SIGN = { '>=': '≥', '<=': '≤' };
const targetWords = m => m.target == null ? '' : `${SIGN[m.direction] || ''} ${m.target}${m.unit === '%' ? '%' : m.unit ? ` ${m.unit}` : ''}`.trim();

// ---------- 1. Pre-scorecard ----------
function pre() {
  const roles = db.prepare(`SELECT r.*, d.name AS dept, (SELECT COUNT(*) FROM employees e WHERE e.role_id = r.id AND e.active = 1) AS people
    FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 ORDER BY d.name, r.name`).all();
  const kpisOf = db.prepare('SELECT * FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no');
  const measuresOf = db.prepare('SELECT * FROM measures WHERE kpi_id = ? ORDER BY no');
  // sources of target are checked against the latest month still open (a monthly target needs that month's own)
  const open = db.prepare('SELECT * FROM periods WHERE closed = 0 ORDER BY start_date DESC').get() || null;
  return roles.map(r => { const ev = open ? evidence.list(open.id, r.id) : []; return {
    id: r.id, name: r.name, dept: r.dept, people: r.people, period: open && { id: open.id, label: open.label },
    // 3 to 5 KPIs adding up to 100% (lib/kpirules.js); locked: the open month's figures and scorecards can't be filled until fixed
    // soon: a month before the lock (November 2026) — only a warning that the role will be locked
    rule: (() => { const kr = require('./kpirules'), f = open ? kr.forPeriod(open, r.id) : null; return { ...kr.ofRole(r.id), locked: !!(f && f.locked), soon: !!(f && f.soon) }; })(),
    jd: { file: r.file.startsWith('manual:') ? null : path.basename(r.file), doc_ref: r.doc_ref, version: r.version, effective: r.effective,
      check: r.jd_check ? JSON.parse(r.jd_check) : null }, // against HR's JD template (lib/jdcheck.js)
    kpis: kpisOf.all(r.id).map(k => {
      const src = k.source_id ? sources.byId(k.source_id) : null;
      return {
        id: k.id, no: k.no, name: k.name, weight: k.weight, target: k.target, measurement: k.measurement, evidence: k.evidence, frequency: k.frequency,
        // 1. the JD's own "Source of target" column, when it has one; 2. what HR noted; 3. what the JD's wording names
        basis_jd: k.target_source || null, basis: k.target_source ? [] : basisOf(k), basis_hr: k.target_basis || null,
        from: k.data_from ? DATA_FROM[k.data_from] || k.data_from : null, source: src ? src.name : k.source_other || null, data_from: k.data_from || null,
        // the KPI register's own details (lib/sources.js register): baseline, owner, the month a system will fill it
        baseline: k.baseline || null, owner: k.owner || null, auto_from: k.auto_from || null,
        // filled by a system already ("system-verified"): then no month to become automatic is needed
        auto: sources.status(k, measuresOf.all(k.id), src).key === 'connected',
        // the files the figures came from: the Excel sheet behind the KPI (when one is uploaded), and the open month's evidence files
        sheet: src && src.file_name ? { id: src.id, file_name: src.file_name } : null,
        files: ev.filter(e => e.kpi_id === k.id).map(e => ({ id: e.id, file_name: e.file_name, description: e.description || null, size: e.size, person: e.person || null, by: e.uploaded_by, at: e.uploaded_at })),
        tdoc: require('./targets').statusOf(k.id, open),
        measures: measuresOf.all(k.id).map(m => ({ id: m.id, no: m.no, name: m.name, fill: fillOf(m), target: targetWords(m), status: m.status, evidence: m.evidence }))
      };
    })
  }; });
}
function setBasis(kpiId, text) {
  const t = String(text ?? '').trim().slice(0, 300) || null;
  if (!db.prepare('UPDATE kpis SET target_basis = ? WHERE id = ?').run(t, +kpiId).changes) throw new Error('KPI not found.');
  return { basis_hr: t };
}

// who typed each figure in: a figure keeps only how it came in ("Entered by hand"), but every save is in the activity log
// ("Saved a figure", by the signed-in person, its detail starting with the person scored) a moment after the figure's own time
const savesLog = () => db.prepare("SELECT at, who, detail FROM audit WHERE action = 'Saved a figure' AND who IS NOT NULL").all();
function saversOf(names, log) {
  const by = new Map();
  if (!names.length) return by;
  for (const a of log) {
    const n = String(a.detail || '').split(' · ')[0];
    if (!names.includes(n)) continue;
    if (!by.has(n)) by.set(n, []);
    by.get(n).push({ t: Date.parse(a.at), who: a.who });
  }
  return by;
}
const saverOf = (by, name, at) => { const t = Date.parse(at), xs = by.get(name) || []; let best = null;
  for (const x of xs) { const d = x.t - t; if (d >= -2000 && d <= 15000 && (!best || Math.abs(d) < Math.abs(best.t - t))) best = x; } return best ? best.who : null; };

// ---------- 2 and 3. The month: every scorecard, its figures (who entered each, from where), evidence and comments ----------
function monthOf(periodId) {
  const period = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!period) throw new Error('Month not found.');
  const roles = [], log = savesLog();
  for (const id of month.rolesIn(period.id)) {
    const s = month.scores(period.id, id), ms = s.kpis.flatMap(k => k.measures);
    if (!ms.length || !s.people.length || !s.role) continue;
    // evidence only for the KPIs on the scorecard, as on the scorecard itself
    const ev = evidence.list(period.id, id).filter(e => s.kpis.some(k => k.id === e.kpi_id));
    const notes = review.forPeople(period.id, s.people.map(p => p.id)), savers = saversOf(s.people.map(p => p.name), log);
    roles.push({
      id: s.role.id, name: s.role.name, dept: s.role.dept, roleWeight: s.roleWeight,
      // the role's JD: uploaded (not typed in), on HR's JD template (nothing missing), 3 to 5 KPIs at 100% — the line manager uploads it
      jd: (() => { const x = db.prepare('SELECT file, jd_check FROM roles WHERE id = ?').get(s.role.id) || {}, c = x.jd_check ? JSON.parse(x.jd_check) : null, rule = require('./kpirules').ofRole(s.role.id);
        const file = !!x.file && !x.file.startsWith('manual:');
        return { file, template: !!(file && c && !c.missing), rule: rule.ok, ok: file && !!(c && !c.missing) && rule.ok }; })(),
      kpis: s.kpis.map(k => ({ id: k.id, no: k.no, name: k.name, weight: k.weight, data_from: k.data_from, tdoc: k.tdoc || null, from: k.data_from ? DATA_FROM[k.data_from] || k.data_from : null, source: k.source || null,
        measures: k.measures.map(m => ({ id: m.id, name: m.name, unit: m.unit, target: targetWords(m), scoring: m.scoring })) })),
      people: s.people.map(p => {
        const mine = ev.filter(e => !e.employee_id || e.employee_id === p.id);
        const c = notes[p.id] || null;
        return {
          id: p.id, name: p.name, staff_no: p.staff_no, reports_to: p.reports_to, earned: p.earned, withData: p.withData, rating: p.rating, srcGap: p.srcGap || 0, locked: p.locked || null,
          figures: ms.filter(m => p.results[m.id]).length, expected: ms.length,
          kpisWithEvidence: s.kpis.filter(k => mine.some(e => e.kpi_id === k.id)).length,
          comments: p.comments || review.flags(period, c, p.id),
          results: Object.fromEntries(Object.entries(p.results).map(([mid, r]) => [mid, { numerator: r.numerator, denominator: r.denominator, value: r.value, score: r.score,
            note: r.evidence_ref, how: r.entered_by, by: saverOf(savers, p.name, r.entered_at), at: r.entered_at }])),
          points: Object.fromEntries(Object.entries(p.kpis).map(([kid, x]) => [kid, x.weighted_score])),
          evidence: mine.map(e => ({ id: e.id, kpi_id: e.kpi_id, file_name: e.file_name, description: e.description || null, size: e.size, whole_role: !e.employee_id, by: e.uploaded_by, at: e.uploaded_at })),
          // who signed the scorecard, and when (employee, line manager, HR)
          signs: Object.fromEntries([['manager', 'mgr'], ['hod', 'hod'], ['hr', 'hr'], ['employee', 'emp']].map(([k, f]) => [k, c && c[`${f}_signed_at`] ? { by: c[`${f}_signed_by`], at: c[`${f}_signed_at`] } : null])),
          notes: c && { self_text: c.self_text, self_by: c.self_by, self_at: c.self_at, strengths: c.strengths, improve: c.improve, rec: c.rec, rec_why: c.rec_why, mgr_by: c.mgr_by, mgr_at: c.mgr_at, hod_by: c.hod_by, hod_at: c.hod_at, emp_view: c.emp_view, emp_view_text: c.emp_view_text, emp_view_at: c.emp_view_at, appeal_by: c.appeal_by, ia_status: c.ia_status, ia_note: c.ia_note, ia_by: c.ia_by, ia_at: c.ia_at }
        };
      })
    });
  }
  roles.sort((a, b) => a.dept.localeCompare(b.dept) || a.name.localeCompare(b.name));
  return { period: { id: period.id, label: period.label, closed: !!period.closed, start_date: period.start_date }, needsComments: review.needed(period), recs: review.RECS, roles };
}

module.exports = { pre, setBasis, monthOf, basisOf };
