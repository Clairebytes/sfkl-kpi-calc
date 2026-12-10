// Month-end figures that come from Excel sheets. For a role and month the system gives a sheet with fixed columns
// (one row per person, one column per figure, one tab per Excel source); it is filled in and uploaded back.
// A hidden "ids" tab maps each column to its measure and each row to its person, so the layout is read back exactly.
const ExcelJS = require('exceljs');
const { db, tx } = require('./db');
const month = require('./month');

const RATIO = ['percent', 'availability', 'average', 'trend']; // entered as "count" and "out of"
const DARK = 'FF3A3A3A', INPUT = 'FFFFF7F0';

function excelMeasures(roleId) {
  return db.prepare(`SELECT m.*, k.no AS kpi_no, k.name AS kpi_name, k.source_id, COALESCE(s.name, k.source_other, 'Excel figures') AS sheet
    FROM measures m JOIN kpis k ON k.id = m.kpi_id LEFT JOIN data_sources s ON s.id = k.source_id
    WHERE k.role_id = ? AND k.active = 1 AND k.data_from = 'excel' ORDER BY k.no, m.no`).all(roleId);
}
const tabName = s => s.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31).trim() || 'Figures';

async function template(periodId, roleId) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(periodId), role = db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId);
  if (!p || !role) throw new Error('Pick a month and a role.');
  const ms = excelMeasures(roleId);
  if (!ms.length) throw new Error('No KPI of this role is measured from an Excel sheet. Set it on the role page ("Figures come from").');
  const people = db.prepare('SELECT * FROM employees WHERE role_id = ? AND active = 1 ORDER BY name').all(roleId);
  const have = db.prepare('SELECT * FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SFKL KPI Weights & Calculation';
  const ids = [['period', p.id, p.label], ['role', role.id, role.name]];
  for (const sheet of [...new Set(ms.map(m => m.sheet))]) {
    const tab = tabName(sheet), ws = wb.addWorksheet(tab, { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
    const cols = [{ header: 'Person', width: 26 }, { header: 'Staff no', width: 11 }];
    const fields = [];
    for (const m of ms.filter(x => x.sheet === sheet)) {
      const label = `${m.kpi_no}.${m.no} ${m.name}`;
      if (RATIO.includes(m.kind)) {
        cols.push({ header: `${label} — count`, width: 22 }, { header: `${label} — out of`, width: 22 });
        fields.push([m, 'numerator'], [m, 'denominator']);
      } else {
        cols.push({ header: `${label}${m.kind === 'check' ? ' (1 = yes, 0 = no)' : m.unit && m.unit !== '%' ? ` (${m.unit})` : ''}`, width: 24 });
        fields.push([m, 'value']);
      }
    }
    ws.columns = cols;
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: DARK } };
    head.alignment = { vertical: 'middle', wrapText: true };
    head.height = 45;
    fields.forEach(([m, f], i) => ids.push(['col', tab, i + 3, m.id, f]));
    for (const e of people) {
      const r = ws.addRow([e.name, e.staff_no || '', ...fields.map(([m, f]) => { const x = have.get(m.id, p.id, e.id); return x ? x[f] ?? null : null; })]);
      ids.push(['row', tab, r.number, e.id]);
      for (let c = 3; c < 3 + fields.length; c++) r.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INPUT } };
      r.font = { name: 'Calibri', size: 11 };
    }
    ws.addRow([]);
    ws.addRow([`${role.name} · ${p.label}. Type the figures in the orange cells. Keep the columns and rows as they are, then upload the file on Month-end scores.`]).font = { italic: true, size: 9, color: { argb: 'FF777777' } };
  }
  const idWs = wb.addWorksheet('ids', { state: 'veryHidden' });
  ids.forEach(r => idWs.addRow(r));
  return { wb, name: `KPI figures - ${role.name} - ${p.label}.xlsx` };
}

