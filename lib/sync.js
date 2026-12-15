// Reads every JD in the folder into the database.
// The first sub-folder is the department ("NEW JDS\Service Delivery\x.docx" -> Service Delivery).
// Roles added in the app (file "manual:<dept>/<role>") are left alone.
// KPIs are matched by name, so edited calculations survive a re-scan; KPIs or files that disappear are set inactive, not deleted.
const fs = require('fs'), path = require('path');
const { db, tx, getSetting, setSetting } = require('./db');
const { docxLines } = require('./docx');
const { parseJd } = require('./parse');
const { checkJd } = require('./jdcheck');
const { suggest } = require('./suggest');
const { measuresFrom, follows } = require('./formula');
const { skipList, aliases } = require('./admin');

const RULES_VERSION = '7'; // 7: "Acquired vs Target" read when the target names no number (Geo-Marketing, 15 Dec 2026); 6: square brackets, |differences|, several plain formulas in one cell, "(A − B) ÷ C × 100" (lib/formula.js, 15 Dec 2026); 5: Word equations (OMML) in the Measurement column read (lib/docx.js); 4: formulas written plainly ("A ÷ B × 100", "A divided by B", "done vs target"); 3: formulas in the JD's Measurement column (lib/formula.js) — // bump when suggest.js changes: rows still "Suggested" are made again
const NO_DEPT = '(No department folder)';

function listDocx(root) {
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.docx$/i.test(e.name) && !e.name.startsWith('~$')) out.push(path.relative(root, p));
    }
  })(root);
  return out.sort();
}

