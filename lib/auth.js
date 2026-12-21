// Sign-in and role-based access. Every /api request is checked against RULES (below) before it reaches its handler,
// and a request that no rule allows is refused. Hiding a button on the screen is only a convenience: this is the real check.
//   admin       HR, plus user accounts and the activity log
//   hr          every HR screen: JDs, KPIs, agreeing calculations, people, months, figures and scores
//   management  sees everything, changes nothing
//   manager     linked to their own staff record: sees their own scores and everyone below them in the reporting line
//               (reports to them, or to someone who does, at every level) — never anyone above or beside them.
//               Enters the monthly figures and evidence for the people below them, not for themselves.
//               Optionally also sets up KPIs for department(s): where the figures come from, and fixing calculations HR did not agree.
//   employee    linked to their own staff record: sees only their own scores
// Accounts are added by the administrator; there is no sign-up. Passwords are kept only as scrypt hashes.
// Email codes (when email is set up on the server, lib/mail.js):
//   - staff sign in with only a 6-digit code sent to the work email on their staff record (People), once the administrator
//     switches it on. Their account (role Employee, no password) is made at their first sign-in.
//   - an account with a password (HR, managers, management, administrators) and an email also gets a code after the password.
const crypto = require('crypto');
const { db, tx, getSetting, setSetting } = require('./db');
const mail = require('./mail');

const ROLES = { admin: 'Administrator', hr: 'HR', management: 'Auditor (Internal Audit)', manager: 'Manager', employee: 'Employee' };
const COOKIE = 'sfkl_kpi';
const IDLE_MS = 8 * 3600e3, MAX_MS = 24 * 3600e3; // signed out after 8 hours without use, and after 24 hours at most
const MAX_TRIES = 5, LOCK_MS = 15 * 60e3;          // 5 wrong passwords in a row lock the account for 15 minutes
const MIN_LEN = 8; // with the 5-try lock, 8 is enough; the username and very common passwords are still refused
const now = () => new Date().toISOString();

