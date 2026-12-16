// Changing departments, roles, people and months from the screens, so nothing has to be changed in the database by hand.
// Departments and roles read from JD files would come back on the next "Refresh JDs", so removing one also puts it on a
// skip list (settings "skip": JD folders and files the scan leaves out) — the files themselves are not touched.
// "Bring back" takes it off the list and reads the JDs again. A renamed JD department keeps its folder name in
// settings "dept_alias" (folder -> name shown), so a re-scan keeps the new name.
const fs = require('fs'), path = require('path');
const { db, tx, getSetting, setSetting, FILE } = require('./db');

const json = (key, empty) => { try { return JSON.parse(getSetting(key, '')) || empty; } catch { return empty; } };
const skipList = () => ({ depts: [], files: [], ...json('skip', {}) });
const saveSkip = s => setSetting('skip', JSON.stringify(s));
const aliases = () => json('dept_alias', {});
const isManual = file => file.startsWith('manual:');
const folderOf = file => file.split('/')[0];
const clean = (v, what) => { const s = String(v || '').trim(); if (!s) throw new Error(`Give the ${what}.`); return s; };

// what goes with a role: its KPIs and calculations, its people and every figure entered for them
function roleCounts(roleIds) {
  if (!roleIds.length) return { roles: 0, kpis: 0, people: 0, figures: 0 };
  const ids = roleIds.join(',');
  const one = sql => db.prepare(sql).get().n;
  return {
    roles: roleIds.length,
    kpis: one(`SELECT COUNT(*) n FROM kpis WHERE role_id IN (${ids}) AND active = 1`),
    people: one(`SELECT COUNT(*) n FROM employees WHERE role_id IN (${ids}) AND active = 1`),
    figures: one(`SELECT COUNT(*) n FROM results WHERE measure_id IN (SELECT m.id FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE k.role_id IN (${ids}))`)
  };
}
// Dec 2026: the people in a removed role are KEPT — they stay on the staff list with no KPI role (their manager, account and
// history stay), and are linked again to a JD that matches their job title (people.linkNoRole). Removing a role used to delete
// its people: removing "Web Developer" deleted Duncan and Kenneth, and a person with a self-entry link made it fail.
// 16 Dec 2026: removing a role or a whole department also REMEMBERS each person's role by name and department
// (employees.old_role_name / old_role_dept), so when the department's JDs are uploaded again everyone goes back to their role.
function deleteRoles(roleIds) {
  if (!roleIds.length) return;
  const ids = roleIds.join(',');
  db.exec(`DELETE FROM results WHERE measure_id IN (SELECT m.id FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE k.role_id IN (${ids}))`);
  db.exec(`UPDATE employees SET old_role_name = (SELECT r.name FROM roles r WHERE r.id = employees.role_id),
    old_role_dept = (SELECT d.name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = employees.role_id) WHERE role_id IN (${ids})`);
  // people already off a role that is now deleted (taken off for new JDs): remember that one by name too
  db.exec(`UPDATE employees SET old_role_name = (SELECT r.name FROM roles r WHERE r.id = employees.old_role_id),
    old_role_dept = (SELECT d.name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = employees.old_role_id) WHERE role_id IS NULL AND old_role_id IN (${ids})`);
  db.exec(`UPDATE employees SET role_id = NULL, old_role_id = NULL WHERE role_id IN (${ids})`);
  db.exec(`UPDATE employees SET old_role_id = NULL WHERE old_role_id IN (${ids})`);
  db.exec(`DELETE FROM roles WHERE id IN (${ids})`); // KPIs and their calculations go with it (ON DELETE CASCADE)
}

const deptByName = name => { const d = db.prepare('SELECT * FROM departments WHERE name = ?').get(name); if (!d) throw new Error(`There is no department called "${name}".`); return d; };
const rolesOf = deptId => db.prepare('SELECT * FROM roles WHERE dept_id = ?').all(deptId);

// ---------- departments ----------
function deptCounts(name) { return roleCounts(rolesOf(deptByName(name).id).filter(r => r.active).map(r => r.id)); }