const now = () => new Date().toISOString();
const insMeasure = db.prepare(`INSERT INTO measures (kpi_id, no, name, kind, numerator, denominator, formula, direction, target, unit, scoring, source, evidence, frequency, note, status, suggested_for, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

// Dec 2026 (user): a calculation taken word for word from the JD's formula is not "Suggested" — it is the JD's own, so it
// starts Agreed and nobody has to agree it. Calculations the portal works out from other wording stay Suggested for HR.
const fromJd = m => /^Formula from the JD's Measurement column/.test(m.note || '');
function addSuggestions(kpiId, kpi) {
  for (const m of suggest(kpi))
    insMeasure.run(kpiId, m.no, m.name, m.kind, m.numerator, m.denominator, m.formula, m.direction, m.target, m.unit, m.scoring,
      m.source, m.evidence, m.frequency, m.note, fromJd(m) ? 'Agreed' : 'Suggested', kpi.target || '', now());
}
// calculations still "Suggested" that are exactly the JD's formula (made before the rule above): marked Agreed
function agreeJdFormulas() {
  let n = 0;
  const set = db.prepare("UPDATE measures SET status = 'Agreed', updated_at = ? WHERE id = ?");
  for (const k of db.prepare("SELECT k.* FROM kpis k JOIN roles r ON r.id = k.role_id WHERE k.active = 1 AND r.active = 1").all()) {
    const jd = measuresFrom(k); if (!jd.length) continue;
    for (const m of db.prepare("SELECT * FROM measures WHERE kpi_id = ? AND status = 'Suggested'").all(k.id))
      if (jd.some(f => follows(k, [m], [f]))) { set.run(now(), m.id); n++; }
  }
  return n;
}
const hasResults = kpiId => db.prepare('SELECT 1 FROM results r JOIN measures m ON m.id = r.measure_id WHERE m.kpi_id = ? LIMIT 1').get(kpiId);
// figures entered for a KPI in months still open (a closed month is scored from its saved scorecards)
const openResults = kpiId => db.prepare('SELECT COUNT(*) n FROM results r JOIN measures m ON m.id = r.measure_id JOIN periods p ON p.id = r.period_id WHERE m.kpi_id = ? AND p.closed = 0').get(kpiId).n;

// Dec 2026 (user): "the formulas should be from the JD uploaded". A KPI whose JD has a formula in its Measurement column that the
// calculation does not follow is worked out with the JD's formula from now on — even one already agreed or with figures.
// Figures already entered stay with the old calculation: its measures move to a copy of the KPI that is out of use (active = 0),
// so closed months and their figures, evidence and saved scorecards are untouched. Figures in a month still OPEN are not carried
// over: they have to be entered again (the JD scan only switches a KPI that has none; HR's button asks first).
function useJdFormula(kpiId) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(kpiId);
  if (!k) throw new Error('KPI not found');
  const jd = measuresFrom(k), ms = db.prepare('SELECT * FROM measures WHERE kpi_id = ?').all(kpiId);
  if (!jd.length) throw new Error('The JD has no formula in this KPI\'s Measurement column.');
  if (follows(k, ms, jd)) return { changed: false, open: 0 };
  if (!follows(k, suggest(k), jd)) throw new Error('The JD\'s formula could not be read fully, so this KPI is left as it is. Change the measures by hand in "Details & edit".');
  const open = openResults(kpiId);
  return tx(() => {
    let kept = null;
    if (hasResults(kpiId)) {
      const cs = db.prepare('PRAGMA table_info(kpis)').all().map(c => c.name).filter(c => !['id', 'name', 'active'].includes(c));
      // named by the months it was used for (the figures are typed in the month after, so the date of the switch would mislead)
      const used = db.prepare(`SELECT p.label FROM results r JOIN measures m ON m.id = r.measure_id JOIN periods p ON p.id = r.period_id
        WHERE m.kpi_id = ? GROUP BY p.id ORDER BY p.start_date`).all(kpiId).map(p => p.label);
      const name = `${k.name} [calculation used for ${used.length > 1 ? `${used[0]} – ${used[used.length - 1]}` : used[0]}]`;
      kept = Number(db.prepare(`INSERT INTO kpis (name, active, ${cs.join(', ')}) SELECT ?, 0, ${cs.join(', ')} FROM kpis WHERE id = ?`).run(name, kpiId).lastInsertRowid);
      db.prepare('UPDATE measures SET kpi_id = ? WHERE kpi_id = ?').run(kept, kpiId);
    } else db.prepare('DELETE FROM measures WHERE kpi_id = ?').run(kpiId);
    addSuggestions(kpiId, k);
    return { changed: true, kept, open };
  });
}
// the KPIs (active roles) whose calculation does not follow their JD's formula, for HR
function notJdFormula() {
  return db.prepare(`SELECT k.*, r.name AS role, d.name AS dept FROM kpis k JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id
    WHERE k.active = 1 AND r.active = 1 ORDER BY d.name, r.name, k.no`).all().filter(k => {
    const jd = measuresFrom(k);
    return jd.length && !follows(k, db.prepare('SELECT * FROM measures WHERE kpi_id = ?').all(k.id), jd);
  }).map(k => ({ id: k.id, dept: k.dept, role: k.role, role_id: k.role_id, no: k.no, name: k.name, open: openResults(k.id) }));
}

// make the suggestions again for one KPI (only when no results have been entered against it)
function resuggest(kpiId) {
  const k = db.prepare('SELECT * FROM kpis WHERE id = ?').get(kpiId);
  if (!k) throw new Error('KPI not found');
  if (hasResults(kpiId)) throw new Error('Results have been entered for this KPI, so its measures cannot be replaced.');
  tx(() => { db.prepare('DELETE FROM measures WHERE kpi_id = ?').run(kpiId); addSuggestions(kpiId, k); });
}

function scan() {
  const root = getSetting('folder', '');
  if (!root || !fs.existsSync(root)) throw new Error(`JD folder not found: ${root || '(not set)'}`);
  // departments and roles removed on the screens are left out; a renamed department keeps its new name
  const skip = skipList(), alias = aliases();
  const files = listDocx(root).filter(rel => { const f = rel.split(path.sep).join('/'); return !skip.files.includes(f) && !skip.depts.includes(f.split('/')[0]); }), errors = [];
  const newRules = getSetting('rules_version', '') !== RULES_VERSION;
  tx(() => {
    const seen = new Set();
    for (const rel of files) {
      let jd, lines;
      try { lines = docxLines(fs.readFileSync(path.join(root, rel))); jd = parseJd(lines); }
      catch (e) { errors.push({ file: rel, error: e.message }); continue; }
      const check = JSON.stringify(checkJd(lines, jd)); // against HR's JD template
      const folder = rel.includes(path.sep) ? rel.split(path.sep)[0] : NO_DEPT, deptName = alias[folder] || folder;
      db.prepare('INSERT OR IGNORE INTO departments (name) VALUES (?)').run(deptName);
      const deptId = db.prepare('SELECT id FROM departments WHERE name = ?').get(deptName).id;
      const name = (jd.docTitle || jd.title || path.basename(rel, '.docx')).trim();
      const file = rel.split(path.sep).join('/');
      db.prepare(`INSERT INTO roles (dept_id, name, job_title, doc_title, doc_ref, version, effective, file, stated_total, problem, active, scanned_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(file) DO UPDATE SET dept_id = excluded.dept_id, name = excluded.name, job_title = excluded.job_title, doc_title = excluded.doc_title,
          doc_ref = excluded.doc_ref, version = excluded.version, effective = excluded.effective, stated_total = excluded.stated_total,
          problem = excluded.problem, active = 1, scanned_at = excluded.scanned_at`)
        .run(deptId, name, jd.title, jd.docTitle, jd.ref, jd.version, jd.effective, file, jd.statedTotal, jd.problem || null, now());
      const roleId = db.prepare('SELECT id FROM roles WHERE file = ?').get(file).id;
      db.prepare('UPDATE roles SET jd_check = ? WHERE id = ?').run(check, roleId);
      seen.add(roleId);

      const keep = new Set();
      for (const k of jd.kpis) {
        const old = db.prepare('SELECT * FROM kpis WHERE role_id = ? AND name = ?').get(roleId, k.name);
        let kpiId;
        if (old) {
          db.prepare('UPDATE kpis SET no = ?, target = ?, measurement = ?, evidence = ?, frequency = ?, weight_text = ?, weight = ?, target_source = ?, active = 1 WHERE id = ?')
            .run(k.no, k.target, k.measurement, k.evidence, k.frequency, k.weightText, k.weight, k.targetSource || null, old.id);
          kpiId = old.id;
          const ms = db.prepare('SELECT status, suggested_for FROM measures WHERE kpi_id = ?').all(kpiId);
          const untouched = ms.every(m => m.status === 'Suggested');
          if (!ms.length || (untouched && (newRules || ms.some(m => m.suggested_for !== k.target)) && !hasResults(kpiId))) {
            db.prepare('DELETE FROM measures WHERE kpi_id = ?').run(kpiId);
            addSuggestions(kpiId, k);
          }
          // a calculation (agreed, edited, or with figures in closed months) that is not the JD's formula: switched to it, unless
          // figures are in for a month still open (HR then decides, on the role page)
          else if (!openResults(kpiId)) try { useJdFormula(kpiId); } catch { /* the formula can't be read fully: left for HR */ }
        } else {
          kpiId = Number(db.prepare('INSERT INTO kpis (role_id, no, name, target, measurement, evidence, frequency, weight_text, weight, target_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            .run(roleId, k.no, k.name, k.target, k.measurement, k.evidence, k.frequency, k.weightText, k.weight, k.targetSource || null).lastInsertRowid);
          addSuggestions(kpiId, k);
        }
        keep.add(kpiId);
      }
      for (const r of db.prepare('SELECT id FROM kpis WHERE role_id = ? AND active = 1').all(roleId))
        if (!keep.has(r.id)) db.prepare('UPDATE kpis SET active = 0 WHERE id = ?').run(r.id);
    }
    for (const r of db.prepare("SELECT id FROM roles WHERE active = 1 AND file NOT LIKE 'manual:%'").all()) // roles added in the app have no file
      if (!seen.has(r.id)) db.prepare('UPDATE roles SET active = 0 WHERE id = ?').run(r.id);
  });
  setSetting('rules_version', RULES_VERSION);
  setSetting('scanned_at', now());
  const agreed = agreeJdFormulas();
  return { files: files.length, errors, agreed };
}

module.exports = { scan, resuggest, addSuggestions, useJdFormula, notJdFormula, NO_DEPT };