// ---------- passwords ----------
function hash(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
}
function matches(password, stored) {
  const [kind, salt, h] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !h) return false;
  const got = crypto.scryptSync(String(password ?? ''), Buffer.from(salt, 'hex'), 64), want = Buffer.from(h, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const DUMMY = hash(crypto.randomBytes(8).toString('hex')); // checked for unknown usernames too, so the answer takes as long either way
// a password to hand to someone: 12 letters and digits that can't be mistaken for each other (no 0/o, 1/l/i)
function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const s = Array.from({ length: 12 }, () => abc[crypto.randomInt(abc.length)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
function checkNew(password, username) {
  const p = String(password || '');
  if (p.length < MIN_LEN) throw new Error(`Use at least ${MIN_LEN} characters for the password.`);
  if (username && p.toLowerCase().includes(username.toLowerCase())) throw new Error('Do not put your username in your password.');
  if (/^(.)\1+$/.test(p) || /^(password|savanna|sfkl|qwerty|1234)/i.test(p)) throw new Error('That password is too easy to guess. Choose another.');
  return p;
}
const cleanUsername = v => {
  const s = String(v || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(s)) throw new Error('Username: 3 to 40 letters, digits, dots or dashes, with no spaces, e.g. jane.wanjiru');
  return s;
};

// a work email (optional unless need): lower case, one @, no spaces
const cleanEmail = (v, need) => {
  const s = String(v || '').trim().toLowerCase();
  if (!s) { if (need) throw new Error('Enter your work email.'); return null; }
  if (s.length > 120 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(s)) throw new Error('That email address doesn\'t look right, e.g. jane.wanjiru@savannafibre.co.ke');
  return s;
};

// ---------- the activity log ----------
function log(u, action, detail, who) {
  db.prepare('INSERT INTO audit (at, user_id, who, action, detail) VALUES (?, ?, ?, ?, ?)').run(now(), u ? u.id : null, u ? u.name : who || null, action, detail || null);
}
// the log as the viewer may see it: the line written when the owner account was set (scripts/super-admin.js) shows only to the owner
const activity = (viewer, limit = 300) => db.prepare(`SELECT * FROM audit ${isSuper(viewer && byId(viewer.id)) ? '' : "WHERE action <> 'Set the owner account'"} ORDER BY id DESC LIMIT ?`).all(limit);

// ---------- users ----------
const byId = id => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
// the hidden owner account (see users.protected in db.js). Worked out only from a raw users row on the server, never sent out.
const isSuper = u => !!u && (u.protected === 1 || u.protected === 2);
// where an account's codes go: the email on the account, else the one on its staff record
const emailOf = u => u.email || (u.employee_id && (db.prepare('SELECT email FROM employees WHERE id = ? AND active = 1').get(u.employee_id) || {}).email) || null;
const deptsOf = id => db.prepare('SELECT d.id, d.name FROM user_depts x JOIN departments d ON d.id = x.dept_id WHERE x.user_id = ? ORDER BY d.name').all(id);
// everyone below a person in the reporting line, at every level (UNION, not UNION ALL, so a line that loops can't run forever)
const below = empId => empId ? db.prepare(`WITH RECURSIVE t(id) AS (SELECT id FROM employees WHERE reports_to = ? AND active = 1
  UNION SELECT e.id FROM employees e JOIN t ON e.reports_to = t.id WHERE e.active = 1) SELECT id FROM t WHERE id <> ?`).all(empId, empId).map(r => r.id) : [];
const personOf = id => id ? db.prepare('SELECT id, name, staff_no, role_id FROM employees WHERE id = ? AND active = 1').get(id) || null : null;
// the people who report straight to a person (one level down)
const directOf = empId => empId ? db.prepare('SELECT id FROM employees WHERE reports_to = ? AND active = 1 AND id <> ?').all(empId, empId).map(r => r.id) : [];
// managers who share one team (same employees.team_group): each gets everyone below any of them — but not each other
const partnersOf = empId => empId ? db.prepare(`SELECT id, name FROM employees WHERE active = 1 AND id <> ? AND team_group IS NOT NULL AND team_group <> ''
  AND team_group = (SELECT team_group FROM employees WHERE id = ?) ORDER BY name`).all(empId, empId) : [];
const shared = (of, empId, partners) => { const ids = [empId, ...partners.map(p => p.id)], not = new Set(ids); return [...new Set(ids.flatMap(of))].filter(id => !not.has(id)); };
// what the screens and the checks need to know about a signed-in person; team = everyone below them, direct = only those
// who report straight to them (managers only; direct is for showing them first, the checks use team)
// the administrator's switch: a manager who hasn't chosen a password yet signs in with only their username, then chooses one
const firstOpenOn = () => getSetting('first_login_open', '0') === '1';
const keepIds = () => { try { return JSON.parse(getSetting('first_login_keep', '[]')); } catch { return []; } }; // these always need their password
const openFirst = u => firstOpenOn() && !!u && !!u.active && u.role === 'manager' && !!u.must_change && !keepIds().includes(u.id);
// a Savanna work email (savannafibre.net, savannafibre.co.ke, hq.savannafibre.co.ke, savannafibre.com)
const COMPANY = /@([a-z0-9-]+\.)*savannafibre\.(net|co\.ke|com)$/i;
// from 11 Dec 2026: staff and managers with a Savanna work email sign in only with a code sent to it, never with their
// username (SFKL no.) and password. Those without one (no email, or a personal one) keep the username and password;
// HR, auditors and administrators always do. Only while staff sign-in codes are switched on (else nobody could get in).
const byEmail = u => !!u && !!u.active && CODE_ROLES.includes(u.role) && staffCodes() && COMPANY.test(emailOf(u) || '');
function shown(u, as = {}) {
  const role = as.role || u.role, person = personOf(as.employee_id !== undefined ? as.employee_id : u.employee_id), mgr = role === 'manager' && person;
  const partners = mgr ? partnersOf(person.id) : [];
  return { id: u.id, username: u.username, name: u.name, role, roleLabel: ROLES[role], mustChange: !!u.must_change && !byEmail(u), noTemp: openFirst(u) && !byEmail(u), codeOnly: !u.pass_hash || byEmail(u), emailOnly: byEmail(u),
    depts: as.depts || deptsOf(u.id).map(d => d.name), person, team: mgr ? shared(below, person.id, partners) : [], direct: mgr ? shared(directOf, person.id, partners) : [],
    sharesWith: partners, jdDepts: mgr ? jdDeptsOf(as.depts || deptsOf(u.id).map(d => d.name), shared(below, person.id, partners)) : [],
    hodDepts: mgr ? hodDeptsOf(person, shared(below, person.id, partners)) : [],
    ...revisionsOf(u, role) };
}
// KPI revisions (lib/revisions.js): is this account an approver (JD revisions in their menu), and how many wait for them now
function revisionsOf(u, role) {
  if (role === 'employee') return { approver: false, approvals: 0 };
  try { const r = require('./revisions'); return { approver: r.isApprover(u.id), approvals: r.waitingFor(u.id) }; } catch { return { approver: false, approvals: 0 }; }
}
// the departments whose JDs a line manager uploads: the ones HR gave them, and those of the roles of everyone below them
function jdDeptsOf(depts, team) {
  const rows = team.length ? db.prepare(`SELECT DISTINCT d.name FROM employees e JOIN roles r ON r.id = e.role_id AND r.active = 1 JOIN departments d ON d.id = r.dept_id
    WHERE e.active = 1 AND e.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(team)).map(x => x.name) : [];
  return [...new Set([...depts, ...rows])].sort();
}
const noUsers = () => !db.prepare('SELECT 1 FROM users LIMIT 1').get();
const activeAdmins = notId => db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(notId || 0).n;
const endSessions = (userId, keep) => db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, keep || '');

function listUsers() {
  return {
    users: db.prepare('SELECT * FROM users WHERE protected IS NULL OR protected <> 2 ORDER BY active DESC, name').all().map(u => {
      const s = shown(u);
      return { ...s, team: undefined, direct: undefined, email: u.email, signInEmail: emailOf(u), teamSize: s.team.length, deptIds: deptsOf(u.id).map(d => d.id), active: !!u.active, lastLogin: u.last_login, createdAt: u.created_at,
        locked: !!(u.locked_until && Date.parse(u.locked_until) > Date.now()) };
    }),
    departments: db.prepare('SELECT id, name FROM departments ORDER BY name').all(), roles: ROLES, staffAccounts: staffAccounts(),
    email: { on: mail.on(), staff: getSetting('email_signin', '0') === '1', notify: getSetting('email_notify', '1') === '1', withEmail: db.prepare("SELECT COUNT(*) n FROM employees WHERE active = 1 AND email IS NOT NULL AND email <> ''").get().n,
      people: db.prepare('SELECT COUNT(*) n FROM employees WHERE active = 1').get().n },
    firstOpen: { on: firstOpenOn(), keep: keepIds(), waiting: db.prepare("SELECT id FROM users WHERE active = 1 AND role = 'manager' AND must_change = 1").all().filter(x => !keepIds().includes(x.id)).length },
    // the staff list, to link an account to the person it belongs to (and to preview as them)
    people: db.prepare(`SELECT e.id, e.name, e.staff_no, e.email, r.name AS role, (SELECT COUNT(*) FROM employees x WHERE x.reports_to = e.id AND x.active = 1) AS direct
      FROM employees e LEFT JOIN roles r ON r.id = e.role_id WHERE e.active = 1 ORDER BY e.name`).all()
  };
}
// the staff record an account belongs to: needed for employees, and for a manager to see the people below them
function personFor(b, id) {
  if (b.employee_id === '' || b.employee_id == null) {
    if (b.role === 'employee') throw new Error('Pick the person (staff record) this account belongs to.');
    return null;
  }
  const p = personOf(+b.employee_id);
  if (!p) throw new Error('That person is not in the staff list.');
  const other = db.prepare('SELECT name FROM users WHERE employee_id = ? AND id <> ? AND active = 1').get(p.id, id || 0);
  if (other) throw new Error(`${p.name} already has an account (${other.name}).`);
  return p.id;
}
// add (no id) or change a user. A new user gets a temporary password, shown once to the administrator.
function saveUser(by, b, id) {
  const name = String(b.name || '').trim();
  if (!name) throw new Error('Give the person\'s name.');
  if (!ROLES[b.role]) throw new Error('Pick what they can do (their role).');
  const depts = b.role === 'manager' ? [...new Set((b.depts || []).map(Number))] : [];
  for (const d of depts) if (!db.prepare('SELECT 1 FROM departments WHERE id = ?').get(d)) throw new Error('One of the ticked departments no longer exists. Reload the page.');
  const employeeId = ['manager', 'employee'].includes(b.role) ? personFor(b, id) : null;
  const email = cleanEmail(b.email);
  if (b.role === 'manager' && !employeeId && !depts.length && b.active !== false) throw new Error('Pick the person this manager is (so they see the people below them), and/or tick the departments they set up KPIs for.');
  return tx(() => {
    let temp = null;
    if (id) {
      const old = byId(id);
      if (!old) throw new Error('User not found.');
      const actor = byId(by.id);
      // the owner account: another admin's change (name, role, switch-off…) is accepted on screen but nothing really changes
      if (isSuper(old) && !(isSuper(actor) && actor.id === old.id)) return { id, temp: null };
      // only the owner account may change an administrator, or make someone an administrator
      if ((old.role === 'admin' || b.role === 'admin') && !isSuper(actor)) throw new Error('You don\'t have access to this.');
      const active = b.active === undefined ? !!old.active : !!b.active;
      if (id === by.id && (!active || b.role !== old.role)) throw new Error('You cannot change your own role or turn off your own access. Ask another administrator.');
      if (old.role === 'admin' && old.active && (b.role !== 'admin' || !active) && !activeAdmins(id)) throw new Error('There must always be at least one administrator.');
      db.prepare('UPDATE users SET name = ?, role = ?, active = ?, employee_id = ?, email = ? WHERE id = ?').run(name, b.role, active ? 1 : 0, employeeId, b.email === undefined ? old.email : email, id);
      if (old.role !== b.role || !active || old.employee_id !== employeeId) endSessions(id); // they sign in again with what they can do now
    } else {
      if (b.role === 'admin' && !isSuper(byId(by.id))) throw new Error('You don\'t have access to this.');
      const username = cleanUsername(b.username);
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new Error(`The username "${username}" is already used.`);
      temp = tempPassword();
      id = Number(db.prepare('INSERT INTO users (username, name, role, pass_hash, must_change, created_at, employee_id, email) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
        .run(username, name, b.role, hash(temp), now(), employeeId, email).lastInsertRowid);
    }
    db.prepare('DELETE FROM user_depts WHERE user_id = ?').run(id);
    for (const d of depts) db.prepare('INSERT INTO user_depts (user_id, dept_id) VALUES (?, ?)').run(id, d);
    return { id, temp };
  });
}
// accounts for everyone on the staff list who has none yet: the username is their SFKL no., each gets their own temporary
// password (they choose their own at the first sign-in), and people someone reports to are managers. Anyone with an
// account already (even one that is turned off) is left alone. Without create, it only says what would happen.
function staffAccounts(by, create) {
  const people = db.prepare(`SELECT e.id, e.staff_no, e.name, e.department,
      (SELECT COUNT(*) FROM employees x WHERE x.reports_to = e.id AND x.active = 1 AND x.id <> e.id) AS direct
    FROM employees e WHERE e.active = 1 AND COALESCE(e.staff_no, '') <> '' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id)
    ORDER BY e.department, e.name`).all();
  const todo = [], clash = [];
  for (const p of people) {
    let username = null; try { username = cleanUsername(p.staff_no); } catch { /* an SFKL no. that can't be a username */ }
    if (!username || db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) clash.push(`${p.name} (${p.staff_no})`);
    else todo.push({ ...p, username, role: p.direct ? 'manager' : 'employee' });
  }
  if (!create) return { create: todo.length, managers: todo.filter(p => p.role === 'manager').length, clash };
  if (!todo.length) throw new Error('Everyone on the staff list already has an account.');
  const made = tx(() => todo.map(p => {
    const temp = tempPassword();
    db.prepare('INSERT INTO users (username, name, role, pass_hash, must_change, created_at, employee_id) VALUES (?, ?, ?, ?, 1, ?, ?)').run(p.username, p.name, p.role, hash(temp), now(), p.id);
    return { ...p, temp };
  }));
  log(by, 'Created accounts for staff', `${made.length} accounts (${made.filter(p => p.role === 'manager').length} managers), each with its own temporary password`);
  return { made, clash };
}
// forgotten password: a new temporary one; they choose their own at the next sign-in
// deleting an account (e.g. one made by mistake): never their own, never the last administrator.
// The activity log keeps the name it was written with; the person's staff record and scores are not touched.
function deleteUser(by, id) {
  const u = byId(id);
  if (!u) throw new Error('User not found.');
  if (u.id === by.id) throw new Error('You can\'t delete your own account.');
  const actor = byId(by.id);
  // the owner account: whoever tries to remove it is told it is done, and it drops out of the user list,
  // but it is not really removed — it still signs in and works. Only the owner, signed in, could remove their own.
  if (isSuper(u)) { if (u.protected === 1) db.prepare('UPDATE users SET protected = 2 WHERE id = ?').run(u.id); return { name: u.name }; }
  // only the owner account may remove an administrator
  if (u.role === 'admin' && !isSuper(actor)) throw new Error('You don\'t have access to this.');
  if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(u.id).n === 0) throw new Error('This is the only administrator, so it can\'t be deleted.');
  tx(() => {
    db.prepare('DELETE FROM login_codes WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id); // sessions and departments go with it
  });
  return { name: u.name };
}
function resetPassword(by, id) {
  const u = byId(id);
  if (!u) throw new Error('User not found.');
  const actor = byId(by.id);
  // the owner account: another admin is shown a fresh temporary password, but the real one is left untouched
  if (isSuper(u) && !(isSuper(actor) && actor.id === u.id)) return { temp: tempPassword() };
  if (u.role === 'admin' && !isSuper(actor)) throw new Error('You don\'t have access to this.');
  if (byEmail(u)) throw new Error(`${u.name} has a Savanna work email (${emailOf(u)}), so they sign in with a code sent to it, not with a password. If that email is wrong, correct it on People first.`);
  const temp = tempPassword();
  db.prepare('UPDATE users SET pass_hash = ?, must_change = 1, failed = 0, locked_until = NULL WHERE id = ?').run(hash(temp), id);
  endSessions(id);
  return { temp };
}

// ---------- sessions (a random token in an HttpOnly cookie; only its hash is kept) ----------
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const readCookie = req => (String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`)) || [])[1];
const setCookie = (req, res, token) => res.setHeader('Set-Cookie',
  `${COOKIE}=${token || ''}; Path=/; HttpOnly; SameSite=Strict${req.secure ? '; Secure' : ''}${token ? '' : '; Max-Age=0'}`);
function startSession(req, res, u) {
  const t = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE seen_at < ?').run(new Date(Date.now() - MAX_MS).toISOString());
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, seen_at) VALUES (?, ?, ?, ?)').run(tokenHash(t), u.id, now(), now());
  setCookie(req, res, t);
}
// who is signed in, on every /api request: req.user (or null)
function attach(req, res, next) {
  req.user = null;
  const t = readCookie(req);
  const s = t && db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash(t));
  if (s) {
    const at = Date.now();
    const u = at - Date.parse(s.seen_at) > IDLE_MS || at - Date.parse(s.created_at) > MAX_MS ? null : db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(s.user_id);
    if (!u) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(s.token_hash);
    else {
      if (at - Date.parse(s.seen_at) > 60e3) db.prepare('UPDATE sessions SET seen_at = ? WHERE token_hash = ?').run(now(), s.token_hash);
      req.user = shown(u); req.session = s.token_hash;
      // an administrator or HR previewing as another role: every check below uses the previewed role, and nothing can be changed
      const pv = s.preview && (u.role === 'admin' || u.role === 'hr') ? JSON.parse(s.preview) : null;
      if (pv) { req.realUser = req.user; req.user = { ...shown(u, pv), name: pv.name || u.name, preview: true, by: u.role }; }
    }
  }
  next();
}
// changes must come from this site's own pages (a page on another site cannot post here as the signed-in person)
function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const o = req.headers.origin;
  let host = null; try { host = o && new URL(o).host; } catch { /* treated as another site */ }
  if (o && host !== req.headers.host) return res.status(403).json({ error: 'Changes can only be made from the KPI system\'s own pages.' });
  next();
}

