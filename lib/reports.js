// Reports (HR, administrators, management): three reports for a month, on screen and as Excel downloads.
//   1. Department averages — each department and the average of its final scores
//   2. Department scores   — everyone in a department: status, score and rating
//   3. Detailed scores     — everyone, KPI by KPI (the points they got on each KPI out of its weight), role by role
// The numbers are the month's scorecards exactly as Monthly Scores shows them (lib/month.js): a closed month uses the
// scorecards saved when it was closed. An average counts final scorecards only, the same as the Overview's lists.
const ExcelJS = require('exceljs');
const month = require('./month');
const { db } = require('./db');
const { checkAll } = require('./check');

const levelOf = score => month.levelOf(score); // rounded to a whole %, then read against the bands (lib/scoring.js)
const avg = xs => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

function build(periodId) {
  const roles = [];
  let period = null;
  for (const id of month.rolesIn(periodId)) {
    const s = month.scores(periodId, id), ms = s.kpis.flatMap(k => k.measures);
    period = period || s.period;
    if (!ms.length || !s.people.length) continue; // the same roles and people as the Overview and month-end counts
    roles.push({
      id: s.role.id, name: s.role.name, dept: s.role.dept, roleWeight: s.roleWeight,
      kpis: s.kpis.map(k => ({ id: k.id, no: k.no, name: k.name, weight: k.weight })),
      people: s.people.map(p => ({
        id: p.id, name: p.name, staff_no: p.staff_no, earned: p.earned, withData: p.withData, rating: p.rating, comments: p.comments || null, srcGap: p.srcGap || 0,
        figures: ms.filter(m => p.results[m.id]).length, expected: ms.length,
        kpis: Object.fromEntries(Object.entries(p.kpis).map(([k, x]) => [k, { points: x.weighted_score, score: x.kpi_score }]))
      }))
    });
  }
  if (!period) period = db.prepare('SELECT * FROM periods WHERE id = ?').get(periodId); // nobody scored in it yet
  if (!period) throw new Error('Month not found');
  const sum = ps => { const fin = ps.filter(p => p.rating), a = avg(fin.map(p => p.earned));
    return { people: ps.length, final: fin.length, notFinal: ps.length - fin.length, average: a, rating: a == null ? null : levelOf(a),
      figures: ps.reduce((n, p) => n + p.figures, 0), expected: ps.reduce((n, p) => n + p.expected, 0),
      // the same counts over the people with a final scorecard only ("Final scorecards only" on report 1)
      figuresFinal: fin.reduce((n, p) => n + p.figures, 0), expectedFinal: fin.reduce((n, p) => n + p.expected, 0) }; };
  const depts = [...new Set(roles.map(r => r.dept))].sort().map(name => {
    const rs = roles.filter(r => r.dept === name).sort((a, b) => a.name.localeCompare(b.name));
    return { name, ...sum(rs.flatMap(r => r.people)), roles: rs };
  });
  return { period: { id: period.id, label: period.label, closed: !!period.closed }, levels: month.levelsOut().map(({ min, level, label }) => ({ min, level, label })),
    total: sum(roles.flatMap(r => r.people)), depts, setup: setup() };
}

// each department's set-up, exactly as the Overview's Departments table counts it (/api/summary): roles whose KPI weights
// add up to 100%, calculations agreed by HR, KPIs with a data source. It is the set-up as it is today, whichever month is picked.
function setup() {
  const sourcedBy = new Map(db.prepare('SELECT role_id, SUM(data_from IS NOT NULL) AS n FROM kpis WHERE active = 1 GROUP BY role_id').all().map(x => [x.role_id, x.n]));
  const out = [];
  for (const r of checkAll()) {
    let d = out.find(x => x.name === r.dept);
    if (!d) out.push(d = { name: r.dept, roles: [] });
    d.roles.push({ ok: r.ok, measures: r.measures, agreed: r.agreed, kpis: r.kpis, sourced: sourcedBy.get(r.id) || 0 });
  }
  return out;
}
// a department's set-up added up (the same as deptTotals in public/app.js), and what is still outstanding, in words
function setupOf(d) {
  const s = f => d.roles.reduce((a, r) => a + r[f], 0);
  const t = { roles: d.roles.length, ok: d.roles.filter(r => r.ok).length, measures: s('measures'), agreed: s('agreed'), kpis: s('kpis'), sourced: s('sourced') };
  t.outstanding = [t.ok < t.roles && `${t.roles - t.ok} ${t.roles - t.ok === 1 ? 'role' : 'roles'} not at 100%`,
    t.agreed < t.measures && `${t.measures - t.agreed} ${t.measures - t.agreed === 1 ? 'calculation' : 'calculations'} to agree`,
    t.sourced < t.kpis && `${t.kpis - t.sourced} ${t.kpis - t.sourced === 1 ? 'KPI' : 'KPIs'} without a source`].filter(Boolean);
  return t;
}

