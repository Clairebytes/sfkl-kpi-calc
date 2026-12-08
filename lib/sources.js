// Where each KPI's figures come from: a work system, an Excel sheet, typed in by hand, or not decided yet.
// The systems & sheets list (data_sources) is kept by the administrator. No API keys or passwords are kept in it.
// Managers can answer for their department in an Excel sheet with dropdowns; the filled sheet is read back in.
const fs = require('fs'), path = require('path');
const ExcelJS = require('exceljs');
const { db, tx } = require('./db');
const { SOURCES } = require('./helpdesk');

const HOW = { system: 'From a system', excel: 'From an Excel sheet', manual: 'Entered by hand', unsure: 'Not sure yet' };
const KINDS = { system: 'System', excel: 'Excel sheet' };
const ACCESS = { export: 'Export file', api: 'API', excel: 'Excel sheet' };
const API_STATUS = ['Not requested', 'Requested', 'Available', 'Connected'];

const list = () => db.prepare('SELECT * FROM data_sources ORDER BY kind DESC, name').all();
const byId = id => db.prepare('SELECT * FROM data_sources WHERE id = ?').get(id);
const byName = name => db.prepare('SELECT * FROM data_sources WHERE lower(name) = lower(?)').get(String(name || '').trim());

// one KPI's state, shown as a pill: level ok | warn | plain
function status(k, measures, src) {
  if (!k.data_from) return { key: 'unset', label: 'Not set', level: 'warn' };
  if (k.data_from === 'unsure') return { key: 'unsure', label: 'Not sure yet', level: 'warn' };
  if (k.data_from === 'manual') return { key: 'manual', label: 'Entered by hand', level: 'plain' };
  if (!src) return k.source_other ? { key: 'other', label: `Not in the list yet: ${k.source_other}`, level: 'warn' } : { key: 'nosource', label: `${HOW[k.data_from]} — which one?`, level: 'warn' };
  if (k.data_from === 'excel') return { key: 'excel', label: `Excel sheet: ${src.name}`, level: 'ok' };
  // a system KPI fills itself only once every measure has a counting rule
  const wired = measures.length && measures.every(m => SOURCES[m.source_key]);
  return wired ? { key: 'connected', label: `Fills itself: ${src.name}`, level: 'ok' } : { key: 'waiting', label: `Waiting to connect: ${src.name}`, level: 'warn' };
}

// every active KPI with where its figures come from (optionally one department)
function kpiRows(dept) {
  const ks = db.prepare(`SELECT k.id, k.no, k.name, k.weight, k.target, k.data_from, k.source_id, k.source_other, k.baseline, k.owner, k.auto_from, r.id AS role_id, r.name AS role, d.name AS dept
    FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id
    WHERE k.active = 1 AND r.active = 1 ${dept ? 'AND d.name = ?' : ''} ORDER BY d.name, r.name, k.no`).all(...(dept ? [dept] : []));
  const ms = db.prepare('SELECT source_key FROM measures WHERE kpi_id = ?');
  const srcs = new Map(list().map(s => [s.id, s]));
  return ks.map(k => { const src = srcs.get(k.source_id); return { ...k, source: src ? src.name : null, status: status(k, ms.all(k.id), src) }; });
}