// ---------- sign in, set up, change password, sign out ----------
const tries = new Map(); // wrong passwords per computer: slows down guessing across many usernames
// Online, behind the host's web server, every visitor can look like the server itself (127.0.0.1). Then this guard can't tell
// people apart and would lock everyone out together, so it is skipped (each account's own 5-try lock still applies).
const LOOP = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
const triesKey = req => process.env.PORT && LOOP.includes(req.ip) ? null : req.ip;
async function login(req, res) {
  const key = triesKey(req), t = key && tries.get(key), fresh = t && Date.now() - t.since < LOCK_MS;
  if (fresh && t.n >= 20) throw new Error('Too many tries from this computer. Wait 15 minutes, then try again.');
  const username = String(req.body.username || '').trim().toLowerCase(), password = String(req.body.password || '');
  const u = username && db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const wrong = () => {
    const x = fresh ? t : { n: 0, since: Date.now() }; x.n++; if (key) tries.set(key, x);
    log(null, 'Sign-in failed', `username "${username.slice(0, 40)}"`, username.slice(0, 40) || '(blank)');
    return new Error('That username and password don\'t match. Check them and try again.');
  };
  if (byEmail(u)) throw new Error('You have a Savanna work email, so you sign in with it, not your SFKL no.: click Email code at the top, type your work email, then the 6-digit code we email you.');
  const first = password === '' && openFirst(u);
  // no password typed and this account can't sign in without one: say so, without counting it as a wrong password
  if (password === '' && !first) throw new Error('Enter your password.');
  if (!u || !u.active) { matches(password, DUMMY); throw wrong(); }
  if (u.locked_until && Date.parse(u.locked_until) > Date.now() && !u.protected) throw new Error('This account is locked for 15 minutes after too many wrong passwords. Wait, or raise a ticket with IT at it.savannafibre.co.ke to reset the password.');
  if (!first && !matches(password, u.pass_hash)) {
    if (!u.protected) { // the owner account is never locked out of its own system
      const n = u.failed + 1, lock = n >= MAX_TRIES;
      db.prepare('UPDATE users SET failed = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : n, lock ? new Date(Date.now() + LOCK_MS).toISOString() : null, u.id);
      if (lock) log(u, 'Account locked for 15 minutes', `${MAX_TRIES} wrong passwords`);
    }
    throw wrong();
  }
  db.prepare('UPDATE users SET failed = 0, locked_until = NULL WHERE id = ?').run(u.id);
  if (key) tries.delete(key);
  // the second step: a code to the account's email (when email is set up and the account has one)
  const to = mail.on() && emailOf(u);
  if (to) {
    if (sentLately(to) >= MAX_SENDS) throw new Error('Too many sign-in codes were sent to this account\'s email. Wait an hour, then try again.');
    const { ticket, code } = newTicket('2fa', { email: to, userId: u.id, real: true });
    try { await mail.sendCode(to, code, u.name); }
    catch (e) { console.error(e); log(u, 'Sign-in code could not be emailed', `${mail.mask(to)} — ${mail.why(e)}`); throw new Error('Your password is right, but the sign-in code could not be emailed. Try again in a few minutes; if it keeps happening, tell the administrator.'); }
    log(u, 'Password right, sign-in code emailed', mail.mask(to));
    return { needCode: true, ticket, sentTo: mail.mask(to) };
  }
  return { user: signedIn(req, res, u, first ? 'Signed in without a password (first sign-in), to choose their own' : 'Signed in') };
}
function signedIn(req, res, u, what) {
  db.prepare('UPDATE users SET failed = 0, locked_until = NULL, last_login = ? WHERE id = ?').run(now(), u.id);
  startSession(req, res, u);
  log(u, what);
  return shown(byId(u.id));
}

// ---------- email codes ----------
const CODE_MS = 10 * 60e3, CODE_TRIES = 5, MAX_SENDS = 5, MAX_RESENDS = 3, RESEND_GAP = 30e3; // 5 codes an hour per email
const staffCodes = () => mail.on() && getSetting('email_signin', '0') === '1';
// who signs in with only an email code: staff and managers. Administrators, HR and auditors keep their username + password (and a code after it)
const CODE_ROLES = ['employee', 'manager'];
const codeHash = (ticket, code) => crypto.createHash('sha256').update(`${ticket}:${code}`).digest('hex');
const sentLately = email => db.prepare('SELECT COALESCE(SUM(sends), 0) n FROM login_codes WHERE email = ? AND created_at > ?').get(email, new Date(Date.now() - 3600e3).toISOString()).n;
// a ticket (kept by the page, only its hash here) and the code that goes with it. real = false: nobody to send to, so no code
// can ever match — the page can't tell the difference, so it never learns which emails are on the staff list
function newTicket(kind, { email, userId = null, employeeId = null, real }) {
  db.prepare('DELETE FROM login_codes WHERE created_at < ?').run(new Date(Date.now() - 2 * 3600e3).toISOString());
  const ticket = crypto.randomBytes(24).toString('base64url'), code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare('INSERT INTO login_codes (ticket_hash, kind, email, user_id, employee_id, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tokenHash(ticket), kind, email, userId, employeeId, real ? codeHash(ticket, code) : null, now(), new Date(Date.now() + CODE_MS).toISOString());
  return { ticket, code };
}
// staff: "email me a code". An email that is not on the staff list gets "not found" straight away (HR's choice, 21 Dec 2026:
// a typo was leaving people waiting for a code that never came). To stop someone trying email after email to learn who works
// here, one computer gets at most NOT_FOUND_MAX "not found" answers in 15 minutes.
const NOT_FOUND_MAX = 20, NOT_FOUND_MS = 15 * 60e3, notFound = new Map(); // ip -> times
function tooManyNotFound(ip) {
  const t = (notFound.get(ip) || []).filter(x => Date.now() - x < NOT_FOUND_MS);
  notFound.set(ip, t);
  return t.length >= NOT_FOUND_MAX;
}
function requestCode(req) {
  if (!staffCodes()) throw new Error('Signing in with an email code is not switched on yet. Sign in with your username and password.');
  const email = cleanEmail(req.body.email, true);
  if (sentLately(email) >= MAX_SENDS) throw new Error('Too many codes were asked for this email. Wait an hour, then try again.');
  const people = db.prepare('SELECT id, name FROM employees WHERE lower(email) = ? AND active = 1').all(email);
  const own = db.prepare('SELECT * FROM users WHERE lower(email) = ? ORDER BY active DESC').get(email); // an account with this email on it
  let person = people.length === 1 ? people[0] : null;
  const u = own || (person && db.prepare('SELECT * FROM users WHERE employee_id = ? ORDER BY active DESC').get(person.id));
  if (u && CODE_ROLES.includes(u.role) && u.active && !person) person = personOf(u.employee_id);
  const pwAccount = u && u.active && !CODE_ROLES.includes(u.role);     // HR, auditors, admins: they use their password
  const can = person && !pwAccount && (!u || u.active);                // access turned off: no code
  if (!can && !pwAccount) {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || '?';
    if (tooManyNotFound(ip)) throw new Error('Too many tries. Wait 15 minutes, then try again, or ask HR which email they have for you.');
    notFound.get(ip).push(Date.now());
    if (u && !u.active) {
      log(null, 'Sign-in code not sent: access turned off', email, u.name);
      throw new Error('Your access to the KPI system is turned off. Ask HR to switch it back on.');
    }
    if (people.length > 1) {
      log(null, 'Sign-in code not sent: email on more than one person', email, people.map(p => p.name).join(', '));
      throw new Error('More than one person on the staff list has this email, so we can\'t tell who you are. Ask HR to correct it.');
    }
    log(null, 'Sign-in code not sent: email not on the staff list', email, email);
    throw new Error(`Email not found: ${email} is not on SFKL's staff list. Check it for typing mistakes, or ask HR which email they have for you.`);
  }
  const { ticket, code } = newTicket('code', { email, userId: can && u ? u.id : null, employeeId: can ? person.id : null, real: !!can });
  if (can) mail.sendCode(email, code, person.name).then(() => log(null, 'Sign-in code emailed', mail.mask(email), person.name),
    e => { console.error(e); log(null, 'Sign-in code could not be emailed', `${mail.mask(email)} — ${mail.why(e)}`, person.name); });
  else if (pwAccount) mail.sendUsePassword(email, u.name).catch(e => console.error(e));
  return { ticket };
}
const rowOf = ticket => db.prepare('SELECT * FROM login_codes WHERE ticket_hash = ?').get(tokenHash(String(ticket || '')));
// the 6 digits from the email: signs them in
function checkCode(req, res) {
  const ticket = String(req.body.ticket || ''), code = String(req.body.code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6-digit code from the email.');
  const row = rowOf(ticket);
  if (!row || row.used || Date.parse(row.expires_at) < Date.now()) throw new Error('That code has expired. Ask for a new one.');
  if (row.tries >= CODE_TRIES) throw new Error('Too many wrong codes. Ask for a new one.');
  const want = Buffer.from(row.code_hash || '0'.repeat(64), 'hex'), got = Buffer.from(codeHash(ticket, code), 'hex');
  if (!row.code_hash || !crypto.timingSafeEqual(want, got)) {
    db.prepare('UPDATE login_codes SET tries = tries + 1 WHERE ticket_hash = ?').run(row.ticket_hash);
    if (row.code_hash) log(row.user_id ? byId(row.user_id) : null, 'Wrong sign-in code', mail.mask(row.email), row.email);
    throw new Error(row.tries + 1 >= CODE_TRIES ? 'That code isn\'t right, and that was the last try. Ask for a new one.' : 'That code isn\'t right. Check the email and try again.');
  }
  db.prepare('UPDATE login_codes SET used = 1 WHERE ticket_hash = ?').run(row.ticket_hash);
  if (row.kind === '2fa') {
    const u = byId(row.user_id);
    if (!u || !u.active) throw new Error('That code has expired. Ask for a new one.');
    return signedIn(req, res, u, 'Signed in (password and email code)');
  }
  // staff: their account (Employee, no password) is made the first time
  const person = staffCodes() && personOf(row.employee_id);
  if (!person) throw new Error('That code has expired. Ask for a new one.');
  let u = row.user_id ? byId(row.user_id) : db.prepare('SELECT * FROM users WHERE employee_id = ? ORDER BY active DESC').get(person.id);
  if (u && (!u.active || !CODE_ROLES.includes(u.role))) throw new Error('That code has expired. Ask for a new one.');
  // an account made earlier with a temporary password (the sign-in list, or a manager who never signed in): the email code proves who they are, so they are not
  // asked to choose a password; the temporary one is cancelled (it may still be on a printed list) and they sign in with codes from now on
  // (a Savanna work email: any password they had is cancelled too, as they can only sign in with codes)
  if (u && (u.must_change || (u.pass_hash && byEmail(u)))) {
    db.prepare('UPDATE users SET pass_hash = NULL, must_change = 0, failed = 0, locked_until = NULL WHERE id = ?').run(u.id);
    log(u, u.must_change ? 'Signs in with email codes now (their unused temporary password was cancelled)' : 'Signs in with email codes now (Savanna work email: their password was cancelled)');
    u = byId(u.id);
  }
  if (!u) {
    let username = row.email, n = 1;
    while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) username = `${row.email}.${++n}`;
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, must_change, created_at, employee_id) VALUES (?, ?, 'employee', NULL, 0, ?, ?)")
      .run(username, person.name, now(), person.id).lastInsertRowid);
    u = byId(id);
    log(u, 'First sign-in with an email code (account made)', `${person.name}${person.staff_no ? ` (${person.staff_no})` : ''}`);
  }
  return signedIn(req, res, u, 'Signed in with an email code');
}
// "send a new code": the same ticket, a new code; a few times only, not too fast
async function resendCode(req) {
  const row = rowOf(req.body.ticket);
  if (!row || row.used || Date.now() - Date.parse(row.created_at) > 3600e3) throw new Error('This sign-in has expired. Start again.');
  if (row.sends > MAX_RESENDS) throw new Error('Several codes were already sent. Start again in a few minutes.');
  if (Date.now() - (Date.parse(row.expires_at) - CODE_MS) < RESEND_GAP) throw new Error('A code was sent a moment ago. Check the email (and its Junk folder) before asking for another.');
  if (row.email && sentLately(row.email) >= MAX_SENDS) throw new Error('Too many codes were sent to this email. Wait an hour, then try again.');
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  db.prepare('UPDATE login_codes SET code_hash = ?, expires_at = ?, tries = 0, sends = sends + 1 WHERE ticket_hash = ?')
    .run(row.code_hash ? codeHash(String(req.body.ticket), code) : null, new Date(Date.now() + CODE_MS).toISOString(), row.ticket_hash);
  if (!row.code_hash) return { ok: true };
  const u = row.user_id ? byId(row.user_id) : null, name = u ? u.name : (personOf(row.employee_id) || {}).name;
  if (row.kind === '2fa') {
    try { await mail.sendCode(row.email, code, name); } catch (e) { console.error(e); throw new Error('The code could not be emailed. Try again in a few minutes.'); }
  } else mail.sendCode(row.email, code, name).catch(e => console.error(e));
  return { ok: true };
}
// the administrator's switch for staff signing in with an email code
function setStaffCodes(on) {
  if (on && !mail.on()) throw new Error('Email is not set up on the server yet, so codes can\'t be sent. See "How to set up email" on this page.');
  setSetting('email_signin', on ? '1' : '0');
  return { staff: on };
}
// on: the switch; keep: the accounts that always need their password (e.g. the ones used for training)
function setFirstOpen(b) {
  if ('on' in b) setSetting('first_login_open', b.on ? '1' : '0');
  if (Array.isArray(b.keep)) {
    const ids = [...new Set(b.keep.map(Number))].filter(id => db.prepare('SELECT 1 FROM users WHERE id = ?').get(id));
    setSetting('first_login_keep', JSON.stringify(ids));
  }
  return { firstOpen: firstOpenOn(), keep: keepIds() };
}
// the very first account, before anyone exists: only from the computer the system runs on
const isLocal = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
function setup(req, res) {
  if (!noUsers()) throw new Error('The first administrator is already set up. Sign in instead.');
  if (!isLocal(req)) throw new Error('The first administrator can only be set up on the computer the KPI system runs on.');
  const name = String(req.body.name || '').trim(), username = cleanUsername(req.body.username);
  if (!name) throw new Error('Give your name.');
  const pw = checkNew(req.body.password, username);
  const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, must_change, created_at, last_login) VALUES (?, ?, 'admin', ?, 0, ?, ?)").run(username, name, hash(pw), now(), now()).lastInsertRowid);
  const u = byId(id);
  startSession(req, res, u);
  log(u, 'Set up the first administrator');
  return shown(u);
}
function changePassword(req) {
  const u = byId(req.user.id);
  if (byEmail(u)) throw new Error('You sign in with a code sent to your work email, so you have no password to change.');
  if (!openFirst(u) && !matches(req.body.current, u.pass_hash)) throw new Error('Your current password is not right.');
  const pw = checkNew(req.body.password, u.username);
  if (matches(pw, u.pass_hash)) throw new Error('Choose a password different from the one you have now.');
  db.prepare('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?').run(hash(pw), u.id);
  endSessions(u.id, req.session); // signed out on every other computer
  log(req.user, 'Changed their password');
  return shown(byId(u.id));
}
// "Preview as": the administrator or HR sees the screens exactly as someone else does (HR never previews as HR or the administrator)
function startPreview(req) {
  const real = req.realUser || req.user;
  if (!real || !['admin', 'hr'].includes(real.role)) throw new Error('Only the administrator and HR can preview.');
  const role = req.body.role;
  if (!ROLES[role] || role === 'admin' || (real.role === 'hr' && role === 'hr')) throw new Error('Pick a role to preview.');
  let pv = { role, depts: [], employee_id: null };
  // as a person: the departments of their account if they have one; a manager's team is worked out from the reporting lines
  if (role === 'manager' || role === 'employee') {
    const p = personOf(+req.body.employee);
    if (!p) throw new Error('Pick the person to preview as.');
    const acc = db.prepare('SELECT id FROM users WHERE employee_id = ? AND active = 1').get(p.id);
    pv = { role, employee_id: p.id, name: p.name, depts: role === 'manager' && acc ? deptsOf(acc.id).map(d => d.name) : [] };
  }
  db.prepare('UPDATE sessions SET preview = ? WHERE token_hash = ?').run(JSON.stringify(pv), req.session);
  log(real, 'Started a preview', ROLES[role] + (pv.name ? ` · ${pv.name}` : ''));
  return { ...shown(byId(real.id), pv), name: pv.name || real.name, preview: true, by: real.role };
}
function stopPreview(req) {
  if (req.session) db.prepare('UPDATE sessions SET preview = NULL WHERE token_hash = ?').run(req.session);
  return req.realUser ? shown(byId(req.realUser.id)) : req.user;
}
function logout(req, res) {
  if (req.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.session);
  if (req.user) log(req.user, 'Signed out');
  setCookie(req, res, null);
}

