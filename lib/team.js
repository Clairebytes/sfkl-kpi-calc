// A manager's summary for one month: the people below them (at every level) — figures in, evidence attached,
// scores and scorecards — their own score, and, for departments they set up KPIs for, what is still waiting on them.
// Uses the same numbers as the monthly figures page (lib/month.js) and the evidence list, so the two always agree.
const { db } = require('./db');
const month = require('./month');
const evidence = require('./evidence');
const sources = require('./sources');

function summary(u, periodId) {
  const periods = db.prepare('SELECT id, label, closed, closed_at FROM periods ORDER BY start_date DESC').all();
  const period = periods.find(p => p.id === +periodId) || periods[0] || null;
  const self = u.person ? u.person.id : null, team = u.team;
  const out = { periods, period, teamSize: team.length, people: [], kpis: { done: 0, evidence: 0, missing: 0 }, figures: { expected: 0, in: 0 }, cards: { final: 0, notFinal: 0 }, me: null, depts: [] };

  // how far down each person is: 1 = reports to the manager directly, 2 = to one of those, …
  const level = new Map(), boss = new Map(db.prepare('SELECT id, reports_to FROM employees WHERE active = 1').all().map(e => [e.id, e.reports_to]));
  // a shared team: the people under the other manager(s) of it are drawn as if they reported to this manager too
  const partners = new Set((u.sharesWith || []).map(p => p.id));
  if (self) for (const [id, b] of boss) if (partners.has(b) && id !== self) boss.set(id, self);
  const depth = id => { if (level.has(id)) return level.get(id); let n = 0, x = id; while (x && x !== self && n < 50) { x = boss.get(x); n++; } level.set(id, n); return n; };
  const ids = JSON.stringify([...team, self].filter(Boolean));
  const people = db.prepare(`SELECT e.id, e.name, e.staff_no, e.role_id, r.name AS role, b.name AS boss, e.sort_order FROM employees e
    LEFT JOIN roles r ON r.id = e.role_id AND r.active = 1 LEFT JOIN employees b ON b.id = e.reports_to
    WHERE e.active = 1 AND e.id IN (SELECT value FROM json_each(?))`).all(ids);

  if (period) {
    // a closed month: the roles people were scored in when it was closed (someone may have moved since)
    const roleIds = period.closed ? month.rolesIn(period.id) : [...new Set(people.filter(p => p.role).map(p => p.role_id))];
    for (const roleId of roleIds) {
      const s = month.scores(period.id, roleId), ev = evidence.list(period.id, roleId);
      const isAuto = k => k.measures.some(m => s.sources[m.source_key]);
      const evFor = (k, pid) => ev.some(e => e.kpi_id === k.id && (!e.employee_id || e.employee_id === pid));
      for (const p of s.people) {
        if (p.id !== self && !team.includes(p.id)) continue;
        // each person's KPI results (people below the manager only): done, figures in but no evidence, or figures missing —
        // counted per person, the same way as the team table
        if (p.id !== self) for (const k of s.kpis) out.kpis[!k.measures.every(m => p.results[m.id]) ? 'missing' : isAuto(k) || evFor(k, p.id) ? 'done' : 'evidence']++;
        const ms = s.kpis.flatMap(k => k.measures), filled = ms.filter(m => p.results[m.id]).length;
        // evidence: KPIs that need a document (not counted by a system), and how many of those have one
        const evKpis = s.kpis.filter(k => !isAuto(k));
        const row = { id: p.id, roleId: roleId, filled, of: ms.length, noEvidence: evKpis.filter(k => k.measures.every(m => p.results[m.id]) && !evFor(k, p.id)).length,
          evNeeded: evKpis.length, evIn: evKpis.filter(k => evFor(k, p.id)).length,
          earned: p.earned, withData: p.withData, rating: p.rating };
        if (p.id === self) { out.me = row; continue; }
        out.figures.expected += ms.length; out.figures.in += filled;
        p.rating ? out.cards.final++ : out.cards.notFinal++;
        const was = people.find(x => x.id === p.id);
        if (was) Object.assign(was, row, { role_id: roleId, role: s.role.name });
      }
    }
  }
  // in reporting-line order: each person straight after the person they report to (A–Z among colleagues),
  // with how many report to them directly and in all
  const list = people.filter(p => p.id !== self).map(p => ({ ...p, level: depth(p.id), reports_to: boss.get(p.id) }));
  // among colleagues: the order HR set on People → Reporting lines, then A–Z for anyone not placed
  const placed = p => p.sort_order == null ? Infinity : p.sort_order;
  const under = id => list.filter(p => p.reports_to === id).sort((a, b) => placed(a) - placed(b) || a.name.localeCompare(b.name));
  const ordered = [], seen = new Set();
  const walk = (id, n) => { for (const p of under(id)) { if (seen.has(p.id) || n > 50) continue; seen.add(p.id); const at = ordered.push(p); walk(p.id, n + 1); p.reports = under(p.id).length; p.below = ordered.length - at; } };
  if (self) walk(self, 0);
  out.people = [...ordered, ...list.filter(p => !seen.has(p.id)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))];
  out.sharesWith = u.sharesWith || [];
  // their own place in the line: who they report to, up to the top
  if (self) {
    const who = db.prepare('SELECT e.id, e.name, r.name AS role FROM employees e LEFT JOIN roles r ON r.id = e.role_id AND r.active = 1 WHERE e.id = ?');
    out.self = who.get(self); out.above = [];
    for (let x = boss.get(self), n = 0; x && n < 50; x = boss.get(x), n++) { const e = who.get(x); if (!e) break; out.above.unshift(e); }
  }
  // departments they set up KPIs for: KPIs with no data source yet, and calculations HR did not agree (waiting for them)
  const notAgreed = db.prepare(`SELECT COUNT(*) n FROM measures m JOIN kpis k ON k.id = m.kpi_id JOIN roles r ON r.id = k.role_id JOIN departments d ON d.id = r.dept_id
    WHERE d.name = ? AND k.active = 1 AND r.active = 1 AND m.status = 'Not agreed'`);
  out.depts = u.depts.map(name => { const ks = sources.kpiRows(name); return { name, kpis: ks.length, unsourced: ks.filter(k => !k.data_from).length, notAgreed: notAgreed.get(name).n }; });
  return out;
}

module.exports = { summary };