// ---------- Excel ----------
const DARK = 'FF3A3A3A', HEAD = 'FFF1E8DC', TOTAL = 'FFF7F1E8', GREY = 'FF6B6B6B';
const RATE = { 5: 'FFDCEAD0', 4: 'FFE8F0DD', 3: 'FFEFE4D3', 2: 'FFFFF2CC', 1: 'FFF8CBAD' };
const fill = (cell, argb) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }; };
const rateText = r => r ? `L${r.level} · ${r.label}` : 'Not final';
const whyNot = (p, r) => Math.abs(r.roleWeight - 100) > 0.001 ? `Role's KPI weights add up to ${Math.round(r.roleWeight * 100) / 100}%, not 100%`
  : p.figures < p.expected ? `${p.expected - p.figures} of ${p.expected} figures missing` : 'Manager\'s comments (B, C, D) not written yet';
// a sheet name: at most 31 characters, none of : \ / ? * [ ], and not used twice in the workbook
// printing a wide sheet: A4 landscape, fitted to the page width (as many pages down as it needs), the heading row repeated on each page
function landscape(ws, headRowNo) {
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 }, ...(headRowNo ? { printTitlesRow: `${headRowNo}:${headRowNo}` } : {}) };
}
function sheetName(wb, name) {
  const base = name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let n = base, i = 2;
  while (wb.getWorksheet(n)) { const tail = ` (${i++})`; n = base.slice(0, 31 - tail.length) + tail; }
  return n;
}
// the lines at the top of every sheet: the report, the month, when it was made, and that it is confidential
function titleRows(ws, title, r, cols, extra) {
  ws.addRow([title]).font = { bold: true, size: 14, name: 'Calibri' };
  ws.addRow([`Reporting month: ${r.period.label}${r.period.closed ? ' (closed — final)' : ' (open — scores can still change)'}`]).font = { name: 'Calibri', size: 10, color: { argb: GREY } };
  ws.addRow([`Produced ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Nairobi' })} · Confidential — internal HR performance data`]).font = { name: 'Calibri', size: 10, color: { argb: GREY } };
  if (extra) ws.addRow([extra]).font = { name: 'Calibri', size: 10, italic: true, color: { argb: GREY } };
  ws.addRow([]);
  for (let i = 1; i <= ws.rowCount; i++) ws.mergeCells(i, 1, i, cols);
}
function headRow(ws, labels, dark = true) {
  const row = ws.addRow(labels);
  row.font = { bold: true, name: 'Calibri', size: 10, color: { argb: dark ? 'FFFFFFFF' : 'FF000000' } };
  row.alignment = { vertical: 'bottom', wrapText: true };
  row.eachCell(c => fill(c, dark ? DARK : HEAD));
  return row;
}
const AVG_NOTE = 'Averages count final scorecards only. A scorecard is final once every figure is in and the role\'s KPI weights add up to 100%.';

// a department is complete once everyone in it has a final scorecard
const complete = d => !!d && d.people > 0 && d.final === d.people;

// a department counted over its final scorecards only: the people not final yet are left out of every count
const asFinal = d => ({ ...d, people: d.final, notFinal: 0, figures: d.figuresFinal, expected: d.expectedFinal });