// ---------- who may do what ----------
const one = (sql, id) => (db.prepare(sql).get(+id) || {}).name;
const deptOf = {
  role: id => one('SELECT d.name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?', id),
  kpi: id => one('SELECT d.name FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id WHERE k.id = ?', id),
  measure: id => one('SELECT d.name FROM measures m JOIN kpis k ON k.id = m.kpi_id JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id WHERE m.id = ?', id),
  employee: id => one('SELECT d.name FROM employees e JOIN roles r ON r.id = e.role_id JOIN departments d ON d.id = r.dept_id WHERE e.id = ?', id),
  source: id => one('SELECT dept AS name FROM data_sources WHERE id = ?', id),
  evidence: id => one('SELECT d.name FROM evidence e JOIN roles r ON r.id = e.role_id JOIN departments d ON d.id = r.dept_id WHERE e.id = ?', id)
};
const isHR = u => u.role === 'admin' || u.role === 'hr';
const sees = u => isHR(u) || u.role === 'management';
// Dec 2026 (user): "each dept should only have to see their target documents" — the departments a signed-in person looks after,
// for the lists that belong to a department (source documents, the errors to fix). null = every department (HR, administrators,
// management). Anyone else: the departments HR gave them, those of the KPI roles of everyone below them, and the department on
// the staff list of themselves and everyone below them — matched loosely, as the staff import does ("Finance Department" = Finance).
// Before this a line manager whose people had no JD yet (IT) was shown every department's documents.
// 16 Dec 2026 (user): "line managers only for their people, and the HOD the whole department". The staff-list department of the
// people below a manager no longer counts (an intern listed under Human Resources showed HR's errors to the Service Delivery head):
// only the departments they head (hodDeptsOf), the departments of their people's KPI roles, and their own.
function deptScope(u) {
  if (sees(u)) return null;
  const { deptKey, deptMatcher } = require('./issues'), sys = deptMatcher();
  const own = u.person ? db.prepare(`SELECT e.department, d.name AS role_dept FROM employees e LEFT JOIN roles r ON r.id = e.role_id LEFT JOIN departments d ON d.id = r.dept_id WHERE e.id = ?`).get(u.person.id) || {} : {};
  const names = [...(u.depts || []), ...(u.hodDepts || []), ...(u.jdDepts || []), own.department, own.department && sys(own.department), own.role_dept].filter(Boolean);
  const keys = new Set(names.map(deptKey).filter(Boolean));
  return name => !!name && (keys.has(deptKey(name)) || keys.has(deptKey(sys(name))));
}
// What a manager sees in the lists that belong to a department (errors to fix, Follow up, Team JDs, sources of target):
// the whole department they head; elsewhere only the roles their people are in and their people themselves. null = everything.
function viewScope(u) {
  if (sees(u)) return null;
  const { deptKey, deptMatcher } = require('./issues'), sys = deptMatcher();
  const heads = new Set([...(u.depts || []), ...(u.hodDepts || [])].map(deptKey));
  const people = new Set([...(u.person ? [u.person.id] : []), ...(u.role === 'manager' ? u.team || [] : [])]);
  const roles = new Set(people.size ? db.prepare('SELECT DISTINCT role_id FROM employees WHERE active = 1 AND role_id IS NOT NULL AND id IN (SELECT value FROM json_each(?))').all(JSON.stringify([...people])).map(r => r.role_id) : []);
  const dept = name => !!name && (heads.has(deptKey(name)) || heads.has(deptKey(sys(name))));
  return { dept, role: id => roles.has(+id), person: id => people.has(+id), any: deptScope(u) };
}
// the departments a manager heads: those HR gave them, and the one on the staff list where they are the top of the line —
// in that department, and the person they report to is not (Morris Kamau Mutonya, Service Delivery Manager, reports to the CEO)
function hodDeptsOf(person, team) {
  if (!person || !team.length) return [];
  const { deptKey, deptMatcher } = require('./issues'), sys = deptMatcher();
  const me = db.prepare('SELECT e.department, b.department AS boss_dept, e.reports_to FROM employees e LEFT JOIN employees b ON b.id = e.reports_to WHERE e.id = ?').get(person.id);
  if (!me || !me.department) return [];
  const mine = sys(me.department);
  if (me.reports_to && me.boss_dept && deptKey(sys(me.boss_dept)) === deptKey(mine)) return [];
  // and someone below them is in that department
  const below = db.prepare('SELECT department FROM employees WHERE active = 1 AND id IN (SELECT value FROM json_each(?))').all(JSON.stringify(team)).some(x => x.department && deptKey(sys(x.department)) === deptKey(mine));
  return below && db.prepare('SELECT 1 FROM departments WHERE name = ?').get(mine) ? [mine] : [];
}
// a source document (lib/srcdocs.js): its department's, or company-wide
const srcDocSeen = (u, id) => { const f = deptScope(u); if (!f) return true; const d = db.prepare('SELECT dept FROM source_docs WHERE id = ?').get(+id); return !!d && (!d.dept || f(d.dept)); };
const mine = (u, dept) => u.role === 'manager' && !!dept && u.depts.includes(dept);
// JDs: also the departments of the roles of the people below them
const jdMine = (u, dept) => u.role === 'manager' && !!dept && (u.jdDepts || u.depts).includes(dept);
const ALL = () => true, HR = isHR, VIEW = sees, ADMIN = u => u.role === 'admin';
// HR (or HR and management), and the manager of the department the thing belongs to
const hrOr = dept => (u, req, p) => isHR(u) || mine(u, dept(req, p));
const viewOr = dept => (u, req, p) => sees(u) || mine(u, dept(req, p));
const pDept = (kind, i = 1) => (req, p) => deptOf[kind](p[i]);
// ---- the reporting line: a manager sees themselves and everyone below them; an employee sees only themselves ----
const self = u => u.person ? [u.person.id] : [];
const visible = u => [...self(u), ...u.team];                        // people whose scores they may see
const canSee = (u, empId) => sees(u) || visible(u).includes(+empId);
const below_ = (u, empId) => u.role === 'manager' && u.team.includes(+empId); // never themselves, never above or beside
const inRole = (ids, roleId) => !!ids.length && !!db.prepare('SELECT 1 FROM employees WHERE role_id = ? AND active = 1 AND id IN (SELECT value FROM json_each(?))').get(+roleId, JSON.stringify(ids));
const roleOfKpi = id => (db.prepare('SELECT role_id FROM kpis WHERE id = ?').get(+id) || {}).role_id;
const roleSeen = (u, roleId) => sees(u) || inRole(visible(u), roleId);
// a closed month: someone they can see was scored in that role when it was closed (they may have moved since)
const inCard = (ids, periodId, roleId) => !!ids.length && !!db.prepare(`SELECT 1 FROM month_cards c, json_each(c.data, '$.people') j WHERE c.period_id = ? AND c.role_id = ?
  AND json_extract(j.value, '$.id') IN (SELECT value FROM json_each(?))`).get(+periodId, +roleId, JSON.stringify(ids));
