// What is wrong in each department, for HR to download and send to that department (Dec 2026).
// The same checks as HR's Follow up on the Dashboard (public/app.js hrFollowItems), in plain words, one row per problem:
//   - a role whose KPIs break HR's JD template rule (3 to 5 KPIs, adding up to 100%) — locked from December 2026
//   - things HR's JD template asks for that the JD is missing
//   - a KPI whose "Source of target" column is empty, or whose source of target could not be confirmed
//   - source documents the JD names (SOP, SLA, policy…) that nobody has uploaded yet
//   - people on the staff list with no JD yet (their department's new JD is not uploaded, or it did not match their designation)
const ExcelJS = require('exceljs');

// the staff list's department name as the system's department (the same match as the staff import, lib/people.js:
// "Service Delivery & Infrastructure" = Service Delivery, "Finance Department" = Finance)
const deptKey = n => String(n || '').toLowerCase().replace(/&/g, ' and ').replace(/\bdep(ar)?t(ment)?s?\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function deptMatcher() {
  const have = require('./db').db.prepare('SELECT name FROM departments').all().map(d => ({ name: d.name, key: deptKey(d.name) })).filter(h => h.key);
  return n => { const k = deptKey(n); const h = k && (have.find(x => x.key === k) || have.find(x => k.startsWith(x.key + ' ') || x.key.startsWith(k + ' '))); return h ? h.name : n; };
}
// a role name that is still the JD template's placeholder: "[Job Title]", "[Document Title]", "Job Title"…
const placeholder = name => /\[[^\]]*\]/.test(String(name || '')) || /^\s*(job|document|position)\s+title\s*$/i.test(String(name || ''));
const sameAs100 = t => Math.abs(t - 100) < 0.001;
const monthWords = iso => iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' }) : '';

