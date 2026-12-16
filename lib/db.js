// SQLite store (Node's built-in node:sqlite). File: data/kpi-calc.db
// Part 1 holds what the JDs say (departments, roles, KPIs) and how each KPI is calculated (measures).
// Part 2 is ready for data collection: employees, periods and results, with score views on top.
const fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA, { recursive: true });
const FILE = process.env.KPI_DB || path.join(DATA, 'kpi-calc.db'); // KPI_DB lets a one-off script/test open a copy instead
const db = new DatabaseSync(FILE);
db.exec(`
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- 1. KPI framework, read from the JD files
CREATE TABLE IF NOT EXISTS departments (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY, dept_id INTEGER NOT NULL REFERENCES departments(id),
  name TEXT NOT NULL,            -- role name (Document Title, else Job Title)
  job_title TEXT, doc_title TEXT, doc_ref TEXT, version TEXT, effective TEXT,
  file TEXT NOT NULL UNIQUE,     -- path inside the JD folder
  stated_total REAL, problem TEXT, active INTEGER NOT NULL DEFAULT 1, scanned_at TEXT);
CREATE TABLE IF NOT EXISTS kpis (
  id INTEGER PRIMARY KEY, role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  no INTEGER NOT NULL, name TEXT NOT NULL, target TEXT, measurement TEXT, evidence TEXT, frequency TEXT,
  weight_text TEXT, weight REAL, active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (role_id, name));
-- how a KPI is calculated: one row per measurable part of its target
CREATE TABLE IF NOT EXISTS measures (
  id INTEGER PRIMARY KEY, kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  no INTEGER NOT NULL, name TEXT NOT NULL,
  kind TEXT NOT NULL,            -- percent | time | count | average | availability | check | trend
  numerator TEXT, denominator TEXT, formula TEXT,
  direction TEXT NOT NULL DEFAULT '>=',   -- >= higher is better, <= lower is better
  target REAL, unit TEXT,
  scoring TEXT NOT NULL DEFAULT 'linear', -- linear: actual / target (max 100%) — the target earns the full weight; met: 100% or 0%
  source TEXT, evidence TEXT, frequency TEXT, note TEXT,
  status TEXT NOT NULL DEFAULT 'Suggested', -- Suggested | Edited | Agreed
  suggested_for TEXT,            -- KPI target text the row was made from (shows when the JD changed)
  updated_at TEXT);

-- 2. Data collection (empty until collection starts)
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, staff_no TEXT UNIQUE, name TEXT NOT NULL,
  role_id INTEGER REFERENCES roles(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS periods (
  id INTEGER PRIMARY KEY, label TEXT NOT NULL UNIQUE, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY, measure_id INTEGER NOT NULL REFERENCES measures(id),
  period_id INTEGER NOT NULL REFERENCES periods(id), employee_id INTEGER REFERENCES employees(id),
  numerator REAL, denominator REAL,
  value REAL,                    -- the actual: numerator / denominator (x100 for %), or the figure itself
  evidence_ref TEXT, entered_by TEXT, entered_at TEXT,
  UNIQUE (measure_id, period_id, employee_id));

-- 3. Raw data pulled in from other systems. IT Helpdesk (it.savannafibre.co.ke): one row per ticket.
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, ticket_no TEXT NOT NULL UNIQUE, subject TEXT, customer TEXT,
  agent TEXT,                    -- "Assigned to" — matched to employees.name
  priority TEXT, status TEXT, type TEXT, department TEXT,
  created_at TEXT, first_response_at TEXT, closed_at TEXT,   -- local time, "YYYY-MM-DD HH:MM"
  replies INTEGER, reopened INTEGER, demo INTEGER NOT NULL DEFAULT 0, imported_at TEXT);

-- 4. Where KPI figures come from: the work systems and Excel sheets (kept by the administrator).
--    No API keys or passwords are kept here; those stay in the server's own settings.
CREATE TABLE IF NOT EXISTS data_sources (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'system',          -- system | excel
  url TEXT, owner TEXT,
  access TEXT NOT NULL DEFAULT 'export',        -- how the data gets in today: export | api | excel
  api_status TEXT NOT NULL DEFAULT 'Not requested', -- systems only: Not requested | Requested | Available | Connected
  notes TEXT, demo INTEGER NOT NULL DEFAULT 0, created_at TEXT);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- 5. Sign-in and who may do what (lib/auth.js). Accounts are added by the administrator only — there is no sign-up.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL,            -- admin | hr | management | manager | employee
  pass_hash TEXT,                -- scrypt; never the password itself
  must_change INTEGER NOT NULL DEFAULT 1, -- 1 = signed in with a temporary password: choose their own first
  active INTEGER NOT NULL DEFAULT 1, failed INTEGER NOT NULL DEFAULT 0, locked_until TEXT,
  last_login TEXT, created_at TEXT);
-- the department(s) a department manager looks after
CREATE TABLE IF NOT EXISTS user_depts (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dept_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, dept_id));
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, seen_at TEXT NOT NULL);
-- every sign-in and every change, with who made it
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, who TEXT, action TEXT NOT NULL, detail TEXT);

-- 6. Evidence: the document a month's figures were taken from (Excel, Word, PDF, a photo…), so figures are not guessed.
--    One file per upload, for one KPI and month — for everyone in the role, or one person. Files are kept in data/evidence/.
--    Removing one only hides it (removed_at): the file and who removed it are kept.
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY,
  period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  kpi_id INTEGER NOT NULL REFERENCES kpis(id) ON DELETE CASCADE,
  employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE, -- NULL = for everyone in the role
  file_name TEXT NOT NULL, file_path TEXT NOT NULL, size INTEGER, sha256 TEXT,
  uploaded_by TEXT, uploaded_at TEXT NOT NULL, removed_at TEXT, removed_by TEXT);

-- score views: measure score -> KPI score (average of its measures) -> weighted -> role total
DROP VIEW IF EXISTS v_role_scores;
DROP VIEW IF EXISTS v_kpi_scores;
DROP VIEW IF EXISTS v_measure_scores;
CREATE VIEW v_measure_scores AS
SELECT r.id AS result_id, r.period_id, r.employee_id, m.id AS measure_id, m.kpi_id, r.value, m.target, m.direction,
  CASE
    WHEN r.value IS NULL THEN NULL
    WHEN m.scoring = 'met' THEN
      CASE WHEN (m.direction = '<=' AND r.value <= m.target) OR (m.direction <> '<=' AND r.value >= m.target) THEN 100.0 ELSE 0.0 END
    -- the cap (setting score_cap, lib/scoring.js; 100 unless HR changes it): the most a measure can score, as a % of its weight
    WHEN m.direction = '<=' THEN
      CASE WHEN r.value <= m.target THEN (CASE WHEN r.value > 0 THEN MIN(c.cap, 100.0 * m.target / r.value) ELSE c.cap END)
        WHEN r.value > 0 THEN 100.0 * m.target / r.value ELSE 0.0 END
    -- higher is better (Dec 2026): actual ÷ target, up to the cap — the target is the full weight (75% against 85%, weight 15 → 88.2% → 13.2 points)
    WHEN m.target > 0 THEN MIN(c.cap, 100.0 * r.value / m.target)
    ELSE 100.0
  END AS score
FROM results r JOIN measures m ON m.id = r.measure_id
  CROSS JOIN (SELECT COALESCE((SELECT CAST(value AS REAL) FROM settings WHERE key = 'score_cap' AND CAST(value AS REAL) BETWEEN 100 AND 150), 100.0) AS cap) c;
CREATE VIEW v_kpi_scores AS
SELECT s.period_id, s.employee_id, k.role_id, k.id AS kpi_id, k.weight,
  AVG(s.score) AS kpi_score, AVG(s.score) * k.weight / 100.0 AS weighted_score,
  COUNT(s.score) AS measures_with_data, (SELECT COUNT(*) FROM measures x WHERE x.kpi_id = k.id) AS measures_total
FROM v_measure_scores s JOIN kpis k ON k.id = s.kpi_id
WHERE k.active = 1 -- a KPI taken off when a JD was replaced no longer counts (its figures stay saved)
GROUP BY s.period_id, s.employee_id, k.id;
CREATE VIEW v_role_scores AS
SELECT period_id, employee_id, role_id, SUM(weighted_score) AS total_score, SUM(weight) AS weight_with_data
FROM v_kpi_scores GROUP BY period_id, employee_id, role_id;
`);

