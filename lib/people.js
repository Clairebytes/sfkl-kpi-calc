// Importing HR's staff list (Excel or CSV): SFKL / payroll no., name, designation, department, who they report to and work email.
// Only those columns are read. Anything else in the file (e.g. national ID numbers) is ignored and never stored.
// Each designation is matched to a KPI role: the role HR picked for it last time, else a role with the same name
// (ignoring case, spaces and punctuation), else the one role whose name starts with it. HR checks the matches on
// screen before anything is saved, and their choices are remembered for the next import (setting "designation_map").
const ExcelJS = require('exceljs');
const { db, tx, getSetting, setSetting } = require('./db');
const { checkLine } = require('./admin');

const key = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const text = v => {
  if (v == null) return '';
  if (typeof v === 'object') v = v.richText ? v.richText.map(t => t.text).join('') : v.result ?? v.text ?? '';
  return String(v).replace(/\s+/g, ' ').trim();
};
// which column is which, from its heading
const IS = {
  // checked first, so "Supervisor No." or "Line Manager" is not taken for the person's own number or designation;
  // a manager's name column is only used when there is no manager number column ("Manager SFKL Number" beats "Manager Name")
  boss_name: h => /^(manager|supervisor|line\s*manager|reports?\s*to)\s*name$/i.test(h),
  reports_to: h => /reports?\s*to|supervisor|line\s*manager|immediate\s*manager|reporting\s*(manager|line)|^manager(\s*(no\.?|number|staff\s*no\.?|(sfkl|staff|payroll)\s*(no\.?|number)))?$/i.test(h),
  staff_no: h => /^(sfkl|staff|payroll|emp(loyee)?|personnel)\s*(no\.?|number|num|#|id|code)?$/i.test(h) && !/^emp(loyee)?$/i.test(h),
  name: h => /^((employee|staff|full)\s*)?names?$/i.test(h),
  first: h => /^first\s*names?$/i.test(h), other: h => /^(middle|other)\s*names?$/i.test(h), last: h => /^(last\s*name|surname)$/i.test(h),
  designation: h => /designation|job\s*title|position|^title$|^role$|kpi\s*role|^role\s*name$/i.test(h),
  department: h => /department|^dept/i.test(h),
  email: h => /^(work\s*|official\s*|company\s*)?e-?mail(\s*address)?$/i.test(h)
};
// a work email from the file: lower case, or '' when there is none or it isn't an email
const PUBLIC_MAIL = /@(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|aol|protonmail|proton)\./i;
const emailIn = v => { const s = String(v || '').trim().toLowerCase().replace(/^mailto:/, ''); return /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(s) ? s : ''; };

// a CSV line, with "quoted, values"
function csvRows(s) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function table(buffer) {
  if (buffer.length > 1 && buffer[0] === 0x50 && buffer[1] === 0x4b) { // .xlsx is a zip file ("PK")
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
    const out = [];
    for (const ws of wb.worksheets) {
      const rows = []; ws.eachRow({ includeEmpty: true }, r => { rows[r.number - 1] = r.values.slice(1).map(text); });
      out.push(Array.from(rows, r => r || []));
    }
    return out;
  }
  return [csvRows(buffer.toString('utf8').replace(/^﻿/, '')).map(r => r.map(text))];
}

// the first sheet with a heading row that has a staff no. and a name (looked for in its first 15 rows)
function findColumns(sheets) {
  for (const rows of sheets) for (let h = 0; h < Math.min(15, rows.length); h++) {
    const head = rows[h] || [], col = {};
    head.forEach((t, i) => { for (const [f, test] of Object.entries(IS)) if (col[f] == null && t && test(t)) { col[f] = i; break; } });
    if (col.staff_no != null && (col.name != null || col.first != null)) {
      // two "Email" columns (e.g. work and personal): the work one first (the column with the most addresses that are not
      // gmail / yahoo / outlook…), and the other for anyone with no work email, so everyone can still get codes and notifications
      const mails = head.map((t, i) => t && IS.email(t) ? i : -1).filter(i => i >= 0);
      if (mails.length > 1) {
        const body = rows.slice(h + 1).filter(Boolean);
        const work = i => body.filter(r => { const e = emailIn(r[i]); return e && !PUBLIC_MAIL.test(e); }).length, any = i => body.filter(r => emailIn(r[i])).length;
        const order = [...mails].sort((a, b) => work(b) - work(a) || any(b) - any(a));
        col.email = order[0]; col.email2 = order[1];
      }
      return { rows, h, head, col };
    }
  }
  return null;
}

// Dec 2026 (user): "once a JD is uploaded they should be mapped to their people". Matching a designation to a KPI role:
//   - the role HR picked for it on an import ("saved") — but "no role" saved when its JD was not in yet no longer blocks a JD
//     that matches now (the IT JDs came after the staff import, so nobody in IT was linked)
//   - the same name, ignoring case, punctuation and word order ("Assistant IT manager" = "IT Assistant Manager")
//   - else one role starting with it ("IT Support" → "IT Support Officer"): "close"
// With the person's department (the staff list's), a name found in several departments is narrowed to theirs.
const words = s => String(s || '').toLowerCase().replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
function roleMatcher() {
  const roles = db.prepare('SELECT r.id, r.name, r.job_title, r.doc_title, d.name AS dept FROM roles r LEFT JOIN departments d ON d.id = r.dept_id WHERE r.active = 1').all();
  const saved = savedMap(), ids = new Set(roles.map(r => r.id));
  const names = r => [r.name, r.job_title, r.doc_title].filter(Boolean).map(key);
  const wordsOf = r => [r.name, r.job_title, r.doc_title].filter(Boolean).map(words);
  const { deptKey, deptMatcher } = require('./issues'), sys = deptMatcher();
  return (designation, staffDept) => {
    const k = key(designation);
    if (!k) return { role_id: null, how: null };
    if (k in saved && saved[k] && ids.has(saved[k])) return { role_id: saved[k], how: 'saved' };
    // the one in their own department, when the staff list gives it and more than one fits
    const one = (list, how) => {
      if (list.length === 1) return { role_id: list[0].id, how };
      if (list.length > 1 && staffDept) { const d = deptKey(sys(staffDept)), mine = list.filter(r => deptKey(r.dept) === d); if (mine.length === 1) return { role_id: mine[0].id, how }; }
      return null;
    };
    // "COMMERCIAL; Chief Commercial Officer": the KPI role as the system names it, department first
    const [dept, role] = String(designation).includes(';') ? String(designation).split(/;(.*)/s).map(key) : [];
    if (role) { const exact = roles.filter(r => key(r.name) === role && (!dept || key(r.dept) === dept)); if (exact.length === 1) return { role_id: exact[0].id, how: 'same' }; }
    const w = words(designation);
    const hit = one(roles.filter(r => names(r).includes(k)), 'same') || one(roles.filter(r => wordsOf(r).includes(w)), 'same')
      || one(roles.filter(r => names(r).some(n => k.length >= 6 && (n.startsWith(k) || k.startsWith(n)))), 'close');
    if (hit) return hit;
    if (k in saved && saved[k] === 0) return { role_id: null, how: 'saved' }; // HR said "no role" and nothing matches now either
    return { role_id: null, how: null };
  };
}
const savedMap = () => { try { return JSON.parse(getSetting('designation_map', '{}')) || {}; } catch { return {}; } };

// after JDs are read (imported, replaced or refreshed): everyone with no KPI role is linked to one where it is clear —
// the role they had before HR took the old roles off, if its JD is back (same file) or a new JD has the same role name in the
// same department; else the role HR picked for their
// designation on an earlier import, or the one role with exactly that name. Anyone else stays unlinked: the Dashboard lists
// them, and HR picks their role on Staff & reporting lines (or imports the staff list again).
function linkNoRole() {
  const match = roleMatcher(), roles = db.prepare('SELECT r.id, r.name, r.dept_id FROM roles r WHERE r.active = 1').all(), active = new Set(roles.map(r => r.id));
  const rows = db.prepare(`SELECT e.id, e.designation, e.department, e.old_role_id, COALESCE(o.name, e.old_role_name) AS old_name, o.dept_id AS old_dept, e.old_role_dept FROM employees e
    LEFT JOIN roles o ON o.id = e.old_role_id WHERE e.active = 1 AND e.role_id IS NULL`).all();
  // the new JD of their old role: the same role name, in the same department (a new JD file often has a new file name)
  // (a role or department that was removed: its name and department are remembered — the same name in a department of
  //  that name, else the one role of that name anywhere, e.g. the department was uploaded under a new name)
  const deptName = id => (db.prepare('SELECT name FROM departments WHERE id = ?').get(id) || {}).name;
  const sameName = e => { if (!e.old_name) return null;
    const l = roles.filter(r => key(r.name) === key(e.old_name) && (e.old_dept ? r.dept_id === e.old_dept : !e.old_role_dept || key(deptName(r.dept_id)) === key(e.old_role_dept)));
    if (l.length === 1) return l[0].id;
    if (!e.old_dept && !l.length) { const any = roles.filter(r => key(r.name) === key(e.old_name)); if (any.length === 1) return any[0].id; }
    return null; };
  const set = db.prepare('UPDATE employees SET role_id = ?, old_role_name = NULL, old_role_dept = NULL, jd_to_hr = NULL, jd_to_hr_why = NULL WHERE id = ?');
  let n = 0;
  // a JD a line manager picked for someone (lib/jdpick.js) gives way when HR uploads a JD with exactly their job title,
  // as long as nothing was entered on the picked JD in an open month
  const picked = db.prepare('SELECT id, designation, department, role_id FROM employees WHERE active = 1 AND role_id IS NOT NULL AND role_picked_by IS NOT NULL').all();
  const hasWork = require('./jdpick').hasWork, setNew = db.prepare('UPDATE employees SET role_id = ?, role_picked_by = NULL, role_picked_at = NULL WHERE id = ?');
  tx(() => {
    for (const e of picked) {
      const m = e.designation ? match(e.designation, e.department) : null;
      if (m && m.how === 'same' && m.role_id !== e.role_id && active.has(m.role_id) && !hasWork(e.id, e.role_id)) { setNew.run(m.role_id, e.id); n++; }
    }
  });
  tx(() => {
    for (const e of rows) {
      const m = e.designation ? match(e.designation, e.department) : null;
      // a "close" name only within their own department on the staff list ("IT Support" → IT / Engineering's "IT Support Officer")
      const closeOk = m && m.how === 'close' && e.department && (() => { const { deptKey, deptMatcher } = require('./issues'); const r = roles.find(x => x.id === m.role_id);
        const d = r && db.prepare('SELECT name FROM departments WHERE id = ?').get(r.dept_id); return !!d && deptKey(deptMatcher()(e.department)) === deptKey(d.name); })();
      const id = e.old_role_id && active.has(e.old_role_id) ? e.old_role_id : sameName(e) || (m && (m.how === 'saved' || m.how === 'same' || closeOk) ? m.role_id : null);
      if (id) { set.run(id, e.id); n++; }
    }
  });
  return n;
}
// people with no KPI role, by department (their department on HR's staff list): for the Dashboard
function noRoleByDept() {
  const by = new Map();
  for (const e of db.prepare('SELECT name, designation, department FROM employees WHERE active = 1 AND role_id IS NULL ORDER BY name').all()) {
    const k = e.department || 'No department';
    if (!by.has(k)) by.set(k, { dept: k, n: 0, designations: new Map() });
    const g = by.get(k); g.n++;
    if (e.designation) g.designations.set(e.designation, (g.designations.get(e.designation) || 0) + 1);
  }
  return [...by.values()].sort((a, b) => b.n - a.n).map(g => ({ dept: g.dept, n: g.n, designations: [...g.designations].sort((a, b) => b[1] - a[1]).map(([d, c]) => ({ d, c })) }));
}

// read the file and suggest a role per designation; nothing is saved yet
async function read(buffer) {
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  const t = findColumns(await table(buffer));
  if (!t) throw new Error('Could not find the columns. The file needs a heading row with the staff / SFKL / payroll number and the name (and ideally the designation and department).');
  const { rows, h, head, col } = t, warnings = [], seen = new Map();
  const at = (r, f) => col[f] == null ? '' : (r[col[f]] || '');
  for (let i = h + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = at(r, 'name') || [at(r, 'first'), at(r, 'other'), at(r, 'last')].filter(Boolean).join(' ');
    const staff_no = at(r, 'staff_no').toUpperCase();
    if (!staff_no && !name) continue; // blank line
    if (staff_no === 'EXAMPLE') continue; // the template's example row
    if (!staff_no) { warnings.push(`Row ${i + 1}: ${name} has no staff number — skipped.`); continue; }
    if (!name) { warnings.push(`Row ${i + 1}: ${staff_no} has no name — skipped.`); continue; }
    if (seen.has(staff_no)) warnings.push(`${staff_no} is in the file twice — the later row is used.`);
    const email = emailIn(at(r, 'email')) || emailIn(at(r, 'email2')); // no work email: their other (personal) one
    if (at(r, 'email') && !email && !/^(n\/?a|none|nil|-+)$/i.test(at(r, 'email'))) warnings.push(`Row ${i + 1}: ${name}'s email "${at(r, 'email')}" doesn't look like an email — left out.`);
    seen.set(staff_no, { staff_no, name, designation: at(r, 'designation'), department: at(r, 'department'), reports_to: at(r, 'reports_to') || at(r, 'boss_name'), email });
  }
  const people = [...seen.values()];
  // one email, one person: a shared address can't be used to sign in
  const byEmail = new Map(); for (const p of people) if (p.email) byEmail.set(p.email, [...(byEmail.get(p.email) || []), p.name]);
  for (const [e, names] of byEmail) if (names.length > 1) warnings.push(`${e} is the email of ${names.join(' and ')}. Each person needs their own email to sign in with a code.`);
  if (!people.length) throw new Error('No people found under the heading row.');
  const match = roleMatcher(), groups = new Map();
  for (const p of people) {
    const g = groups.get(key(p.designation)) || { designation: p.designation, departments: new Set(), count: 0, ...match(p.designation, p.department) };
    g.count++; g.departments.add(p.department); groups.set(key(p.designation), g);
  }
  const designations = [...groups.entries()].map(([k, g]) => ({ key: k, designation: g.designation, departments: [...g.departments].filter(Boolean), count: g.count, role_id: g.role_id, how: g.how }))
    .sort((a, b) => b.count - a.count || a.designation.localeCompare(b.designation));
  const deptCount = new Map();
  for (const p of people) { const d = deptCount.get(p.department) || { name: p.department, count: 0, matched: 0 }; d.count++; if (groups.get(key(p.designation)).role_id) d.matched++; deptCount.set(p.department, d); }
  const inSystem = new Set(db.prepare('SELECT staff_no FROM employees WHERE staff_no IS NOT NULL').all().map(e => e.staff_no));
  const used = Object.entries(col).map(([f, i]) => ({ field: f, heading: head[i] }));
  const ignored = head.filter((x, i) => x && !Object.values(col).includes(i));
  return { people, designations, departments: [...deptCount.values()].sort((a, b) => b.count - a.count), warnings, used, ignored,
    already: people.filter(p => inSystem.has(p.staff_no)).length };
}

// save the people HR kept, with the roles HR confirmed; the choices are remembered for next time
function save({ people, map, departments, moveRoles }) {
  if (!Array.isArray(people) || !people.length) throw new Error('Nothing to import.');
  const keep = Array.isArray(departments) ? new Set(departments) : null, roles = new Set(db.prepare('SELECT id FROM roles WHERE active = 1').all().map(r => r.id));
  const roleOf = d => { const v = map?.[key(d)]; return v && roles.has(+v) ? +v : null; };
  const out = { added: 0, updated: 0, unchanged: 0, withRole: 0, noRole: 0 };
  tx(() => {
    const remembered = savedMap();
    for (const [k, v] of Object.entries(map || {})) if (k) remembered[k] = v && roles.has(+v) ? +v : 0;
    setSetting('designation_map', JSON.stringify(remembered));
    for (const p of people) {
      if (keep && !keep.has(p.department)) continue;
      const staff = String(p.staff_no || '').trim().toUpperCase(), name = String(p.name || '').trim();
      if (!staff || !name) continue;
      const roleId = roleOf(p.designation), e = db.prepare('SELECT * FROM employees WHERE staff_no = ?').get(staff);
      const email = emailIn(p.email) || null;
      if (!e) {
        db.prepare('INSERT INTO employees (staff_no, name, role_id, designation, department, email, active) VALUES (?, ?, ?, ?, ?, ?, 1)').run(staff, name, roleId, p.designation || null, p.department || null, email);
        out.added++;
      } else {
        // someone already in the system keeps their KPI role (HR's staff list often has a general designation, e.g. "Customer Service
        // Representative" for several KPI roles), unless HR ticked "Also move people…"; a designation with no role always keeps it
        const role = moveRoles ? roleId ?? e.role_id : e.role_id ?? roleId;
        const mail = email || e.email;   // no email in the file keeps the one they already have
        if (e.name === name && e.role_id === role && (e.designation || '') === (p.designation || '') && (e.department || '') === (p.department || '') && (e.email || '') === (mail || '') && e.active) out.unchanged++;
        else { db.prepare('UPDATE employees SET name = ?, role_id = ?, designation = ?, department = ?, email = ?, active = 1 WHERE id = ?').run(name, role, p.designation || null, p.department || null, mail || null, e.id); out.updated++; }
      }
      if (email) out.emails = (out.emails || 0) + 1;
      (e ? (moveRoles ? roleId ?? e.role_id : e.role_id ?? roleId) : roleId) ? out.withRole++ : out.noRole++;
    }
    // reporting lines, once everyone is in: "Reports to" is their manager's staff no. (or exact name)
    out.lines = 0; out.warnings = [];
    const byNo = db.prepare('SELECT id, name FROM employees WHERE staff_no = ? AND active = 1');
    const byName = db.prepare('SELECT id, name FROM employees WHERE lower(name) = lower(?) AND active = 1');
    for (const p of people) {
      const boss = String(p.reports_to || '').trim();
      if (!boss || /^(n\/?a|none|nil|-+)$/i.test(boss) || (keep && !keep.has(p.department))) continue;
      const me = byNo.get(String(p.staff_no).trim().toUpperCase());
      if (!me) continue;
      if (boss.toUpperCase() === String(p.staff_no).trim().toUpperCase() || boss.toLowerCase() === me.name.toLowerCase()) continue; // their own number: the top of the line
      let b = byNo.get(boss.toUpperCase());
      // "SFKL029" for SFKL0029: the same number with the zeros left out (said in the warnings, so HR can check it)
      const short = !b && boss.toUpperCase().match(/^([A-Z]+)0*(\d{1,3})$/);
      if (short && (b = byNo.get(short[1] + short[2].padStart(4, '0')))) out.warnings.push(`${p.name}: reports to "${boss}" — read as ${short[1] + short[2].padStart(4, '0')} (${b.name}). Check this is right.`);
      if (!b) { const n = byName.all(boss); if (n.length === 1) b = n[0]; else { out.warnings.push(`${p.name}: reports to "${boss}", who ${n.length ? 'matches more than one person — use their staff no.' : 'is not in the staff list'}.`); continue; } }
      try { checkLine(me.id, b.id); } catch (err) { out.warnings.push(`${p.name}: ${err.message}`); continue; }
      db.prepare('UPDATE employees SET reports_to = ? WHERE id = ?').run(b.id, me.id);
      out.lines++;
    }
    // the staff list's departments: each one becomes a department in the system (with no roles until HR uploads its JDs),
    // unless it is one already here under a slightly different name ("Commercial" = COMMERCIAL, "Service Delivery & Infrastructure"
    // = Service Delivery, "Finance Department" = Finance)
    out.depts = addDepartments(people.filter(p => !keep || keep.has(p.department)).map(p => p.department));
  });
  return out;
}
const deptKey = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/\bdep(ar)?t(ment)?s?\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function addDepartments(names) {
  const have = db.prepare('SELECT name FROM departments').all().map(d => ({ name: d.name, key: deptKey(d.name) }));
  const same = k => have.find(h => h.key && (h.key === k || k.startsWith(h.key + ' ') || h.key.startsWith(k + ' ')));
  const added = [];
  for (const n of [...new Set(names.map(x => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.length - b.length)) {
    const k = deptKey(n); if (!k || same(k)) continue;
    db.prepare('INSERT OR IGNORE INTO departments (name) VALUES (?)').run(n);
    have.push({ name: n, key: k }); added.push(n);
  }
  return added;
}

// everyone in the system, with their KPI role
const list = () => db.prepare(`SELECT e.id, e.staff_no, e.name, e.email, e.designation, e.department, e.role_id, r.name AS role, d.name AS dept,
    e.reports_to, b.name AS boss, (SELECT COUNT(*) FROM employees x WHERE x.reports_to = e.id AND x.active = 1) AS direct, NULLIF(e.team_group, '') AS team_group, e.sort_order,
    (SELECT u.role FROM users u WHERE u.employee_id = e.id AND u.active = 1 ORDER BY u.role = 'manager' DESC, u.id LIMIT 1) AS account
  FROM employees e LEFT JOIN roles r ON r.id = e.role_id AND r.active = 1 LEFT JOIN departments d ON d.id = r.dept_id LEFT JOIN employees b ON b.id = e.reports_to AND b.active = 1
  WHERE e.active = 1 ORDER BY e.name`).all();

async function template() {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Staff');
  ws.columns = [{ header: 'SFKL No.', width: 12 }, { header: 'Name', width: 30 }, { header: 'Designation', width: 32 }, { header: 'Department', width: 20 }, { header: 'Reports to (SFKL No.)', width: 22 }, { header: 'Email', width: 34 }];
  ws.getRow(1).font = { bold: true };
  ws.addRow(['EXAMPLE', 'Jane Wanjiku (example)', 'Customer Service Representative', 'Commercial', 'SFKL0123', 'jane.wanjiku@savannafibre.co.ke']).font = { italic: true, color: { argb: 'FF888888' } };
  ws.addRow([]); ws.addRow(['Replace the grey example row with your staff. Keep the headings in row 1.']).font = { italic: true, size: 9, color: { argb: 'FF777777' } };
  return wb;
}

// several people put under one manager at once (boss null = nobody: the top of a line). All or nothing:
// if one of them would make the line go round in a circle, nobody is moved and the reason is given.
function moveUnder(ids, bossId) {
  ids = [...new Set((ids || []).map(Number))].filter(Boolean);
  if (!ids.length) throw new Error('Tick the people to move first.');
  const boss = bossId ? db.prepare('SELECT id, name FROM employees WHERE id = ? AND active = 1').get(+bossId) : null;
  if (bossId && !boss) throw new Error('That manager is not in the staff list.');
  const one = db.prepare('SELECT id, name FROM employees WHERE id = ? AND active = 1');
  return tx(() => {
    for (const id of ids) {
      const p = one.get(id);
      if (!p) throw new Error('One of the ticked people is no longer in the staff list. Reload the page.');
      if (boss) { try { checkLine(p.id, boss.id); } catch (e) { throw new Error(`${p.name}: ${e.message} Nobody was moved.`); } }
      db.prepare('UPDATE employees SET reports_to = ? WHERE id = ?').run(boss ? boss.id : null, p.id);
    }
    return { moved: ids.length, boss: boss ? boss.name : null, promoted: boss ? managerAccount(boss.id) : [] };
  });
}

// someone who now has people under them (or shares a team) needs a manager account to see and enter their figures:
// an employee account linked to them becomes a manager account (signed out, so they come back in as a manager)
function managerAccount(empId) {
  const accts = db.prepare("SELECT u.id, e.name FROM users u JOIN employees e ON e.id = u.employee_id WHERE u.employee_id = ? AND u.active = 1 AND u.role = 'employee'").all(empId);
  for (const a of accts) { db.prepare("UPDATE users SET role = 'manager' WHERE id = ?").run(a.id); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(a.id); }
  return accts.map(a => a.name);
}

// ---------- shared teams: managers who look after the same people (employees.team_group) ----------
// Each of them sees, and enters figures for, everyone below any of them. Who each person reports to does not change.
const person = id => db.prepare('SELECT id, name, NULLIF(team_group, \'\') AS team_group FROM employees WHERE id = ? AND active = 1').get(+id);
const isBelow = (top, id) => !!db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM employees WHERE reports_to = ? UNION SELECT e.id FROM employees e JOIN t ON e.reports_to = t.id) SELECT 1 FROM t WHERE id = ?`).get(top, id);
function shareTeam(id, withId) {
  const a = person(id), b = person(withId);
  if (!a || !b) throw new Error('That person is not in the staff list. Reload the page.');
  if (a.id === b.id) throw new Error('Pick someone else: a person can\'t share a team with themselves.');
  if (isBelow(a.id, b.id) || isBelow(b.id, a.id)) {
    const [hi, lo] = isBelow(a.id, b.id) ? [a, b] : [b, a];
    throw new Error(`${lo.name} is below ${hi.name} in the reporting line, so ${hi.name} already sees their team. Shared teams are for managers side by side.`);
  }
  if (a.team_group && a.team_group === b.team_group) throw new Error(`${a.name} and ${b.name} already share a team.`);
  // two shared teams are never joined by accident: someone already in another one is taken out of it first
  if (a.team_group && b.team_group) throw new Error(`${a.name} and ${b.name} are each in a different shared team already. Take one of them out of their shared team first.`);
  return tx(() => {
    const group = b.team_group || a.team_group || `Shared team ${b.id}`;
    db.prepare('UPDATE employees SET team_group = ? WHERE id IN (?, ?)').run(group, a.id, b.id);
    const members = db.prepare('SELECT id, name FROM employees WHERE team_group = ? AND active = 1 ORDER BY name').all(group);
    return { members: members.map(m => m.name), promoted: members.flatMap(m => managerAccount(m.id)) };
  });
}
// taken out of a shared team: back to seeing only the people below them. A team of one is no longer shared.
function leaveTeam(id) {
  const a = person(id);
  if (!a || !a.team_group) throw new Error('This person is not in a shared team. Reload the page.');
  return tx(() => {
    db.prepare('UPDATE employees SET team_group = NULL WHERE id = ?').run(a.id);
    const left = db.prepare('SELECT id, name FROM employees WHERE team_group = ? AND active = 1').all(a.team_group);
    if (left.length < 2) db.prepare('UPDATE employees SET team_group = NULL WHERE team_group = ?').run(a.team_group);
    return { name: a.name, left: left.length < 2 ? [] : left.map(m => m.name) };
  });
}

module.exports = { read, save, list, template, key, moveUnder, shareTeam, leaveTeam, linkNoRole, noRoleByDept };
