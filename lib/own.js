// "Own figures" forms (12 Nov 2026): HR makes a private link for one person for one month. Without signing in, the person
// fills in their own figures for each KPI of their role, attaches the documents they come from, and can suggest a change
// to a KPI's wording / target, or a KPI that is missing. Nothing on the form counts towards the score: their line manager
// sees the figures beside the boxes on the monthly figures page and enters the real ones. Evidence attached on the form
// is ordinary evidence for that person and KPI. Suggestions go to HR's Follow up list.
const crypto = require('crypto');
const { db, tx } = require('./db');
const evidence = require('./evidence');
const notify = require('./notify');
// a figure box: a number, or a sum typed instead of one ("45/50*100", "=45/50", "1,234") worked out (public/arith.js)
const figureOf = v => v === '' || v == null ? null : typeof v === 'number' ? v : require('../public/arith').evaluate(v);

db.exec(`CREATE TABLE IF NOT EXISTS own_links (
  id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, employee_id INTEGER NOT NULL REFERENCES employees(id),
  period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE, created_by TEXT, created_at TEXT NOT NULL,
  stopped_at TEXT, stopped_by TEXT, last_used_at TEXT, UNIQUE (employee_id, period_id));
CREATE TABLE IF NOT EXISTS own_figures (
  id INTEGER PRIMARY KEY, link_id INTEGER NOT NULL REFERENCES own_links(id) ON DELETE CASCADE,
  measure_id INTEGER NOT NULL REFERENCES measures(id) ON DELETE CASCADE,
  numerator REAL, denominator REAL, value REAL, note TEXT, updated_at TEXT NOT NULL, UNIQUE (link_id, measure_id));
CREATE TABLE IF NOT EXISTS own_suggestions (
  id INTEGER PRIMARY KEY, link_id INTEGER NOT NULL REFERENCES own_links(id) ON DELETE CASCADE,
  kpi_id INTEGER REFERENCES kpis(id) ON DELETE SET NULL,  -- NULL: a KPI they say is missing
  name TEXT, target TEXT, measurement TEXT, weight TEXT, why TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, done_at TEXT, done_by TEXT);
-- the line manager's answer on one KPI of a form (5 Dec 2026): approved (the figures become the real ones, possibly changed by
-- them) or rejected (sent back with a reason; the person corrects it and saves again, which takes it back to "waiting").
-- No row = waiting for the manager (when the KPI has figures on the form).
CREATE TABLE IF NOT EXISTS own_reviews (
  id INTEGER PRIMARY KEY, link_id INTEGER NOT NULL REFERENCES own_links(id) ON DELETE CASCADE, kpi_id INTEGER NOT NULL,
  status TEXT NOT NULL, note TEXT, changes TEXT, by_name TEXT, by_user INTEGER, at TEXT NOT NULL, UNIQUE (link_id, kpi_id));`);
// Dec 2026: the figure typed in each box when the JD's formula has several parts (as results.parts, lib/db.js)
if (!db.prepare("PRAGMA table_info(own_figures)").all().some(c => c.name === "parts")) db.exec("ALTER TABLE own_figures ADD COLUMN parts TEXT");
// links people open themselves from the KPI system (My figures & evidence), not made by HR
const SELF = 'Themselves (My figures & evidence)';
const reviewOf = (linkId, kpiId) => db.prepare('SELECT * FROM own_reviews WHERE link_id = ? AND kpi_id = ?').get(linkId, kpiId);
const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
// an approved KPI is closed to the person: only their manager can open it again (by sending it back)
function notApproved(l, k) {
  const r = reviewOf(l.id, k.id);
  if (r && r.status === 'approved') throw new Error(`KPI ${k.no} was approved by ${r.by_name} on ${day(r.at)}, so it can't be changed now. If something is wrong, ask your manager to send it back to you.`);
  return r;
}

const now = () => new Date().toISOString();
const FORM_BY = name => `${name} (own figures form)`;
// every change on a form is logged under the account that is signed in (only the person themselves can change their form)
const log = (u, action, detail) => db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, ?, ?, ?, ?)').run(now(), u.id, u.name, action, detail || null);
const accountOf = empId => db.prepare('SELECT username FROM users WHERE employee_id = ? AND active = 1 ORDER BY id LIMIT 1').get(empId);
// the same sum as lib/month.js valueOf: "count out of total" is a percentage for % measures, a plain ratio otherwise
// as the JD's formula says: A ÷ B × 100 for a %, A ÷ B for an average, and 100 − A ÷ B × 100 for "100% − (A ÷ B) × 100"
const valueOf = (m, num, den) => den ? (require('./formula').isInverse(m) ? 100 - 100 * num / den : m.unit === '%' || m.kind === 'percent' || m.kind === 'availability' ? 100 * num / den : num / den) : null;