// "Systems needed": how many KPIs depend on each system or sheet, so we know which access to ask for first
function report() {
  const rows = kpiRows();
  const slim = k => ({ id: k.id, no: k.no, name: k.name, role_id: k.role_id, role: k.role, dept: k.dept, status: k.status });
  const group = ks => ({ kpis: ks.map(slim), roles: new Set(ks.map(k => k.role_id)).size, depts: [...new Set(ks.map(k => k.dept))] });
  const sources = list().map(s => {
    const ks = rows.filter(k => k.source_id === s.id);
    return { ...s, ...group(ks), connected: ks.filter(k => k.status.key === 'connected').length, waiting: ks.filter(k => k.status.key === 'waiting').length };
  }).sort((a, b) => b.kpis.length - a.kpis.length || a.name.localeCompare(b.name));
  const other = {};
  for (const k of rows.filter(k => k.status.key === 'other')) (other[k.source_other.toLowerCase()] ||= { name: k.source_other, kind: k.data_from, ks: [] }).ks.push(k);
  const by = key => group(rows.filter(k => k.status.key === key));
  const count = keys => rows.filter(k => keys.includes(k.status.key)).length;
  return {
    sources, other: Object.values(other).map(o => ({ name: o.name, kind: o.kind, ...group(o.ks) })),
    manual: by('manual'), unsure: by('unsure'), nosource: by('nosource'), unset: by('unset'),
    counts: { kpis: rows.length, unset: count(['unset']), unsure: count(['unsure']), manual: count(['manual']), connected: count(['connected']),
      waiting: count(['waiting']), excel: count(['excel']), other: count(['other', 'nosource']) },
    // per department: how many of its KPIs have an answer
    depts: [...new Set(rows.map(k => k.dept))].map(name => { const ks = rows.filter(k => k.dept === name); return { name, kpis: ks.length, answered: ks.filter(k => k.data_from).length }; }),
    how: HOW, kinds: KINDS, access: ACCESS, apiStatus: API_STATUS
  };
}

// a manager's answer for one KPI
// Figures straight from a system (API) or an Excel sheet are not open yet: for now every figure is entered manually.
// The screens show both as "coming later" (LIVE in public/app.js); set both to true when that reading is built.
const LIVE = { system: false, excel: false };

function choose(kpiId, b) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(kpiId);
  if (!k) throw new Error('KPI not found');
  const from = b.data_from || null;
  if (from && !HOW[from]) throw new Error('Pick how the KPI is measured.');
  if (LIVE[from] === false) throw new Error(`"${HOW[from]}" is coming later — for now choose "Entered by hand".`);
  let sid = null, other = null;
  if (from === 'system' || from === 'excel') {
    if (b.source_id) {
      const s = byId(+b.source_id);
      if (!s) throw new Error('That system or sheet is not in the list.');
      if (s.kind !== from) throw new Error(`${s.name} is ${s.kind === 'excel' ? 'an Excel sheet' : 'a system'}, so pick "${HOW[s.kind]}".`);
      sid = s.id;
    } else other = String(b.source_other || '').trim() || null;
  }
  db.prepare('UPDATE kpis SET data_from = ?, source_id = ?, source_other = ? WHERE id = ?').run(from, sid, other, k.id);
}

// the KPI register's own details (Internal Audit's brief): baseline, owner, and — for a KPI not filled by a system — the month
// it will be ("manual, with a named owner and a date it becomes automatic"). Only the fields sent are changed; empty clears one.
function register(kpiId, b) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(kpiId);
  if (!k) throw new Error('KPI not found');
  const out = { baseline: k.baseline, owner: k.owner, auto_from: k.auto_from };
  if ('baseline' in b) out.baseline = String(b.baseline ?? '').trim().slice(0, 120) || null;
  if ('owner' in b) out.owner = String(b.owner ?? '').trim().slice(0, 120) || null;
  if ('auto_from' in b) {
    const v = String(b.auto_from ?? '').trim();
    if (v && !/^20\d\d-(0[1-9]|1[0-2])$/.test(v)) throw new Error('Pick the month it will fill itself (e.g. 2027-03).');
    out.auto_from = v || null;
  }
  db.prepare('UPDATE kpis SET baseline = ?, owner = ?, auto_from = ? WHERE id = ?').run(out.baseline, out.owner, out.auto_from, k.id);
  return out;
}

// a measure was linked to a counting rule (e.g. the helpdesk): the KPI clearly comes from that system
function followRule(kpiId, sourceKey) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(kpiId), s = SOURCES[sourceKey] && byName(SOURCES[sourceKey].system);
  if (k && s && (!k.data_from || k.data_from === 'unsure' || (k.data_from === 'system' && !k.source_id)))
    db.prepare("UPDATE kpis SET data_from = 'system', source_id = ?, source_other = NULL WHERE id = ?").run(s.id, k.id);
}

