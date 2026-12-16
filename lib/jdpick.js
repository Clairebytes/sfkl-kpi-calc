// The HOD (or line manager) maps the JD of people in their team the system is unsure of (added 16 Dec 2026).
// Staff whose new job title (staff list v2.0) matches no JD title are left with no role. When a JD in their own department
// comes close, the people above them know what they do: they pick one of that department's JDs, or send them to HR.
// When no JD in their department comes close, HR picks (they are not listed here).
// Rules, so nothing is lost and HR keeps the last word:
//  - only people below them in the reporting line (auth: u.team)
//  - only a person with no JD, or whose JD a manager picked (not HR) and who has no figures or evidence on it in an open month
//  - HR changing the role (People page) clears the "picked by" mark, so a manager can no longer change it
//  - every pick is in the activity log
const { db } = require('./db');
const now = () => new Date().toISOString();

// open months: figures or evidence entered for the person on their current role there means the pick can't be undone here
const hasWork = (empId, roleId) => !!roleId && !!db.prepare(`SELECT 1 FROM results x JOIN measures m ON m.id = x.measure_id JOIN kpis k ON k.id = m.kpi_id
    JOIN periods p ON p.id = x.period_id WHERE p.closed = 0 AND x.employee_id = ? AND k.role_id = ? LIMIT 1`).get(empId, roleId)
  || !!db.prepare('SELECT 1 FROM evidence v JOIN periods p ON p.id = v.period_id WHERE p.closed = 0 AND v.employee_id = ? AND v.role_id = ? LIMIT 1').get(empId, roleId);

// "unsure": no JD, and a JD in their OWN department shares a real word with their job title ("Installation & Support
// Technician" ~ "Support Field Technician", "NOC Assistant" ~ "NOC Engineer"). Words that say nothing about the work
// (technician, engineer, manager, assistant…) and the department's own name don't count. Anyone else — no JD in their
// department comes close — is for HR: they are not listed here.
const GENERIC = new Set(['and', 'the', 'of', 'for', 'in', 'to', 'technician', 'tech', 'engineer', 'manager', 'assistant', 'officer', 'executive', 'representative', 'rep',
  'lead', 'leader', 'team', 'senior', 'junior', 'head', 'intern', 'staff', 'coordinator', 'specialist', 'analyst', 'agent', 'sfkl', 'jd', 'wh', 'v1', 'v2']);