function renameDept(name, to) {
  to = clean(to, 'new department name');
  const d = deptByName(name);
  if (to === d.name) return;
  if (db.prepare('SELECT 1 FROM departments WHERE name = ?').get(to)) throw new Error(`There is already a department called "${to}".`);
  tx(() => {
    db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(to, d.id);
    db.prepare('UPDATE data_sources SET dept = ? WHERE dept = ?').run(to, d.name);
    // 16 Dec 2026: everything else that keeps the department by its name follows the new name too (its SOPs and SLAs used to
    // stay under the old name and vanish from the department; JD change requests; roles remembered for people taken off them)
    db.prepare('UPDATE source_docs SET dept = ? WHERE dept = ?').run(to, d.name);
    db.prepare('UPDATE jd_revisions SET dept = ? WHERE dept = ?').run(to, d.name);
    db.prepare('UPDATE employees SET old_role_dept = ? WHERE old_role_dept = ?').run(to, d.name);
    // JD roles: remember the new name for their folder, so "Refresh JDs" keeps it
    const folders = new Set(rolesOf(d.id).filter(r => !isManual(r.file)).map(r => folderOf(r.file)));
    if (folders.size) { const a = aliases(); for (const f of folders) a[f] = to; setSetting('dept_alias', JSON.stringify(a)); }
  });
}

function removeDept(name) {
  const d = deptByName(name), roles = rolesOf(d.id);
  tx(() => {
    const folders = [...new Set(roles.filter(r => !isManual(r.file)).map(r => folderOf(r.file)))];
    if (folders.length) {
      const s = skipList(), a = aliases();
      s.depts = [...new Set([...s.depts, ...folders])]; saveSkip(s);
      folders.forEach(f => delete a[f]); setSetting('dept_alias', JSON.stringify(a)); // brought back later, it has its folder name again
    }
    deleteRoles(roles.map(r => r.id));
    db.prepare('DELETE FROM departments WHERE id = ?').run(d.id);
  });
}