// a cell's figure (Dec 2026: "some people used equations instead of values"): a number; a formula — its saved result, or worked
// out here when the file has none (made by a program that doesn't calculate), cells it refers to included; text typed as a sum
// ("45/50*100", "=45/50"); a cell formatted as a percentage holds 0.95 for 95%, so it is read as 95
const Arith = require('../public/arith');
function cellNum(ws, cell, seen = new Set()) {
  let v = cell.value;
  const pct = /%/.test(String(cell.numFmt || '').replace(/"[^"]*"|\\./g, '')); // a real percentage format, not a % written in quotes
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (v.error) return NaN;
    if (typeof v.result === 'number') v = v.result;
    else if (v.formula || v.sharedFormula) {
      const key = `${ws.name}!${cell.address}`;
      if (seen.has(key)) return NaN; // a formula that refers to itself
      seen.add(key);
      v = Arith.evaluate(v.formula || v.result || '', ref => refOf(ws, ref, seen));
      if (v == null) return null;
    } else v = v.result ?? v.text ?? (v.richText ? v.richText.map(t => t.text).join('') : null);
  }
  if (v === '' || v == null) return null;
  if (typeof v === 'number') return pct ? v * 100 : v;
  const n = Arith.evaluate(String(v));
  return n == null ? null : n;
}
// a cell or range named in a formula: B4, $B$4, B2:B9, 'Sales'!B4
function refOf(ws, ref, seen) {
  const m = String(ref).replace(/\$/g, '').match(/^(?:'?([^'!]+)'?!)?([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/i);
  if (!m) return NaN;
  const sheet = m[1] ? ws.workbook.getWorksheet(m[1]) : ws;
  if (!sheet) return NaN;
  const col = c => c.toUpperCase().split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
  const at = (c, r) => cellNum(sheet, sheet.getCell(r, c), seen);
  if (!m[4]) return at(col(m[2]), +m[3]);
  const out = [];
  for (let r = Math.min(+m[3], +m[5]); r <= Math.max(+m[3], +m[5]); r++)
    for (let c = Math.min(col(m[2]), col(m[4])); c <= Math.max(col(m[2]), col(m[4])); c++) { const x = at(c, r); if (x != null) out.push(x); }
  return out;
}

async function importFigures(buffer, periodId, roleId, fileName = 'the sheet') {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const idWs = wb.getWorksheet('ids');
  if (!idWs) throw new Error('This is not a figures sheet from the KPI system — download one on Month-end scores, fill it and upload it back.');
  const ids = [];
  idWs.eachRow(r => ids.push(r.values.slice(1)));
  const per = ids.find(r => r[0] === 'period'), rol = ids.find(r => r[0] === 'role');
  if (!per || +per[1] !== periodId || +rol[1] !== roleId) throw new Error(`This sheet is for ${rol?.[2] || '?'} · ${per?.[2] || '?'} — pick that role and month first, or download the sheet for this one.`);
  const out = { filled: 0, cleared: 0, people: new Set(), warnings: [] };
  tx(() => {
    for (const [, tab, rowNo, empId] of ids.filter(r => r[0] === 'row')) {
      const ws = wb.getWorksheet(tab);
      if (!ws) { out.warnings.push(`Tab "${tab}" is missing.`); continue; }
      const row = ws.getRow(rowNo), person = String(row.getCell(1).value || '');
      const byMeasure = {};
      for (const [, , colNo, mId, f] of ids.filter(r => r[0] === 'col' && r[1] === tab)) (byMeasure[mId] ||= {})[f] = cellNum(ws, row.getCell(colNo));
      for (const [mId, v] of Object.entries(byMeasure)) {
        if (Object.values(v).some(Number.isNaN)) { out.warnings.push(`${person}: a figure on "${tab}" is not a number or a sum that can be worked out — left as it was.`); continue; }
        if (Object.values(v).every(x => x == null)) continue; // blank: leave what is there
        if ('numerator' in v && (v.numerator == null || v.denominator == null)) { out.warnings.push(`${person}: "${tab}" needs both the count and the out of — left as it was.`); continue; }
        try {
          month.enter(periodId, +empId, +mId, { ...v, evidence_ref: fileName }, `From Excel sheet: ${tab}`);
          out.filled++; out.people.add(+empId);
        } catch (e) { out.warnings.push(`${person}: ${e.message}`); }
      }
    }
  });
  return { filled: out.filled, people: out.people.size, warnings: out.warnings };
}

module.exports = { template, importFigures, excelMeasures, _cellNum: cellNum };