// columns added after the first version
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
// evidence: what the file shows, in the uploader's words (needed for a photo or screenshot, optional for documents)
if (!cols('evidence').includes('description')) db.exec('ALTER TABLE evidence ADD COLUMN description TEXT');
// Dec 2026: the figure typed in each box when the JD's formula has several ("( [ ] − [ ] ) ÷ [ ] × 100"): {"numerator":["720","2"],"denominator":["720"]}
if (!cols('results').includes('parts')) db.exec('ALTER TABLE results ADD COLUMN parts TEXT');
if (!cols('measures').includes('source_key')) db.exec('ALTER TABLE measures ADD COLUMN source_key TEXT'); // filled automatically from e.g. "helpdesk.first_response"
// how a KPI's figures are collected — chosen by the department manager (kept when the JDs are re-scanned)
if (!cols('kpis').includes('data_from')) db.exec(`ALTER TABLE kpis ADD COLUMN data_from TEXT;            -- system | excel | manual | unsure (NULL = not answered yet)
  ALTER TABLE kpis ADD COLUMN source_id INTEGER REFERENCES data_sources(id);
  ALTER TABLE kpis ADD COLUMN source_other TEXT;`);                                                         // a system / sheet named that is not in the list yet
// from HR's staff list: the person's designation and department as HR has them (the KPI role is matched from the designation)
if (!cols('employees').includes('designation')) db.exec('ALTER TABLE employees ADD COLUMN designation TEXT; ALTER TABLE employees ADD COLUMN department TEXT;');
// HR's reason when they do not agree a calculation (status 'Not agreed'); the manager sees it and changes the calculation
if (!cols('measures').includes('hr_comment')) db.exec('ALTER TABLE measures ADD COLUMN hr_comment TEXT');
// the KPI register (Internal Audit's brief, Dec 2026): the figure it starts from, who owns the KPI's figure, and — for a KPI
// not filled by a system — the month it will be. Not in the JD, so a re-scan keeps them (for a KPI with the same name).
if (!cols('kpis').includes('baseline')) db.exec(`ALTER TABLE kpis ADD COLUMN baseline TEXT;    -- e.g. "78% (Oct 2026)"
  ALTER TABLE kpis ADD COLUMN owner TEXT;                                                     -- the person who owns the figure
  ALTER TABLE kpis ADD COLUMN auto_from TEXT;`);                                               // YYYY-MM: from when a system fills it
