// Excel export: Weight Check, KPI Register, KPI Calculations, a Data Collection sheet with live formulas, and the database layout.
const ExcelJS = require('exceljs');
const { db } = require('./db');
const { scoreRule } = require('./suggest');

const ORANGE = 'FFE36C0A', DARK = 'FF3A3A3A', GREEN = 'FFE2EFDA', RED = 'FFF8CBAD', AMBER = 'FFFFF2CC', INPUT = 'FFFFF7F0';
const KIND = { percent: '%', time: 'Time', count: 'Count', average: 'Average', availability: 'Availability %', check: 'Yes / No', trend: 'Trend' };
const SIGN = { '>=': '≥', '<=': '≤' };

function sheet(wb, name, cols, widths) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map((h, i) => ({ header: h, width: widths[i] || 14 }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 30;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  return ws;
}
const fill = (cell, argb) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; };
function finish(ws) {
  ws.eachRow((row, n) => { row.font = { ...(row.font || {}), name: 'Calibri', size: 10, bold: n === 1 || row.font?.bold }; if (n > 1) row.alignment = { vertical: 'top', wrapText: true }; });
}

async function buildWorkbook(roles) {
  const CAP = require('./scoring').cap(); // the most one measure can score (lib/scoring.js)
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SFKL KPI Weights & Calculation';

  // 1. Weight Check
  const w1 = sheet(wb, 'Weight Check', ['Department', 'Role', 'File', 'KPIs', 'Total weight', 'Adds up to 100%?', 'Problems found', 'Measures', 'Agreed', 'To clarify'],
    [18, 32, 44, 7, 11, 13, 70, 10, 9, 10]);
  for (const r of roles) {
    const row = w1.addRow([r.dept, r.name, r.file, r.kpis, r.total / 100, r.ok ? 'Yes' : 'No', r.issues.map(i => (i.level === 'error' ? '✗ ' : '! ') + i.text).join('\n'), r.measures, r.agreed, r.unclear]);
    row.getCell(5).numFmt = '0%';
    fill(row.getCell(6), r.ok ? GREEN : RED);
    if (r.issues.length) fill(row.getCell(7), r.ok ? AMBER : RED);
  }
  finish(w1);

  // 1b. KPI Register (Internal Audit's brief): one row per KPI — description, target, source of target, formula, evidence,
  // frequency, weight, baseline, owner, and where the figures come from (a system, or manual with the month a system takes over)
  const HOW_FROM = { system: 'A work system', excel: 'An Excel sheet', manual: 'Manual (typed in)', unsure: 'Not sure yet' };
  const reg = db.prepare(`SELECT d.name AS dept, r.name AS role, k.*, s.name AS src_name,
      (SELECT group_concat(COALESCE(NULLIF(m.formula, ''), m.name), char(10)) FROM measures m WHERE m.kpi_id = k.id) AS formulas
    FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id LEFT JOIN data_sources s ON s.id = k.source_id
    WHERE k.active = 1 AND r.active = 1 ORDER BY d.name, r.name, k.no`).all();
  const wr = sheet(wb, 'KPI Register', ['Department', 'Role', 'KPI #', 'KPI', 'Description (how it is measured)', 'Target', 'Source of target', 'Formula', 'Evidence',
    'Frequency', 'Weight', 'Baseline', 'Owner', 'Figures come from', 'System / sheet', 'A system fills it from'],
    [16, 26, 6, 30, 40, 34, 34, 40, 30, 12, 8, 16, 22, 18, 22, 14]);
  for (const k of reg) {
    const row = wr.addRow([k.dept, k.role, k.no, k.name, k.measurement, k.target, k.target_source || k.target_basis || '', k.formulas || '', k.evidence, k.frequency,
      (k.weight || 0) / 100, k.baseline || '', k.owner || '', HOW_FROM[k.data_from] || '', k.src_name || k.source_other || '', k.auto_from || '']);
    row.getCell(11).numFmt = '0%';
    for (const c of [12, 13]) if (!row.getCell(c).value) fill(row.getCell(c), AMBER); // not filled in yet
  }
  finish(wr);

  // rows used by sheets 2 and 3
  const rows = db.prepare(`SELECT d.name AS dept, r.id AS role_id, r.name AS role, k.no AS kno, k.name AS kpi, k.weight, k.target AS jd_target,
      (SELECT COUNT(*) FROM measures x WHERE x.kpi_id = k.id) AS kcount, m.*
    FROM measures m JOIN kpis k ON k.id = m.kpi_id JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id
    WHERE k.active = 1 AND r.active = 1 ORDER BY d.name, r.name, k.no, m.no`).all();

  // 2. KPI Calculations
  const w2 = sheet(wb, 'KPI Calculations', ['Department', 'Role', 'KPI #', 'KPI', 'Weight', 'Target in JD', 'Measure #', 'Measure', 'Type', 'Count this (numerator)',
    'Out of (denominator)', 'Calculation', 'Target', 'How it is scored', 'Data from', 'Evidence', 'Frequency', 'Status', 'Note'],
    [16, 26, 6, 30, 8, 40, 9, 32, 11, 36, 30, 44, 10, 26, 24, 22, 11, 10, 40]);
  for (const m of rows) {
    const row = w2.addRow([m.dept, m.role, m.kno, m.kpi, (m.weight || 0) / 100, m.jd_target, `${m.kno}.${m.no}`, m.name, KIND[m.kind] || m.kind, m.numerator, m.denominator,
      m.formula, `${SIGN[m.direction] || ''} ${m.target ?? ''} ${m.unit || ''}`.trim(), scoreRule(m), m.source, m.evidence, m.frequency, m.status, m.note]);
    row.getCell(5).numFmt = '0%';
    fill(row.getCell(18), m.status === 'Agreed' ? GREEN : m.status === 'Edited' ? 'FFDDEBF7' : AMBER);
  }
  finish(w2);

  // 3. Data Collection: one row per measure; type the figures in the orange columns, Actual / Score / Points are formulas
  const w3 = sheet(wb, 'Data Collection', ['Department', 'Role', 'Employee', 'Staff no', 'Period', 'KPI', 'KPI weight', 'Measure', 'Type', 'Count this (numerator)', 'Out of (denominator)',
    'Enter: numerator', 'Enter: denominator', 'Enter: value (time, count, Yes=1/No=0)', 'Actual', 'Target', 'Better if', 'Score %', 'Points (of 100)', 'Evidence ref'],
    [16, 26, 18, 9, 10, 30, 8, 32, 11, 32, 28, 11, 11, 13, 9, 8, 8, 9, 9, 16]);
  let roleStart = null, last = null;
  const total = () => {
    const r = w3.addRow(['', `${last.role} — total score`]);
    r.getCell(19).value = { formula: `SUM(S${roleStart}:S${r.number - 1})` };
    r.getCell(19).numFmt = '0.0';
    r.font = { bold: true }; fill(r.getCell(2), GREEN); fill(r.getCell(19), GREEN);
    w3.addRow([]);
  };
  for (const m of rows) {
    if (last && last.role_id !== m.role_id) total();
    if (!last || last.role_id !== m.role_id) roleStart = w3.rowCount + 1;
    const row = w3.addRow([m.dept, m.role, '', '', '', `${m.kno}. ${m.kpi}`, (m.weight || 0) / 100, m.name, KIND[m.kind] || m.kind, m.numerator, m.denominator, null, null, null, null,
      m.target, m.direction === '<=' ? 'Lower' : 'Higher']);
    const n = row.number;
    const ratio = ['percent', 'availability', 'trend'].includes(m.kind) ? `IF(AND(ISNUMBER(L${n}),N(M${n})>0),L${n}/M${n}*100,"")`
      : m.kind === 'average' ? `IF(AND(ISNUMBER(L${n}),N(M${n})>0),L${n}/M${n},"")` : `IF(ISNUMBER(N${n}),N${n},"")`;
    row.getCell(15).value = { formula: ratio };
    const met = m.direction === '<=' ? `O${n}<=P${n}` : `O${n}>=P${n}`;
    const score = m.scoring === 'met' ? `IF(${met},100,0)`
      : m.direction === '<=' ? `IF(O${n}<=P${n},IF(O${n}>0,MIN(${CAP},100*P${n}/O${n}),${CAP}),IF(O${n}>0,100*P${n}/O${n},0))` : `IF(P${n}>0,MIN(${CAP},100*O${n}/P${n}),100)`;
    row.getCell(18).value = { formula: `IF(O${n}="","",${score})` };
    row.getCell(19).value = { formula: `IF(R${n}="","",R${n}*G${n}/${m.kcount})` };
    row.getCell(7).numFmt = '0%'; row.getCell(15).numFmt = '0.0'; row.getCell(18).numFmt = '0'; row.getCell(19).numFmt = '0.0';
    const inputs = ['percent', 'availability', 'trend', 'average'].includes(m.kind) ? [12, 13] : [14];
    for (const c of inputs) fill(row.getCell(c), INPUT);
    last = m;
  }
  if (last) total();
  finish(w3);

  // 4. Database: what each table holds, for IT / reporting
  const w4 = sheet(wb, 'Database', ['Table', 'What one row is', 'Main columns', 'Filled by'], [16, 44, 80, 30]);
  [
    ['departments', 'A department (one JD sub-folder)', 'id, name', 'Folder scan'],
    ['roles', 'A role = one JD file', 'id, dept_id, name, job_title, doc_title, doc_ref, version, effective, file, stated_total, active', 'Folder scan'],
    ['kpis', 'A KPI row in the JD table', 'id, role_id, no, name, target, measurement, evidence, frequency, weight_text, weight (number), active', 'Folder scan'],
    ['measures', 'One measurable part of a KPI target', 'id, kpi_id, no, name, kind, numerator, denominator, formula, direction (>= / <=), target, unit, scoring (linear / met), source, evidence, frequency, note, status (Suggested / Edited / Agreed)', 'Suggested by the rules, then edited / agreed in the app'],
    ['employees', 'A person holding a role', 'id, staff_no, name, role_id, active', 'Data collection (later)'],
    ['periods', 'A reporting period, e.g. Oct 2026', 'id, label, start_date, end_date, closed', 'Data collection (later)'],
    ['results', 'The figure for one measure, person and period', 'id, measure_id, period_id, employee_id, numerator, denominator, value (the actual), evidence_ref, entered_by, entered_at', 'Data collection (later): SavBill / NMS extracts, line managers'],
    ['v_measure_scores', 'View: score 0–100 for each result', 'result_id, period_id, employee_id, measure_id, kpi_id, value, target, score', 'Calculated'],
    ['v_kpi_scores', 'View: KPI score = average of its measures; weighted = KPI score × weight', 'period_id, employee_id, role_id, kpi_id, weight, kpi_score, weighted_score, measures_with_data, measures_total', 'Calculated'],
    ['v_role_scores', 'View: total score out of 100 per person and period', 'period_id, employee_id, role_id, total_score, weight_with_data', 'Calculated']
  ].forEach(r => w4.addRow(r));
  finish(w4);

  // 5. Read Me
  const w5 = wb.addWorksheet('Read Me');
  w5.getColumn(1).width = 120;
  [
    ['SFKL KPI Weights & Calculations', true],
    [`Exported ${new Date().toLocaleString('en-GB')}. ${roles.length} roles, ${roles.filter(r => r.ok).length} add up to 100%.`],
    [''],
    ['Weight Check — one row per JD. "Adds up to 100%?" is No when the weights do not total exactly 100% or a weight cannot be read.', false],
    ['KPI Register — one row per KPI: description, target, source of target, formula, evidence, frequency, weight, baseline, owner, and where the figures come from (a system, or manual with the month a system takes over). Amber = baseline or owner not filled in yet.', false],
    ['KPI Calculations — each KPI target split into its measurable parts, with what to count, what it is out of, the target and how it is scored.'],
    ['   Suggested = made by the rules from the JD wording. Edited / Agreed = changed or confirmed in the app. "To clarify" rows need a definition agreed with the role owner.'],
    ['Data Collection — type the figures in the orange cells. Actual, Score % and Points are formulas. Points = Score × KPI weight ÷ number of measures in that KPI.'],
    ['   Each role block ends with its total score out of 100. Copy a block per employee and period.'],
    ['Database — the tables in data/kpi-calc.db that hold the KPIs now and the collected results later.'],
    [''],
    ['Scoring', true],
    [`Higher is better: score = actual ÷ target, max ${CAP}% — reaching the target earns the full weight (75% against 85%, weight 15 → 13.2 points).  Lower is better: ${CAP > 100 ? `target ÷ actual, max ${CAP}%.` : '100% at or under the target, above it target ÷ actual.'}`],
    ['Met / not met (availability, zero-targets, Yes/No checks): 100% or 0%.  KPI score = average of its measures.  Role total = sum of KPI score × weight.'],
    [`Rating: the total is rounded to a whole % and read against the bands — ${require('./scoring').ranges(require('./scoring').levels()).map(l => `L${l.level} ${l.label} ${l.range}`).join(' · ')}.`]
  ].forEach(([t, b]) => { const r = w5.addRow([t]); r.font = { name: 'Calibri', size: b ? 13 : 10, bold: !!b, color: b ? { argb: ORANGE } : undefined }; });
  return wb;
}

module.exports = { buildWorkbook };