// every problem, by department: [{ dept, rows: [{ role, kpi, kind, problem, fix, locked }] }]
// inScope (lib/auth.js deptScope): a line manager gets only the departments they look after; null = all (HR)
// scope: null = everything (HR); a function = whole departments; { dept, role, person } (auth.viewScope) = the departments a
// manager heads in full, elsewhere only the roles their people are in and their people (16 Dec 2026)
function build(scope = null) {
  const sc = typeof scope === 'function' ? { dept: scope, role: () => false, person: () => false } : scope;
  const pre = require('./cycle').pre(), by = new Map();
  let roleOk = true;
  const add = (dept, row) => { if (!roleOk) return; if (!by.has(dept)) by.set(dept, []); by.get(dept).push(row); };
  for (const r of pre) {
    roleOk = !sc || sc.dept(r.dept) || sc.role(r.id);
    const role = r.name + (r.jd.file ? ` (${r.jd.file})` : ''), total = r.kpis.reduce((a, k) => a + (k.weight || 0), 0);
    // the JD's job title was left as the template's placeholder, e.g. "[Job Title]": the role shows under that name
    if (placeholder(r.name)) add(r.dept, { role, kpi: '', kind: 'Job title',
      problem: `The job title in the JD${r.jd.file ? ` ${r.jd.file}` : ''} was left as the template placeholder "${r.name}", so the role shows as "${r.name}" in the system${r.people ? ` (${r.people} ${r.people === 1 ? 'person is' : 'people are'} in it)` : ''}.`,
      fix: 'Fill in the real job title in the JD (Document Title and Job Title), and send the corrected JD to HR to replace it.', locked: '' });
    // HR's rule: 3 to 5 KPIs adding up to 100% (lib/kpirules.js)
    if (r.rule && !r.rule.ok) {
      const bits = [];
      if (r.rule.kpis < r.rule.min || r.rule.kpis > r.rule.max) bits.push(`it has ${r.rule.kpis} KPI${r.rule.kpis === 1 ? '' : 's'} — HR's JD template allows ${r.rule.min} to ${r.rule.max}`);
      if (!sameAs100(r.rule.total)) bits.push(`its KPI weights add up to ${Math.round(r.rule.total * 100) / 100}%, not 100%`);
      add(r.dept, { role, kpi: '', kind: 'KPI rule', problem: (s => s.charAt(0).toUpperCase() + s.slice(1))(bits.join('; and ')) + '.',
        fix: 'Correct the KPIs in the JD (3 to 5 KPIs, weights adding up to 100%) and send the corrected JD to HR.',
        locked: r.rule.locked ? `Locked for ${r.period ? r.period.label : 'this month'}` : r.rule.from ? `Will be locked from ${monthWords(r.rule.from)}` : '' });
    } else if (r.kpis.length && !sameAs100(total)) {
      add(r.dept, { role, kpi: '', kind: 'Weights', problem: `The KPI weights add up to ${Math.round(total * 100) / 100}%, not 100%. Nobody in this role can get a final score.`,
        fix: 'Correct the weights in the JD so they add up to 100%, and send the corrected JD to HR.', locked: '' });
    }
    // HR's JD template (lib/jdcheck.js): every item it asks for that is missing or blank
    const ch = r.jd.file && r.jd.check;
    if (ch && ch.items) for (const i of ch.items.filter(i => !i.ok && i.level === 'missing'))
      add(r.dept, { role, kpi: '', kind: 'JD template', problem: `The JD is missing: ${i.text}${i.group ? ` (${i.group})` : ''}.`, fix: 'Add it to the JD (HR\'s JD template) and send the corrected JD to HR.', locked: '' });
    // sources of target: only for roles with people in them, in months that need them (from November 2026)
    const need = r.people ? r.kpis.filter(k => k.tdoc && k.tdoc.needed && !k.tdoc.ok) : [];
    for (const k of need) {
      const kpi = `KPI ${k.no} · ${k.name}`, c = k.tdoc.src;
      if (!k.tdoc.jdSource && !k.tdoc.monthly) {
        add(r.dept, { role, kpi, kind: 'Source of target', problem: 'The JD\'s "Source of target" column is empty for this KPI, so its figures stay locked.',
          fix: 'Fill in the "Source of target" column in the JD: the document and section the target comes from (SOP, SLA, policy, target sheet).', locked: 'Figures locked' });
        continue;
      }
      if (!k.tdoc.jdSource || !c) continue;
      const miss = (c.cites || []).filter(x => !x.doc).map(x => x.name);
      if (miss.length) add(r.dept, { role, kpi, kind: 'Source document', problem: `The JD names ${miss.map(m => `"${m}"`).join(', ')} as the source of target, but ${miss.length === 1 ? 'it has' : 'they have'} not been uploaded.`,
        fix: `Send HR ${miss.length === 1 ? 'that document' : 'those documents'} to upload under Source documents.`, locked: 'Figures locked' });
      else if (c.level === 'bad') add(r.dept, { role, kpi, kind: 'Source of target', problem: c.text || 'The source of target in the JD could not be confirmed.',
        fix: 'Check the "Source of target" in the JD against the document it names, and send HR the correction.', locked: 'Figures locked' });
    }
  }
  // notes on the JDs (lib/check.js warnings) that the department fixes in its JD; they do not stop scores. Left out: a target that
  // changed after its calculation was agreed (HR checks that in the app) and the Job Title note of a "[Job Title]" role (a Job title row above)
  const active = new Map(pre.map(r => [r.id, r]));
  for (const c of require('./check').checkAll()) {
    const r = active.get(c.id); if (!r) continue;
    const role = c.name + (r.jd.file ? ` (${r.jd.file})` : '');
    roleOk = !sc || sc.dept(c.dept) || sc.role(c.id);
    for (const i of c.issues.filter(i => i.level === 'warn')) {
      if (/the JD target changed after its calculation/.test(i.text) || (placeholder(c.name) && /^Job Title says/.test(i.text))) continue;
      const kpi = (i.text.match(/^KPI (\d+) "([^"]*)"/) || []).slice(1).join(' · ').replace(/^(\d+)/, 'KPI $1');
      const fix = /^Same Document Reference/.test(i.text) ? 'Give each JD its own Document Reference, and send the corrected JD to HR.'
        : /^Same KPIs, targets and weights/.test(i.text) ? 'Check each role has its own JD (not a copy of another role\'s), and send HR the correct JD.'
        : /^Job Title says/.test(i.text) ? 'Make the Job Title and the Document Title the same in the JD, and send the corrected JD to HR.'
        : 'Correct it in the JD and send the corrected JD to HR.';
      add(c.dept, { role, kpi, kind: 'Note on the JD', problem: i.text.replace(/ This is only the JD's heading.*$/, ' (Only the JD\'s heading — weights and scores are not affected.)'), fix, locked: '' });
    }
  }
  roleOk = true;
  // people with no JD (no KPI role), by the department on the staff list — a manager who does not head the department: their own people only
  const sys = deptMatcher();
  const mineOnly = sc ? (() => { const by2 = new Map(); for (const e of require('./db').db.prepare('SELECT id, designation, department FROM employees WHERE active = 1 AND role_id IS NULL').all()) {
      if (sc.dept(sys(e.department || 'No department')) || !sc.person(e.id) || (sc.any && !sc.any(e.department || ''))) continue; const k = e.department || 'No department'; const g = by2.get(k) || { dept: k, n: 0, d: new Map() }; g.n++; if (e.designation) g.d.set(e.designation, (g.d.get(e.designation) || 0) + 1); by2.set(k, g); }
    return [...by2.values()].map(g => ({ dept: g.dept, n: g.n, designations: [...g.d].map(([d, c]) => ({ d, c })) })); })() : [];
  for (const g of [...require('./people').noRoleByDept().filter(g => !sc || sc.dept(sys(g.dept))), ...mineOnly]) {
    add(sys(g.dept), { role: g.designations.length ? g.designations.map(x => `${x.d}${x.c > 1 ? ` (${x.c})` : ''}`).join(', ') : '(no designation on the staff list)', kpi: '', kind: 'No JD',
      problem: `${g.n} ${g.n === 1 ? 'person has' : 'people have'} no JD in the system yet, so they have no KPIs and no scorecard.`,
      fix: 'If one of the JDs already in the system fits, the line manager or HOD picks it on "Pick a JD for my people". Otherwise send HR the new JD for the role (on HR\'s JD template).', locked: '' });
  }
  // people their HOD sent to HR: no JD of their department fits (lib/jdpick.js) — HR picks one or uploads a new JD
  for (const e of require("./db").db.prepare("SELECT id, name, staff_no, designation, department, jd_to_hr, jd_to_hr_why FROM employees WHERE active = 1 AND role_id IS NULL AND jd_to_hr IS NOT NULL ORDER BY department, name").all())
    if (!sc || sc.dept(sys(e.department || 'No department')) || sc.person(e.id))
    add(sys(e.department || 'No department'), { role: e.designation || '(no designation on the staff list)', kpi: `${e.name}${e.staff_no ? ` (${e.staff_no})` : ''}`, kind: 'No JD — sent to HR',
      problem: e.jd_to_hr_why === 'notmine' ? `Their HOD says they are not in this department (${e.jd_to_hr}). Check their department on the staff list.` : `Their HOD says none of the department's JDs fits (${e.jd_to_hr}).`, fix: 'HR picks their JD on Staff & reporting lines, or uploads the JD for their role.', locked: '' });
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([dept, rows]) => ({ dept, rows }));
}