// ---------- HR: make, list, stop ----------
const linkRows = () => db.prepare(`SELECT l.*, e.name, e.staff_no, e.role_id, r.name AS role, d.name AS dept, p.label AS period, p.closed,
    (SELECT COUNT(*) FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE k.role_id = e.role_id AND k.active = 1) AS measures,
    (SELECT COUNT(*) FROM own_figures f JOIN measures m ON m.id = f.measure_id JOIN kpis k ON k.id = m.kpi_id WHERE f.link_id = l.id AND k.active = 1 AND f.value IS NOT NULL) AS filled,
    (SELECT COUNT(*) FROM evidence v WHERE v.employee_id = l.employee_id AND v.period_id = l.period_id AND v.uploaded_by = e.name || ' (own figures form)' AND v.removed_at IS NULL) AS files,
    (SELECT COUNT(*) FROM own_suggestions s WHERE s.link_id = l.id) AS suggestions,
    (SELECT username FROM users u WHERE u.employee_id = l.employee_id AND u.active = 1 ORDER BY u.id LIMIT 1) AS username,
    (SELECT MAX(x) FROM (SELECT MAX(updated_at) AS x FROM own_figures WHERE link_id = l.id UNION ALL SELECT MAX(updated_at) FROM own_suggestions WHERE link_id = l.id)) AS changed_at
  FROM own_links l JOIN employees e ON e.id = l.employee_id LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN departments d ON d.id = r.dept_id
  JOIN periods p ON p.id = l.period_id ORDER BY p.start_date DESC, e.name`).all();

function list() {
  return {
    links: linkRows(),
    people: db.prepare(`SELECT e.id, e.name, e.staff_no, r.name AS role, d.name AS dept FROM employees e JOIN roles r ON r.id = e.role_id AND r.active = 1
      JOIN departments d ON d.id = r.dept_id WHERE e.active = 1 ORDER BY e.name`).all(),
    periods: db.prepare('SELECT id, label FROM periods WHERE closed = 0 ORDER BY start_date DESC').all()
  };
}

