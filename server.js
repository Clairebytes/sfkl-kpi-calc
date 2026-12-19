// SFKL KPI Weights & Calculation: checks that each JD's KPI weights add up to 100% and suggests how to calculate each KPI.
// Runs on this laptop at http://localhost:3090 (start.bat). Data: data/kpi-calc.db
const fs = require('fs');
const path = require('path');
const express = require('express');
const ExcelJS = require('exceljs');
const { db, getSetting, setSetting, FILE } = require('./lib/db');
const { scan, resuggest, addSuggestions, useJdFormula } = require('./lib/sync');
const { checkAll } = require('./lib/check');
const { scoreRule } = require('./lib/suggest');
const { buildWorkbook } = require('./lib/export');
const { SOURCES, importTickets, importXlsx, CSV_COLUMNS } = require('./lib/helpdesk');
const month = require('./lib/month');
const reports = require('./lib/reports');
const cards = require('./lib/cards');
const cycle = require('./lib/cycle');
const review = require('./lib/review');
const sources = require('./lib/sources');
const figures = require('./lib/figures');
const admin = require('./lib/admin');
const people = require('./lib/people');
const auth = require('./lib/auth');
const evidence = require('./lib/evidence');
const targets = require('./lib/targets');
const srcdocs = require('./lib/srcdocs');
const ownForms = require('./lib/own');
const revisions = require('./lib/revisions');

// On this laptop: http://localhost:3090, JDs in Documents\NEW JDS. Online (cPanel "Setup Node.js App"), the host gives the
// port in PORT and the JDs live in data/jds next to the database (or wherever JD_FOLDER says).
const PORT = process.env.PORT || 3090;
const DEFAULT_FOLDER = process.env.JD_FOLDER || (process.platform === 'win32' ? path.join(require('os').homedir(), 'Documents', 'NEW JDS') : path.join(__dirname, 'data', 'jds'));
// a database brought from another computer still points at that computer's folder: use this one's instead
if (!getSetting('folder') || !fs.existsSync(getSetting('folder'))) { fs.mkdirSync(DEFAULT_FOLDER, { recursive: true }); setSetting('folder', DEFAULT_FOLDER); }

const app = express();
app.set('trust proxy', 'loopback'); // when it runs behind the web server online, it sees the real https address
app.disable('x-powered-by');
app.use((req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin'); next(); });
app.use(express.json({ limit: '5mb' })); // a staff list of a few thousand people comes back as JSON to be saved
// no-cache: browsers check for a newer page / script each time, so changes show without a hard refresh
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));
// short links for the manager view: /manager and /manager/<Department> open the page at #manager…
app.get(/^\/manager(\/.*)?$/, (req, res) => res.redirect('/#' + req.path.slice(1)));
// errors we raise ourselves are already plain words; anything from the database is logged here and replaced with a plain message
const plain = e => /central directory|zip file|end of data|corrupt|unexpected end/i.test(e.message) ? (console.error(e), 'That file could not be read. Check it is an Excel (.xlsx) or CSV file that opens normally, then upload it again.')
  : /SQLITE|constraint|no such|syntax error|database/i.test(e.message) ? (console.error(e), 'That could not be saved — nothing was changed. Try again, or tell the system administrator.') : e.message;
const wrap = fn => (req, res) => { try { fn(req, res); } catch (e) { res.status(400).json({ error: plain(e) }); } };

// ---------- signing in: everything else under /api needs a signed-in user, and is checked against the rules in lib/auth.js ----------
// A department name can hold a "/" (IT / Engineering). Online, the host's web server answers 404 to any address with an
// encoded slash (%2F) in its path, before the app sees it. So the pages send a department name as ?dept=, and it is put back
// into the path here, before the access checks and the routes below (which read it from the path as before).
app.use('/api', (req, res, next) => {
  const d = req.query.dept, m = typeof d === 'string' && d && req.path.match(/^\/(manager|dept|dept\/counts)$/);
  if (m) req.url = m[1] === 'dept/counts' ? `/dept/${encodeURIComponent(d)}/counts` : `/${m[1]}/${encodeURIComponent(d)}`;
  next();
});
app.use('/api', auth.sameOrigin, auth.attach);
app.get('/api/auth/me', (req, res) => req.user ? res.json({ user: req.user, cap: require('./lib/scoring').cap() }) : res.status(401).json({ signedOut: true, setup: auth.noUsers(), codes: auth.staffCodes(), firstOpen: auth.firstOpenOn() }));
// a password, then (when email is set up) a code emailed to them; or, for staff, only a code to their work email
const wrapAsync = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: plain(e) }); } };
app.post('/api/auth/login', wrapAsync(async (req, res) => res.json(await auth.login(req, res))));
app.post('/api/auth/code', wrap((req, res) => res.json(auth.requestCode(req))));
app.post('/api/auth/code/check', wrap((req, res) => res.json({ user: auth.checkCode(req, res) })));
app.post('/api/auth/code/again', wrapAsync(async (req, res) => res.json(await auth.resendCode(req))));
app.post('/api/auth/setup', wrap((req, res) => res.json({ user: auth.setup(req, res) })));
app.post('/api/auth/logout', wrap((req, res) => { auth.logout(req, res); res.json({ ok: true }); }));
app.post('/api/auth/password', wrap((req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.', signedOut: true });
  res.json({ user: auth.changePassword(req) });
}));
app.post('/api/auth/preview', wrap((req, res) => res.json({ user: auth.startPreview(req) })));
app.delete('/api/auth/preview', wrap((req, res) => res.json({ user: auth.stopPreview(req) })));
// ---------- "own figures" forms: a private link HR gives one person for one month — no sign-in (lib/own.js) ----------
// The page itself, then its few API calls. The long random part of the address is the only key, so it is never cached.
app.get(/^\/own\/[A-Za-z0-9_-]{20,}$/, (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.sendFile(path.join(__dirname, 'public', 'own.html')); });
// the form opens only for the person, signed in with their own account (lib/own.js linkOf): req.user goes with every call
const ownSend = fn => (req, res) => { res.setHeader('Cache-Control', 'no-store'); try { res.json(fn(req) || { ok: true }); } catch (e) { res.status(e.status || 400).json({ error: plain(e), signIn: e.signIn, other: e.other, jd: e.jd }); } };
app.get('/api/own/:token', ownSend(req => ownForms.form(req.params.token, req.user)));
app.put('/api/own/:token/figures', ownSend(req => ownForms.saveFigures(req.params.token, req.body || {}, req.user)));
app.post('/api/own/:token/evidence', express.raw({ type: '*/*', limit: `${evidence.MAX_MB + 1}mb` }), ownSend(req => ownForms.addFile(req.params.token, req.query, req.body, req.user, req.get('x-evidence-desc'))));
app.delete('/api/own/:token/evidence/:id', ownSend(req => { ownForms.removeFile(req.params.token, req.params.id, req.user); }));
app.get('/api/own/:token/evidence/:id/file', (req, res) => {
  try {
    const f = ownForms.fileOf(req.params.token, req.params.id, req.user);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\w .()-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(f.path);
  } catch (e) { res.status(404).send(plain(e)); }
});
// the person picks the document their KPI's target comes from (uploaded once by HR / managers); the system checks it
app.put('/api/own/:token/source', ownSend(req => ownForms.pickSource(req.params.token, req.body || {}, req.user)));
app.put('/api/own/:token/wording',ownSend(req => ownForms.editWording(req.params.token, req.body || {}, req.user)));
app.use('/api', auth.guard);
// HR: the form links (People → Own figures forms), what a form holds, and KPI suggestions dealt with (Follow up)
app.get('/api/own-links', wrap((req, res) => res.json(ownForms.list())));
app.post('/api/own-links', wrap((req, res) => res.json(ownForms.make(req.body.employee, req.body.period, req.user.name))));
app.delete('/api/own-links/:id', wrap((req, res) => res.json(ownForms.stop(+req.params.id, req.user.name))));
app.get('/api/own-links/:id', wrap((req, res) => res.json(ownForms.answers(+req.params.id))));
app.put('/api/own-suggestions/:id/done', wrap((req, res) => res.json(ownForms.suggestionDone(+req.params.id, req.user.name))));
// a department manager sees only their own department(s)
const ownDepts = (req, list, deptOf) => auth.sees(req.user) ? list : list.filter(x => req.user.depts.includes(deptOf(x)));