function sheetAverages(wb, r, hideDepts, noTotal, finalOnly) {
  const ws = wb.addWorksheet(sheetName(wb, 'Department averages'));
  ws.columns = [{ width: 24 }, { width: 15 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 28 }, { width: 34 }];
  titleRows(ws, 'Report 1 — Department averages', r, 10, `${AVG_NOTE} KPI weights, calculations and data sources are the set-up as it is today.`);
  const h = headRow(ws, ['Department', 'Roles · KPIs', 'KPI weights (roles adding up to 100%)', 'Calculations (agreed by HR)', 'Data sources (KPIs with a source)',
    `Monthly figures (in for ${r.period.label})`, `Scorecards (final for ${r.period.label})`, 'Average final score (out of 100)', 'Rating of the average', 'Set-up outstanding']);
  h.height = 45;
  ws.views = [{ state: 'frozen', ySplit: h.number }];
  landscape(ws, h.number);
  const of = (n, m) => m ? `${n} of ${m}` : '—';
  const line = (name, t, d, bold) => {
    const row = ws.addRow([name, `${t.roles} ${t.roles === 1 ? 'role' : 'roles'} · ${t.kpis} KPIs`, of(t.ok, t.roles), of(t.agreed, t.measures), of(t.sourced, t.kpis),
      of(d.figures, d.expected), of(d.final, d.people), d.average == null ? 'No final scorecards' : d.average, d.rating ? rateText(d.rating) : '—',
      t.outstanding.length ? t.outstanding.join('\n') : 'Set-up complete']);
    row.font = { name: 'Calibri', size: 10, bold };
    row.alignment = { vertical: 'top', wrapText: true };
    row.getCell(8).numFmt = '0.0';
    if (d.rating) fill(row.getCell(9), RATE[d.rating.level]);
    fill(row.getCell(10), t.outstanding.length ? 'FFFFF2CC' : RATE[4]);
    return row;
  };
  const none = { people: 0, final: 0, figures: 0, expected: 0, average: null, rating: null };
  const all = { roles: [] };
  // hideDepts: leave out the departments that are not complete; the total then adds up only the departments shown. noTotal: no total row
  const shown = r.setup.filter(s => !hideDepts || complete(r.depts.find(d => d.name === s.name)));
  const pick = d => d && finalOnly ? asFinal(d) : d;
  const ds = r.depts.filter(d => shown.some(s => s.name === d.name)).map(pick), add = f => ds.reduce((a, d) => a + d[f], 0), fins = add('final');
  const avgAll = fins ? ds.reduce((a, d) => a + (d.average || 0) * d.final, 0) / fins : null;
  const total = { people: add('people'), final: fins, figures: add('figures'), expected: add('expected'), average: avgAll, rating: avgAll == null ? null : levelOf(avgAll) };
  for (const s of shown) { all.roles.push(...s.roles); line(s.name, setupOf(s), pick(r.depts.find(d => d.name === s.name)) || none); }
  if (!noTotal && shown.length > 1) line('All departments', setupOf(all), total, true).eachCell(c => { if (c.col < 9) fill(c, TOTAL); });
}

// tab: the sheet's name (the department's own name, or e.g. "2. Scores - SALES" in the file with all three reports)
function sheetPeople(wb, r, d, finalOnly, tab = d.name) {
  const ws = wb.addWorksheet(sheetName(wb, tab));
  ws.columns = [{ width: 30 }, { width: 11 }, { width: 34 }, { width: 10 }, { width: 10 }, { width: 9 }, { width: 30 }, { width: 40 }];
  titleRows(ws, `Report 2 — ${d.name}: scores`, r, 8,
    `${finalOnly ? `${d.final} people` : `${d.people} people · ${d.final} final${d.notFinal ? ` · ${d.notFinal} not final yet` : ''}`}${d.average != null ? ` · average final score ${Math.round(d.average * 10) / 10} / 100 (${rateText(d.rating)})` : ''}`);
  const h = headRow(ws, ['Person', 'Staff no', 'Role', 'Status', 'Score', 'Out of', 'Rating', 'Why it is not final']);
  ws.views = [{ state: 'frozen', ySplit: h.number }];
  ws.autoFilter = { from: { row: h.number, column: 1 }, to: { row: h.number, column: 8 } };
  for (const role of d.roles) for (const p of role.people.filter(p => !finalOnly || p.rating)) {
    const row = ws.addRow([p.name, p.staff_no || '', role.name, p.rating ? 'Final' : 'Not final', p.earned, p.rating ? 100 : p.withData, rateText(p.rating), p.rating ? '' : whyNot(p, role)]);
    row.font = { name: 'Calibri', size: 10 };
    row.getCell(5).numFmt = '0.0'; row.getCell(6).numFmt = '0.#';
    if (p.rating) fill(row.getCell(7), RATE[p.rating.level]); else fill(row.getCell(4), 'FFFFF2CC');
  }
  if (finalOnly && !d.final) ws.addRow(['No final scorecards in this department yet.']).font = { name: 'Calibri', size: 10, italic: true };
}