// one link per person per month: asked again, the same link comes back (a stopped one starts again with a NEW address)
function make(employeeId, periodId, by) {
  const e = db.prepare('SELECT e.*, r.name AS role FROM employees e LEFT JOIN roles r ON r.id = e.role_id AND r.active = 1 WHERE e.id = ? AND e.active = 1').get(+employeeId);
  if (!e) throw new Error('Pick a person.');
  if (!e.role) throw new Error(`${e.name} has no KPI role yet, so there are no KPIs for the form. Give them a role on People first.`);
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Pick a month.');
  if (p.closed) throw new Error(`${p.label} is closed.`);
  // the form opens only once they sign in with their own account: no account, no form
  const acct = accountOf(e.id);
  if (!acct) throw new Error(`${e.name} has no KPI sign-in account yet, and the form only opens once they sign in. Make their account on Users & access first.`);
  const token = crypto.randomBytes(24).toString('base64url');
  const was = db.prepare('SELECT * FROM own_links WHERE employee_id = ? AND period_id = ?').get(e.id, p.id);
  if (was && !was.stopped_at) return { id: was.id, token: was.token, name: e.name, period: p.label, username: acct.username, again: true };
  if (was) db.prepare('UPDATE own_links SET token = ?, stopped_at = NULL, stopped_by = NULL, created_by = ?, created_at = ? WHERE id = ?').run(token, by, now(), was.id);
  else db.prepare('INSERT INTO own_links (token, employee_id, period_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(token, e.id, p.id, by, now());
  const id = was ? was.id : db.prepare('SELECT id FROM own_links WHERE token = ?').get(token).id;
  return { id, token, name: e.name, period: p.label, username: acct.username };
}

function stop(id, by) {
  const l = db.prepare('SELECT l.*, e.name FROM own_links l JOIN employees e ON e.id = l.employee_id WHERE l.id = ?').get(+id);
  if (!l) throw new Error('That link was not found.');
  db.prepare('UPDATE own_links SET stopped_at = ?, stopped_by = ? WHERE id = ?').run(now(), by, l.id);
  return { name: l.name };
}

// ---------- the form ----------
// who may use a link: the person it is for, signed in with their own account. HR (admin / hr) may open it to look, read only.
function linkOf(token, write, user) {
  const l = db.prepare(`SELECT l.*, e.name, e.staff_no, e.role_id, e.active, p.label AS period, p.closed FROM own_links l
    JOIN employees e ON e.id = l.employee_id JOIN periods p ON p.id = l.period_id WHERE l.token = ?`).get(String(token || ''));
  if (!l || l.stopped_at || !l.active) { const e = new Error('This link is not working any more. Ask HR for a new one.'); e.status = 404; throw e; }
  const no = (status, msg, extra = {}) => { const e = new Error(msg); e.status = status; Object.assign(e, extra); throw e; };
  if (!user) no(401, 'Sign in with your own KPI account to open this form.', { signIn: true });
  if (user.mustChange) no(401, 'Choose your own password first, then your form opens.', { signIn: true });
  if (user.preview) no(403, 'Stop the preview first (the bar at the top of the KPI system), then open the link again.');
  const mine = !!user.person && user.person.id === l.employee_id, hr = ['admin', 'hr'].includes(user.role);
  if (!mine && !hr) no(403, `This form belongs to someone else. You are signed in as ${user.name}: sign out, then sign in with your own account.`, { other: true });
  if (!mine && write) no(403, `Only ${l.name} can fill in this form. You can look at it, but not change it.`);
  // their JD comes first (lib/jdack.js): read and agreed to, as on signing in to the KPI system
  if (mine && require('./jdack').status(user).needed) no(403, 'Please read and agree to your job description first. Open the KPI system: it shows you your JD, then you can come back here.', { jd: true });
  l.user = user; l.viewOnly = !mine;
  if (write && l.closed) throw new Error(`${l.period} is closed, so nothing can be changed now.`);
  return l;
}
const kpisOf = roleId => {
  const ks = db.prepare('SELECT id, no, name, target, measurement, weight, weight_text, evidence, frequency FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(roleId);
  const ms = db.prepare('SELECT id, no, name, kind, direction, target, unit, numerator, denominator, formula, note FROM measures WHERE kpi_id = ? ORDER BY no');
  // the boxes laid out as the JD writes its formula (lib/formula.js layout)
  for (const k of ks) { k.measures = ms.all(k.id); const L = require('./formula').layoutsOf(k.measurement, k.measures); k.measures.forEach((m, i) => { m.layout = L[i]; delete m.note; }); }
  return ks;
};

// from November 2026 a KPI's figures wait until the document its target comes from is in (lib/targets.js) — on this form too
function lockOf(l, ks, withSrc = false) {
  const targets = require('./targets'), p = db.prepare('SELECT * FROM periods WHERE id = ?').get(l.period_id), need = targets.needed(p);
  if (!need && !withSrc) return ks;
  for (const k of ks) {
    const s = targets.statusOf(k.id, p);
    k.locked = need && !!s && !s.ok;
    // the source of the target, as the form shows it: picked from the documents uploaded once (Upload sources of target),
    // then checked by the system. The person may pick it while it is not checked yet; once checked, only their manager or HR changes it
    if (withSrc && s) k.src = { monthly: s.monthly, ok: s.ok, level: s.src ? s.src.level : null, text: s.src ? s.src.text : null, pick: s.src ? s.src.pick : null,
      jd: s.jdSource, canPick: !l.viewOnly && !l.closed && !s.monthly && !!s.src && s.src.level !== 'ok' };
  }
  return ks;
}
// the person picks the document (and section) their KPI's target comes from; the system then checks the target is in it
function pickSource(token, b, user) {
  const l = linkOf(token, true, user);
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+b.kpi, l.role_id);
  if (!k) throw new Error('That KPI is not on this form any more. Reload the page.');
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(l.period_id), s = require('./targets').statusOf(k.id, p);
  if (s.monthly) throw new Error(`KPI ${k.no}'s target is set each month: your manager attaches the month's target sheet.`);
  if (s.src && s.src.level === 'ok') throw new Error(`KPI ${k.no}'s source of target is already checked. If it is wrong, ask your manager or HR to change it.`);
  // only the document: the section is read from the JD
  const c = require('./srcdocs').pick({ kpi: k.id, doc: b.doc }, l.name);
  const d = db.prepare('SELECT title FROM source_docs WHERE id = ?').get(+b.doc) || {};
  log(l.user, 'Picked the source of target (own figures form)', `KPI ${k.no} ${k.name} · ${d.title || ''} · ${c.level === 'ok' ? 'checked' : c.text}`);
  return { ok: true, level: c.level, text: c.text };
}
function form(token, user) {
  const l = linkOf(token, false, user);
  if (!l.viewOnly) db.prepare('UPDATE own_links SET last_used_at = ? WHERE id = ?').run(now(), l.id);
  const role = db.prepare('SELECT r.name, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?').get(l.role_id) || {};
  return {
    name: l.name, staff_no: l.staff_no, role: role.name, dept: role.dept, period: l.period, closed: !!l.closed, maxMb: evidence.MAX_MB, sharedWith: sharedWith(l),
    viewOnly: l.viewOnly, signedInAs: user.name,
    // staff and managers fill in figures and evidence only: only HR changes JDs (5 Dec 2026, on every form)
    wording: false, self: l.created_by === SELF,
    reviews: db.prepare('SELECT kpi_id, status, note, changes, by_name, at FROM own_reviews WHERE link_id = ?').all(l.id),
    kpis: lockOf(l, kpisOf(l.role_id), true),
    // the documents uploaded once on "Upload sources of target", for the dropdown in every KPI (names only)
    docs: require('./srcdocs').names().filter(d => !d.dept || d.dept === role.dept), // their department's, and company-wide
    figures: db.prepare('SELECT measure_id, numerator, denominator, value, note, updated_at, parts FROM own_figures WHERE link_id = ?').all(l.id),
    files: db.prepare(`SELECT id, kpi_id, file_name, description, size, uploaded_at FROM evidence WHERE employee_id = ? AND period_id = ? AND uploaded_by = ? AND removed_at IS NULL ORDER BY uploaded_at`)
      .all(l.employee_id, l.period_id, FORM_BY(l.name)),
    suggestions: db.prepare('SELECT id, kpi_id, name, target, measurement, weight, why, updated_at, done_at FROM own_suggestions WHERE link_id = ? ORDER BY id').all(l.id)
  };
}

// one KPI's figures (all its measures together), and the comment
function saveFigures(token, b, user) {
  const l = linkOf(token, true, user);
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+b.kpi, l.role_id);
  if (!k) throw new Error('That KPI is not on this form any more. Reload the page.');
  const locked = lockOf(l, [{ ...k }])[0].locked;
  const rev = notApproved(l, k);
  const n = figureOf; // a number, or a sum typed instead ("45/50*100"): public/arith.js
  // a figure typed in (not only a comment, not emptied): their line manager is told by email (lib/notify.js)
  const sent = (b.measures || []).some(x => [x.value, x.numerator].some(v => v !== '' && v != null));
  return tx(() => {
    // sent back and now corrected: it goes to the manager again
    if (rev && rev.status === 'rejected') db.prepare('DELETE FROM own_reviews WHERE id = ?').run(rev.id);
    for (const x of b.measures || []) {
      const m = db.prepare('SELECT * FROM measures WHERE id = ? AND kpi_id = ?').get(+x.measure, k.id);
      if (!m) throw new Error('Reload the page: this KPI has changed.');
      const num = n(x.numerator), den = n(x.denominator);
      let value = n(x.value);
      if ([num, den, value].some(v => v != null && !Number.isFinite(v))) throw new Error('Numbers only in the boxes — or a sum such as 45/50*100.');
      if (num != null && den != null) { if (!den) throw new Error('"Out of" can\'t be 0.'); value = valueOf(m, num, den); }
      else if (num != null || den != null) throw new Error(`KPI ${k.no}: fill in both boxes ("count" and "out of"), or leave both empty.`);
      const note = String(x.note ?? '').trim().slice(0, 2000) || null;
      if (value != null && locked) throw new Error(`KPI ${k.no}: the document its target comes from (the SLA, policy or target sheet) is not in yet, so its figures can't be filled in. You can still write a comment.`);
      if (value == null && !note) { db.prepare('DELETE FROM own_figures WHERE link_id = ? AND measure_id = ?').run(l.id, m.id); continue; }
      db.prepare(`INSERT INTO own_figures (link_id, measure_id, numerator, denominator, value, note, updated_at, parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(link_id, measure_id) DO UPDATE SET numerator = excluded.numerator, denominator = excluded.denominator, value = excluded.value, note = excluded.note, updated_at = excluded.updated_at, parts = excluded.parts`)
        .run(l.id, m.id, num, den, value, note, now(), num != null && den != null ? require('./formula').partsOf(x.parts) : null);
    }
    log(l.user, 'Filled in their own figures (form)', `${l.period} · KPI ${k.no} ${k.name}`);
    if (sent) try { notify.figuresSent(l.period_id, l.employee_id, k); } catch (e) { console.error(e); } // only queued: it goes out a minute later
    return { ok: true, at: now() };
  });
}