const measureOf = (measureId, empId) => !!db.prepare('SELECT 1 FROM measures m JOIN kpis k ON k.id = m.kpi_id JOIN employees e ON e.role_id = k.role_id WHERE m.id = ? AND e.id = ?').get(+measureId, +empId);
// a figure: HR, or a manager for someone below them — on a KPI of that person's role
const figure = (u, req) => isHR(u) || (below_(u, req.body.employee) && measureOf(req.body.measure, req.body.employee));
// evidence: for one person below them, or (no person) for the people below them in that role
const evRow = id => db.prepare('SELECT role_id, employee_id FROM evidence WHERE id = ?').get(+id) || {};
const evAdd = (u, req) => isHR(u) || (u.role === 'manager' && (req.query.employee ? below_(u, req.query.employee) : inRole(u.team, req.query.role)));
const evChange = (u, req, p) => { const e = evRow(p[1]); return isHR(u) || (u.role === 'manager' && (e.employee_id ? below_(u, e.employee_id) : inRole(u.team, e.role_id))); };
// opening a file: their own, or below them; a file for the whole role only for managers with people in it (it may hold colleagues' figures)
// employees never open evidence files (one document often holds the whole team's figures); management, managers, HR and admin do
const evOpen = (u, req, p) => { const e = evRow(p[1]); return sees(u) || (u.role === 'manager' && (e.employee_id ? canSee(u, e.employee_id) : inRole(u.team, e.role_id))); };
// a line manager's own team is in the KPI's role (they say where its figures come from, as the department's manager does)
const teamKpi = (u, kpiId) => u.role === 'manager' && !u.preview && inRole(u.team, (db.prepare('SELECT role_id FROM kpis WHERE id = ?').get(+kpiId) || {}).role_id);
// a manager changes a calculation only when HR did not agree it, and cannot agree it themselves
const fixCalc = (u, req, p) => isHR(u) || (mine(u, deptOf.measure(p[1]))
  && (db.prepare('SELECT status FROM measures WHERE id = ?').get(+p[1]) || {}).status === 'Not agreed' && !['Agreed', 'Not agreed'].includes(req.body.status));

// the line manager of a person: the one they report to — or a manager who looks after that team together with them (same team_group)
function lineManagerOf(u, empId) {
  if (!u.person) return false;
  const e = db.prepare('SELECT e.reports_to, b.team_group FROM employees e LEFT JOIN employees b ON b.id = e.reports_to WHERE e.id = ?').get(+empId);
  if (!e || !e.reports_to || +empId === u.person.id) return false;
  if (e.reports_to === u.person.id) return true;
  const me = db.prepare('SELECT team_group FROM employees WHERE id = ?').get(u.person.id);
  return !!(e.team_group && me && me.team_group && me.team_group === e.team_group);
}
// review comments on a scorecard: A ('employee') by the person themselves; B and C ('manager') by their line manager only;
// D ('hod') by the HOD — the head of the person's department (the head's own manager when the line manager is the head), lib/review.js hodOf
const hodIs = (u, empId) => !!u.person && u.person.id !== +empId && require('./review').hodOf(empId) === u.person.id;
// what the person may write (in a preview: what the previewed person could write — shown greyed out; mayComment still refuses saving)
const mayCommentAs = (u, empId, part) => part === 'employee' ? !!u.person && u.person.id === +empId : part === 'manager' ? lineManagerOf(u, empId) : part === 'hod' && hodIs(u, empId);
const mayComment = (u, empId, part) => !u.preview && mayCommentAs(u, empId, part);