function sheetDetail(wb, r, d, finalOnly, tab = d.name) {
  const ws = wb.addWorksheet(sheetName(wb, tab));
  landscape(ws); // each role has its own heading row, so none is repeated
  const width = Math.max(...d.roles.map(x => x.kpis.length)) + 6;
  ws.columns = [{ width: 30 }, { width: 11 }, ...Array(width - 2).fill({ width: 15 })];
  titleRows(ws, `Report 3 — ${d.name}: scores KPI by KPI`, r, width,
    'Each KPI shows the points earned out of its weight. "No figure" = no figures for that KPI yet. Total is out of 100 once every KPI has figures.');
  for (const role of d.roles) {
    const people = role.people.filter(p => !finalOnly || p.rating);
    if (!people.length) continue; // final only, and nobody in this role is final yet
    const t = ws.addRow([`${role.name} — ${people.length} ${people.length === 1 ? 'person' : 'people'}`]);
    t.font = { bold: true, size: 12, name: 'Calibri' };
    const h = headRow(ws, ['Person', 'Staff no', ...role.kpis.map(k => `${k.no}. ${k.name} (weight ${Math.round(k.weight * 10) / 10})`), 'Total', 'Out of', 'Status', 'Rating']);
    h.height = 60;
    for (const p of people) {
      const row = ws.addRow([p.name, p.staff_no || '', ...role.kpis.map(k => p.kpis[k.id] && p.kpis[k.id].points != null ? p.kpis[k.id].points : 'No figure'),
        p.earned, p.rating ? 100 : p.withData, p.rating ? 'Final' : 'Not final', rateText(p.rating)]);
      row.font = { name: 'Calibri', size: 10 };
      role.kpis.forEach((k, i) => { const c = row.getCell(3 + i); if (typeof c.value === 'number') c.numFmt = '0.0'; else c.font = { name: 'Calibri', size: 10, italic: true, color: { argb: GREY } }; });
      const tc = 3 + role.kpis.length;
      row.getCell(tc).numFmt = '0.0'; row.getCell(tc).font = { name: 'Calibri', size: 10, bold: true }; row.getCell(tc + 1).numFmt = '0.#';
      if (p.rating) fill(row.getCell(tc + 3), RATE[p.rating.level]); else fill(row.getCell(tc + 2), 'FFFFF2CC');
    }
    ws.addRow([]);
  }
  if (finalOnly && !d.final) ws.addRow(['No final scorecards in this department yet.']).font = { name: 'Calibri', size: 10, italic: true };
}

const REPORTS = { averages: 'Department averages', people: 'Department scores', detail: 'Detailed scores by KPI', all: 'All three reports' };
// finalOnly: leave out the people whose scorecard is not final yet (reports 2 and 3)
async function workbook(periodId, which, dept, finalOnly, hideDepts, noTotal) {
  if (!REPORTS[which]) throw new Error('Pick a report.');
  const r = build(periodId), wb = new ExcelJS.Workbook();
  wb.creator = 'SFKL KPI System';
  const shownDepts = hideDepts ? r.depts.filter(complete) : r.depts, depts = dept ? shownDepts.filter(d => d.name === dept) : shownDepts;
  if (dept && !depts.length) throw new Error(`Nobody in ${dept} is scored in ${r.period.label}.`);
  if (which === 'all') {
    // one file with every report, for every department: report 1, then each department's report 2, then each department's report 3.
    // The same options as on screen: departments hidden from report 1 are left out of 2 and 3 too
    sheetAverages(wb, r, hideDepts, noTotal, finalOnly);
    const ds = hideDepts ? r.depts.filter(complete) : r.depts;
    for (const d of ds) sheetPeople(wb, r, d, finalOnly, `2. Scores - ${d.name}`);
    for (const d of ds) sheetDetail(wb, r, d, finalOnly, `3. By KPI - ${d.name}`);
    wb.worksheets[0].name = '1. Department averages';
    return { wb, name: `SFKL KPI reports - ${r.period.label}.xlsx` };
  }
  if (which === 'averages') sheetAverages(wb, r, hideDepts, noTotal, finalOnly);
  else if (!depts.length) wb.addWorksheet('No scores').addRow([hideDepts && r.depts.length ? `No department is complete yet for ${r.period.label}.` : `Nobody is scored in ${r.period.label} yet.`]);
  else for (const d of depts) (which === 'people' ? sheetPeople : sheetDetail)(wb, r, d, finalOnly);
  return { wb, name: `SFKL ${REPORTS[which]} - ${which !== 'averages' && dept ? `${dept} - ` : ''}${r.period.label}.xlsx` };
}

module.exports = { build, workbook, REPORTS, setupOf };