function addFile(token, q, buffer, user, desc) {
  const l = linkOf(token, true, user);
  const k = db.prepare('SELECT id, no FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+q.kpi, l.role_id);
  if (!k) throw new Error('That KPI is not on this form any more. Reload the page.');
  notApproved(l, k);
  const r = evidence.add({ period: l.period_id, role: l.role_id, kpi: k.id, employee: l.employee_id, name: q.name }, buffer, FORM_BY(l.name), desc);
  log(l.user, 'Attached evidence (own figures form)', `${l.period} · KPI ${k.no}: ${r.file_name}`);
  return r;
}
const ownFile = (l, id) => {
  const f = db.prepare('SELECT * FROM evidence WHERE id = ? AND employee_id = ? AND period_id = ? AND uploaded_by = ? AND removed_at IS NULL').get(+id, l.employee_id, l.period_id, FORM_BY(l.name));
  if (!f) throw new Error('That file was not found.');
  return f;
};
function removeFile(token, id, user) {
  const l = linkOf(token, true, user), f = ownFile(l, id);
  if (f.kpi_id) notApproved(l, db.prepare('SELECT id, no FROM kpis WHERE id = ?').get(f.kpi_id) || { id: f.kpi_id, no: '' });
  evidence.remove(f.id, FORM_BY(l.name));
  log(l.user, 'Removed evidence (own figures form)', `${l.period}: ${f.file_name}`);
}
const fileOf = (token, id, user) => { const l = linkOf(token, false, user); return evidence.file(ownFile(l, id).id); };

// a change to a KPI (one per KPI, changed again by saving again), or a KPI that is missing (kpi = '')
const clip = (v, n = 1000) => String(v ?? '').trim().slice(0, n) || null;
function suggest(token, b, user) {
  const l = linkOf(token, true, user);
  const kpi = b.kpi ? db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+b.kpi, l.role_id) : null;
  if (b.kpi && !kpi) throw new Error('That KPI is not on this form any more. Reload the page.');
  const s = { name: clip(b.name, 300), target: clip(b.target, 300), measurement: clip(b.measurement), weight: clip(b.weight, 20), why: clip(b.why) };
  if (!kpi && !s.name) throw new Error('Give the missing KPI a name.');
  if (kpi && ['name', 'target', 'measurement', 'weight'].every(f => (s[f] || '') === String((f === 'weight' ? kpi.weight_text || kpi.weight : kpi[f]) ?? '').trim()) && !s.why)
    throw new Error('Nothing has been changed yet: change the wording, target, how it is measured or the weight first.');
  const was = b.id ? db.prepare('SELECT * FROM own_suggestions WHERE id = ? AND link_id = ?').get(+b.id, l.id)
    : kpi ? db.prepare('SELECT * FROM own_suggestions WHERE link_id = ? AND kpi_id = ?').get(l.id, kpi.id) : null;
  if (b.id && !was) throw new Error('That suggestion was not found. Reload the page.');
  if (was) db.prepare('UPDATE own_suggestions SET name = ?, target = ?, measurement = ?, weight = ?, why = ?, updated_at = ?, done_at = NULL, done_by = NULL WHERE id = ?')
    .run(s.name, s.target, s.measurement, s.weight, s.why, now(), was.id);
  else db.prepare('INSERT INTO own_suggestions (link_id, kpi_id, name, target, measurement, weight, why, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(l.id, kpi ? kpi.id : null, s.name, s.target, s.measurement, s.weight, s.why, now(), now());
  log(l.user, kpi ? 'Suggested a change to a KPI (form)' : 'Suggested a missing KPI (form)', kpi ? `KPI ${kpi.no} ${kpi.name}` : s.name);
  return { ok: true };
}
function unsuggest(token, id, user) {
  const l = linkOf(token, true, user);
  const s = db.prepare('SELECT * FROM own_suggestions WHERE id = ? AND link_id = ?').get(+id, l.id);
  if (!s) throw new Error('That suggestion was not found.');
  db.prepare('DELETE FROM own_suggestions WHERE id = ?').run(s.id);
  log(l.user, 'Took back a KPI suggestion (form)', s.name || '');
}

// ---------- changing a KPI's wording in their JD (12 Nov 2026: no HR approval, at the user's request) ----------
// Only the KPI name, target and "how it is measured" — never the weight, so the JD still adds up to 100%. Only when they are
// the only person in the role (a shared JD would change for colleagues too). The KPI is renamed in the system FIRST: the JDs
// are matched to the system's KPIs by name, so the figures and agreed calculations stay with it. Then the Word file is
// changed (the old one kept in data/jd-replaced/) and the JDs are read again.
const fs = require('fs'), path = require('path');
const { setKpiWording, norm } = require('./jdwrite');
const { getSetting } = require('./db');
const sharedWith = l => db.prepare('SELECT COUNT(*) AS n FROM employees WHERE role_id = ? AND active = 1 AND id <> ?').get(l.role_id, l.employee_id).n;
function editWording(token, b, user) {
  linkOf(token, true, user);
  // 5 Dec 2026: staff and managers fill in their figures and evidence only — only HR changes JDs
  throw new Error('Only HR changes JDs. Tell HR what should change in this KPI.');
  /* eslint-disable no-unreachable */
  const l = linkOf(token, true, user);
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+b.kpi, l.role_id);
  if (!k) throw new Error('That KPI is not on this form any more. Reload the page.');
  const others = sharedWith(l);
  if (others) throw new Error(`Your role's JD is shared with ${others} colleague${others === 1 ? '' : 's'}, so its wording can't be changed here. Ask HR.`);
  const want = { name: norm(b.name), target: norm(b.target), measurement: norm(b.measurement) };
  if (!want.name) throw new Error('The KPI needs a name.');
  const changed = Object.keys(want).filter(f => want[f] !== norm(k[f]));
  if (!changed.length) throw new Error('Nothing has been changed yet.');
  if (changed.includes('name') && db.prepare('SELECT 1 FROM kpis WHERE role_id = ? AND active = 1 AND id <> ? AND lower(name) = lower(?)').get(l.role_id, k.id, want.name))
    throw new Error('Another KPI of your role already has that name. Use a different one.');
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(l.role_id);
  const only = Object.fromEntries(changed.map(f => [f, want[f]]));
  const manual = role.file.startsWith('manual:');
  let full, out;
  if (!manual) {
    full = path.join(getSetting('folder', ''), role.file);
    if (!fs.existsSync(full)) throw new Error('Your JD file was not found on the server, so nothing was changed. Tell HR.');
    out = setKpiWording(fs.readFileSync(full), k.no, only).buffer; // throws, changing nothing, if it can't be done safely
  }
  tx(() => {
    db.prepare('UPDATE kpis SET name = ?, target = ?, measurement = ? WHERE id = ?').run(want.name, want.target || null, want.measurement || null, k.id);
    if (!manual) {
      const keep = path.join(path.dirname(require('./db').FILE), 'jd-replaced'); // next to the database: data/jd-replaced
      fs.mkdirSync(keep, { recursive: true });
      fs.copyFileSync(full, path.join(keep, `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')} ${path.basename(full)}`));
      fs.writeFileSync(`${full}.saving`, out); fs.renameSync(`${full}.saving`, full);
    }
  });
  if (!manual) require('./sync').scan(); // read the JDs again: measures follow a changed target the usual way
  const L = { name: 'wording', target: 'target', measurement: 'how it is measured' };
  log(l.user, 'Changed a KPI in their JD (own figures form)', `${role.name} · KPI ${k.no}: ${changed.map(f => `${L[f]} "${norm(k[f]) || '—'}" → "${want[f] || '—'}"`).join('; ')}`.slice(0, 1000));
  return { ok: true };
}