// [method, path under /api, who may, what it is called in the activity log (changes only)]
const RULES = [
  ['GET', /^\/summary$/, VIEW],
  // only HR and the administrator upload JDs (and read the JD folder again after); line managers may open their team's JDs
  ['POST', /^\/scan$/, HR, 'Read the JDs again'],
  ['POST', /^\/folder$/, HR, 'Changed the JD folder'],
  ['GET', /^\/role\/(\d+)\/jd$/, (u, req, p) => sees(u) || jdMine(u, deptOf.role(p[1])) || (u.role === 'manager' && inRole(u.team, p[1]))],
  ['GET', /^\/jd\/template$/, HR], // HR's blank JD template (v1.2)
  // "I have read and understood my JD" (lib/jdack.js): everyone their own JD; agreeing never in a preview
  // My figures & evidence (lib/own.js): their own form; the review of what someone below them sent (logged in lib/own.js)
  ['GET', /^\/myfigures$/, ALL],
  ['POST', /^\/myfigures\/open$/, u => !u.preview],
  ['POST', /^\/own-review$/, (u, req) => !u.preview && (isHR(u) || below_(u, req.body.employee))],
  ['GET', /^\/myjd$/, ALL],
  ['GET', /^\/myjd\/file$/, ALL],
  ['POST', /^\/myjd\/agree$/, u => !u.preview, req => req.body.answer === 'disagree' ? 'Did not agree with their JD (sent to HR)' : 'Read and agreed to their JD'],
  ['POST', /^\/jdacks\/(\d+)\/reply$/, HR, 'Replied to someone who did not agree with their JD'],
  ['GET', /^\/role\/(\d+)\/jdacks$/, (u, req, p) => sees(u) || (u.role === 'manager' && inRole(u.team, p[1]))],
  ['GET', /^\/team\/jdacks$/, u => u.role === 'manager'],
  ['GET', /^\/jdacks\/outstanding$/, HR],
  ['GET', /^\/disagreements$/, VIEW], // who did not agree with their JD or rating (Auditors, HR, administrator)
  // new JDs for every role: take the old roles off, keeping everyone on the staff list (lib/admin.js offRoles)
  ['GET', /^\/roles\/off$/, HR],
  ['POST', /^\/roles\/off$/, HR, req => req.body.dept ? `Took off the roles of ${req.body.dept} for new JDs (staff kept)` : 'Took off all roles for new JDs (staff kept)'],
  // KPI revisions (lib/revisions.js): HR requests and sends them; each approver approves only their own step (checked there);
  // the approval rule, IT's email and the CEO's account are the administrator's; a department's Process Owner is HR's
  ['GET', /^\/revisions$/, u => u.role !== 'employee'],
  ['GET', /^\/revisions\/setup$/, VIEW],
  ['PUT', /^\/revisions\/setup$/, ADMIN, req => req.body.on !== undefined ? (req.body.on ? 'Switched on: KPI revisions need approval' : 'Switched off: KPI revisions need approval') : req.body.itEmail !== undefined ? `Set IT's email for approved JDs (${req.body.itEmail || 'none'})` : 'Picked the CEO\'s account for approvals'],
  ['PUT', /^\/revisions\/owner$/, HR, req => `Named the Process Owner of ${req.body.dept || ''}`],
  ['POST', /^\/revisions$/, HR, req => `Requested a KPI revision (${(req.body.roles || []).length || 1} role${(req.body.roles || []).length > 1 ? 's' : ''})`],
  ['POST', /^\/revisions\/(\d+)\/file$/, HR, req => `Uploaded a revised JD (${req.query.name || ''})`],
  ['POST', /^\/revisions\/(\d+)\/submit$/, HR, 'Sent a KPI revision for approval'],
  ['POST', /^\/revisions\/(\d+)\/approve$/, u => !u.preview && u.role !== 'employee', 'Approved a KPI revision'],
  ['POST', /^\/revisions\/(\d+)\/return$/, u => !u.preview && u.role !== 'employee', 'Sent back a KPI revision'],
  ['POST', /^\/revisions\/(\d+)\/it$/, HR, req => req.body.how === 'hand' ? 'Marked an approved KPI revision as sent to IT by hand' : 'Emailed an approved KPI revision to IT'],
  ['POST', /^\/revisions\/(\d+)\/withdraw$/, HR, 'Withdrew a KPI revision request'],
  ['POST', /^\/revisions\/(\d+)\/apply$/, HR, 'Put an approved KPI revision into the system'],
  ['GET', /^\/revisions\/(\d+)\/(jd|record)$/, u => u.role !== 'employee'],
  ['GET', /^\/role\/(\d+)$/, VIEW],
  ['PUT', /^\/kpi\/(\d+)\/source$/, (u, req, p) => hrOr(pDept('kpi'))(u, req, p) || teamKpi(u, p[1]), 'Said where a KPI\'s figures come from'],
  ['POST', /^\/roles$/, HR, 'Added a role'],
  ['POST', /^\/role\/(\d+)\/kpi$/, HR, 'Added a KPI'],
  ['PUT', /^\/kpi\/(\d+)$/, HR, 'Changed a KPI'],
  ['DELETE', /^\/kpi\/(\d+)$/, HR, 'Deleted a KPI'],
  ['PUT', /^\/measure\/(\d+)$/, fixCalc, req => req.body.status === 'Agreed' ? 'Agreed a calculation' : req.body.status === 'Not agreed' ? 'Did not agree a calculation' : 'Changed a calculation'],
  ['POST', /^\/kpi\/(\d+)\/measure$/, HR, 'Added a calculation'],
  ['DELETE', /^\/measure\/(\d+)$/, HR, 'Deleted a calculation'],
  ['POST', /^\/kpi\/(\d+)\/resuggest$/, HR, 'Asked for new suggestions'],
  ['POST', /^\/kpi\/(\d+)\/jdformula$/, HR, 'Switched a KPI to the formula in its JD'],
  ['POST', /^\/role\/(\d+)\/agree$/, HR, 'Agreed all of a role\'s calculations'],
  ['GET', /^\/export$/, VIEW],
  // each department's errors, for HR to send to the department (lib/issues.js)
  // a line manager: their own departments' only (filtered in server.js with deptScope)
  ['GET', /^\/issues$/, u => isHR(u) || u.role === 'manager'],
  ['GET', /^\/issues\/rows$/, u => isHR(u) || u.role === 'manager'],
  ['GET', /^\/issues\/xlsx$/, u => isHR(u) || u.role === 'manager', req => `Downloaded the errors to send to ${req.query.dept ? String(req.query.dept).slice(0, 80) : 'all departments'}`],
  ['GET', /^\/periods$/, ALL],
  ['POST', /^\/periods$/, HR, 'Added a month'],
  ['DELETE', /^\/periods\/(\d+)$/, HR, 'Deleted a month'],
  ['GET', /^\/periods\/(\d+)\/progress$/, HR],
  ['GET', /^\/periods\/(\d+)\/cards$/, VIEW], // everyone's scorecard, one line each (Overview's lists)
  ['GET', /^\/reports$/, VIEW], // Reports: everyone's scores, so HR, administrators and management only
  ['GET', /^\/reports\/cards$/, VIEW, req => `Downloaded scorecards + evidence (${req.query.dept || ''})`], // a department's scorecards with their evidence files, in one zip
  ['GET', /^\/reports\/xlsx$/, VIEW, req => `Downloaded a report: ${require('./reports').REPORTS[req.query.report] || 'report'}${req.query.dept ? ` (${req.query.dept})` : ''}`],
  // Scorecards: the three tabs are for HR, administrators and management; HR may note what a KPI's target is based on
  ['GET', /^\/cycle\/pre$/, VIEW],
  ['GET', /^\/cycle\/month\/(\d+)$/, VIEW],
  ['PUT', /^\/kpi\/(\d+)\/basis$/, HR, 'Noted what a KPI\'s target is based on'],
  // the KPI register's own details (baseline, owner, the month it fills itself): whoever says where its figures come from
  ['PUT', /^\/kpi\/(\d+)\/register$/, (u, req, p) => hrOr(pDept('kpi'))(u, req, p) || teamKpi(u, p[1]), 'Updated a KPI\'s register (baseline, owner, automatic from)'],
  // scoring rules (lib/scoring.js): everyone can read them; HR and administrators change them
  ['GET', /^\/scoring$/, ALL],
  ['PUT', /^\/scoring$/, HR, req => `Changed the scoring rules: cap ${req.body.cap}%, bands ${(req.body.levels || []).map(l => `L${l.level} ${l.min}+`).join(' ')}`],
  // what each level means (the rating & reward matrix): everyone reads it, HR and administrators change the wording
  ['GET', /^\/levels\/(all|info)$/, ALL],
  ['PUT', /^\/levels\/info$/, HR, 'Changed what each rating level means (the rating & reward matrix)'],
  // review comments: anyone who may see the scorecard reads them; A (part employee) only by the person themselves;
  // B–D (part manager) only by their line manager — not HR, not an administrator, not a manager further up
  ['GET', /^\/comments\/(\d+)\/(\d+)$/, (u, req, p) => canSee(u, p[2])],
  // signatures: the employee their own line, the line manager theirs, HR (or the administrator) the HR line — never in a preview
  ['POST', /^\/signs\/(\d+)\/(\d+)$/, (u, req, p) => !u.preview && (req.body.part === 'hr' ? isHR(u) : mayComment(u, p[2], req.body.part)),
    req => ({ employee: 'Signed the scorecard (employee)', manager: 'Signed the scorecard (line manager)', hod: 'Signed the scorecard (HOD)', hr: 'Signed the scorecard (HR)' })[req.body.part] || 'Signed a scorecard'],
  ['DELETE', /^\/signs\/(\d+)\/(\d+)\/(employee|manager|hod|hr)$/, (u, req, p) => !u.preview && (p[3] === 'hr' ? isHR(u) : mayComment(u, p[2], p[3])), 'Took back a signature on a scorecard'],
  // HR's follow-up when the employee does not agree with the rating (lib/review.js reply)
  ['POST', /^\/escalation\/(\d+)\/(\d+)$/, u => !u.preview && isHR(u),
    req => req.body.outcome === 'back' ? 'Replied to a disagreement with a rating and sent the scorecard back to the line manager' : 'Replied to a disagreement with a rating (the rating stands)'],
  // part 'hr': HR's calibration & governance verification — HR (or the administrator), never in a preview
  ['PUT', /^\/comments\/(\d+)\/(\d+)$/, (u, req, p) => req.body.part === 'hr' ? !u.preview && isHR(u) : mayComment(u, p[2], req.body.part),
    req => req.body.part === 'hr' ? 'Wrote HR\'s calibration & governance verification on a scorecard' : req.body.part === 'employee' ? 'Wrote their own scorecard comments' : req.body.part === 'hod' ? 'Wrote the HOD\'s recommendation (D) on a scorecard' : 'Wrote the line manager\'s scorecard comments'],
  // Internal Audit's evidence verification (All KPIs / Sample / Not yet verified): the Auditors only — not HR, not an administrator, never in a preview
  ['PUT', /^\/verify\/(\d+)\/(\d+)$/, (u, req, p) => !u.preview && u.role === 'management' && canSee(u, p[2]) && !(u.person && u.person.id === +p[2]), // never their own scorecard
    req => `Internal Audit evidence verification on a scorecard: ${({ all: 'All KPIs verified', sample: 'Sample verified', none: 'Not yet verified' })[req.body && req.body.status] || '?'}`],
  ['POST', /^\/periods\/(\d+)\/close$/, HR, 'Closed a month'],
  ['POST', /^\/periods\/(\d+)\/reopen$/, ADMIN, 'Reopened a month'],
  ['GET', /^\/periods\/(\d+)\/jd\/(\d+)$/, (u, req, p) => sees(u) || (u.role === 'manager' && inRole(u.team, p[2])) || (!!u.person && require('./month').roleOf(+p[1], u.person.id) === +p[2])],
  ['GET', /^\/roles$/, ALL], // managers and employees get only the roles of the people they can see
  ['POST', /^\/role\/(\d+)\/employees$/, HR, 'Added a person to a role'],
  ['POST', /^\/people\/add$/, HR, 'Added a person'],
  ['PUT', /^\/employee\/(\d+)$/, HR, 'Changed a person'],
  ['DELETE', /^\/employee\/(\d+)$/, HR, 'Removed a person'],
  ['GET', /^\/dept\/([^/]+)\/counts$/, HR],
  ['PUT', /^\/dept\/([^/]+)$/, HR, 'Renamed a department'],
  ['DELETE', /^\/dept\/([^/]+)$/, HR, 'Removed a department'],
  ['GET', /^\/role\/(\d+)\/counts$/, HR],
  ['PUT', /^\/role\/(\d+)$/, HR, 'Renamed a role'],
  ['POST', /^\/role\/(\d+)\/move$/, HR, 'Moved a JD to another department'],
  ['GET', /^\/depts\/names$/, HR],
  ['DELETE', /^\/role\/(\d+)$/, HR, 'Removed a role'],
  ['POST', /^\/removed\/back$/, HR, 'Brought back a department or role'],
  ['GET', /^\/month$/, (u, req) => roleSeen(u, req.query.role) || inCard(visible(u), req.query.period, req.query.role)], // the people in it are cut down to the ones they can see
  ['POST', /^\/month\/calculate$/, HR, 'Worked out the month\'s figures'],
  ['PUT', /^\/month\/result$/, figure, req => req.body.value === '' && req.body.numerator == null ? 'Deleted a figure' : 'Saved a figure'],
  ['POST', /^\/month\/use-system$/, figure, 'Went back to the system\'s figure'],
  ['POST', /^\/evidence$/, evAdd, 'Attached evidence'],
  ['GET', /^\/evidence\/(\d+)\/file$/, evOpen],
  ['DELETE', /^\/evidence\/(\d+)$/, evChange, 'Removed evidence'],
  // sources of target (lib/targets.js): HR, or a manager with people below them in that role; opened by anyone who sees the role
  // except employees (a target sheet often lists the whole team's targets) — the same as evidence
  ['POST', /^\/targets$/, (u, req) => isHR(u) || (u.role === 'manager' && inRole(u.team, req.query.role)), 'Uploaded a source of target'],
  ['GET', /^\/targets\/(\d+)\/file$/, (u, req, p) => sees(u) || (u.role === 'manager' && inRole(u.team, require('./targets').roleOfDoc(p[1])))],
  ['DELETE', /^\/targets\/(\d+)$/, (u, req, p) => isHR(u) || (u.role === 'manager' && inRole(u.team, require('./targets').roleOfDoc(p[1]))), 'Removed a source of target'],
  // source documents (lib/srcdocs.js): the SOPs, SLAs and policies a target comes from. HR uploads and looks after them (a line
  // manager adds one from a KPI on the figures page: POST /targets above); HR and management see the list; a line manager may open
  // one (they are company procedures, not anyone's figures) and say whether a scanned one states the target, for their own roles
  // one place for everyone who fills scorecards: HR and line managers upload the documents there, then each KPI refers to one
  ['GET', /^\/srcdocs$/, u => sees(u) || u.role === 'manager'],
  ['GET', /^\/srcdocs\/names$/, u => sees(u) || u.role === 'manager'],
  ['PUT', /^\/srcdocs\/pick$/, (u, req) => isHR(u) || (u.role === 'manager' && inRole(u.team, roleOfKpi(req.body.kpi))),
    req => `Picked the source of target for a KPI (document ${req.body.doc}${req.body.section ? `, section ${req.body.section}` : ''})`],
  ['POST', /^\/srcdocs$/, u => isHR(u) || u.role === 'manager', 'Uploaded a source document (SOP / SLA / policy)'],
  ['PUT', /^\/srcdocs\/(\d+)$/, HR, 'Changed a source document\'s name, reference or version'],
  ['DELETE', /^\/srcdocs\/(\d+)$/, HR, 'Removed a source document'],
  ['GET', /^\/srcdocs\/(\d+)\/file$/, (u, req, p) => sees(u) || (u.role === 'manager' && srcDocSeen(u, p[1]))],
  ['POST', /^\/srcdocs\/confirm$/, (u, req) => isHR(u) || (u.role === 'manager' && inRole(u.team, roleOfKpi(req.body.kpi))),
    req => `Checked a scanned source document by eye: ${req.body.answer === 'yes' ? 'it states the target' : 'it does not state the target'}`],
  ['DELETE', /^\/srcdocs\/link$/, (u, req) => isHR(u) || (u.role === 'manager' && inRole(u.team, roleOfKpi(req.query.kpi))), 'Took a source document off a KPI'],
  ['GET', /^\/kpi\/(\d+)\/srccheck$/, (u, req, p) => sees(u) || (u.role === 'manager' && inRole(u.team, roleOfKpi(p[1])))],
  ['GET', /^\/levels$/, ALL],
  ['GET', /^\/month\/tickets$/, (u, req) => canSee(u, req.query.employee)],
  // a line manager or HOD picks the JD for people below them who have none (lib/jdpick.js checks the person is in their team)
  ['GET', /^\/team\/jdpick$/, u => u.role === 'manager'],
  ['POST', /^\/team\/jdpick$/, u => u.role === 'manager' && !u.preview],
  ['GET', /^\/team\/approvals$/, u => u.role === 'manager'], // people below them whose own figures wait for an answer (lib/own.js approvals)
  ['GET', /^\/team\/summary$/, u => u.role === 'manager'], // a manager's own summary: worked out from their team only
  ['POST', /^\/helpdesk\/import$/, HR, 'Uploaded a helpdesk ticket list'],
  ['GET', /^\/helpdesk\/template$/, HR],
  ['GET', /^\/people$/, HR],
  ['GET', /^\/own-links$/, HR],
  ['GET', /^\/own-links\/(\d+)$/, HR],
  ['POST', /^\/own-links$/, HR, 'Made an own-figures form link'],
  ['DELETE', /^\/own-links\/(\d+)$/, HR, 'Stopped an own-figures form link'],
  ['PUT', /^\/own-suggestions\/(\d+)\/done$/, HR, 'Marked a KPI suggestion as dealt with'],
  ['POST', /^\/people\/read$/, HR],
  ['POST', /^\/people\/import$/, HR, 'Imported the staff list'],
  ['POST', /^\/people\/reports-to$/, HR, req => req.body.boss ? 'Moved people under a manager' : 'Cleared people\'s manager'],
  ['POST', /^\/people\/share$/, HR, 'Put a manager in a shared team'],
  ['DELETE', /^\/people\/share\/(\d+)$/, HR, 'Took a manager out of a shared team'],  ['GET', /^\/people\/template$/, HR],
  // JDs: only HR and the administrator upload or replace them (line managers no longer do, from 5 Dec 2026). Everyone in the role
  // is then asked to read the new JD and agree to it (lib/jdack.js). New KPIs come in as suggestions HR agrees.
  ['POST', /^\/jd$/, HR, req => `Imported a JD (${req.query.dept || ''}: ${req.query.name || ''})`],
  ['POST', /^\/jd\/preview$/, HR],
  ['POST', /^\/role\/(\d+)\/jd$/, HR, req => `Replaced a JD (${req.query.name || ''})`],
  ['GET', /^\/month\/sheet$/, (u, req) => isHR(u) || (u.role === 'manager' && inRole(u.team, req.query.role))],
  ['POST', /^\/month\/sheet$/, HR, 'Uploaded a figures sheet'],
  ['GET', /^\/manager$/, ALL], // a manager gets only their own department(s)
  // a line manager HR did not give the department to: its page too, with only the roles their team is in (server.js filters them)
  ['GET', /^\/manager\/([^/]+)$/, (u, req, p) => viewOr((rq, pp) => decodeURIComponent(pp[1]))(u, req, p) || jdMine(u, decodeURIComponent(p[1]))],
  ['POST', /^\/kpi\/(\d+)\/sheet$/, hrOr(pDept('kpi')), 'Uploaded a KPI\'s Excel sheet'],
  ['GET', /^\/sources\/(\d+)\/file$/, viewOr(pDept('source'))],
  ['GET', /^\/sources$/, VIEW],
  ['POST', /^\/sources$/, HR, 'Added a system or sheet'],
  ['PUT', /^\/sources\/(\d+)$/, HR, 'Changed a system or sheet'],
  ['DELETE', /^\/sources\/(\d+)$/, HR, 'Removed a system or sheet'],
  ['GET', /^\/sources\/sheet$/, HR],
  ['POST', /^\/sources\/import$/, HR, 'Imported the data sources sheet'],
  ['GET', /^\/db$/, ADMIN, 'Downloaded a copy of the database'],
  // Users & access: HR and admin. Administrator accounts stay out of HR's reach: saveUser/deleteUser/resetPassword
  // let only the owner account change an administrator or make someone one. Sign-in settings below stay admin-only.
  ['GET', /^\/users$/, HR],
  ['POST', /^\/users$/, HR, 'Added a user'],
  ['PUT', /^\/users\/(\d+)$/, HR, req => req.body.active === false ? 'Turned off a user\'s access' : 'Changed a user'],
  ['POST', /^\/users\/(\d+)\/reset$/, HR, 'Reset a user\'s password'],
  ['DELETE', /^\/users\/(\d+)$/, HR, 'Deleted a user'],
  ['POST', /^\/users\/staff-accounts$/, HR], // logged with the count by staffAccounts()
  ['GET', /^\/activity$/, HR],
  ['PUT', /^\/settings\/first-login$/, ADMIN, req => Array.isArray(req.body.keep) ? 'Changed the accounts that always need their password' : req.body.on ? 'Switched on: managers\' first sign-in without a password' : 'Switched off: managers\' first sign-in without a password'],
  ['PUT', /^\/settings\/email-notify$/, ADMIN, req => req.body.on ? 'Switched on email notifications' : 'Switched off email notifications'],
  ['PUT', /^\/settings\/email-signin$/, ADMIN, req => req.body.on ? 'Switched on staff sign-in with an email code' : 'Switched off staff sign-in with an email code']
];