// ---------- roles ----------
const roleById = id => { const r = db.prepare('SELECT r.*, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(id); if (!r) throw new Error('Role not found.'); return r; };

function renameRole(id, to) {
  to = clean(to, 'new role name');
  const r = roleById(id);
  if (!isManual(r.file)) throw new Error('This role\'s name comes from its JD file — change the title in the JD, then Refresh JDs.');
  const file = `manual:${r.dept}/${to}`;
  if (db.prepare('SELECT 1 FROM roles WHERE file = ? AND id <> ?').get(file, r.id)) throw new Error(`${r.dept} already has a role called "${to}".`);
  db.prepare('UPDATE roles SET name = ?, job_title = ?, file = ? WHERE id = ?').run(to, to, file, r.id);
}

// moving a JD to another department (16 Dec 2026: the Assistant Technician Rider JD was filed under COMMERCIAL, so the
// Service Delivery managers whose riders are on it saw all of Commercial's errors and documents). The JD file moves to the
// department's folder and the role keeps its id: its people, KPIs, figures, sources of target and "I agree" answers stay.
function moveRole(id, to) {
  to = clean(to, 'department');
  const r = roleById(id), d = db.prepare('SELECT id, name FROM departments WHERE name = ?').get(to);
  if (!d) throw new Error(`There is no department called "${to}".`);
  if (d.id === r.dept_id) throw new Error(`${r.name} is already in ${d.name}.`);
  if (isManual(r.file)) {
    const file = `manual:${d.name}/${r.name}`;
    if (db.prepare('SELECT 1 FROM roles WHERE file = ? AND id <> ?').get(file, r.id)) throw new Error(`${d.name} already has a role called "${r.name}".`);
    db.prepare('UPDATE roles SET dept_id = ?, file = ? WHERE id = ?').run(d.id, file, r.id);
    return { from: r.dept, to: d.name };
  }
  const root = jdRoot(), folder = deptFolder(d.name), name = path.basename(r.file), rel = `${folder}/${name}`;
  const from = path.join(root, r.file), dest = path.join(root, folder, name);
  if (!fs.existsSync(from)) throw new Error(`The JD file ${name} is not in the JD folder.`);
  if (fs.existsSync(dest) || db.prepare('SELECT 1 FROM roles WHERE file = ? AND id <> ?').get(rel, r.id)) throw new Error(`${d.name} already has a JD file called ${name}.`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(from, dest);
  try {
    tx(() => {
      db.prepare('UPDATE roles SET dept_id = ?, file = ? WHERE id = ?').run(d.id, rel, r.id);
      const s = skipList(); s.files = s.files.filter(x => x !== rel); s.depts = s.depts.filter(x => x !== folder); saveSkip(s);
      if (folder !== d.name) { const a = aliases(); if (!a[folder]) { a[folder] = d.name; setSetting('dept_alias', JSON.stringify(a)); } }
    });
  } catch (e) { fs.renameSync(dest, from); throw e; } // put the file back: nothing changed
  return { from: r.dept, to: d.name, file: rel };
}

function removeRole(id) {
  const r = roleById(id);
  return tx(() => {
    if (!isManual(r.file)) { const s = skipList(); s.files = [...new Set([...s.files, r.file])]; saveSkip(s); }
    deleteRoles([r.id]);
    // a department left with no roles goes too
    const empty = !db.prepare('SELECT 1 FROM roles WHERE dept_id = ?').get(r.dept_id);
    if (empty) db.prepare('DELETE FROM departments WHERE id = ?').run(r.dept_id);
    return { dept: r.dept, deptGone: empty };
  });
}

// what was removed from JD folders, so it can be brought back. A folder or file no longer in the JD folder at all
// (moved or deleted there) has nothing to bring back, so it drops off the list.
function removedList() {
  const s = skipList(), root = getSetting('folder', '');
  if (!root || !fs.existsSync(root)) return { depts: s.depts, files: s.files };
  const there = rel => fs.existsSync(path.join(root, ...rel.split('/')));
  const kept = { depts: s.depts.filter(there), files: s.files.filter(there) };
  if (kept.depts.length !== s.depts.length || kept.files.length !== s.files.length) saveSkip({ ...s, ...kept });
  return kept;
}
function bringBack({ dept, file }) {
  const s = skipList();
  if (dept) s.depts = s.depts.filter(x => x !== dept);
  if (file) s.files = s.files.filter(x => x !== file);
  saveSkip(s);
}

// ---------- importing a JD (.docx) into a department's folder; "Refresh JDs" then reads it ----------
// The department's folder is the one its JD roles already use (it may have been renamed on screen), else its name.
function deptFolder(dept) {
  const d = db.prepare('SELECT id FROM departments WHERE name = ?').get(dept);
  const used = d && db.prepare("SELECT file FROM roles WHERE dept_id = ? AND file NOT LIKE 'manual:%' LIMIT 1").get(d.id);
  if (used) return folderOf(used.file);
  const aliased = Object.entries(aliases()).find(([, name]) => name === dept);
  return aliased ? aliased[0] : dept.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim();
}
const jdRoot = () => {
  const root = getSetting('folder', '');
  if (!root || !fs.existsSync(root)) throw new Error('The JD folder is not set — set it on Departments & KPIs ("change folder").');
  return root;
};
// a Word JD sent from the screen: checked and read, nothing saved yet
function readJd(fileName, buffer) {
  const { docxLines } = require('./docx'), { parseJd } = require('./parse');
  const name = path.basename(String(fileName || '')).replace(/[\\/:*?"<>|]/g, ' ').trim();
  if (!/\.docx$/i.test(name) || name.startsWith('~$')) throw new Error(`${name || 'That file'}: only Word .docx JDs can be imported (save a .doc as .docx first).`);
  if (!buffer || buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new Error(`${name}: this is not a Word .docx file.`);
  let lines, jd;
  try { lines = docxLines(buffer); jd = parseJd(lines); } catch { throw new Error(`${name}: this Word file could not be read as a JD.`); }
  // against HR's JD template (lib/jdcheck.js): what is missing, said straight after the import
  const c = require('./jdcheck').checkJd(lines, jd);
  return { name, jd, check: { ok: c.ok, missing: c.missing, checks: c.checks, of: c.of, items: c.items.filter(i => !i.ok) } };
}
const writeJd = (full, name, buffer) => {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  try { fs.writeFileSync(full, buffer); } catch (e) { throw new Error(/EBUSY|EPERM/.test(e.code) ? `${name}: the file with that name is open in Word — close it, then import again.` : `${name}: could not be saved.`); }
};
function saveJd(dept, fileName, buffer, replace) {
  dept = clean(dept, 'department');
  const root = jdRoot(), { name, jd, check } = readJd(fileName, buffer);
  const folder = deptFolder(dept), rel = `${folder}/${name}`, full = path.join(root, folder, name);
  if (fs.existsSync(full) && !replace) return { exists: true, file: rel };
  // replacing the JD of a role in use is a KPI revision: while the approval rule is on, only through an approved request
  const was = fs.existsSync(full) && db.prepare('SELECT id FROM roles WHERE file = ? AND active = 1').get(rel);
  if (was) require('./revisions').guard(was.id);
  if (fs.existsSync(full)) keepOld(full, rel);
  writeJd(full, name, buffer);
  // importing something that was removed earlier brings it back
  const s = skipList(); s.depts = s.depts.filter(x => x !== folder); s.files = s.files.filter(x => x !== rel); saveSkip(s);
  // a new folder for a department that already exists under another name: remember the name
  if (folder !== dept) { const a = aliases(); if (!a[folder]) { a[folder] = dept; setSetting('dept_alias', JSON.stringify(a)); } }
  return { file: rel, title: jd.docTitle || jd.title || name.replace(/\.docx$/i, ''), kpis: jd.kpis.length, check };
}

// ---------- replacing a role's JD with a newer one ----------
// The old file is kept in data/jd-replaced/ (never deleted). The new one is saved under the role's own file name, so the
// role keeps its people, figures and calculations: KPIs are matched by name when the JDs are read again (lib/sync.js).
const OLD_DIR = path.join(path.dirname(FILE), 'jd-replaced'); // next to the database: data/jd-replaced on the server
function keepOld(full, rel) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.mkdirSync(OLD_DIR, { recursive: true });
  fs.copyFileSync(full, path.join(OLD_DIR, `${stamp} ${rel.replace(/[\\/]/g, ' - ')}`));
}
// ---------- new JDs for every role (Dec 2026): take the old roles off, keep the staff ----------
// Like "Remove role" (which also keeps the people since Dec 2026), this keeps everyone: their role is set to none (the old one is
// remembered in employees.old_role_id), the role is set inactive with its KPIs, figures and calculations left as they are,
// and its JD file is moved out of the JD folder into data/jd-replaced/<time> taken off/ — so "Refresh JDs" does not bring
// it back, and a new JD can be imported under the same name. Closed months keep their own copies (data/archive).
// The new JDs then link people back by designation (people.linkNoRole, after the JDs are read).
const offList = dept => db.prepare(`SELECT r.id, r.name, r.file, d.name AS dept, (SELECT COUNT(*) FROM employees e WHERE e.role_id = r.id AND e.active = 1) AS people
  FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 ${dept ? 'AND d.name = ?' : ''} ORDER BY d.name, r.name`).all(...(dept ? [dept] : []));
function offRolesPreview(dept) {
  if (dept) deptByName(dept);
  const rs = offList(dept), periods = db.prepare('SELECT label, closed FROM periods ORDER BY start_date').all();
  return { roles: rs.length, people: rs.reduce((a, r) => a + r.people, 0), dept: dept || null,
    closed: periods.filter(p => p.closed).map(p => p.label).join(', '), open: periods.filter(p => !p.closed).map(p => p.label).join(', ') };
}
function offRoles(dept) {
  require('./revisions').guardAll();
  if (dept) deptByName(dept);
  const rs = offList(dept);
  if (!rs.length) throw new Error(dept ? `${dept} has no roles to take off.` : 'There are no roles to take off.');
  const root = getSetting('folder', ''), stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const away = path.join(OLD_DIR, `${stamp} taken off`), moved = [];
  // the files first: if one can't be moved (open in Word), nothing is changed
  try {
    for (const r of rs.filter(r => !isManual(r.file))) {
      const from = path.join(root, r.file);
      if (!root || !fs.existsSync(from)) continue;
      const to = path.join(away, r.file);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      try { fs.renameSync(from, to); } catch { fs.copyFileSync(from, to); fs.unlinkSync(from); }
      moved.push([from, to]);
    }
  } catch (e) {
    for (const [from, to] of moved.reverse()) try { fs.renameSync(to, from); } catch { /* left in data/jd-replaced */ }
    throw new Error(/EBUSY|EPERM/.test(e.code) ? 'A JD file is open in Word — close it, then try again. Nothing was changed.' : 'The JD files could not be moved. Nothing was changed.');
  }
  let people = 0;
  tx(() => {
    for (const r of rs) {
      people += db.prepare('UPDATE employees SET old_role_id = role_id, role_id = NULL WHERE role_id = ? AND active = 1').run(r.id).changes;
      db.prepare('UPDATE employees SET old_role_id = role_id, role_id = NULL WHERE role_id = ?').run(r.id); // anyone inactive too
      db.prepare('UPDATE roles SET active = 0 WHERE id = ?').run(r.id);
    }
    // anyone still in a role that was already off (its JD file went missing earlier): the same, so they are listed too
    people += db.prepare(`UPDATE employees SET old_role_id = role_id, role_id = NULL WHERE active = 1 AND role_id IN
      (SELECT r.id FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 0 ${dept ? 'AND d.name = ?' : ''})`).run(...(dept ? [dept] : [])).changes;
  });
  return { roles: rs.length, people, files: moved.length, keptIn: moved.length ? path.join('data', path.relative(path.dirname(FILE), away)) : null };
}

const norm = s => String(s || '').toLowerCase().replace(/\.docx$/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
const titleOf = (jd, name) => jd.docTitle || jd.title || name.replace(/\.docx$/i, '');
// the role a JD file most likely replaces in a department: the same file name, else the same title
function matchRole(dept, name, jd, taken = []) {
  const rs = db.prepare('SELECT r.* FROM roles r JOIN departments d ON d.id = r.dept_id WHERE d.name = ? AND r.active = 1 ORDER BY r.name').all(dept).filter(r => !taken.includes(r.id));
  const t = [norm(jd.docTitle), norm(jd.title)].filter(Boolean);
  return rs.find(r => !isManual(r.file) && norm(path.basename(r.file)) === norm(name))
    || rs.find(r => [r.name, r.job_title, r.doc_title].some(x => x && t.includes(norm(x)))) || null;
}
// what the new JD would change in a role, before anything is saved
function jdChanges(roleId, jd) {
  const now = db.prepare('SELECT * FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(roleId);
  const figs = db.prepare('SELECT COUNT(*) n FROM results r JOIN measures m ON m.id = r.measure_id JOIN periods p ON p.id = r.period_id WHERE m.kpi_id = ? AND p.closed = 0');
  const kept = db.prepare("SELECT COUNT(*) n FROM measures WHERE kpi_id = ? AND status <> 'Suggested'");
  const kpis = jd.kpis.map(k => {
    const old = now.find(x => x.name === k.name);
    if (!old) return { no: k.no, name: k.name, weight: k.weight, state: 'new' };
    const what = [];
    if ((old.weight ?? null) !== (k.weight ?? null)) what.push(`weight ${old.weight ?? '—'}% → ${k.weight ?? '—'}%`);
    const targetChanged = (old.target || '') !== (k.target || '');
    if (targetChanged) what.push('target changed');
    // a changed target with a calculation someone already edited or agreed (or with figures in): the calculation is kept, to be checked
    const check = targetChanged && (kept.get(old.id).n > 0 || figs.get(old.id).n > 0);
    return { no: k.no, name: k.name, weight: k.weight, state: what.length ? 'changed' : 'same', what, check };
  });
  const gone = now.filter(x => !jd.kpis.some(k => k.name === x.name)).map(x => ({ no: x.no, name: x.name, weight: x.weight, figures: figs.get(x.id).n }));
  const total = Math.round(jd.kpis.reduce((a, k) => a + (k.weight || 0), 0) * 100) / 100;
  return { kpis, gone, total };
}
// a preview for one file: against the role given, or the role it most likely replaces in the department
function jdPreview(q, buffer) {
  const { name, jd, check } = readJd(q.name, buffer);
  const role = q.role ? roleById(+q.role) : q.dept ? matchRole(String(q.dept), name, jd, String(q.taken || '').split(',').filter(Boolean).map(Number)) : null;
  return { file: name, title: titleOf(jd, name), count: jd.kpis.length, problem: jd.problem || null, check,
    role: role ? { id: role.id, name: role.name, file: role.file, manual: isManual(role.file) } : null,
    ...(role ? jdChanges(role.id, jd) : { total: Math.round(jd.kpis.reduce((a, k) => a + (k.weight || 0), 0) * 100) / 100 }) };
}
// approved: put in from an approved KPI revision request (lib/revisions.js); otherwise refused while the approval rule is on
function replaceJd(roleId, fileName, buffer, approved) {
  const root = jdRoot(), { name, jd, check } = readJd(fileName, buffer), r = roleById(roleId);
  if (!r.active) throw new Error('This role was removed — bring it back first.');
  if (!approved) require('./revisions').guard(r.id);
  if (isManual(r.file)) {
    // a role typed into the app gets its first JD: the file goes into the department's folder and the role is linked to it
    const rel = `${deptFolder(r.dept)}/${name}`, other = db.prepare('SELECT name FROM roles WHERE file = ? AND id <> ?').get(rel, r.id);
    if (other) throw new Error(`${name} is already the JD of ${other.name}. Rename the file, or replace that role's JD instead.`);
    const full = path.join(root, rel);
    if (fs.existsSync(full)) keepOld(full, rel);
    writeJd(full, name, buffer);
    db.prepare('UPDATE roles SET file = ? WHERE id = ?').run(rel, r.id);
    return { file: rel, title: titleOf(jd, name), kpis: jd.kpis.length, check };
  }
  const full = path.join(root, r.file);
  if (fs.existsSync(full)) keepOld(full, r.file);
  writeJd(full, name, buffer);
  return { file: r.file, title: titleOf(jd, name), kpis: jd.kpis.length, check, keptName: path.basename(r.file) !== name ? path.basename(r.file) : null };
}

// ---------- people ----------
function editPerson(id, b) {
  const e = db.prepare('SELECT * FROM employees WHERE id = ?').get(id);
  if (!e) throw new Error('Person not found.');
  const name = clean(b.name, 'person\'s name'), staff = b.staff_no === undefined ? e.staff_no : String(b.staff_no || '').trim() || null; // not sent = unchanged
  // role_id "" = no KPI role yet (e.g. someone imported from the staff list whose designation has no JD)
  const roleId = b.role_id === undefined ? e.role_id : b.role_id === '' || b.role_id === null ? null : +b.role_id;
  // HR picked the role by hand (or "no role"): the remembered old role no longer applies
  if (b.role_id !== undefined && roleId !== e.role_id) db.prepare('UPDATE employees SET old_role_id = NULL, old_role_name = NULL, old_role_dept = NULL, role_picked_by = NULL, role_picked_at = NULL, jd_to_hr = NULL, jd_to_hr_why = NULL WHERE id = ?').run(id);
  if (roleId != null && !db.prepare('SELECT 1 FROM roles WHERE id = ? AND active = 1').get(roleId)) throw new Error('Pick a role.');
  if (staff && db.prepare('SELECT 1 FROM employees WHERE staff_no = ? AND id <> ?').get(staff, id)) throw new Error(`Staff no. ${staff} is already used by someone else.`);
  // reports_to "" = nobody (the top of the line); a person can't report to themselves or to anyone below them
  const boss = b.reports_to === undefined ? e.reports_to : b.reports_to === '' || b.reports_to === null ? null : +b.reports_to;
  if (boss != null) checkLine(id, boss);
  // their work email: staff sign in with a code sent to it, so it must be theirs alone
  let email = e.email;
  if (b.email !== undefined) {
    email = String(b.email || '').trim().toLowerCase() || null;
    if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(email)) throw new Error('That email address doesn\'t look right, e.g. jane.wanjiru@savannafibre.co.ke');
    const other = email && db.prepare('SELECT name FROM employees WHERE lower(email) = ? AND id <> ? AND active = 1').get(email, id);
    if (other) throw new Error(`${email} is already ${other.name}'s email. Each person needs their own.`);
  }
  // their job title as on the staff list (e.g. a role renamed after the list was made); not sent = unchanged
  const designation = b.designation === undefined ? e.designation : String(b.designation || '').trim().slice(0, 200) || null;
  db.prepare('UPDATE employees SET name = ?, staff_no = ?, role_id = ?, reports_to = ?, email = ?, designation = ? WHERE id = ?').run(name, staff, roleId, boss, email, designation, id);
}
// one person typed in on People (a new joiner, without importing the staff list): their staff record, then role, manager and email
// checked the same way as Edit. Someone removed earlier, added again with the same staff no., is brought back.
function addPerson(b) {
  const name = clean(b.name, 'person\'s name'), staff = String(b.staff_no || '').trim().toUpperCase();
  if (!staff) throw new Error('Give their SFKL / payroll number.');
  const designation = String(b.designation || '').trim() || null, department = String(b.department || '').trim() || null;
  return tx(() => {
    const same = db.prepare('SELECT * FROM employees WHERE upper(staff_no) = ?').get(staff);
    if (same && same.active) throw new Error(`${staff} is already ${same.name}. Find them in the list and click Edit.`);
    let id;
    if (same) { db.prepare('UPDATE employees SET name = ?, staff_no = ?, designation = ?, department = ?, active = 1 WHERE id = ?').run(name, staff, designation, department, same.id); id = same.id; }
    else id = Number(db.prepare('INSERT INTO employees (staff_no, name, designation, department, active) VALUES (?, ?, ?, ?, 1)').run(staff, name, designation, department).lastInsertRowid);
    editPerson(id, { name, staff_no: staff, role_id: b.role_id ?? '', reports_to: b.reports_to ?? '', email: b.email ?? '' });
    return { id, name, staff_no: staff };
  });
}
// removing a person (People, or a role's page): they leave the staff list, so they go everywhere at once (16 Dec 2026):
// - the people who reported to them now report to the person above them, so nobody is left under someone who is gone
// - their sign-in account (if any, and not an administrator's) is switched off and signed out
// Their saved figures and scorecards stay. Adding them again with the same staff no. brings them back (the account stays off
// until HR switches it on again under Users).
function removePerson(id) {
  const e = db.prepare('SELECT * FROM employees WHERE id = ? AND active = 1').get(id);
  if (!e) throw new Error('Person not found (already removed?).');
  return tx(() => {
    const up = e.reports_to ? db.prepare('SELECT id, name FROM employees WHERE id = ? AND active = 1').get(e.reports_to) : null;
    const moved = db.prepare('SELECT name FROM employees WHERE reports_to = ? AND active = 1 ORDER BY name').all(e.id).map(x => x.name);
    db.prepare('UPDATE employees SET reports_to = ? WHERE reports_to = ?').run(up ? up.id : null, e.id);
    db.prepare('UPDATE employees SET active = 0 WHERE id = ?').run(e.id);
    const accts = db.prepare("SELECT id FROM users WHERE employee_id = ? AND active = 1 AND role <> 'admin'").all(e.id).map(u => u.id);
    for (const u of accts) { db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(u); db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u); }
    return { name: e.name, moved, to: up ? up.name : null, accountOff: accts.length > 0 };
  });
}
// the reporting line must not go round in a circle
function checkLine(id, boss) {
  const b = db.prepare('SELECT id, name FROM employees WHERE id = ? AND active = 1').get(boss);
  if (!b) throw new Error('The person they report to is not in the staff list.');
  if (b.id === id) throw new Error('Someone can\'t report to themselves.');
  const below = db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM employees WHERE reports_to = ? UNION SELECT e.id FROM employees e JOIN t ON e.reports_to = t.id) SELECT 1 FROM t WHERE id = ?`).get(id, b.id);
  if (below) throw new Error(`${b.name} is below this person in the reporting line, so this person can't report to them.`);
}

// ---------- months ----------
function removePeriod(id) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(id);
  if (!p) throw new Error('Month not found.');
  if (p.closed) throw new Error(`${p.label} is closed, so it is kept for good and can't be deleted.`);
  tx(() => { db.prepare('DELETE FROM results WHERE period_id = ?').run(id); db.prepare('DELETE FROM periods WHERE id = ?').run(id); });
  return { label: p.label };
}

module.exports = { removePerson, moveRole, saveJd, jdPreview, replaceJd, offRoles, offRolesPreview,skipList, aliases, deptCounts, renameDept, removeDept, roleCounts, renameRole, removeRole, removedList, bringBack, editPerson, addPerson, checkLine, removePeriod };
