# SFKL KPI Weights & Calculation

A small local app that does three things:

1. It checks that each JD's KPI weights add up to 100%.
2. It suggests how to calculate each KPI.
3. It keeps everything in a database that is ready for data collection and reporting.

## Run

Double-click `start.bat`. It opens http://localhost:3090. To stop the app, close the "SFKL KPI Weights" window.

## Adding departments

The JD folder is `Documents\NEW JDS` by default. You can change it in the app with **Change folder**. Inside it, make **one sub-folder per department**, for example `NEW JDS\Service Delivery\*.docx`. The sub-folder's name becomes the department.

To add a department, add a folder of JDs and click **Re-scan JDs**.

## What it checks

- **Weights add up to exactly 100%.** This is the main check. A role fails it if the total is wrong or if any weight cannot be read.
- **Notes.** These show alongside the main check:
  - the table's Total row disagrees with the weights
  - two JDs have identical KPI tables
  - two JDs share a Document Reference
  - the Job Title and the Document Title don't match
  - a KPI has no target
  - a KPI row has a weight but a blank KPI name. It is still counted in the total.

## How calculations are suggested

`lib/suggest.js` uses fixed rules and no AI. Each KPI target is split at ";" into measurable parts. Each part becomes one **measure**, with:

- what to count (numerator)
- what it is out of (denominator)
- the target and whether higher or lower is better
- how it is scored
- the data source, taken from the JD's Measurement column

Measure types:

| Type | Example from a JD target |
|---|---|
| percent | "≥ 95% eligible tickets closed within 6 hours" |
| time | "P1 ≤ 2 hrs", "first contact ≤ 15 min" |
| count | "0 serious incidents", "no false closes" |
| average | "≥ 7 completed installs/day" |
| availability | "≥ 99.5% access availability" |
| trend | "MTBF not worse QoQ" |
| check (Yes/No) | wording with no number, e.g. "on-call real". Marked *to clarify*. |

Each suggestion can be edited and then marked **Agreed**. Re-scanning keeps your edited and agreed rows.

## Scoring

- **Higher is better:** score = actual ÷ target, up to a maximum of 100%.
- **Lower is better:** 100% at or under the target. Above it, score = target ÷ actual.
- **Met / not met:** used for availability, zero targets and Yes/No checks. The score is 100% or 0%.
- **KPI score:** the average of its measures.
- **Role total:** the sum of (KPI score × weight), out of 100.

## Database (`data/kpi-calc.db`, SQLite)

**Framework tables**

- `departments` → `roles` → `kpis` → `measures`.
- These are filled by the folder scan and the app.

**Data collection tables**

- `employees`, `periods` and `results` (one figure per measure, person and period).
- They are empty for now.

**Score views**

- `v_measure_scores` gives the score for each figure.
- `v_kpi_scores` gives the KPI score and weighted score.
- `v_role_scores` gives the total out of 100.

Once results are loaded, any reporting tool can read the views.

The **Download Excel** button gives you five sheets:

- Weight Check
- KPI Calculations
- Data Collection: a fill-in template with formulas
- Database
- Read Me

## Roles with no JD yet

Use **+ Add a role that has no JD file yet** on the overview. These roles are marked "Added in the app", and re-scans don't touch them. On the role page, use **+ Add another KPI** to type each KPI's name, target, measurement, evidence, frequency and weight. A calculation is suggested in the same way as for a JD.

## Importing