// ---------- for HR and the line manager ----------
// suggestions still open, for Follow up (with the KPI as it is now, so the change can be shown)
function openSuggestions() {
  return db.prepare(`SELECT s.*, e.name AS person, r.id AS role_id, r.name AS role, d.name AS dept, k.no AS kpi_no, k.name AS kpi_name, k.target AS kpi_target,
      k.measurement AS kpi_measurement, COALESCE(k.weight_text, k.weight) AS kpi_weight
    FROM own_suggestions s JOIN own_links l ON l.id = s.link_id JOIN employees e ON e.id = l.employee_id
    LEFT JOIN kpis k ON k.id = s.kpi_id LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN departments d ON d.id = r.dept_id
    WHERE s.done_at IS NULL ORDER BY d.name, r.name, e.name, k.no`).all();
}
function suggestionDone(id, by) {
  const s = db.prepare('SELECT s.*, e.name FROM own_suggestions s JOIN own_links l ON l.id = s.link_id JOIN employees e ON e.id = l.employee_id WHERE s.id = ?').get(+id);
  if (!s) throw new Error('That suggestion was not found.');
  db.prepare('UPDATE own_suggestions SET done_at = ?, done_by = ? WHERE id = ?').run(now(), by, s.id);
  return { name: s.name };
}
// what one form holds, for HR's "See answers" (a stopped link too)
function answersAny(id) {
  const l = db.prepare('SELECT l.*, e.name, e.role_id, p.label AS period FROM own_links l JOIN employees e ON e.id = l.employee_id JOIN periods p ON p.id = l.period_id WHERE l.id = ?').get(+id);
  if (!l) throw new Error('That link was not found.');
  return {
    name: l.name, period: l.period, stopped: !!l.stopped_at, kpis: kpisOf(l.role_id),
    figures: db.prepare('SELECT measure_id, numerator, denominator, value, note, updated_at, parts FROM own_figures WHERE link_id = ?').all(l.id),
    files: db.prepare('SELECT id, kpi_id, file_name, description, size, uploaded_at FROM evidence WHERE employee_id = ? AND period_id = ? AND uploaded_by = ? AND removed_at IS NULL ORDER BY uploaded_at')
      .all(l.employee_id, l.period_id, FORM_BY(l.name)),
    suggestions: db.prepare('SELECT * FROM own_suggestions WHERE link_id = ? ORDER BY id').all(l.id)
  };
}
// the monthly figures page: each person's own figures by measure (shown beside the boxes)
function figuresFor(periodId, employeeIds) {
  if (!employeeIds.length) return {};
  const rows = db.prepare(`SELECT l.employee_id, f.measure_id, f.numerator, f.denominator, f.value, f.note, f.updated_at, f.parts FROM own_figures f
    JOIN own_links l ON l.id = f.link_id WHERE l.period_id = ? AND l.employee_id IN (SELECT value FROM json_each(?))`).all(+periodId, JSON.stringify(employeeIds));
  const out = {};
  for (const r of rows) (out[r.employee_id] ||= {})[r.measure_id] = { numerator: r.numerator, denominator: r.denominator, value: r.value, note: r.note, updated_at: r.updated_at };
  return out;
}