// user accounts (administrator only): add, change, turn access off or on, reset a forgotten password; and the activity log
app.get('/api/users', wrap((req, res) => res.json(auth.listUsers())));
app.post('/api/users', wrap((req, res) => res.json(auth.saveUser(req.user, req.body))));
app.put('/api/users/:id', wrap((req, res) => res.json(auth.saveUser(req.user, req.body, +req.params.id))));
app.delete('/api/users/:id', wrap((req, res) => res.json(auth.deleteUser(req.user, +req.params.id))));
app.post('/api/users/:id/reset', wrap((req, res) => res.json(auth.resetPassword(req.user, +req.params.id))));
// accounts for everyone on the staff list without one; the answer is the sign-in list (the only place the temporary passwords ever appear)
app.post('/api/users/staff-accounts', async (req, res) => {
  try {
    const { made, clash } = auth.staffAccounts(req.user, true);
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Sign-in list');
    const site = `https://${req.get('host')}`;
    ws.addRow(['SFKL KPI System: sign-in list. CONFIDENTIAL: give each person only their own line, in person or by phone, never by email.']).font = { bold: true, color: { argb: 'FF993021' } };
    ws.addRow([`How to sign in: go to ${site}, type your SFKL no. as the username and the temporary password below. You then choose your own password (at least 8 characters). The temporary password works only until then.`]);
    ws.addRow([`Made ${new Date().toLocaleString('en-GB', { timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'short' })} by ${req.user.name}. Delete this file once everyone has signed in.`]).font = { italic: true, color: { argb: 'FF786B5E' } };
    ws.addRow([]);
    const head = ws.addRow(['SFKL no.', 'Name', 'Department', 'Account', 'Username', 'Temporary password']);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell(c => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF96450D' } }; });
    for (const p of made) ws.addRow([p.staff_no, p.name, p.department || '', p.role === 'manager' ? `Manager (${p.direct} ${p.direct === 1 ? 'reports' : 'report'} to them)` : 'Employee', p.username, p.temp]);
    if (clash.length) { ws.addRow([]); ws.addRow([`Not made (the username is already used by another account; add them by hand on Users): ${clash.join(', ')}`]).font = { color: { argb: 'FF993021' } }; }
    ws.columns = [{ width: 12 }, { width: 32 }, { width: 18 }, { width: 28 }, { width: 14 }, { width: 22 }];
    ws.getColumn(6).font = { name: 'Consolas', size: 12 };
    ws.views = [{ state: 'frozen', ySplit: 5 }];
    res.setHeader('X-Created', String(made.length));
    await sendXlsx(res, wb, `SFKL KPI sign-in list ${new Date().toISOString().slice(0, 10)}.xlsx`);
  } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.get('/api/activity', wrap((req, res) => res.json(auth.activity(req.realUser || req.user))));
app.put('/api/settings/first-login', wrap((req, res) => res.json(auth.setFirstOpen(req.body || {}))));
app.put('/api/settings/email-notify', wrap((req, res) => { setSetting('email_notify', req.body.on ? '1' : '0'); res.json({ notify: !!req.body.on }); }));
app.put('/api/settings/email-signin', wrap((req, res) => res.json(auth.setStaffCodes(!!req.body.on))));

// ---------- KPI revisions: monthly setup, approvals (Process Owner → HOD → Auditor → CEO), the approved copy to IT (lib/revisions.js) ----------
app.get('/api/revisions', wrap((req, res) => res.json(revisions.list(req.user))));
app.get('/api/revisions/setup', wrap((req, res) => res.json(revisions.setup())));
app.put('/api/revisions/setup', wrap((req, res) => res.json(revisions.saveSettings(req.body || {}))));
app.put('/api/revisions/owner', wrap((req, res) => res.json(revisions.setOwner(req.body.dept, req.body.user))));
app.post('/api/revisions', wrap((req, res) => res.json(revisions.request(req.user, req.body || {}))));
app.post('/api/revisions/:id/file', express.raw({ type: '*/*', limit: '20mb' }), (req, res) => {
  try { res.json(revisions.upload(req.user, +req.params.id, String(req.query.name || ''), req.body)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.post('/api/revisions/:id/submit', wrap((req, res) => res.json(revisions.submit(req.user, +req.params.id, Array.isArray(req.body.skip) ? req.body.skip : []))));
app.post('/api/revisions/:id/approve', wrap((req, res) => res.json(revisions.decide(req.user, +req.params.id, true, req.body.note))));
app.post('/api/revisions/:id/return', wrap((req, res) => res.json(revisions.decide(req.user, +req.params.id, false, req.body.note))));
app.post('/api/revisions/:id/it', wrap((req, res) => res.json(revisions.toIt(req.user, +req.params.id, req.body.how))));
app.post('/api/revisions/:id/withdraw', wrap((req, res) => res.json(revisions.withdraw(req.user, +req.params.id))));
// putting the approved JD in: exactly the approved file replaces the role's JD, then the JDs are read again
app.post('/api/revisions/:id/apply', wrap((req, res) => {
  const { r, buffer } = revisions.readyToApply(+req.params.id);
  const out = admin.replaceJd(r.role_id, r.file_name, buffer, true);
  const scanned = rescan(); if (!scanned.error) scanned.linked = people.linkNoRole();
  res.json({ ...revisions.applied(req.user, r.id), put: out, scan: scanned });
}));
app.get('/api/revisions/:id/jd', (req, res) => {
  try { if (!revisions.mayOpen(req.user, +req.params.id)) return res.status(403).send('You don\'t have access to this.');
    const r = revisions.get(+req.params.id), p = revisions.fullPath(r);
    if (!p || !fs.existsSync(p)) return res.status(404).send('No revised JD has been uploaded for this request.');
    res.download(p, r.file_name); } catch (e) { res.status(404).send(plain(e)); }
});
app.get('/api/revisions/:id/record', (req, res) => {
  try { if (!revisions.mayOpen(req.user, +req.params.id)) return res.status(403).send('You don\'t have access to this.');
    const r = revisions.get(+req.params.id);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${revisions.recordName(r).replace(/[^\w .()-]/g, '')}"`);
    res.send(revisions.recordText(r)); } catch (e) { res.status(404).send(plain(e)); }
});

let lastScan = null;
function rescan() { try { lastScan = { ...scan(), at: new Date().toISOString() }; } catch (e) { lastScan = { error: e.message, at: new Date().toISOString() }; } return lastScan; }

app.get('/api/summary', wrap((req, res) => {
  const roles = checkAll();
  const src = db.prepare('SELECT COUNT(*) AS kpis, COALESCE(SUM(k.data_from IS NOT NULL), 0) AS sourced FROM kpis k JOIN roles r ON r.id = k.role_id WHERE k.active = 1 AND r.active = 1').get();
  const sourcedBy = new Map(db.prepare('SELECT role_id, SUM(data_from IS NOT NULL) AS n FROM kpis WHERE active = 1 GROUP BY role_id').all().map(x => [x.role_id, x.n]));
  for (const r of roles) r.sourced = sourcedBy.get(r.id) || 0;
  const depts = [];
  for (const r of roles) { let d = depts.find(x => x.name === r.dept); if (!d) depts.push(d = { name: r.dept, roles: [] }); d.roles.push(r); }
  // departments with no JD yet (e.g. added from HR's staff list): listed too, so HR can upload their JDs
  for (const d of db.prepare('SELECT name FROM departments ORDER BY name').all()) if (!depts.some(x => x.name === d.name)) depts.push({ name: d.name, roles: [], noJds: true });
  // the latest month, for every role that has people: figures in vs expected, and scorecards final vs not final (read only)
  const latest = db.prepare('SELECT * FROM periods ORDER BY start_date DESC LIMIT 1').get();
  const monthNow = latest ? { id: latest.id, label: latest.label, closed: latest.closed, ...month.progress(latest.id) } : null;
  res.json({
    folder: getSetting('folder'), scan: lastScan, depts, month: monthNow, removed: admin.removedList(), suggestions: ownForms.openSuggestions(),
    counts: { roles: roles.length, ok: roles.filter(r => r.ok).length, errors: roles.filter(r => !r.ok).length, warns: roles.filter(r => r.issues.some(i => i.level === 'warn')).length,
      measures: roles.reduce((a, r) => a + r.measures, 0), agreed: roles.reduce((a, r) => a + r.agreed, 0), unclear: roles.reduce((a, r) => a + r.unclear, 0),
      kpis: src.kpis, sourced: src.sourced }
  });
}));

// HR reads the JDs again (also straight after importing or replacing JDs): then anyone with no KPI role is linked where it is clear
app.post('/api/scan', wrap((req, res) => { const out = rescan(); if (!out.error) out.linked = people.linkNoRole(); res.json(out); }));
// new JDs for every role: take the old roles off (all, or one department's), keeping everyone on the staff list (lib/admin.js)
app.get('/api/roles/off', wrap((req, res) => res.json(admin.offRolesPreview(req.query.dept ? String(req.query.dept) : null))));
app.post('/api/roles/off', wrap((req, res) => res.json(admin.offRoles(req.body.dept ? String(req.body.dept) : null))));

app.post('/api/folder', wrap((req, res) => {
  const f = String(req.body.folder || '').trim();
  if (!f || !fs.existsSync(f) || !fs.statSync(f).isDirectory()) throw new Error('That folder does not exist.');
  setSetting('folder', f);
  const out = rescan(); if (!out.error) out.linked = people.linkNoRole();
  res.json(out);
}));

app.get('/api/role/:id', wrap((req, res) => {
  const role = checkAll().find(r => r.id === +req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  const kpis = db.prepare('SELECT * FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(role.id);
  const ms = db.prepare('SELECT * FROM measures WHERE kpi_id = ? ORDER BY no');
  for (const k of kpis) {
    k.measures = ms.all(k.id).map(m => ({ ...m, rule: scoreRule(m), changed: m.status !== 'Suggested' && m.suggested_for !== k.target }));
    k.status = sources.status(k, k.measures, k.source_id ? sources.byId(k.source_id) : null);
    // the formula(s) in the JD's Measurement column, and whether the calculation follows them (lib/formula.js)
    const fm = require('./lib/formula'), jd = fm.measuresFrom(k);
    // open: figures entered in a month still open (switching means entering them again); closed months keep their saved scorecards
    k.jdFormula = jd.length ? { formulas: jd.map(f => ({ name: f.name, formula: f.formula, direction: f.direction, target: f.target, unit: f.unit })), follows: fm.follows(k, k.measures, jd),
      open: db.prepare('SELECT COUNT(*) n FROM results r JOIN measures m ON m.id = r.measure_id JOIN periods p ON p.id = r.period_id WHERE m.kpi_id = ? AND p.closed = 0').get(k.id).n } : null;
  }
  const jc = db.prepare('SELECT jd_check FROM roles WHERE id = ?').get(role.id).jd_check; // the JD against HR's template (lib/jdcheck.js)
  for (const k of kpis) k.src = srcdocs.checkKpi(k); // its "Source of target" checked against the source documents
  res.json({ ...role, manual: role.file.startsWith('manual:'), jdCheck: jc ? JSON.parse(jc) : null, kpiList: kpis, sources: Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, v.label])),
    dataSources: sources.list(), how: sources.HOW,
    people: db.prepare('SELECT id, name, staff_no, email FROM employees WHERE role_id = ? AND active = 1 ORDER BY name').all(role.id) });
}));

// where a KPI's figures come from (any role — this is not in the JD, so a re-scan keeps it)
app.put('/api/kpi/:id/source', wrap((req, res) => { sources.choose(+req.params.id, req.body); res.json({ ok: true }); }));
// the KPI register's own details: baseline, owner, and for a KPI not filled by a system, the month it will be (lib/sources.js)
app.put('/api/kpi/:id/register', wrap((req, res) => res.json(sources.register(+req.params.id, req.body || {}))));

// ---------- roles and KPIs typed into the app (for departments with no JD file yet) ----------
const manualRole = id => {
  const r = db.prepare('SELECT * FROM roles WHERE id = ?').get(id);
  if (!r) throw new Error('Role not found');
  if (!r.file.startsWith('manual:')) throw new Error('This role comes from a JD file — change its KPIs in the JD, then re-scan.');
  return r;
};
const kpiBody = b => {
  const k = { name: String(b.name || '').trim(), target: String(b.target || '').trim(), measurement: String(b.measurement || '').trim(),
    evidence: String(b.evidence || '').trim(), frequency: String(b.frequency || '').trim(), weight: Number(String(b.weight ?? '').replace('%', '')) };
  if (!k.name) throw new Error('Give the KPI a name.');
  if (!Number.isFinite(k.weight) || k.weight < 0 || k.weight > 100) throw new Error('Weight must be a number from 0 to 100.');
  return { ...k, weight_text: `${k.weight}%` };
};

app.post('/api/roles', wrap((req, res) => {
  const dept = String(req.body.dept || '').trim(), name = String(req.body.name || '').trim();
  if (!dept || !name) throw new Error('Give both the department and the role name.');
  db.prepare('INSERT OR IGNORE INTO departments (name) VALUES (?)').run(dept);
  const deptId = db.prepare('SELECT id FROM departments WHERE name = ?').get(dept).id;
  const file = `manual:${dept}/${name}`;
  db.prepare(`INSERT INTO roles (dept_id, name, job_title, file, active, scanned_at) VALUES (?, ?, ?, ?, 1, ?)
    ON CONFLICT(file) DO UPDATE SET active = 1`).run(deptId, name, name, file, new Date().toISOString());
  res.json({ id: db.prepare('SELECT id FROM roles WHERE file = ?').get(file).id });
}));

app.post('/api/role/:id/kpi', wrap((req, res) => {
  const r = manualRole(+req.params.id), k = kpiBody(req.body);
  revisions.guard(r.id); // a role already with KPIs: a KPI revision (approval rule)
  if (db.prepare('SELECT 1 FROM kpis WHERE role_id = ? AND name = ? AND active = 1').get(r.id, k.name)) throw new Error('This role already has a KPI with that name.');
  db.prepare('DELETE FROM kpis WHERE role_id = ? AND name = ? AND active = 0').run(r.id, k.name);
  const no = (db.prepare('SELECT MAX(no) AS n FROM kpis WHERE role_id = ? AND active = 1').get(r.id).n || 0) + 1;
  const id = Number(db.prepare('INSERT INTO kpis (role_id, no, name, target, measurement, evidence, frequency, weight_text, weight) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.id, no, k.name, k.target, k.measurement, k.evidence, k.frequency, k.weight_text, k.weight).lastInsertRowid);
  addSuggestions(id, k);
  res.json({ id });
}));

app.put('/api/kpi/:id', wrap((req, res) => {
  const old = db.prepare('SELECT * FROM kpis WHERE id = ?').get(+req.params.id);
  if (!old) throw new Error('KPI not found');
  manualRole(old.role_id);
  revisions.guard(old.role_id);
  const k = kpiBody(req.body);
  db.prepare('UPDATE kpis SET name = ?, target = ?, measurement = ?, evidence = ?, frequency = ?, weight_text = ?, weight = ? WHERE id = ?')
    .run(k.name, k.target, k.measurement, k.evidence, k.frequency, k.weight_text, k.weight, old.id);
  // untouched suggestions follow a changed target
  const ms = db.prepare('SELECT status FROM measures WHERE kpi_id = ?').all(old.id);
  if (k.target !== old.target && ms.every(m => m.status === 'Suggested') && !db.prepare('SELECT 1 FROM results r JOIN measures m ON m.id = r.measure_id WHERE m.kpi_id = ?').get(old.id)) resuggest(old.id);
  res.json({ ok: true });
}));

app.delete('/api/kpi/:id', wrap((req, res) => {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(+req.params.id);
  if (!k) throw new Error('KPI not found');
  manualRole(k.role_id);
  revisions.guard(k.role_id);
  if (db.prepare('SELECT 1 FROM results r JOIN measures m ON m.id = r.measure_id WHERE m.kpi_id = ?').get(k.id)) throw new Error('Results exist for this KPI, so it cannot be deleted.');
  db.prepare('DELETE FROM kpis WHERE id = ?').run(k.id);
  db.prepare('UPDATE kpis SET no = no - 1 WHERE role_id = ? AND no > ? AND active = 1').run(k.role_id, k.no);
  res.json({ ok: true });
}));

const FIELDS = ['name', 'kind', 'numerator', 'denominator', 'formula', 'direction', 'target', 'unit', 'scoring', 'source', 'evidence', 'frequency', 'note', 'source_key'];
const KINDS = ['percent', 'time', 'count', 'average', 'availability', 'check', 'trend'];
function cleanMeasure(b) {
  const m = {};
  for (const f of FIELDS) if (b[f] !== undefined) m[f] = f === 'target' ? (b[f] === '' || b[f] == null ? null : Number(b[f])) : String(b[f]).trim();
  if (m.kind && !KINDS.includes(m.kind)) throw new Error('Unknown measure type');
  if (m.direction && !['>=', '<='].includes(m.direction)) throw new Error('Direction must be >= or <=');
  if (m.scoring && !['linear', 'met'].includes(m.scoring)) throw new Error('Scoring must be linear or met');
  if (m.target !== undefined && m.target !== null && !Number.isFinite(m.target)) throw new Error('Target must be a number');
  if (m.source_key !== undefined) { if (!m.source_key) m.source_key = null; else if (!SOURCES[m.source_key]) throw new Error('Unknown data source'); }
  return m;
}

app.put('/api/measure/:id', wrap((req, res) => {
  const old = db.prepare('SELECT m.*, k.target AS kpi_target FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE m.id = ?').get(+req.params.id);
  if (!old) return res.status(404).json({ error: 'Measure not found' });
  // HR does not agree: their reason goes to the department manager, who changes the calculation and sends it back.
  // A change keeps the reason (so HR sees what was asked); agreeing clears it.
  if (req.body.status === 'Not agreed') {
    const why = String(req.body.hr_comment || '').trim();
    if (!why) throw new Error('Say what should change, so the manager knows what to fix.');
    db.prepare("UPDATE measures SET status = 'Not agreed', hr_comment = ?, updated_at = ? WHERE id = ?").run(why, new Date().toISOString(), old.id);
    return res.json({ ok: true });
  }
  const m = cleanMeasure(req.body);
  const status = req.body.status === 'Agreed' ? 'Agreed' : req.body.status === 'Edited' || Object.keys(m).length ? 'Edited' : old.status;
  if (status === 'Agreed') m.hr_comment = null;
  const sets = Object.keys(m).map(f => `${f} = ?`);
  db.prepare(`UPDATE measures SET ${[...sets, 'status = ?', 'suggested_for = ?', 'updated_at = ?'].join(', ')} WHERE id = ?`)
    .run(...Object.values(m), status, old.kpi_target, new Date().toISOString(), old.id);
  if (m.source_key) sources.followRule(old.kpi_id, m.source_key);
  res.json({ ok: true });
}));

app.post('/api/kpi/:id/measure', wrap((req, res) => {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(+req.params.id);
  if (!k) return res.status(404).json({ error: 'KPI not found' });
  const no = (db.prepare('SELECT MAX(no) AS n FROM measures WHERE kpi_id = ?').get(k.id).n || 0) + 1;
  db.prepare(`INSERT INTO measures (kpi_id, no, name, kind, direction, target, unit, scoring, source, evidence, frequency, status, suggested_for, updated_at)
    VALUES (?, ?, 'New measure', 'percent', '>=', 100, '%', 'linear', ?, ?, ?, 'Edited', ?, ?)`).run(k.id, no, k.measurement, k.evidence, k.frequency, k.target, new Date().toISOString());
  res.json({ ok: true });
}));

app.delete('/api/measure/:id', wrap((req, res) => {
  if (db.prepare('SELECT 1 FROM results WHERE measure_id = ?').get(+req.params.id)) throw new Error('Results exist for this measure, so it cannot be deleted.');
  db.prepare('DELETE FROM measures WHERE id = ?').run(+req.params.id);
  res.json({ ok: true });
}));

app.post('/api/kpi/:id/resuggest', wrap((req, res) => { resuggest(+req.params.id); res.json({ ok: true }); }));
// work the KPI out with its JD's formula from now on (old figures stay with the old calculation; lib/sync.js useJdFormula)
app.post('/api/kpi/:id/jdformula', wrap((req, res) => res.json({ ok: true, ...useJdFormula(+req.params.id) })));

app.post('/api/role/:id/agree', wrap((req, res) => {
  // calculations HR marked "Not agreed" stay with the manager until they are changed
  const r = db.prepare(`UPDATE measures SET status = 'Agreed', hr_comment = NULL, updated_at = ? WHERE status <> 'Not agreed' AND kpi_id IN (SELECT id FROM kpis WHERE role_id = ? AND active = 1)`).run(new Date().toISOString(), +req.params.id);
  const left = db.prepare(`SELECT COUNT(*) n FROM measures WHERE status = 'Not agreed' AND kpi_id IN (SELECT id FROM kpis WHERE role_id = ? AND active = 1)`).get(+req.params.id).n;
  res.json({ ok: true, agreed: r.changes, notAgreed: left });
}));

// a role's JD file, downloaded (works online as well as on this laptop)
app.get('/api/role/:id/jd', (req, res) => {
  const role = db.prepare('SELECT file FROM roles WHERE id = ?').get(+req.params.id);
  if (!role || role.file.startsWith('manual:')) return res.status(404).send('This role has no JD file.');
  const p = path.join(getSetting('folder'), role.file);
  if (!fs.existsSync(p)) return res.status(404).send('The JD file was not found in the JD folder. Read the JDs again (Refresh JDs).');
  res.download(p, path.basename(p));
});

// ---------- "I have read and understood my JD" (lib/jdack.js): asked at sign-in, and again whenever HR uploads a new or changed JD ----------
const jdack = require('./lib/jdack');
app.get('/api/myjd', wrap((req, res) => res.json(req.query.text ? jdack.content(req.user) : jdack.status(req.user))));
app.get('/api/myjd/file', (req, res) => { try { const p = jdack.fileOf(req.user); res.download(p, path.basename(p)); } catch (e) { res.status(404).send(plain(e)); } });
app.post('/api/myjd/agree', wrap((req, res) => res.json(jdack.agree(req.user, req.body.hash, req.body.answer, req.body.reason))));
// HR replies to someone who does not agree with their JD; they read the reply and the JD again at their next sign-in
app.post('/api/jdacks/:id/reply', wrap((req, res) => res.json(jdack.reply(req.user, +req.params.id, req.body.reply))));
// who has agreed: everyone in a role (HR, management; a line manager for a role their people are in — without the reasons), a manager's team, HR's to-do count
app.get('/api/role/:id/jdacks', wrap((req, res) => res.json(jdack.forRole(+req.params.id, auth.sees(req.user)))));
app.get('/api/team/jdacks', wrap((req, res) => res.json(jdack.forPeople(req.user.team))));
app.get('/api/jdacks/outstanding', wrap((req, res) => res.json(jdack.outstanding())));
// Disagreements overview: the JDs and ratings people did not agree with (Auditors, HR, administrator)
app.get('/api/disagreements', wrap((req, res) => res.json(jdack.disagreements())));

// what is wrong in each department, for HR to send to that department (lib/issues.js): the list, and an Excel file
// A line manager (HOD) sees and downloads their own departments' only (auth.deptScope), and the rows themselves on their Overview.
app.get('/api/issues', wrap((req, res) => res.json(require('./lib/issues').summary(auth.viewScope(req.user)))));
app.get('/api/issues/rows', wrap((req, res) => res.json(require('./lib/issues').build(auth.viewScope(req.user)))));
app.get('/api/issues/xlsx', async (req, res) => {
  try {
    const dept = req.query.dept ? String(req.query.dept) : '', inScope = auth.deptScope(req.user), scope = auth.viewScope(req.user);
    if (dept && inScope && !inScope(dept)) return res.status(403).send('That department is not one of yours.');
    const buf = await require('./lib/issues').workbook(dept, scope);
    const name = `${dept ? `${dept} - ` : inScope ? 'My departments - ' : 'All departments - '}KPI system errors ${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/[^\w .&()-]/g, '');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.end(Buffer.from(buf));
  } catch (e) { res.status(400).send(plain(e)); }
});

app.get('/api/export', async (req, res) => {
  try {
    const wb = await buildWorkbook(checkAll());
    const name = `SFKL KPI Weights and Calculations ${new Date().toISOString().slice(0, 10)}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (e) { res.status(500).send(plain(e)); }
});

// ---------- month-end: people, months, figures and scores ----------
app.get('/api/periods', wrap((req, res) => {
  const ps = db.prepare('SELECT p.*, (SELECT COUNT(*) FROM results r WHERE r.period_id = p.id) AS figures FROM periods p ORDER BY start_date DESC').all();
  // the role the signed-in person was scored in, for each closed month (they may have moved role since)
  const me = req.user.person && req.user.person.id;
  res.json(ps.map(p => ({ ...p, my_role: me && p.closed ? month.roleOf(p.id, me) : undefined })));
}));
// closing a month (HR) saves everyone's scorecards as they are; reopening it (administrator) throws the saved copy away
app.get('/api/periods/:id/progress', wrap((req, res) => res.json(month.progress(+req.params.id))));
app.get('/api/periods/:id/cards', wrap((req, res) => res.json(month.cards(+req.params.id))));
app.post('/api/periods/:id/close', wrap((req, res) => res.json(month.close(+req.params.id, req.user.name))));
// a closed month's JD for a role, as it was when the month was closed (lib/month.js keepJd)
app.get('/api/periods/:id/jd/:role', (req, res) => {
  const k = month.keptJd(+req.params.id, +req.params.role);
  if (!k) return res.status(404).send('No copy of this JD was kept with the month.');
  res.download(k.full, k.name);
});
app.post('/api/periods/:id/reopen', wrap((req, res) => res.json(month.reopen(+req.params.id))));
app.post('/api/periods', wrap((req, res) => {
  const m = String(req.body.month || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) throw new Error('Pick a month.');
  const last = new Date(+m[1], +m[2], 0).getDate();
  const label = new Date(+m[1], +m[2] - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
  // monthly setup (SFKL policy): continue the previous month's KPIs, or request a revision for some roles (lib/revisions.js)
  if (req.body.setup === 'revise' && !String(req.body.reason || '').trim()) throw new Error('Say why the KPIs need revising.');
  if (req.body.setup === 'revise' && !(Array.isArray(req.body.roles) && req.body.roles.length)) throw new Error('Pick the role(s) whose KPIs need revising.');
  if (db.prepare('SELECT 1 FROM periods WHERE label = ?').get(label)) throw new Error(`${label} has already been added.`);
  let p, setup;
  require('./lib/db').tx(() => {
    db.prepare('INSERT INTO periods (label, start_date, end_date) VALUES (?, ?, ?)').run(label, `${m[1]}-${m[2]}-01`, `${m[1]}-${m[2]}-${last}`);
    p = db.prepare('SELECT * FROM periods WHERE label = ?').get(label);
    setup = revisions.setupMonth(req.user, p, req.body);
  });
  res.json({ ...db.prepare('SELECT * FROM periods WHERE id = ?').get(p.id), requested: setup.requested });
}));
app.get('/api/roles', wrap((req, res) => {
  // ?period= a closed month: the roles and people as they were when it was closed
  const closed = req.query.period && db.prepare('SELECT 1 FROM periods WHERE id = ? AND closed = 1').get(+req.query.period);
  const all = closed
    ? db.prepare(`SELECT c.role_id AS id, json_extract(c.data, '$.role.name') AS name, json_extract(c.data, '$.role.dept') AS dept, json_array_length(c.data, '$.people') AS people
        FROM month_cards c WHERE c.period_id = ? ORDER BY dept, name`).all(+req.query.period)
    : db.prepare(`SELECT r.id, r.name, d.name AS dept, (SELECT COUNT(*) FROM employees e WHERE e.role_id = r.id AND e.active = 1) AS people
    FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 ORDER BY d.name, r.name`).all();
  if (auth.sees(req.user)) return res.json(all);
  // managers and employees: only the roles of the people they can see (themselves and everyone below them), counting only those people
  const per = ids => new Map((closed
    ? db.prepare(`SELECT c.role_id, COUNT(*) n FROM month_cards c, json_each(c.data, '$.people') j WHERE c.period_id = ? AND json_extract(j.value, '$.id') IN (SELECT value FROM json_each(?)) GROUP BY c.role_id`).all(+req.query.period, JSON.stringify(ids))
    : db.prepare('SELECT role_id, COUNT(*) n FROM employees WHERE active = 1 AND id IN (SELECT value FROM json_each(?)) GROUP BY role_id').all(JSON.stringify(ids))).map(x => [x.role_id, x.n]));
  const count = per(auth.visible(req.user)), direct = per(req.user.direct || []); // direct: how many report straight to them, per role
  // hod: people further down whose D this manager writes as HOD (17 Dec 2026: Timothy's direct view showed no D for Claire and
  // Lynnete — they sit under Naftaly) — so the "Reports to you directly" scores page lists them too
  const me = req.user.role === 'manager' && req.user.person ? req.user.person.id : null, dir = new Set(req.user.direct || []);
  const hodIds = me ? (req.user.team || []).filter(id => !dir.has(id) && review.hodOf(id) === me) : [];
  const hodRole = new Map(hodIds.length ? db.prepare('SELECT id, role_id FROM employees WHERE active = 1 AND id IN (SELECT value FROM json_each(?))').all(JSON.stringify(hodIds)).map(x => [x.id, x.role_id]) : []);
  res.json(all.filter(r => count.has(r.id)).map(r => ({ ...r, people: count.get(r.id), direct: direct.get(r.id) || 0, hod: hodIds.filter(id => hodRole.get(id) === r.id) })));
}));
app.post('/api/role/:id/employees', wrap((req, res) => {
  const name = String(req.body.name || '').trim(), staff = String(req.body.staff_no || '').trim() || null;
  if (!name) throw new Error('Give the person\'s name.');
  const same = staff && db.prepare('SELECT * FROM employees WHERE staff_no = ?').get(staff);
  if (same && same.active) throw new Error(`Staff no. ${staff} is already used by ${same.name}.`);
  // someone removed earlier, added again with the same staff no.: bring their record back in this role
  if (same) { db.prepare('UPDATE employees SET name = ?, role_id = ?, active = 1 WHERE id = ?').run(name, +req.params.id, same.id); return res.json({ ok: true }); }
  db.prepare('INSERT INTO employees (staff_no, name, role_id) VALUES (?, ?, ?)').run(staff, name, +req.params.id);
  res.json({ ok: true });
}));
app.put('/api/employee/:id', wrap((req, res) => { admin.editPerson(+req.params.id, req.body); res.json({ ok: true }); }));
app.post('/api/people/add', wrap((req, res) => res.json(admin.addPerson(req.body))));
app.delete('/api/periods/:id', wrap((req, res) => res.json(admin.removePeriod(+req.params.id))));

// ---------- renaming and removing departments and roles (JD ones are skipped on the next "Refresh JDs", not deleted from the folder) ----------
app.get('/api/dept/:name/counts', wrap((req, res) => res.json(admin.deptCounts(req.params.name))));
app.put('/api/dept/:name', wrap((req, res) => { admin.renameDept(req.params.name, req.body.name); res.json({ ok: true }); }));
app.delete('/api/dept/:name', wrap((req, res) => { admin.removeDept(req.params.name); res.json({ ok: true }); }));
app.get('/api/role/:id/counts', wrap((req, res) => res.json(admin.roleCounts([+req.params.id]))));
app.put('/api/role/:id', wrap((req, res) => { admin.renameRole(+req.params.id, req.body.name); res.json({ ok: true }); }));
app.get('/api/depts/names', wrap((req, res) => res.json(db.prepare('SELECT name FROM departments ORDER BY name').all().map(d => d.name))));
// move a JD to another department: same role, JD file moved to that department's folder, then the JDs are read again
app.post('/api/role/:id/move', wrap((req, res) => { const out = admin.moveRole(+req.params.id, req.body.dept); const scan = rescan(); if (!scan.error) people.linkNoRole(); res.json({ ...out, scan }); }));
app.delete('/api/role/:id', wrap((req, res) => res.json(admin.removeRole(+req.params.id))));
app.post('/api/removed/back', wrap((req, res) => { admin.bringBack(req.body); res.json(rescan()); }));
app.delete('/api/employee/:id', wrap((req, res) => res.json({ ok: true, ...admin.removePerson(+req.params.id) })));

app.get('/api/month', wrap((req, res) => {
  const s = { ...month.scores(+req.query.period, +req.query.role), evidence: evidence.list(+req.query.period, +req.query.role) }, u = req.user;
  if (!auth.sees(u)) {
    // the reporting line: a manager sees themselves and the people below them (only those below for entering figures: entry=1);
    // an employee sees only themselves. A file for the whole role is listed for managers only (it may hold colleagues' figures).
    const own = auth.visible(u), ids = req.query.entry === '1' ? u.team : own;
    s.people = s.people.filter(p => ids.includes(p.id));
    const teamHere = u.role === 'manager' && s.people.some(p => u.team.includes(p.id));
    s.evidence = u.role === 'employee'
      // an employee sees only WHETHER each KPI has evidence (theirs, or a document for the whole role): never the file or
      // its name, since one document often holds the whole team's figures
      ? s.evidence.filter(e => !e.employee_id || own.includes(e.employee_id)).map(e => ({ kpi_id: e.kpi_id, employee_id: e.employee_id, hidden: true }))
      // a manager gets the files of their team's roles; on their OWN role (no one from their team in it) a document for the
      // whole role still counts as their evidence, but like an employee they are only told it is there (it holds peers' figures)
      : s.evidence.flatMap(e => e.employee_id ? (own.includes(e.employee_id) ? [e] : [])
        : teamHere ? [e] : s.people.length ? [{ kpi_id: e.kpi_id, employee_id: null, hidden: true }] : []);
  }
  // what each person put on their own figures form, shown beside the boxes (never to employees)
  if (u.role !== 'employee') {
    const ids = s.people.map(p => p.id), o = ownForms.figuresFor(+req.query.period, ids), rv = ownForms.reviewsFor(+req.query.period, ids);
    for (const p of s.people) { p.own = o[p.id] || null; p.ownReview = rv[p.id] || null; }
  }
  res.json(s);
}));
// My figures & evidence: people fill in their own figures and attach evidence, any time while the month is open (lib/own.js);
// their line manager (or anyone above them, or HR) approves each KPI — as sent or changed — or sends it back to be corrected
app.get('/api/myfigures', wrap((req, res) => res.json(ownForms.selfList(req.user))));
app.post('/api/myfigures/open', wrap((req, res) => res.json(ownForms.selfOpen(req.user, req.body.period))));
app.post('/api/own-review', wrap((req, res) => res.json(ownForms.review(req.user, req.body || {}))));
// evidence: the document a KPI's figures were taken from, attached on the monthly figures page
app.post('/api/evidence', express.raw({ type: '*/*', limit: `${evidence.MAX_MB + 1}mb` }), (req, res) => {
  // any kind of file; a photo or screenshot comes with a description of what it shows (header X-Evidence-Desc, URL-encoded)
  try { res.json(evidence.add(req.query, req.body, req.user.name, req.get('x-evidence-desc'))); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.get('/api/evidence/:id/file', (req, res) => {
  try {
    const f = evidence.file(+req.params.id);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\w .()-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(f.path); // the type comes from the allowed list (never a web page), and nosniff stops the browser guessing
  } catch (e) { res.status(404).send(plain(e)); }
});
app.delete('/api/evidence/:id', wrap((req, res) => { evidence.remove(+req.params.id, req.user.name); res.json({ ok: true }); }));
// sources of target: the document a KPI's target comes from (an SLA, a policy, the target sheet), attached before its figures (lib/targets.js)
app.post('/api/targets', express.raw({ type: '*/*', limit: `${evidence.MAX_MB + 1}mb` }), async (req, res) => {
  try { res.json(await targets.add(req.query, req.body, req.user.name)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
// source documents: the SOPs, SLAs and policies the JDs name as a target's source — uploaded once, read, and each KPI's
// "Source of target" checked against them (lib/srcdocs.js)
app.get('/api/srcdocs', wrap((req, res) => {
  const out = srcdocs.list(), u = req.user, inScope = auth.deptScope(u);
  // Dec 2026: a line manager sees only their own departments' documents (and company-wide ones not named by another department's
  // JDs), their KPIs and roles — before this, one whose team had no JD yet was shown every department's
  if (inScope) {
    const all = db.prepare('SELECT name FROM departments ORDER BY name').all().map(d => d.name);
    out.depts = [...new Set([...(out.depts || []), ...all, ...out.docs.map(d => d.dept).filter(Boolean)])].filter(inScope).sort();
    // KPIs and roles: the whole department they head, elsewhere only their own people's roles (16 Dec 2026)
    const vs = auth.viewScope(u), kOk = k => inScope(k.dept) && (vs.dept(k.dept) || vs.role(k.role_id ?? k.roleId));
    out.kpis = out.kpis.filter(kOk);
    out.roles = (out.roles || []).filter(r => inScope(r.dept) && (vs.dept(r.dept) || vs.role(r.id)));
    out.missing = out.missing.map(m => ({ ...m, kpis: m.kpis.filter(kOk) })).filter(m => m.kpis.length);
    out.docs = out.docs.filter(d => d.dept ? inScope(d.dept) : !d.kpis.length || d.kpis.some(k => inScope(k.dept))).map(d => ({ ...d, kpis: d.kpis.filter(k => inScope(k.dept)) }));
  }
  // a line manager: the roles their own team is in are marked, so the page shows just those (department managers see the whole department)
  if (u.role === 'manager') {
    const inTeam = new Set(db.prepare('SELECT DISTINCT role_id FROM employees WHERE active = 1 AND id IN (SELECT value FROM json_each(?))').all(JSON.stringify(u.team || [])).map(r => r.role_id));
    for (const r of out.roles || []) r.team = inTeam.has(r.id);
  }
  res.json(out);
}));
// the uploaded documents to pick from, and a KPI's source of target picked from them with its section ("IT SOP v1.8, section 3.1")
app.get('/api/srcdocs/names', wrap((req, res) => { const inScope = auth.deptScope(req.user); res.json(srcdocs.names().filter(d => !inScope || !d.dept || inScope(d.dept))); }));
app.put('/api/srcdocs/pick', wrap((req, res) => res.json(srcdocs.pick(req.body, req.user.name))));
app.post('/api/srcdocs', express.raw({ type: '*/*', limit: `${evidence.MAX_MB + 1}mb` }), async (req, res) => {
  try {
    const inScope = auth.deptScope(req.user); // a line manager files a document only under one of their own departments
    if (inScope && req.query.dept && !inScope(String(req.query.dept))) throw new Error('Pick one of your own departments, or Company-wide.');
    res.json(await srcdocs.add(req.query, req.body, req.user.name));
  } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.put('/api/srcdocs/:id', wrap((req, res) => res.json(srcdocs.edit(+req.params.id, req.body))));
app.delete('/api/srcdocs/:id', wrap((req, res) => { srcdocs.remove(+req.params.id, req.user.name); res.json({ ok: true }); }));
app.get('/api/srcdocs/:id/file', (req, res) => {
  try {
    const f = srcdocs.file(+req.params.id);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\w .()-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(f.path);
  } catch (e) { res.status(404).send(plain(e)); }
});
app.post('/api/srcdocs/confirm', wrap((req, res) => res.json(srcdocs.confirm(req.body, req.user.name))));
app.delete('/api/srcdocs/link', wrap((req, res) => { srcdocs.unlink(+req.query.kpi, +req.query.doc); res.json({ ok: true }); }));
app.get('/api/kpi/:id/srccheck', wrap((req, res) => res.json(srcdocs.checkById(+req.params.id))));
app.get('/api/targets/:id/file', (req, res) => {
  try {
    const f = targets.file(+req.params.id);
    res.setHeader('Content-Type', f.type);
    res.setHeader('Content-Disposition', `${f.inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/[^\w .()-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.sendFile(f.path);
  } catch (e) { res.status(404).send(plain(e)); }
});
app.delete('/api/targets/:id', wrap((req, res) => { targets.remove(+req.params.id, req.user.name); res.json({ ok: true }); }));
// what each rating level means (the rating & reward matrix), for the hover text on every rating
app.get('/api/levels', (req, res) => res.json(month.levelsOut()));
// the five levels with their wording, and Not Rated (provisional); HR changes the wording on Scoring rules (lib/scoring.js)
app.get('/api/levels/all', (req, res) => res.json({ levels: month.levelsOut(), nr: month.notRated(), rules: require('./lib/scoring').RULES }));
app.get('/api/levels/info', (req, res) => res.json(require('./lib/scoring').getInfo()));
app.put('/api/levels/info', wrap((req, res) => res.json(require('./lib/scoring').saveInfo(req.body || {}))));
// scoring rules: the rating bands and the cap (lib/scoring.js) — they count for months still open
app.get('/api/scoring', (req, res) => res.json(require('./lib/scoring').get()));
app.put('/api/scoring', wrap((req, res) => res.json(require('./lib/scoring').save(req.body || {}))));
app.post('/api/month/calculate', wrap((req, res) => res.json(month.calculate(+req.body.period, +req.body.role))));
app.put('/api/month/result', wrap((req, res) => { month.enter(+req.body.period, +req.body.employee, +req.body.measure, req.body); res.json({ ok: true }); }));
app.post('/api/month/use-system', wrap((req, res) => res.json(month.useSystem(+req.body.period, +req.body.employee, +req.body.measure))));
app.get('/api/team/jdpick', wrap((req, res) => res.json(require('./lib/jdpick').list(req.user))));
app.post('/api/team/jdpick', wrap((req, res) => res.json(require('./lib/jdpick').pick(req.user, req.body.employee, req.body.role === 'notmine' || req.body.role === 'nofit' ? req.body.role : req.body.role ? +req.body.role : null))));
app.get('/api/team/approvals', wrap((req, res) => res.json(require('./lib/own').approvals(req.user, +req.query.period))));
app.get('/api/team/summary', wrap((req, res) => res.json(require('./lib/team').summary(req.user, req.query.period))));
app.get('/api/month/tickets', wrap((req, res) => res.json(month.ticketsBehind(+req.query.period, +req.query.employee, +req.query.measure))));

// IT Helpdesk ticket list — the helpdesk's Export, as .xlsx or .csv
app.post('/api/helpdesk/import', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  try {
    const buf = req.body;
    const isXlsx = buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b; // .xlsx files are zip files: they start "PK"
    res.json(isXlsx ? await importXlsx(buf) : importTickets(buf.toString('utf8')));
  } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.get('/api/helpdesk/template', (req, res) => {
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="helpdesk-tickets-template.csv"');
  res.send(CSV_COLUMNS.join(',') + '\r\n100700,Printer not working,Jane Doe,Agent Name,Urgent,Completed / Closed,Printer Issues,Finance,2026-10-05 09:12,2026-10-05 09:30,2026-10-05 11:02,2,No\r\n');
});

// ---------- importing: HR's staff list, and JDs into a department's folder ----------
app.get('/api/people', wrap((req, res) => res.json(people.list())));
app.post('/api/people/read', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  try { res.json(await people.read(req.body)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.post('/api/people/import', wrap((req, res) => res.json(people.save(req.body))));
// an employee account made a manager account on the way (they now have people under them, or share a team): logged on its own line
const promoted = (req, x) => { if (x.promoted && x.promoted.length) auth.log(req.user, 'Made a manager account (they now look after people)', x.promoted.join(', ')); return x; };
app.post('/api/people/reports-to', wrap((req, res) => res.json(promoted(req, people.moveUnder(req.body.ids, req.body.boss)))));
app.post('/api/people/share', wrap((req, res) => res.json(promoted(req, people.shareTeam(req.body.id, req.body.with)))));
app.delete('/api/people/share/:id', wrap((req, res) => res.json(people.leaveTeam(+req.params.id))));app.get('/api/people/template', async (req, res) => { try { await sendXlsx(res, await people.template(), 'Staff list template.xlsx'); } catch (e) { res.status(400).send(plain(e)); } });
// one .docx per request; "exists" comes back (nothing saved) when a JD with that name is already there, unless replace=1
// a JD uploaded by a line manager must follow HR's JD template (v1.2): if anything the template asks for is missing, nothing is saved
// and they get the list (HR can still save one, and sees the same list on the role page)
function templateRule(req) {
  if (req.user.role !== 'manager') return;
  const c = admin.jdPreview({ name: String(req.query.name || '') }, req.body).check;
  const miss = c ? c.items.filter(i => !i.ok && i.level === 'missing').map(i => i.text) : [];
  if (miss.length) throw new Error(`${req.query.name || 'This JD'} does not follow HR's JD template (v1.2) yet, so it was not saved. Missing: ${miss.join('; ')}. Fill these in the Word file (download the template from Upload JDs) and upload it again.`);
}
app.get('/api/jd/template', (req, res) => res.download(path.join(__dirname, 'templates', 'SFKL_Job_Description_template_v1.2.docx'), 'SFKL Job Description template v1.2.docx'));
app.post('/api/jd', express.raw({ type: '*/*', limit: '20mb' }), (req, res) => {
  try { templateRule(req); res.json(admin.saveJd(String(req.query.dept || ''), String(req.query.name || ''), req.body, req.query.replace === '1')); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
// replacing JDs: first what the new file would change (nothing saved), then the replacement itself; the screen reads the JDs again after
app.post('/api/jd/preview', express.raw({ type: '*/*', limit: '20mb' }), (req, res) => {
  try { res.json(admin.jdPreview(req.query, req.body)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.post('/api/role/:id/jd', express.raw({ type: '*/*', limit: '20mb' }), (req, res) => {
  try { templateRule(req); res.json(admin.replaceJd(+req.params.id, String(req.query.name || ''), req.body)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});

async function sendXlsx(res, wb, name) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w .()-]/g, '')}"`);
  await wb.xlsx.write(res);
  res.end();
}

// ---------- Reports: department averages, a department's scores, and everyone's scores KPI by KPI (lib/reports.js) ----------
app.get('/api/reports', wrap((req, res) => res.json(reports.build(+req.query.period))));
// Scorecards (HR, administrators, management): 1. pre-scorecard, 2. scorecard filling, 3. post-scorecard
app.get('/api/cycle/pre', wrap((req, res) => res.json(cycle.pre())));
app.put('/api/kpi/:id/basis', wrap((req, res) => res.json(cycle.setBasis(+req.params.id, req.body.basis))));
app.get('/api/cycle/month/:period', wrap((req, res) => res.json(cycle.monthOf(+req.params.period))));
// review comments on one person's scorecard: A by the employee, B–D by their line manager (who may do which: lib/auth.js)
app.get('/api/comments/:period/:employee', wrap((req, res) => res.json({ comments: review.get(+req.params.period, +req.params.employee), recs: review.RECS,
  // HR's calibration: its choices, the score and level worked out from the figures, and the level bands (lib/review.js)
  statuses: review.STATUSES, actions: review.ACTIONS, breachLevel: review.BREACH_LEVEL, worked: (() => { try { return review.worked({ id: +req.params.period }, +req.params.employee); } catch { return null; } })(),
  bands: require('./lib/scoring').ranges(require('./lib/scoring').levels()),
  // what the person looking may write: their own A, or B–D as the line manager (checked again when they save)
  may: { self: auth.mayComment(req.user, req.params.employee, 'employee'), manager: auth.mayComment(req.user, req.params.employee, 'manager'), hod: auth.mayComment(req.user, req.params.employee, 'hod') },
  // who writes D (the line manager's own manager), by name, so everyone sees who it is waiting for
  hodName: review.nameOf(review.hodOf(req.params.employee)),
  // a preview: what the previewed person could write (their form is shown greyed out)
  hr: !req.user.preview && ['admin', 'hr'].includes(req.user.role), // signs the HR line
  // Internal Audit's evidence verification: its choices, and whether the person looking ticks it (an Auditor, not in a preview)
  ia: review.IA, mayVerify: !req.user.preview && req.user.role === 'management' && !(req.user.person && req.user.person.id === +req.params.employee),
  mayAs: req.user.preview ? { self: !!auth.mayCommentAs(req.user, req.params.employee, 'employee'), manager: !!auth.mayCommentAs(req.user, req.params.employee, 'manager'), hod: !!auth.mayCommentAs(req.user, req.params.employee, 'hod') } : null,
  // KPIs whose source of target is not uploaded yet: the boxes stay shut until they are (review.save refuses too)
  sourcesMissing: (p => p ? review.sourcesMissing(p, req.params.employee) : [])(db.prepare('SELECT * FROM periods WHERE id = ?').get(+req.params.period)) })));
app.put('/api/comments/:period/:employee', wrap((req, res) => res.json({ comments: review.save(+req.params.period, +req.params.employee, req.body.part, req.body, req.user.name) })));
// Internal Audit's evidence verification on one scorecard (an Auditor; lib/review.js verify)
app.put('/api/verify/:period/:employee', wrap((req, res) => res.json({ comments: review.verify(+req.params.period, +req.params.employee, req.body, req.user.name) })));
app.post('/api/signs/:period/:employee', wrap((req, res) => res.json({ comments: review.sign(+req.params.period, +req.params.employee, String(req.body.part || ''), req.user.name) })));
// HR's follow-up when the employee does not agree with the rating (lib/review.js)
app.post('/api/escalation/:period/:employee', wrap((req, res) => res.json({ comments: require('./lib/review').reply(+req.params.period, +req.params.employee, req.body, req.user.name) })));
app.delete('/api/signs/:period/:employee/:part', wrap((req, res) => res.json({ comments: review.unsign(+req.params.period, +req.params.employee, req.params.part) })));
app.get('/api/reports/xlsx', async (req, res) => {
  try {
    const { wb, name } = await reports.workbook(+req.query.period, String(req.query.report || ''), String(req.query.dept || ''), req.query.final === '1', req.query.hide === '1', req.query.nototal === '1');
    await sendXlsx(res, wb, name);
  } catch (e) { res.status(400).send(plain(e)); }
});

// every scorecard in a department with its evidence, in one zip (lib/cards.js)
app.get('/api/reports/cards', async (req, res) => {
  try { await cards.zip(res, +req.query.period, String(req.query.dept || ''), req.query.final === '1'); }
  catch (e) { if (res.headersSent) { console.error('scorecards zip:', e); res.destroy(); } else res.status(400).send(plain(e)); }
});

// month-end figures from Excel sheets: a sheet with fixed columns for one role and month, filled in and uploaded back
app.get('/api/month/sheet', async (req, res) => {
  try {
    const { wb, name } = await figures.template(+req.query.period, +req.query.role);
    await sendXlsx(res, wb, name);
  } catch (e) { res.status(400).send(plain(e)); }
});
app.post('/api/month/sheet', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  try { res.json(await figures.importFigures(req.body, +req.query.period, +req.query.role, String(req.query.name || 'the sheet'))); } catch (e) { res.status(400).json({ error: plain(e) }); }
});

// ---------- manager view: one department's KPIs, to say where each one's figures come from ----------
app.get('/api/manager', wrap((req, res) => res.json(ownDepts(req, sources.report().depts, d => d.name))));
app.get('/api/manager/:dept', wrap((req, res) => {
  let kpis = sources.kpiRows(req.params.dept);
  if (!kpis.length) throw new Error(`There is no department called "${req.params.dept}", or it has no KPIs yet.`);
  // a line manager HR did not give this department to: only the roles their own team is in
  const u = req.user, limited = u.role === 'manager' && ![...(u.depts || []), ...(u.hodDepts || [])].includes(kpis[0].dept);
  if (limited) {
    const ids = JSON.stringify(u.team || []), inTeam = new Set(db.prepare('SELECT DISTINCT role_id FROM employees WHERE active = 1 AND id IN (SELECT value FROM json_each(?))').all(ids).map(r => r.role_id));
    kpis = kpis.filter(k => inTeam.has(k.role_id));
    if (!kpis.length) throw new Error(`None of the people below you are in a ${req.params.dept} role.`);
  }
  // each KPI's calculations, so the manager sees which ones HR did not agree and can change them
  const ms = db.prepare('SELECT id, no, name, kind, numerator, denominator, formula, direction, target, unit, scoring, source, frequency, note, source_key, status, hr_comment FROM measures WHERE kpi_id = ? ORDER BY no');
  for (const k of kpis) k.measures = ms.all(k.id).map(m => ({ ...m, rule: scoreRule(m) }));
  res.json({ dept: kpis[0].dept, kpis, how: sources.HOW, limited,
    dataSources: sources.list().map(s => ({ id: s.id, name: s.name, kind: s.kind, file_name: s.file_name, uploaded_at: s.uploaded_at, dept: s.dept })) });
}));
// the Excel sheet a manager keeps a KPI's figures in, uploaded from their computer; and downloading it again
app.post('/api/kpi/:id/sheet', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  try { res.json(await sources.uploadSheet(+req.params.id, req.body, String(req.query.name || ''))); } catch (e) { res.status(400).json({ error: plain(e) }); }
});
app.get('/api/sources/:id/file', (req, res) => {
  const s = sources.byId(+req.params.id);
  if (!s || !s.file_path || !fs.existsSync(s.file_path)) return res.status(404).send('No file has been uploaded for this sheet.');
  res.download(s.file_path, s.file_name || `${s.name}.xlsx`);
});

// ---------- systems & Excel sheets the KPI figures come from ----------
app.get('/api/sources', wrap((req, res) => res.json(sources.report())));
app.post('/api/sources', wrap((req, res) => res.json({ id: sources.save(req.body) })));
app.put('/api/sources/:id', wrap((req, res) => res.json({ id: sources.save(req.body, +req.params.id) })));
app.delete('/api/sources/:id', wrap((req, res) => { sources.remove(+req.params.id); res.json({ ok: true }); }));
// the sheet a department manager fills in (dropdowns), and reading it back
app.get('/api/sources/sheet', async (req, res) => {
  try {
    const dept = String(req.query.dept || '');
    await sendXlsx(res, await sources.managerSheet(dept || null), `KPI data sources - ${dept || 'all departments'}.xlsx`);
  } catch (e) { res.status(400).send(plain(e)); }
});
app.post('/api/sources/import', express.raw({ type: '*/*', limit: '20mb' }), async (req, res) => {
  try { res.json(await sources.importManagerSheet(req.body)); } catch (e) { res.status(400).json({ error: plain(e) }); }
});

// a copy of the database file, e.g. to hand to IT / reporting
app.get('/api/db', (req, res) => {
  const tmp = path.join(require('os').tmpdir(), `kpi-calc-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    // the copy leaves out the sign-in accounts, sessions and activity log
    const copy = new (require('node:sqlite').DatabaseSync)(tmp);
    copy.exec('DELETE FROM sessions; DELETE FROM user_depts; DELETE FROM users; DELETE FROM audit; VACUUM;');
    copy.close();
  } catch (e) { console.error(e); return res.status(500).send('The database copy could not be made. Try again.'); }
  res.download(tmp, 'sfkl-kpi-calc.db', () => fs.unlink(tmp, () => {}));
});

// on start: the JDs read, then everyone with no KPI role linked to one where it is clear (people.linkNoRole)
{ const s0 = rescan(); if (!s0.error) try { s0.linked = people.linkNoRole(); } catch (e) { console.error(e); } }
// on the laptop only this computer can reach it (127.0.0.1); online the host's web server passes requests in on PORT
if (process.env.PORT) app.listen(PORT, () => console.log(`SFKL KPI System running (port ${PORT}, database: ${FILE})`));
else app.listen(PORT, '127.0.0.1', () => console.log(`SFKL KPI Weights & Calculation on http://localhost:${PORT}  (database: ${FILE})`));