**Staff list** (People → Import the staff list; `lib/people.js`). An Excel or CSV export with the SFKL / payroll no., name,
designation and department; the heading row is found by name (e.g. HR's "Payroll No., Employee Name, Designation Name,
Department Name"). Only those columns are read — other columns, such as national ID numbers, are ignored and never stored.
HR ticks which staff-list departments to import and checks the KPI role for each designation (matched by the same name,
a similar name, or HR's choice last time — remembered in setting `designation_map`) before anything is saved. People are
matched on their SFKL no., so importing again updates them instead of adding them twice. People with no JD role are
imported with "No KPI role yet" and can be given one later (People → Edit).

**JDs** (Departments & KPIs, or a department's page → Import JDs; `admin.saveJd`). Word .docx files are checked, saved into
the department's folder in the JD folder (a new folder for a new department), and read straight away. Several files or a
whole folder at once for a department; one file for a role that was missed. A JD with the same name asks before replacing.

## HR does not agree a calculation

On the role page each calculation has **Agree** and **Not agreed**. Not agreed asks HR what should change; the KPI then
shows red on the department's manager page (`#manager/<dept>`) with HR's comment and **Change how it is worked out**
(the same questions as HR's form). The manager's change goes back to HR as "Changed by the manager after HR's comment —
check it again"; Agree clears the comment. Status `Not agreed` and `measures.hr_comment`; "Agree all" leaves Not agreed ones alone.

## Adding, editing and removing on the screens

Nothing needs changing in the database by hand (`lib/admin.js`, routes in `server.js`):

| What | Where |
|---|---|
| Department: add | Departments & KPIs → "+ Add a role…" with a new department name |
| Department: rename / remove | The department page → Rename · Remove department |
| Role: add / rename / remove | Department page → "+ Add a role…" · role page → Rename (roles added in the app; JD roles take their name from the JD) · Remove role |
| KPI and calculation: add / edit / delete | Role page (KPIs of JD roles are changed in the JD, then Refresh JDs) |
| Person: add / edit / move / remove | Role page → People in this role → Add person · Edit (name, staff no., role) · Remove from this role |
| Month: add / delete | Monthly Scores → + Add a month · Delete this month (deletes its figures) |
| Figure: enter / change / clear | The department's monthly page → Save · Clear |
| Excel sheet: edit / remove | Data & Sources → Excel sheets |

Removing a department or role that comes from JD files does not touch the files: they go on a skip list (setting `skip`)
so "Refresh JDs" leaves them out, and Departments & KPIs → **Removed** brings one back. A renamed JD department keeps its
new name on refresh (setting `dept_alias`). IT is on the skip list since 28 Oct 2026.

**Pilot: systems are switched off.** Until people are used to the system, figures come only from Excel sheets or are
entered by hand. `SYSTEMS = false` at the top of `public/app.js` hides every system / API / IT Helpdesk option, and
`node systems-switch.js off` (run 28 Oct 2026) set the 5 "From a system" KPIs to "Entered by hand" and took the helpdesk
counting rules off 3 measures, saving what they were in `data/systems-paused.json`. To bring systems back: set
`SYSTEMS = true` and run `node systems-switch.js on`. Figures already in (e.g. October's helpdesk counts) are not touched.

Each KPI has a **Figures come from** bar on its role page:

- **From a system**, then pick which one
- **From an Excel sheet**, then pick which one
- **Entered by hand**
- **Not sure yet**

If a system or sheet is not in the list, choose **Other** and type its name. It is kept in `kpis.data_from`, `source_id` and `source_other`, so re-scans keep it.

The **Systems & sheets** page has three parts:

- **Systems needed:** each system or sheet with how many KPIs, roles and departments depend on it, most-used first. Names typed under "Other" show with an **Add to the list** button.
- **Ask the managers:** **Download sheet for managers** (one department or all). It has one row per KPI with two dropdowns. Managers fill it in and it is uploaded back. The upload says what changed, which names are not in the list yet, and which rows have a problem.
- **The list** (`data_sources`): name, type, web address, owner, how the data gets in (export file, API or Excel sheet) and the API status. API keys and passwords are never kept here.

A system KPI says **Fills itself** once every one of its measures has a counting rule (today: the IT Helpdesk rules). Until then it says **Waiting to connect**, and its figure is typed in.

## Manager view (`#manager`)

Department managers say where each KPI's figures come from on their own screen:

- **http://localhost:3090/#manager** lets them choose their department.
- **http://localhost:3090/#manager/<Department>** opens one department directly, e.g. `#manager/Service%20Delivery`.

It shows only that department's KPIs, grouped by role. Each KPI has four choices: *A system*, *An Excel sheet*, *Typed in by hand* or *Not sure*. For a system or sheet, the manager picks which one, or types a new name. Answers save as soon as they are picked, and the admin menu is hidden on this screen.

There is no login yet: whoever opens the link can answer. When the system goes online, a manager's login will open this screen locked to their department. The Excel sheet on Figure sources stays as a backup for managers who prefer Excel.

## Month-end scores (`#month`)

1. **Raw data**
   - **IT Helpdesk tickets:** use **Upload helpdesk export (Excel or CSV)**. Columns are matched by name (see **Expected columns**), and the upload says what it found and what is missing. Tickets are stored in the `tickets` table.
     The upload can be the helpdesk's own Export or any Excel report of the raw tickets with those columns. Use a report when the system or its API is not working.
   - **Excel sheets:** for KPIs set to "From an Excel sheet", use **Download figures sheet**. It has one row per person and one column per figure, with one tab per sheet. Fill it in and **Upload filled sheet**. A hidden tab maps each column to its measure, so the layout stays the same every month.
   - **Other figures:** type them in on the page, with a note of the evidence.
   - **System not working?** A figure that normally comes from a system can be typed in instead (under "System not working? Type it in"), and a reason is required. **Calculate** never overwrites a typed-in figure. **Use system figure** switches back.
2. **Calculate.** Every measure whose "Figure comes from" is set to a helpdesk rule counts each person's tickets for the month. Each result goes into `results` with the count, what it is out of, and the actual.
   - Clocks run in working hours (Mon–Fri 08:00–17:00).
   - SLAs are in `lib/helpdesk.js`.
3. **Score.** The score views turn results into the measure score, then the KPI score, then points (score × weight), then the total out of 100.
4. **Rating.** Uses the SFKL 5-point scale:
   - Level 5: 90+
   - Level 4: 80+
   - Level 3: 71+
   - Level 2: 60+
   - Level 1: below 60

   The rating is shown once every KPI of the role has data.

**Show tickets** lists the tickets behind each figure and says why each one met or missed the rule. **Scorecard** (`#card/<month>/<role>/<person>`) is the printable monthly sheet for one person, with sign-off lines.

### Removed 28 Oct 2026: demo department and IT (IT was a demo; HR will add it later)

At the user's request, every department except **Commercial** and **Service Delivery** was removed: the demo department,
IT (both IT Support Officer roles and IT Assistant), all people, figures and tickets, and the demo / test Excel sources.
A full copy of the database from just before, the test sheet, the imported ticket file and `systems-paused.json` are in
`data/removed-2026-10-28/`, with the two set-up scripts below (moved there, not to be run). The IT Helpdesk entry is no longer added at start-up.

### Demo department

`node setup-demo.js` builds **DEMO Network Operations → NOC Engineer (demo)**. It has 6 KPIs (100%) and three made-up people with October 2026 figures, so the scorecards reach a final rating (Level 5, 4 and 3). It uses every way a figure can come in:

| KPIs | Source |
|---|---|
| 1–2 | IT Helpdesk demo tickets (`DEMO-NOC-…`) |
| 3 | A demo monitoring system that is not connected yet (typed in) |
| 4–5 | A demo Excel tracker, filled through the figures sheet |
| 6 | Entered by hand |

Running it again rebuilds the demo. `node setup-demo.js --remove` takes it all out.

### IT set-up

`node setup-it.js` creates the IT Support Officer role, KPI 1 (first response, 30%), and the staff Joshua Wambua and Lynnete Wangeci. It can be run again safely. Its first run also removed the made-up trial data.

The real tickets for 1 Sep – 27 Oct 2026 were read from the helpdesk and saved to `data/imports/`.

## Code

- `lib/docx.js` reads a .docx as text lines.
- `lib/parse.js` finds the weighted KPI table.
- `lib/sync.js` handles the folder scan and the database.
- `lib/check.js` runs the weight check.
- `lib/suggest.js` makes the calculation rules. Raise `RULES_VERSION` in `sync.js` after you change it.
- `lib/export.js` builds the Excel file.
- `lib/helpdesk.js` handles the IT Helpdesk tickets: CSV import, working-hours clock, SLAs and the rules that count tickets.
- `lib/month.js` handles month-end: calculate, typed-in figures (including when a system is down), and scores read from the views.
- `lib/sources.js` holds the systems & sheets list, each KPI's data source and status, the Systems needed report, and the managers' sheet.
- `lib/figures.js` handles the month-end Excel figures sheet: download and read back.
- `setup-it.js` sets up the IT role, KPI 1 and the IT staff.
- `setup-demo.js` builds the demo department.
- `public/` holds the UI.

## Sign-in and who can do what (RBAC) — added 28 Oct 2026

Everyone signs in. There is no sign-up: the administrator adds people on **Users & access**.

- **First run:** the first screen asks for the first administrator (name, username, password). It only shows while there are no accounts, and only on the computer the system runs on.
- **Adding someone:** Users & access → + Add a user → name, username, role (and departments for a department manager). The system shows a **temporary password once**. Give it to them in person or by phone. At their first sign-in they must choose their own.
- **Forgotten password:** Reset password gives a new temporary one. **Turn off access** signs them out at once and keeps their history.

| Role | Can do |
|---|---|
| Administrator | Everything HR can, plus Users & access, the activity log and the database copy |
| HR | Every HR screen: JDs, KPIs, agreeing calculations, people, months, figures, scores |
| Management (view only) | Sees every page except People; changes nothing |
| Department manager | Only their own department(s): where figures come from, the month's figures, changing a calculation HR did not agree, and scores |

**How it is enforced:** `lib/auth.js` has one list (`RULES`) of every `/api` request and who may make it. A request that isn't on the list is refused. Hiding buttons on screen is only for tidiness.

**Security details:**
- Passwords are kept as scrypt hashes and must be at least 8 characters (changed from 10 on 29 Oct 2026).
- 5 wrong passwords lock the account for 15 minutes.
- Sessions use an HttpOnly, SameSite=Strict cookie and end after 8 hours unused (24 hours at most).
- Changes posted from another website are refused.

**Activity log:** Users & access → Activity shows every sign-in and every change, with who made it. The database copy (`/api/db`) leaves out the accounts, sessions and activity log.

**Not yet:** line managers (own team only) and employees (own scorecard only). These need reporting lines in the staff list first.

The tables are `users`, `user_depts`, `sessions` and `audit` in `lib/db.js`. Backups of the files before this change are in `data/*.before-rbac`.

**Preview as (administrator):** Users & access → *See it as someone else sees it* opens the screens exactly as HR, Management or a department's manager sees them. While previewing, the server refuses every change. A dark bar at the top switches between roles and has **Stop preview**. Each preview is noted in the activity log.

## Evidence for manually entered figures — added 28 Oct 2026

On a department's monthly figures page, every typed-in KPI has an **Evidence** box. Attach the document the figures were taken from, such as an Excel sheet, Word, PDF, PowerPoint, CSV, an email (.msg/.eml) or a photo. The limit is 20 MB per file, and several files can be attached at once. A file can be for everyone in the role, or for one person.

- **A KPI is only "✓ Done" when its figures are in AND at least one document is attached.** Until then it shows "Figures in — attach the evidence".
- Pictures and PDFs open in the browser; other files download. Each person's scorecard lists the evidence behind their figures, and the KPIs that have none.
- Who can attach or remove: HR, and the manager of that department. Management can open the files but not change them.
- Every attach and remove goes in the activity log. "Remove" only hides a file: the file and who removed it are kept.
- Files are saved in `data/evidence/<month id>/` under random names; the details are in the `evidence` table. Other file types (.exe, web pages, etc.) are refused.

## Reporting lines: managers see everyone below them, employees see only themselves (added 28 Oct 2026)

Each person has a **Reports to** (their manager). Set it on People (Edit), or import it with the staff list using a "Reports to" column holding the manager's SFKL no. (or exact name). The staff list template has this column. A line can't go in a circle: someone can't report to a person below them.

Sign-in accounts for managers and employees are **linked to their staff record** (Users & access → "Which person is this?").
- **Manager:** sees their own scores and everyone below them, at every level (people who report to them, and people who report to those people, and so on). They never see anyone above them or beside them. They enter the monthly figures and evidence for the people below them, but **not their own**: their own manager does that. Their menu has *My team's figures*, *My team's scores* and *My scorecard*. Optionally they also set up KPIs for ticked departments (where figures come from; fixing calculations HR did not agree).
- **Employee:** sees only *My scorecard*, for any month, with the evidence attached for them. They can't open a file attached for a whole role, because it may hold colleagues' figures.
- **HR, Administrator and Management** still see everyone.
- **Preview as a person** (Users & access): type a name and pick Manager or Employee to see exactly what they would see.
- **How it is enforced:** `lib/auth.js` works out each signed-in person's `team` (everyone below them, through `employees.reports_to`) on every request. Every figure, scorecard and evidence check uses it, and `/api/month` and `/api/roles` only return the people they may see.

**People → Reporting lines** shows who reports to whom as a tree. Each person shows how many people are below them, and the tree can be searched, opened and closed. People who are in no line yet are listed separately. **+ Put people under them** opens the staff list with that manager already filled in.

**Moving several people at once:** on People → Staff list, tick the people (or tick the box in the heading to tick everyone shown), type their manager's name in the bar that appears, and click **Move**. **Clear their manager** puts them at the top of a line. A move is all or nothing: if one person would make a line go in a circle, nobody is moved and the reason is given. The "Show → No manager yet" filter finds the people still to place. Every move is in the activity log with the names.

**Forgotten password, with nobody to reset it** (e.g. the only administrator): on the computer the system runs on, double-click `reset-password.bat` (or run `node reset-password.js`). It lists the accounts, asks for the username and a new password (hidden as you type), unlocks the account, signs that person out everywhere, and notes it in the activity log. Passwords are never stored, so they can't be looked up; they can only be reset.

**Manager Overview** (`#team`, a manager's first page): for the chosen month, the one thing to do **Next** (most urgent first: calculations HR did not agree, figures still to enter, evidence still to attach, KPIs without a data source), then the numbers:
- Figures still to enter and KPIs missing evidence, for the people below them.
- Scorecards not final.
- For departments they set up: calculations HR did not agree, and KPIs without a data source.
- Their own score.

Then a table of everyone below them, indented by level: KPI role, figures in, evidence, points so far, whether the scorecard is final, and a link to each scorecard. The numbers come from `lib/team.js` (`GET /api/team/summary`, managers only), using the same calculations as the monthly figures page.

## UI/UX pass, stage 1 (29 Oct 2026): foundation and error prevention

Display only. No change to data, scoring, permissions, sign-in or evidence rules.

- **Shell:**
  - A charcoal sidebar with the orange accent.
  - A top bar on HR screens with "Confidential · internal HR performance data", the reporting month and who is signed in. The manager bar also says Confidential.
  - Surfaces are separated by borders, not shadows.
- **Dialogs:**
  - All 16 browser pop-ups (confirm/prompt) are replaced by the page's own dialog (`ask()` in app.js).
  - The button says what will happen (Remove, Delete, Reset password, Turn off access…), and Cancel has the focus.
- **Ratings:** one badge style for the five SFKL levels (`ratingPill()`), always with the level and its words, not colour alone. Used on Monthly Scores, the scorecard and the manager Overview. The thresholds come from lib/month.js and are unchanged (90/80/71/60).
- **Monthly figures:**
  - Numbers typed in other rows are no longer wiped when one row is saved.
  - Unsaved rows are marked "· not saved".
  - Leaving the page (or closing the tab) with unsaved rows asks first ("Leave without saving" / "Stay on this page").
  - The row being typed in is highlighted.
  - Roles with nobody listed are named in one line instead of a box each.
- **Printed scorecard:**
  - A confidentiality banner and the rating badge.
  - The five-level scale with the person's level outlined.
  - A "Printed on … · Confidential" footer, A4 margins, and rows kept together.
- **Accessibility:** reduced-motion preference respected; visible focus kept.

Backups of the files before this pass: `data/*.before-uiux`.

## UI refinement, pass 2 (29 Oct 2026): one SFKL design system

Display only: no change to data, rules, permissions, sign-in, evidence or the activity log. The shared styles are in the "refinement (pass 2)" block of `style.css`, so every screen uses them.

- **Sidebar:** a logo area, then the menu grouped under *Performance* and *Administration*, with the tools at the foot.
- **Top bars:** the HR top bar and the manager/employee top bar both show the person's initials, name and role, with plain account links.
- **Content:** uses the width of laptop screens (up to 1520px).
- **Page hierarchy:** title, description, tabs, then section headings with counts (`.section-head`, `.count`) and titled areas (`.panel`).
- **Tables:** one header style, even row spacing, a light row highlight, and status badges with a dot plus the words.
- **Buttons:** one height scale. Primary is solid orange, secondary is outlined, destructive is red-outlined (or solid red in confirmation dialogs).
- **Users & access:**
  - **+ Add user** at the top of the page.
  - Role badges in the users table.
  - Account actions grouped, with "Turn off access" set apart after a divider.
  - **Preview as** in one row: a role (HR | Management) or a person, with "as Manager / as Employee".
  - The permissions table shows ✓, —, or the scope in words, with the role badges as column headings.

Backups before this pass: `data/*.before-refine`.

**Departments & KPIs, pass 3 (29 Oct 2026, display only):**
- **+ Add a role** and **Import JDs** are buttons at the top of the page (HR only). Each opens a titled panel with Close.
- A one-line summary from the live counts sits under the title.
- **Department table** (also used on the Overview): each stage shows its count, a bar, and its state in words: ✓ Complete, In progress, Not started, or "N not at 100%" for weights.
- **Outstanding work by colour and words:** red for problems that stop scores being final, amber for work waiting on HR, blue for work waiting on the department's manager.
- The JD folder, last read, change folder and database copy are on a quiet footer line.
- The Preview bar is lighter (orange tint) but keeps its read-only warning and Stop preview.

Backups: `data/*.before-depts`.

## Brown & cream theme (29 Oct 2026, display only)

The colours are set once, in the "brown & cream theme" block near the end of `style.css`:
- **Sidebar:** dark chocolate (#24170F), with a lighter brown and a burnt-orange marker on the active page.
- **Page:** ivory background (#F7F2EA), cream surfaces (#FFFCF7), beige table headers, taupe borders.
- **Text:** dark brown.
- **Actions:** burnt orange (#B85A12) for the main button.
- **Status:** muted green = done, warm amber = pending, muted red = problems, warm grey = information. Always shown with words.

The older rules' fixed colours were swapped for these variables, so every screen, dialog and badge follows the theme.

Other changes in this pass:
- **Buttons:** primary is solid burnt orange, secondary is outlined cream, destructive is muted red. Buttons can carry small line icons (`ICON` in app.js). The header buttons are Preview as…, Change password, Sign out, and ← HR screens on the manager bar.
- **Preview bar:** light beige with the read-only words, the role switch, and a distinct ✕ Stop preview.
- **Departments & KPIs:**
  - Five indicators from the live counts: departments, roles, KPI weight issues, calculations to agree, KPIs without a data source.
  - A department search.
  - Refresh JDs, Export to Excel, Add a role and Import JDs in the page header.
- **Printing:** scorecards print on plain white with high contrast, whatever the screen theme.

Backups: `data/*.before-brown`.

**Sign-in screens, redesigned (29 Oct 2026, display only; the sign-in rules are unchanged):** the sign-in, first-administrator and choose/change-password screens share one two-panel layout:
- **Left:** a dark chocolate brand panel (logo, "Performance. Clarity. Accountability.", a short description).
- **Right:** the form on cream.
- On small screens it becomes one column, with the brand panel as a short header.

What the forms do:
- **Show / Hide** on password boxes.
- **Empty boxes** are pointed out under the box before anything is sent. **Server messages** show beside the right box, or above the button.
- **Wrong username or password, or access turned off:** one message for all of them, so it never reveals which usernames exist.
- **Locked accounts:** the lock message.
- **Choosing a password:** two checks tick as you type (10+ characters, both match).
- **While waiting:** the button reads "Signing in…" / "Saving…".
- There is no sign-up or "forgot password" link: a forgotten password is reset by the administrator.

## Online (29 Oct 2026)

The same code runs on the laptop and on the .net cPanel ("Setup Node.js App").
- **Port:** online, the host gives it in `PORT`.
- **JD folder:** online the JDs live in `data/jds`, or wherever `JD_FOLDER` says. A database brought from another computer switches to this folder on start.
- **"Open the JD"** is now **Download the JD** (HR only, `GET /api/role/:id/jd`).
- **Sign-in guard:** the "20 wrong tries from one computer" guard is skipped online when every visitor appears as 127.0.0.1. Each account's own 5-try lock still applies.

The deployment package and the step-by-step guide are in `Downloads\SFKL-kpi-deploy`. The guide covers how to reach the database: the download from the app, the full backup from cPanel, and DB Browser for SQLite.

Before packaging, the demo team and the test HR account were removed (backup: `data/kpi-calc.before-deploy-cleanup.db`).

## Sign-in codes by email (29 Oct 2026)
- Email is set up on the server only (cPanel Setup Node.js App → environment variables): `SMTP_HOST` (e.g. mail.savannafibre.net), `SMTP_PORT` (465), `SMTP_USER` (the mailbox, e.g. kpi@savannafibre.net), `SMTP_PASS`, optional `MAIL_FROM`. No `SMTP_HOST` = email off = passwords only (as before). Needs `nodemailer` (npm install).
- Accounts with a password **and** an email (on the account, or on its staff record) get a 6-digit code by email after the password.
- Staff: Users & access → "Staff sign in with only an email code" → Switch on. Then anyone on People with a work email signs in with only a code (no password) and sees their own scorecard. Their account (Employee, no password) is made at the first sign-in; Turn off access stops one person.
- Codes: 6 digits, 10 minutes, used once, 5 wrong tries, 5 codes per email per hour, a new one after 30 s. Only hashes are kept (table `login_codes`). Unknown emails get the same answer and no email, so the page never reveals who is on the staff list.
- Work emails: an Email column in the staff list import (template updated), or Edit on People. One email per person.
- If email ever stops working: delete `SMTP_HOST` in Setup Node.js App and restart; sign-in goes back to passwords only.