const words = s => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/&/g, ' ').split(/[^a-z0-9]+/).filter(w => w.length > 1);
function closeJds(designation, deptName, roles) {
  const skip = new Set([...GENERIC, ...words(deptName)]), mine = new Set(words(designation).filter(w => !skip.has(w)));
  if (!mine.size) return [];
  return roles.map(r => ({ r, n: words(r.name).filter(w => mine.has(w)).length })).filter(x => x.n).sort((a, b) => b.n - a.n).map(x => x.r);
}
// every JD HR uploaded (a role with a file), by department key
function jdsByDept() {
  const { deptKey } = require('./issues'), by = new Map();
  for (const r of db.prepare(`SELECT r.id, r.name, d.name AS dept, (SELECT COUNT(*) FROM kpis k WHERE k.role_id = r.id AND k.active = 1) AS kpis
    FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 AND r.file IS NOT NULL AND r.file NOT LIKE 'manual:%' ORDER BY r.name`).all()) {
    const k = deptKey(r.dept); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return by;
}

function list(u) {
  const ids = u.team || [];
  if (!ids.length) return { people: [], toHr: 0 };
  const { deptKey, deptMatcher } = require('./issues'), sys = deptMatcher(), jds = jdsByDept();
  const rows = db.prepare(`SELECT e.id, e.name, e.staff_no, e.designation, e.department, e.role_id, e.role_picked_by, e.role_picked_at, e.jd_to_hr, e.jd_to_hr_why,
      r.name AS role, b.name AS boss
    FROM employees e LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN employees b ON b.id = e.reports_to
    WHERE e.active = 1 AND e.id IN (SELECT value FROM json_each(?)) AND (e.role_id IS NULL OR e.role_picked_by IS NOT NULL)
    ORDER BY e.department, e.designation, e.name`).all(JSON.stringify(ids));
  const people = []; let toHr = 0;
  for (const e of rows) {
    const dept = e.department ? sys(e.department) : null, own = dept ? jds.get(deptKey(dept)) || [] : [];
    const close = closeJds(e.designation, dept, own);
    // no JD in their department comes close: HR's (unless a manager already picked one for them)
    if (!close.length && !e.role_id) { toHr++; continue; }
    people.push({ id: e.id, name: e.name, staff_no: e.staff_no, designation: e.designation, department: e.department, dept, boss: e.boss,
      roleId: e.role_id, role: e.role, pickedBy: e.role_picked_by, pickedAt: e.role_picked_at, sentToHr: e.jd_to_hr, sentWhy: e.jd_to_hr_why,
      locked: !!e.role_id && hasWork(e.id, e.role_id), close: close.map(r => r.id), jds: own.map(r => ({ id: r.id, name: r.name, kpis: r.kpis })) });
  }
  return { people, toHr };
}
// how many people in their team are waiting for them to pick a JD (Follow up)
const waiting = u => list(u).people.filter(p => !p.roleId && !p.sentToHr).length;

// roleId: a JD of their department; null or 'nofit' = none fits; 'notmine' = not in my department — both go to HR
function pick(u, empId, roleId) {
  const why = roleId === 'notmine' ? 'notmine' : !roleId || roleId === 'nofit' ? 'nofit' : null; if (why) roleId = null;
  empId = +empId;
  if (!(u.team || []).includes(empId)) throw Object.assign(new Error('You can only pick the JD for people in your team.'), { status: 403 });
  const e = db.prepare('SELECT id, name, role_id, role_picked_by FROM employees WHERE id = ? AND active = 1').get(empId);
  if (!e) throw Object.assign(new Error('Person not found.'), { status: 404 });
  if (e.role_id && !e.role_picked_by) throw Object.assign(new Error(`HR has set ${e.name}'s JD. Ask HR to change it.`), { status: 409 });
  if (e.role_id && hasWork(e.id, e.role_id)) throw Object.assign(new Error(`${e.name} already has figures or evidence on this JD this month, so it can't be changed here. Ask HR.`), { status: 409 });
  // only a JD of the person's own department; none fits → it goes back to HR
  const p = list(u).people.find(x => x.id === e.id);
  if (!p) throw Object.assign(new Error(`No JD in ${e.name}'s department comes close to their job title, so HR picks their JD.`), { status: 409 });
  const r = roleId ? db.prepare(`SELECT r.id, r.name, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?`).get(+roleId) : null;
  if (roleId && (!r || !p.jds.some(j => j.id === r.id))) throw Object.assign(new Error(`Pick one of the JDs of ${e.name}'s department (${p.dept}). If none fits, send them to HR.`), { status: 400 });
  const by = u.person ? u.person.name : u.name;
  if (r) db.prepare('UPDATE employees SET role_id = ?, role_picked_by = ?, role_picked_at = ?, jd_to_hr = NULL, jd_to_hr_why = NULL, old_role_id = NULL, old_role_name = NULL, old_role_dept = NULL WHERE id = ?').run(r.id, by, now(), e.id);
  else db.prepare('UPDATE employees SET role_id = NULL, role_picked_by = NULL, role_picked_at = NULL, jd_to_hr = ?, jd_to_hr_why = ? WHERE id = ?').run(`${by}, ${now().slice(0, 10)}`, why, e.id);
  require('./auth').log(u, r ? 'Picked the JD for a person in their team' : why === 'notmine' ? 'Not in my department: sent the person to HR' : 'No JD fits: sent the person to HR', r ? `${e.name} → ${r.name} (${r.dept})` : e.name);
  return { ok: true };
}

module.exports = { list, pick, hasWork, waiting, closeJds };