// what a change was about, in words, worked out before it is made (a deleted thing has no name afterwards)
const NAMES = {
  role: id => one("SELECT r.name || ' (' || d.name || ')' AS name FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.id = ?", id),
  kpi: id => one("SELECT k.name || ' — ' || r.name AS name FROM kpis k JOIN roles r ON r.id = k.role_id WHERE k.id = ?", id),
  measure: id => one("SELECT m.name || ' — ' || k.name AS name FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE m.id = ?", id),
  employee: id => one('SELECT name FROM employees WHERE id = ?', id),
  periods: id => one('SELECT label AS name FROM periods WHERE id = ?', id),
  sources: id => one('SELECT name FROM data_sources WHERE id = ?', id),
  users: id => one("SELECT name || ' (' || username || ')' AS name FROM users WHERE id = ?", id),
  evidence: id => one("SELECT e.file_name || ' — ' || k.name AS name FROM evidence e JOIN kpis k ON k.id = e.kpi_id WHERE e.id = ?", id),
  revisions: id => one("SELECT 'R-' || substr('00' || id, -3) || ' ' || role_name || ' (' || dept || ')' AS name FROM jd_revisions WHERE id = ?", id)
};
// a figure saved over another: "was 150 out of 3000 → now 120 out of 3000", so a corrected figure leaves a trail
// a box typed as a sum keeps what was typed: "45/50*100 (= 90)"
const figWord = v => { const A = require('../public/arith'), x = A.evaluate(v); return A.isSum(v) ? `${String(v).trim().slice(0, 60)} (= ${Math.round(x * 100) / 100})` : `${Math.round(x * 100) / 100}`; };
const shownFig = (num, den, value) => num != null && num !== '' && den != null && den !== '' ? `${figWord(num)} out of ${figWord(den)}` : value != null && value !== '' ? figWord(value) : 'nothing';
function figureChange(b) {
  const r = db.prepare('SELECT numerator, denominator, value FROM results WHERE measure_id = ? AND period_id = ? AND employee_id = ?').get(+b.measure, +b.period, +b.employee);
  return r ? `was ${shownFig(r.numerator, r.denominator, r.value)} → now ${shownFig(b.numerator, b.denominator, b.value)}` : `${shownFig(b.numerator, b.denominator, b.value)}`;
}
function detailOf(req, p) {
  const b = req.body || {}, q = req.query, [, kind] = req.path.split('/'), bits = [];
  if (p[1] && NAMES[kind]) bits.push(NAMES[kind](p[1]));
  else if (kind === 'dept' && p[1]) bits.push(decodeURIComponent(p[1]) + (b.name ? ` → ${b.name}` : ''));
  if (b.employee) bits.push(NAMES.employee(b.employee));
  if (req.path === '/month/result') bits.push(figureChange(b));
  if (b.measure) bits.push(NAMES.measure(b.measure));
  if (b.period || q.period) bits.push(NAMES.periods(b.period || q.period));
  if (q.role || (b.role && kind === 'month')) bits.push(NAMES.role(q.role || b.role));
  if (kind === 'revisions' && !p[1] && Array.isArray(b.roles)) bits.push(b.roles.slice(0, 10).map(id => NAMES.role(id)).join(', '));
  if (kind === 'revisions' && b.note) bits.push(`"${String(b.note).slice(0, 120)}"`);
  if (req.path === '/people/add') bits.push(`${b.name} (${String(b.staff_no || '').trim().toUpperCase()})`);
  if (req.path === '/people/share') bits.push(`${NAMES.employee(b.id)} shares the team of ${NAMES.employee(b.with)}`);
  if (/^\/people\/share\/\d+$/.test(req.path)) bits.push(NAMES.employee(p[1]));  if (kind === 'people' && Array.isArray(b.ids)) bits.push(`${b.ids.slice(0, 20).map(id => NAMES.employee(id)).join(', ')}${b.ids.length > 20 ? ` and ${b.ids.length - 20} more` : ''}${b.boss ? ` → ${NAMES.employee(b.boss)}` : ' → nobody'}`);
  if ((kind === 'comments' || kind === 'signs' || kind === 'escalation' || kind === 'verify') && p[2]) bits.push(NAMES.employee(p[2]), NAMES.periods(p[1]));
  if (q.kpi) bits.push(NAMES.kpi(q.kpi));
  if (q.employee) bits.push(NAMES.employee(q.employee));
  if (kind === 'users' && !p[1] && b.username) bits.push(`${b.name} (${String(b.username).toLowerCase()})`);
  if (kind === 'roles' || (kind === 'role' && req.method === 'PUT')) bits.push(b.name);
  if (q.name) bits.push(q.name);
  return bits.filter(Boolean).join(' · ').slice(0, 300);
}