// an Excel sheet a manager uploaded from their computer: the file is kept in data/sheets/
if (!cols('data_sources').includes('file_name')) db.exec(`ALTER TABLE data_sources ADD COLUMN file_name TEXT;   -- the name it had on their computer
  ALTER TABLE data_sources ADD COLUMN file_path TEXT;
  ALTER TABLE data_sources ADD COLUMN file_columns TEXT;                                                     -- JSON list of the first row's headings
  ALTER TABLE data_sources ADD COLUMN uploaded_at TEXT;
  ALTER TABLE data_sources ADD COLUMN dept TEXT;`);                                                           // department that uploaded it
// reporting lines: who each person reports to (their manager, also a person). A manager sees everyone below them, at every level.
if (!cols('employees').includes('reports_to')) db.exec('ALTER TABLE employees ADD COLUMN reports_to INTEGER REFERENCES employees(id) ON DELETE SET NULL');
// managers who look after one team together (e.g. two team leaders of the same agents): the same text in team_group.
// Each of them sees and enters figures for everyone below any of them; reports_to (each person's own boss) is unchanged.
if (!cols('employees').includes('team_group')) db.exec('ALTER TABLE employees ADD COLUMN team_group TEXT');
// the order HR puts people in among those who report to the same manager (People → Reporting lines → Move up / down);
// NULL = not placed by hand: after the placed ones, A–Z
if (!cols('employees').includes('sort_order')) db.exec('ALTER TABLE employees ADD COLUMN sort_order INTEGER');
// the person a sign-in account belongs to (managers and employees)
if (!cols('users').includes('employee_id')) db.exec('ALTER TABLE users ADD COLUMN employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL');
// an administrator previewing the screens as another role: { role, depts } (lib/auth.js)
if (!cols('sessions').includes('preview')) db.exec('ALTER TABLE sessions ADD COLUMN preview TEXT');
// sign-in by a code emailed to the person (lib/auth.js, lib/mail.js): their work email, on the staff record and on an account
// the KPI role someone had before HR took the old roles off for new JDs (lib/admin.js offRoles): their new JD links them back
if (!cols('employees').includes('old_role_id')) db.exec('ALTER TABLE employees ADD COLUMN old_role_id INTEGER');
// the role a person was in when it (or its department) was REMOVED, by name and department: the role row is deleted, so
// old_role_id can't point at it — when a JD with the same role name is uploaded again, they go straight back (people.linkNoRole)
if (!cols('employees').includes('old_role_name')) db.exec('ALTER TABLE employees ADD COLUMN old_role_name TEXT');
if (!cols('employees').includes('old_role_dept')) db.exec('ALTER TABLE employees ADD COLUMN old_role_dept TEXT');
// a JD a line manager or HOD picked for someone in their team who had none (lib/jdpick.js): who and when; HR setting the role clears it
if (!cols('employees').includes('role_picked_by')) db.exec('ALTER TABLE employees ADD COLUMN role_picked_by TEXT');
// the HOD said no JD of the department fits: "name, date" (HR picks or uploads one)
if (!cols('employees').includes('jd_to_hr')) db.exec('ALTER TABLE employees ADD COLUMN jd_to_hr TEXT');
// why: 'nofit' (none of the department's JDs fits) or 'notmine' (not in my department)
if (!cols('employees').includes('jd_to_hr_why')) db.exec('ALTER TABLE employees ADD COLUMN jd_to_hr_why TEXT');
if (!cols('employees').includes('role_picked_at')) db.exec('ALTER TABLE employees ADD COLUMN role_picked_at TEXT');
if (!cols('employees').includes('email')) db.exec('ALTER TABLE employees ADD COLUMN email TEXT');
if (!cols('users').includes('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT');
// one row per code sent: only hashes are kept. kind "code" = staff signing in with their email; "2fa" = the second step after a password
db.exec(`CREATE TABLE IF NOT EXISTS login_codes (
  ticket_hash TEXT PRIMARY KEY, kind TEXT NOT NULL, email TEXT, user_id INTEGER, employee_id INTEGER,
  code_hash TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0)`);
// a month's figures for a group of people are read together (lib/month.js): this index finds them without reading every figure
db.exec('CREATE INDEX IF NOT EXISTS results_period_employee ON results (period_id, employee_id)');
// a closed month: HR closed it (who and when), and each role's scorecards as they were at that moment (lib/month.js).
// A closed month always shows these saved scorecards, so a later JD, weight, target or people change does not alter it.
// No link to roles: the saved copy stays even if the role is later removed.
if (!cols('periods').includes('closed_at')) db.exec('ALTER TABLE periods ADD COLUMN closed_at TEXT; ALTER TABLE periods ADD COLUMN closed_by TEXT;');
// A hidden owner account. On every screen it is an ordinary Administrator; this column is never sent to the browser.
//   1 = owner account (super admin): no one but the owner can change, reset, switch off or remove it
//   2 = an owner account another admin has "removed": gone from the user list, but it still signs in and works
if (!cols('users').includes('protected')) db.exec('ALTER TABLE users ADD COLUMN protected INTEGER');
db.exec(`CREATE TABLE IF NOT EXISTS month_cards (
  period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE, role_id INTEGER NOT NULL,
  data TEXT NOT NULL, saved_at TEXT NOT NULL, PRIMARY KEY (period_id, role_id))`);
// review comments on a month's scorecard (lib/review.js): A. the employee's self-reflection; B–D. their line manager's
// appraisal, areas to improve with the action plan, and recommendation. From November 2026 a scorecard is final only once B–D are written.
db.exec(`CREATE TABLE IF NOT EXISTS review_comments (
  period_id INTEGER NOT NULL REFERENCES periods(id) ON DELETE CASCADE, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  self_text TEXT, self_by TEXT, self_at TEXT,
  strengths TEXT, improve TEXT, rec TEXT, rec_why TEXT, mgr_by TEXT, mgr_at TEXT,
  PRIMARY KEY (period_id, employee_id))`);
// what a KPI's target is based on (an SLA, a policy, the period's target…), typed by HR when the JD wording does not say it (lib/cycle.js)
if (!cols('kpis').includes('target_basis')) db.exec('ALTER TABLE kpis ADD COLUMN target_basis TEXT');
// …and what the JD itself says, from its "Source of target" column (JDs from late 2026; read on every scan, lib/parse.js)
if (!cols('kpis').includes('target_source')) db.exec('ALTER TABLE kpis ADD COLUMN target_source TEXT');
// does the JD have everything HR's JD template (v1.2) asks for: JSON from lib/jdcheck.js, made on every scan
if (!cols('roles').includes('jd_check')) db.exec('ALTER TABLE roles ADD COLUMN jd_check TEXT');
// (the IT Helpdesk used to be added here; IT was a demo and was removed on 28 Oct 2026 — add systems on Data & Sources)

// all-or-nothing; savepoints so one can run inside another
let depth = 0;
function tx(fn) {
  const sp = `sp${depth++}`;
  db.exec(`SAVEPOINT ${sp}`);
  try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; } catch (e) { db.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`); throw e; } finally { depth--; }
}
const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? r.value : d; };
const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

module.exports = { db, tx, getSetting, setSetting, FILE };
