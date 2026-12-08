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
const { skipList, aliases } = require('./admin');

const RULES_VERSION = '3'; // 3: formulas in the JD's Measurement column (lib/formula.js) — // bump when suggest.js changes: rows still "Suggested" are made again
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
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Suggested', ?, ?)`);

function addSuggestions(kpiId, kpi) {
  for (const m of suggest(kpi))
    insMeasure.run(kpiId, m.no, m.name, m.kind, m.numerator, m.denominator, m.formula, m.direction, m.target, m.unit, m.scoring,
      m.source, m.evidence, m.frequency, m.note, kpi.target || '', now());
}
const hasResults = kpiId => db.prepare('SELECT 1 FROM results r JOIN measures m ON m.id = r.measure_id WHERE m.kpi_id = ? LIMIT 1').get(kpiId);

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
  return { files: files.length, errors };
}

module.exports = { scan, resuggest, addSuggestions, NO_DEPT };
