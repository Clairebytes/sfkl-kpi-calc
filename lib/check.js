// Weight check for every role: do the KPI weights add up to 100%? Plus a few problems found on the way.
// Each issue: { level: 'error' | 'warn', text }. A role is OK when it has no errors.
const { db } = require('./db');

const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter(w => w.length > 1));
const subset = (a, b) => [...a].every(w => b.has(w));
const fmt = n => (Math.round(n * 100) / 100).toString();

function checkAll() {
  const roles = db.prepare(`SELECT r.*, d.name AS dept FROM roles r JOIN departments d ON d.id = r.dept_id WHERE r.active = 1 ORDER BY d.name, r.name`).all();
  const kpisOf = db.prepare('SELECT * FROM kpis WHERE role_id = ? AND active = 1 ORDER BY no');
  const measuresOf = db.prepare(`SELECT m.kind, m.status, m.note, m.suggested_for, k.target, k.no, k.name AS kpi FROM measures m JOIN kpis k ON k.id = m.kpi_id WHERE k.role_id = ? AND k.active = 1`);
  const sig = new Map(), refs = new Map();
  for (const r of roles) {
    r.kpis = kpisOf.all(r.id);
    r.signature = r.kpis.map(k => `${k.name}|${k.target}|${k.weight}`).join('\n');
    if (r.kpis.length) sig.set(r.signature, [...(sig.get(r.signature) || []), r]);
    if (r.doc_ref) refs.set(r.doc_ref, [...(refs.get(r.doc_ref) || []), r]);
  }
  return roles.map(r => {
    const issues = [];
    const total = r.kpis.reduce((a, k) => a + (k.weight || 0), 0);
    if (r.problem) issues.push({ level: 'error', text: r.problem });
    else if (!r.kpis.length) issues.push({ level: 'error', text: 'The KPI table has no rows.' });
    for (const k of r.kpis) if (k.weight == null) issues.push({ level: 'error', text: `KPI ${k.no} "${k.name}" has no readable weight${k.weight_text ? ` ("${k.weight_text}")` : ''}.` });
    if (r.kpis.length && Math.abs(total - 100) > 0.001)
      issues.push({ level: 'error', text: `Weights add up to ${fmt(total)}% — ${fmt(Math.abs(100 - total))}% ${total < 100 ? 'short' : 'over'}.` });
    if (r.stated_total != null && Math.abs(r.stated_total - total) > 0.001)
      issues.push({ level: 'warn', text: `The table's Total row says ${fmt(r.stated_total)}%, but the KPI weights add up to ${fmt(total)}%.` });
    const twins = (sig.get(r.signature) || []).filter(x => x.id !== r.id);
    if (twins.length) issues.push({ level: 'warn', text: `Same KPIs, targets and weights as: ${twins.map(x => x.name).join(', ')}.` });
    const sameRef = (refs.get(r.doc_ref) || []).filter(x => x.id !== r.id);
    if (sameRef.length) issues.push({ level: 'warn', text: `Same Document Reference (${r.doc_ref}) as: ${sameRef.map(x => x.name).join(', ')}.` });
    if (r.job_title && r.doc_title) {
      const a = words(r.job_title), b = words(r.doc_title);
      if (!subset(a, b) && !subset(b, a)) issues.push({ level: 'warn', text: `Job Title says "${r.job_title}" but the Document Title says "${r.doc_title}". This is only the JD's heading — weights and scores are not affected. To clear it, correct the Job Title in the Word file and use Replace the JD.` });
    }
    for (const k of r.kpis) if (/name missing in JD\]$/.test(k.name)) issues.push({ level: 'warn', text: `KPI ${k.no} has a blank KPI name cell in the JD (weight ${k.weight_text || '?'}) — counted in the total; add the name to the JD.` });
    for (const k of r.kpis) if (!k.target) issues.push({ level: 'warn', text: `KPI ${k.no} "${k.name}" has no target.` });

    const ms = measuresOf.all(r.id);
    const toAgree = ms.filter(m => m.status !== 'Agreed').length;
    const unclear = ms.filter(m => m.status === 'Suggested' && (m.kind === 'check' || /confirm|agree/i.test(m.note || ''))).length;
    // a calculation edited or agreed for one target, and the JD's target changed afterwards: HR checks it still fits
    const changed = ms.filter(m => m.status !== 'Suggested' && m.suggested_for !== m.target);
    for (const no of new Set(changed.map(m => m.no))) {
      const m = changed.find(x => x.no === no);
      issues.push({ level: 'warn', text: `KPI ${no} "${m.kpi}": the JD target changed after its calculation was ${m.status === 'Agreed' ? 'agreed' : 'edited'}${m.suggested_for ? ` — it was "${m.suggested_for}"` : ''}, now "${m.target || 'none'}". Open the role and check the calculation still fits, then click ${m.status === 'Agreed' ? 'Still right' : 'Agree'} (or change it).` });
    }
    return {
      id: r.id, dept: r.dept, name: r.name, file: r.file, job_title: r.job_title, doc_title: r.doc_title, doc_ref: r.doc_ref, version: r.version,
      effective: r.effective, kpis: r.kpis.length, total, ok: !issues.some(i => i.level === 'error'), issues,
      measures: ms.length, agreed: ms.length - toAgree, unclear
    };
  });
}

module.exports = { checkAll };