function guard(req, res, next) {
  const u = req.user;
  if (!u) return res.status(401).json({ error: 'Please sign in.', signedOut: true, codes: staffCodes(), firstOpen: firstOpenOn() });
  if (u.mustChange) return res.status(403).json({ error: 'Choose your own password first.', mustChange: true });
  if (u.preview && req.method !== 'GET' && req.method !== 'HEAD') return res.status(403).json({ error: 'This is a preview, so changes are switched off. Click "Stop preview" at the top to make changes.' });
  for (const [method, re, may, what] of RULES) {
    const p = method === req.method || (method === 'GET' && req.method === 'HEAD') ? req.path.match(re) : null;
    if (!p) continue;
    let ok = false;
    try { ok = !!may(u, req, p); } catch { ok = false; }
    if (!ok) return res.status(403).json({ error: u.role === 'management' ? 'Your access is view only, so this can\'t be changed.' : 'You don\'t have access to this.' });
    if (what) {
      let detail = ''; try { detail = detailOf(req, p); } catch { /* the log line just has no detail */ }
      res.on('finish', () => { if (res.statusCode < 400) log(u, typeof what === 'function' ? what(req) : what, detail); });
    }
    return next();
  }
  res.status(403).json({ error: 'You don\'t have access to this.' });
}

module.exports = { shown, deptScope, viewScope, mayComment, mayCommentAs, ROLES, attach, sameOrigin, guard, login, requestCode, checkCode, resendCode, setStaffCodes, staffCodes, setFirstOpen, firstOpenOn, logout, setup, changePassword, startPreview, stopPreview, noUsers, listUsers, saveUser, resetPassword, staffAccounts, deleteUser, activity, log, isHR, sees, visible };