// the departments that have something to fix, with how many problems each
const summary = (scope = null) => build(scope).map(d => ({ dept: d.dept, n: d.rows.length }));

// an Excel workbook: one sheet per department (only the one asked for when dept is given)
async function workbook(dept, scope = null) {
  let list = build(scope);
  if (dept) { list = list.filter(d => d.dept === dept); if (!list.length) throw new Error(`Nothing to fix in ${dept}.`); }
  if (!list.length) throw new Error('Nothing to fix: no department has errors.');
  const wb = new ExcelJS.Workbook(), today = new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'long', year: 'numeric' });
  wb.creator = 'SFKL KPI System';
  const used = new Set();
  for (const d of list) {
    let name = d.dept.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Department';
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${name.slice(0, 27)} (${i})`;
    used.add(name.toLowerCase());
    const ws = wb.addWorksheet(name);
    ws.columns = [{ width: 34 }, { width: 30 }, { width: 18 }, { width: 60 }, { width: 60 }, { width: 22 }];
    ws.addRow([`${d.dept} — things to fix in the KPI system`]).font = { bold: true, size: 14 };
    ws.addRow([`Savanna Fibre (Kenya) Limited · from HR · ${today} · ${d.rows.length} item${d.rows.length === 1 ? '' : 's'}`]).font = { italic: true, color: { argb: 'FF666666' } };
    ws.addRow([]);
    const h = ws.addRow(['Role (JD file)', 'KPI', 'Type', 'What is wrong', 'What to do', 'Effect']);
    h.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    h.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8731A' } }; });
    for (const x of d.rows) {
      const row = ws.addRow([x.role, x.kpi, x.kind, x.problem, x.fix, x.locked]);
      row.alignment = { wrapText: true, vertical: 'top' };
      if (x.locked) row.getCell(6).font = { bold: true, color: { argb: 'FFB5482E' } };
    }
    ws.views = [{ state: 'frozen', ySplit: 4 }];
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  return wb.xlsx.writeBuffer();
}

module.exports = { build, summary, workbook, deptKey, deptMatcher };