// ---------- My figures & evidence (5 Dec 2026): everyone with a KPI role opens their own form, any time while the month is open ----------
const openPeriods = () => db.prepare('SELECT id, label, start_date FROM periods WHERE closed = 0 ORDER BY start_date DESC').all();
function personOf(user) {
  if (!user.person) throw new Error('Your account is not linked to a staff record, so there are no KPIs of your own to fill in. Ask HR.');
  const e = db.prepare('SELECT e.id, e.name, e.role_id, r.name AS role FROM employees e LEFT JOIN roles r ON r.id = e.role_id AND r.active = 1 WHERE e.id = ? AND e.active = 1').get(user.person.id);
  if (!e || !e.role) throw new Error('You have no KPI role yet, so there are no KPIs to fill in. Ask HR.');
  return e;
}
// where each KPI of a form has got: no figures yet / waiting for the manager / approved / sent back
function kpiStates(l, roleId) {
  const ks = db.prepare('SELECT id, no, name FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no').all(roleId);
  const has = l ? new Set(db.prepare('SELECT DISTINCT m.kpi_id FROM own_figures f JOIN measures m ON m.id = f.measure_id WHERE f.link_id = ? AND f.value IS NOT NULL').all(l.id).map(x => x.kpi_id)) : new Set();
  const revs = l ? new Map(db.prepare('SELECT * FROM own_reviews WHERE link_id = ?').all(l.id).map(r => [r.kpi_id, r])) : new Map();
  return ks.map(k => { const r = revs.get(k.id); return { ...k, state: r ? r.status : has.has(k.id) ? 'waiting' : 'empty', by: r ? r.by_name : null, at: r ? r.at : null, note: r ? r.note : null }; });
}
// the months they can fill in, and how far each has got
function selfList(user) {
  const e = personOf(user);
  return { name: e.name, role: e.role, months: openPeriods().map(p => {
    const l = db.prepare('SELECT * FROM own_links WHERE employee_id = ? AND period_id = ?').get(e.id, p.id);
    const ks = kpiStates(l, e.role_id), c = s => ks.filter(k => k.state === s).length;
    return { id: p.id, label: p.label, stopped: !!(l && l.stopped_at), kpis: ks, empty: c('empty'), waiting: c('waiting'), approved: c('approved'), rejected: c('rejected') };
  }) };
}
// their form for a month: the one HR made, or a new one (never in a preview; not when HR stopped it)
function selfOpen(user, periodId) {
  if (user.preview) throw new Error('This is a preview: stop it first.');
  const e = personOf(user);
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+periodId);
  if (!p) throw new Error('Pick a month.');
  if (p.closed) throw new Error(`${p.label} is closed, so nothing can be filled in for it now.`);
  const was = db.prepare('SELECT * FROM own_links WHERE employee_id = ? AND period_id = ?').get(e.id, p.id);
  if (was && was.stopped_at) throw new Error(`HR has stopped your figures form for ${p.label}. Ask HR.`);
  if (was) return { token: was.token };
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO own_links (token, employee_id, period_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)').run(token, e.id, p.id, SELF, now());
  return { token };
}
// the line manager (or anyone above them, or HR): approve a KPI — as sent, or with their own figures — or send it back
function review(u, b) {
  const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(+b.period);
  if (!p) throw new Error('Pick a month.');
  if (p.closed) throw new Error(`${p.label} is closed.`);
  const l = db.prepare('SELECT l.*, e.name, e.role_id FROM own_links l JOIN employees e ON e.id = l.employee_id WHERE l.employee_id = ? AND l.period_id = ?').get(+b.employee, p.id);
  if (!l) throw new Error('This person has not sent any figures for this month.');
  const k = db.prepare('SELECT * FROM kpis WHERE id = ? AND role_id = ? AND active = 1').get(+b.kpi, l.role_id);
  if (!k) throw new Error('That KPI is not in their role any more. Reload the page.');
  const ms = db.prepare('SELECT * FROM measures WHERE kpi_id = ? ORDER BY no').all(k.id);
  const first = l.name.split(' ')[0], who = `KPI ${k.no} ${k.name} · ${l.name} · ${p.label}`;
  const upsert = (status, note, changes) => db.prepare(`INSERT INTO own_reviews (link_id, kpi_id, status, note, changes, by_name, by_user, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(link_id, kpi_id) DO UPDATE SET status = excluded.status, note = excluded.note, changes = excluded.changes, by_name = excluded.by_name, by_user = excluded.by_user, at = excluded.at`)
    .run(l.id, k.id, status, note, changes, u.name, u.id, now());
  const note = String(b.note ?? '').trim().slice(0, 1000) || null;
  if (b.action === 'reject') {
    if (!note) throw new Error(`Say what ${first} should correct, so they know what to redo.`);
    const out = tx(() => {
      // their figures for this KPI stop counting until they correct them and it is approved again
      const del = db.prepare('DELETE FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?');
      for (const m of ms) del.run(m.id, p.id, l.employee_id);
      upsert('rejected', note, null);
      log(u, 'Sent own figures back to correct', `${who}: ${note}`.slice(0, 1000));
      return { ok: true };
    });
    notify.figuresChecked(p.id, l.employee_id, k, 'reject', note, u.name); // the employee is told by email
    return out;
  }
  if (b.action !== 'approve') throw new Error('Approve, or send back.');
  const mine = new Map(db.prepare('SELECT * FROM own_figures WHERE link_id = ?').all(l.id).map(f => [f.measure_id, f]));
  const given = new Map((b.measures || []).map(x => [+x.measure, x]));
  const n = figureOf; // a number, or a sum typed instead ("45/50*100"): public/arith.js
  const show = (m, f) => f.denominator != null ? `${f.numerator} out of ${f.denominator}` : m.kind === 'check' ? (f.value ? 'Yes' : 'No') : String(f.value);
  const changes = [];
  const out = tx(() => {
    for (const m of ms) {
      const o = mine.get(m.id), g = given.get(m.id);
      let f = o;
      if (g) {
        const num = n(g.numerator), den = n(g.denominator);
        f = { numerator: num, denominator: den, value: num != null && den != null ? (den ? valueOf(m, num, den) : NaN) : n(g.value), parts: g.parts };
        if (num != null && den == null || den != null && num == null) throw new Error(`KPI ${k.no}: fill in both boxes ("count" and "out of").`);
        if (f.value != null && !Number.isFinite(f.value)) throw new Error(`KPI ${k.no}: numbers only, and "out of" can't be 0.`);
      }
      if (!f || f.value == null) throw new Error(`KPI ${k.no}${ms.length > 1 ? ` (${m.name})` : ''}: there is no figure to approve. Type one in, or send it back to ${first}.`);
      if (g && (!o || o.value == null || Math.abs(o.value - f.value) > 1e-9 || (o.numerator ?? null) !== (f.numerator ?? null) || (o.denominator ?? null) !== (f.denominator ?? null)))
        changes.push({ measure: m.id, name: m.name, from: o && o.value != null ? show(m, o) : null, to: show(m, f) });
      require('./month').enter(p.id, l.employee_id, m.id, { numerator: f.numerator, denominator: f.denominator, value: f.numerator != null && f.denominator != null ? undefined : f.value, parts: f.parts,
        evidence_ref: `${changes.some(c => c.measure === m.id) ? `Changed by ${u.name} from ${first}'s own figures` : `Approved from ${first}'s own figures`}${o && o.note ? `: ${o.note}` : ''}`.slice(0, 300) });
    }
    upsert('approved', note, changes.length ? JSON.stringify(changes) : null);
    log(u, changes.length ? 'Changed and approved own figures' : 'Approved own figures', `${who}${changes.length ? `: ${changes.map(c => `${c.from ?? '—'} → ${c.to}`).join('; ')}` : ''}`.slice(0, 1000));
    return { ok: true, changed: changes.length };
  });
  notify.figuresChecked(p.id, l.employee_id, k, out.changed ? 'changed' : 'approve', note, u.name); // the employee is told by email
  return out;
}
// the monthly figures page: each person's answers per KPI (waiting / approved / sent back)
function reviewsFor(periodId, employeeIds) {
  if (!employeeIds.length) return {};
  const out = {};
  const links = db.prepare(`SELECT l.*, e.role_id FROM own_links l JOIN employees e ON e.id = l.employee_id WHERE l.period_id = ? AND l.employee_id IN (SELECT value FROM json_each(?))`).all(+periodId, JSON.stringify(employeeIds));
  for (const l of links) {
    const per = {};
    for (const k of kpiStates(l, l.role_id)) if (k.state !== 'empty') per[k.id] = { state: k.state, by: k.by, at: k.at, note: k.note,
      changes: k.state === 'approved' ? JSON.parse((reviewOf(l.id, k.id) || {}).changes || 'null') : null };
    out[l.employee_id] = per;
  }
  return out;
}
// a manager's Overview: KPIs their people sent that are waiting for them
function waitingFor(periodId, employeeIds) {
  const r = reviewsFor(periodId, employeeIds), list = [];
  for (const [emp, per] of Object.entries(r)) for (const [kpi, x] of Object.entries(per)) if (x.state === 'waiting') list.push({ employee: +emp, kpi: +kpi });
  return list;
}