// add or change a system / sheet in the list
function save(b, id) {
  const s = { name: String(b.name || '').trim(), kind: b.kind, url: String(b.url || '').trim() || null, owner: String(b.owner || '').trim() || null,
    access: b.access || (b.kind === 'excel' ? 'excel' : 'export'), api_status: b.api_status || 'Not requested', notes: String(b.notes || '').trim() || null };
  if (!s.name) throw new Error('Give the system or sheet a name.');
  if (!KINDS[s.kind]) throw new Error('Is it a system or an Excel sheet?');
  if (!ACCESS[s.access]) throw new Error('Pick how the data gets in.');
  if (!API_STATUS.includes(s.api_status)) throw new Error('Unknown API status.');
  if (s.kind === 'excel') { s.access = 'excel'; s.api_status = 'Not requested'; }
  const same = byName(s.name);
  if (same && same.id !== id) throw new Error(`"${same.name}" is already in the list.`);
  return tx(() => {
    if (id) {
      if (!byId(id)) throw new Error('Not found');
      const used = db.prepare('SELECT DISTINCT data_from FROM kpis WHERE source_id = ? AND active = 1').all(id).map(r => r.data_from);
      if (used.some(f => f !== s.kind)) throw new Error(`KPIs already use this as ${s.kind === 'excel' ? 'a system' : 'an Excel sheet'}, so its type cannot change.`);
      db.prepare('UPDATE data_sources SET name = ?, kind = ?, url = ?, owner = ?, access = ?, api_status = ?, notes = ? WHERE id = ?').run(s.name, s.kind, s.url, s.owner, s.access, s.api_status, s.notes, id);
    } else id = Number(db.prepare('INSERT INTO data_sources (name, kind, url, owner, access, api_status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(s.name, s.kind, s.url, s.owner, s.access, s.api_status, s.notes, new Date().toISOString()).lastInsertRowid);
    // KPIs that named it before it was in the list now point at it
    db.prepare('UPDATE kpis SET source_id = ?, source_other = NULL WHERE source_id IS NULL AND data_from = ? AND lower(source_other) = lower(?)').run(id, s.kind, s.name);
    return id;
  });
}

function remove(id) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM kpis WHERE source_id = ? AND active = 1').get(id).n;
  if (n) throw new Error(`${n} KPI(s) use this, so it cannot be removed. Change those KPIs first.`);
  db.prepare('UPDATE kpis SET source_id = NULL WHERE source_id = ?').run(id);
  db.prepare('DELETE FROM data_sources WHERE id = ?').run(id);
}

// ---------- an Excel sheet uploaded from a manager's (or HR's) computer for a KPI ----------
// The file is kept in data/sheets/ and becomes a sheet in the list, linked to the KPI. Uploading a file with the
// same name again replaces it (a newer copy of the same tracker).
const SHEETS = path.join(__dirname, '..', 'data', 'sheets');
async function uploadSheet(kpiId, buffer, fileName) {
  if (!LIVE.excel) throw new Error('Excel sheets are coming later — for now the figures are entered by hand.');
  const k = db.prepare(`SELECT k.id, d.name AS dept FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id WHERE k.id = ?`).get(kpiId);
  if (!k) throw new Error('KPI not found');
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  const ext = (String(fileName).match(/\.(xlsx|xlsm|xls|csv)$/i) || [])[1];
  if (!ext) throw new Error('Upload an Excel file (.xlsx or .xls) or a .csv file.');
  let columns = [];
  if (/^xls[xm]$/i.test(ext)) {
    try { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer); columns = (wb.worksheets[0]?.getRow(1).values || []).slice(1).map(cellText).filter(Boolean); }
    catch { throw new Error('This file could not be opened as an Excel sheet. Save it as .xlsx and try again.'); }
  } else if (/^csv$/i.test(ext)) columns = buffer.toString('utf8').split(/\r?\n/)[0].split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
  let name = String(fileName).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 80) || 'Excel sheet';
  if (byName(name) && byName(name).kind !== 'excel') name = `${name} (Excel)`; // a system already has that name
  const now = new Date().toISOString();
  const id = tx(() => {
    const was = byName(name);
    const sid = was ? was.id : Number(db.prepare("INSERT INTO data_sources (name, kind, access, api_status, notes, created_at) VALUES (?, 'excel', 'excel', 'Not requested', ?, ?)")
      .run(name, `Uploaded by ${k.dept}`, now).lastInsertRowid);
    fs.mkdirSync(SHEETS, { recursive: true });
    const file = path.join(SHEETS, `${sid}.${ext.toLowerCase()}`);
    fs.writeFileSync(file, buffer);
    db.prepare('UPDATE data_sources SET file_name = ?, file_path = ?, file_columns = ?, uploaded_at = ?, dept = COALESCE(dept, ?) WHERE id = ?')
      .run(String(fileName).slice(0, 200), file, JSON.stringify(columns.slice(0, 60)), now, k.dept, sid);
    db.prepare("UPDATE kpis SET data_from = 'excel', source_id = ?, source_other = NULL WHERE id = ?").run(sid, k.id);
    return sid;
  });
  const { file_path, ...saved } = byId(id); // where it is kept on the server is not the browser's business
  return saved;
}