// "Waiting for your approval" (17 Dec 2026: the CEO could not find who had sent figures): one line per person below this
// manager who sent KPIs that nobody has answered yet — name, role, which KPIs, when sent. direct = they report straight
// to this manager (theirs to approve); the others wait for their own line manager (anyone above may approve too).
function approvals(user, periodId) {
  const ids = user.team || [], direct = new Set(user.direct || []);
  if (!ids.length || !periodId) return [];
  const links = db.prepare(`SELECT l.*, e.name, e.staff_no, e.role_id, e.reports_to, r.name AS role, b.name AS boss FROM own_links l JOIN employees e ON e.id = l.employee_id
    LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN employees b ON b.id = e.reports_to
    WHERE l.period_id = ? AND e.active = 1 AND l.employee_id IN (SELECT value FROM json_each(?))`).all(+periodId, JSON.stringify(ids));
  const sentAt = db.prepare('SELECT MAX(f.updated_at) AS at FROM own_figures f JOIN measures m ON m.id = f.measure_id WHERE f.link_id = ? AND m.kpi_id = ?');
  const out = [];
  for (const l of links) {
    if (!l.role_id) continue;
    const ks = kpiStates(l, l.role_id), waiting = ks.filter(k => k.state === 'waiting');
    if (!waiting.length) continue;
    out.push({ id: l.employee_id, name: l.name, staff_no: l.staff_no, role: l.role, roleId: l.role_id, boss: l.boss, direct: direct.has(l.employee_id),
      kpis: waiting.map(k => ({ no: k.no, name: k.name })), of: ks.length, sent: waiting.map(k => (sentAt.get(l.id, k.id) || {}).at).filter(Boolean).sort().pop() || null });
  }
  return out.sort((a, b) => (b.direct - a.direct) || String(a.sent || '').localeCompare(String(b.sent || '')) || a.name.localeCompare(b.name));
}

module.exports = { approvals, pickSource, selfList, selfOpen, review, reviewsFor, waitingFor, list, make, stop, form, saveFigures, addFile, removeFile, fileOf, suggest, unsuggest, editWording, openSuggestions, suggestionDone, answers: answersAny, figuresFor };