// ---------- the sheet for managers ----------
const DARK = 'FF3A3A3A', INPUT = 'FFFFF7F0', ORANGE = 'FFE36C0A';
const HEADERS = ['Department', 'Role', 'KPI #', 'KPI', 'Weight', "How it's measured", 'Which system or Excel sheet', 'Status now', 'KPI ID'];

async function managerSheet(dept) {
  const rows = kpiRows(dept), srcs = list();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SFKL KPI Weights & Calculation';
  const ws = wb.addWorksheet('Data Sources', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = HEADERS.map((h, i) => ({ header: h, width: [18, 30, 7, 44, 8, 22, 34, 34, 8][i] }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 30;
  head.eachCell((c, i) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: i === 6 || i === 7 ? ORANGE : DARK } }; });
  // the dropdown lists live on a hidden sheet
  const lists = wb.addWorksheet('Lists', { state: 'hidden' });
  Object.values(HOW).forEach((h, i) => { lists.getCell(i + 1, 1).value = h; });
  srcs.forEach((s, i) => { lists.getCell(i + 1, 2).value = s.name; });
  for (const k of rows) {
    const r = ws.addRow([k.dept, k.role, k.no, k.name, (k.weight || 0) / 100, k.data_from ? HOW[k.data_from] : '', k.source || k.source_other || '', k.status.label, k.id]);
    r.getCell(5).numFmt = '0%';
    r.font = { name: 'Calibri', size: 10 };
    r.alignment = { vertical: 'top', wrapText: true };
    for (const c of [6, 7]) r.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: INPUT } };
    r.getCell(6).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$A$1:$A$${Object.keys(HOW).length}`], showErrorMessage: true, error: 'Pick one from the list.' };
    // the list of systems, but a name that is not in it can still be typed
    r.getCell(7).dataValidation = { type: 'list', allowBlank: true, formulae: [`Lists!$B$1:$B$${Math.max(1, srcs.length)}`], showErrorMessage: false };
    r.getCell(9).font = { name: 'Calibri', size: 9, color: { argb: 'FF999999' } };
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEADERS.length } };
  const help = wb.addWorksheet('How to fill');
  help.getColumn(1).width = 110;
  [
    ['How each KPI is measured', true],
    [`${dept ? `Department: ${dept}. ` : ''}Exported ${new Date().toLocaleString('en-GB')}. ${rows.length} KPIs.`],
    [''],
    ['Fill in the two orange columns on the "Data Sources" sheet, one row per KPI:'],
    ["  How it's measured — pick: From a system · From an Excel sheet · Entered by hand · Not sure yet."],
    ['  Which system or Excel sheet — for a system or sheet, pick it from the list. If it is not in the list, type its name; it will be added after checking.'],
    ['Leave the other columns as they are, and do not delete the KPI ID column. Send the file back to HR when done.'],
    [''],
    ['Systems and sheets in the list now', true],
    ...srcs.map(s => [`  ${s.name} (${KINDS[s.kind]})${s.url ? ` — ${s.url}` : ''}`])
  ].forEach(([t, b]) => { const r = help.addRow([t]); r.font = { name: 'Calibri', size: b ? 13 : 10, bold: !!b, color: b ? { argb: ORANGE } : undefined }; });
  return wb;
}

// read a filled manager sheet back in
const cellText = v => v == null ? '' : typeof v === 'object' ? String(v.text ?? v.result ?? (v.richText ? v.richText.map(x => x.text).join('') : '')).trim() : String(v).trim();
function howFrom(t) {
  const s = t.toLowerCase();
  if (!s) return null;
  const hit = Object.entries(HOW).find(([, label]) => label.toLowerCase() === s);
  if (hit) return hit[0];
  if (/excel|sheet|spreadsheet/.test(s)) return 'excel';
  if (/system|api|export/.test(s)) return 'system';
  if (/hand|manual|typed/.test(s)) return 'manual';
  if (/sure|unsure|don.?t know|\?/.test(s)) return 'unsure';
  return undefined;
}

async function importManagerSheet(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets.find(w => w.getRow(1).values.some(v => cellText(v) === 'KPI ID'));
  if (!ws) throw new Error('This file has no "KPI ID" column — use the sheet downloaded from Systems & sheets.');
  const head = ws.getRow(1).values.map(cellText), col = n => head.indexOf(n);
  const cId = col('KPI ID'), cHow = col("How it's measured"), cWhich = col('Which system or Excel sheet');
  if (cHow < 0 || cWhich < 0) throw new Error(`The "How it's measured" and "Which system or Excel sheet" columns are missing.`);
  const out = { rows: 0, updated: 0, unchanged: 0, newNames: [], problems: [] };
  tx(() => {
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const id = +cellText(row.getCell(cId).value);
      if (!id) return;
      const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND active = 1').get(id);
      const label = `Row ${n}`;
      if (!k) { out.problems.push(`${label}: KPI ID ${id} is not in the system (the JD may have changed).`); return; }
      out.rows++;
      const howText = cellText(row.getCell(cHow).value), which = cellText(row.getCell(cWhich).value);
      let from = howFrom(howText);
      if (from === undefined) { out.problems.push(`${label} (${k.name}): "${howText}" is not one of the choices.`); return; }
      const s = which ? byName(which) : null;
      if (!from && s) from = s.kind; // only the system / sheet was filled in
      if (s && (from === 'system' || from === 'excel') && s.kind !== from) { out.problems.push(`${label} (${k.name}): ${s.name} is ${s.kind === 'excel' ? 'an Excel sheet' : 'a system'}, but "${howText}" was picked.`); return; }
      const next = { data_from: from, source_id: (from === 'system' || from === 'excel') && s ? s.id : null, source_other: (from === 'system' || from === 'excel') && !s && which ? which : null };
      if (next.source_other && !out.newNames.some(x => x.toLowerCase() === which.toLowerCase())) out.newNames.push(which);
      if (k.data_from === next.data_from && k.source_id === next.source_id && (k.source_other || null) === next.source_other) { out.unchanged++; return; }
      db.prepare('UPDATE kpis SET data_from = ?, source_id = ?, source_other = ? WHERE id = ?').run(next.data_from, next.source_id, next.source_other, k.id);
      out.updated++;
    });
  });
  return out;
}

module.exports = { LIVE, HOW, KINDS, ACCESS, API_STATUS, list, byId, byName, status, kpiRows, report, choose, register, followRule, save, remove, uploadSheet, managerSheet, importManagerSheet };
