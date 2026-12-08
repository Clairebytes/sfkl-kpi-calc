// Suggests how to calculate a KPI, using fixed rules on the wording of its Target (no AI).
// A target such as "≥ 95% restored in 3h; 0 serious incidents" becomes one measure per part.
// Each measure: { name, kind, formula, numerator, denominator, direction, target, unit, scoring, source, evidence, frequency, note }
//   kind: percent | time | count | average | availability | check | trend
//   scoring: linear (higher is better: actual ÷ target, up to the cap — 100% unless HR changes it, lib/scoring.js) | met (100% if met, else 0%)

const OPS = { '≥': '>=', '>=': '>=', '≤': '<=', '<=': '<=' };
const SIGN = { '>=': '≥', '<=': '≤' };

// split on ";" but not inside brackets
function parts(target) {
  const out = []; let depth = 0, cur = '';
  for (const ch of String(target || '')) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ';' && !depth) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim().replace(/[.;,]+$/, '').trim()).filter(Boolean);
}

// tidy a phrase: drop a leading "of/for/...", and brackets left open or closed by the split
function clean(s) {
  let t = String(s || '').replace(/\s+/g, ' ').trim().replace(/^(of|for|in|on|to|from|the)\s+/i, '').replace(/\s*[=:]$/, '');
  const open = (t.match(/\(/g) || []).length, close = (t.match(/\)/g) || []).length;
  if (open > close) t = /\($/.test(t.trim()) ? t.replace(/\s*\($/, '') : t + ')';
  else if (close > open) t = t.replace(/^\s*\(|\)\s*$/, '');
  return t.trim();
}
// a short display name: no bracketed detail, at most ~70 characters
function shortName(s) {
  let t = s.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > 70) { const cut = t.slice(0, 68), c = Math.max(cut.lastIndexOf(', '), cut.lastIndexOf(' ')); t = cut.slice(0, c > 20 ? c : 67).replace(/[,\s]+$/, '') + '…'; }
  return cap(t);
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
const low = s => s && !/^[A-Z0-9]{2,}/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
const weak = s => !s || s.split(' ').length < 2 || /^(from|of|in|when|ex-|excluding)\b/i.test(s);

// short SFKL terms that need a few words to be countable
const GLOSSARY = {
  'tbt': 'toolbox talks (TBT) attended', 'tbt and ppe': 'toolbox talks (TBT) attended and PPE worn', 'tbt/ehs': 'toolbox talks (TBT) and EHS checks done',
  'pm evidence': 'PM jobs with evidence', 'applicable ptw': 'applicable jobs with a permit to work (PTW)', 'qa pass': 'jobs sampled that pass QA',
  'roster attendance': 'rostered shifts attended', 'electrical milestones': 'electrical project milestones met on time',
  'acknowledged handovers': 'handovers acknowledged by the incoming shift', 'cycle progress': 'PM cycle jobs done to plan',
  'close-pack qa': 'close-packs passing QA', 'internal design qa': 'internal design reviews passing QA',
  'fcr': 'inquiries resolved on the first call (FCR)', 'escalation sla': 'escalations raised within the ticketing SLA'
};
const gloss = s => GLOSSARY[s.toLowerCase()] || s;

// the counted thing: "eligible tickets | closed within 6 hours" -> "eligible tickets"
const COND = /(?<=\s)(restored|closed|assigned|resolved|acknowledged|executed|completed?|with|within|inside|under|have|has|meet|meets|met|without|after|updated|raised|reconciled|accounted|kept|done|logged|filed|reviewed|on|in|submitted|recorded|licensed|briefed|attributed|attributable|passing|attended|that|≤|≥|\d)(?=\s|$)/i;
const nounOf = s => { const m = s.match(COND); return m ? s.slice(0, m.index).trim() : ''; };
const STARTS_COND = /^(restored|closed|resolved|raised|executed)\b(?!\s+(tickets?|jobs?|cases?|items?)\b)/i; // "closed within 6h", not "closed tickets"

// Measurement column written as a ratio, e.g. "Repeats / closed tickets"
function ratioOf(measurement) {
  const m = String(measurement || '').match(/^([^/;+]+?)\s+\/\s+([^/;+]+)$/);
  if (!m) return null;
  const countish = /closes|repeats|pass|completes|tickets|jobs|days|count|number/i;
  return countish.test(m[1]) && countish.test(m[2]) ? { num: cap(m[1].trim()), den: cap(m[2].trim()) } : null;
}

// what a "lower is better" rate is out of
function rateBase(s, kpi) {
  const t = s + ' ' + kpi.name;
  if (/re-?assign/i.test(t)) return 'All assignments made in the period';
  if (/repeat|reopen/i.test(t)) return 'All tickets closed in the period';
  if (/rework|early-life/i.test(t)) return 'All jobs completed in the period';
  if (/aged/i.test(t)) return 'All open tickets in the period';
  return 'All items in the same group for the period';
}

const PERIOD = [
  [/\bhourly\b/i, 'hours (in working shifts)'], [/\b(daily|EOD)\b/i, 'working days'],
  [/\bweekly\b/i, 'weeks'], [/\b(per|each) shift\b/i, 'shifts'], [/\bmonthly\b/i, 'months']
];
const ITEMS = /\b(complete|accounted|current|updated|reconciled|before expiry|before energisation|within|on time|on cycle|agreed TAT|in \d+\s*(h|hrs?|hours?|days?|min))\b/i;

function percentMeasure(kpi, subject, dir, value) {
  let s = gloss(clean(subject)), note = '';
  const variance = /\bvariance\b|^unexplained loss/i.test(s);
  // a one-word rate ("repeats ≤5%") or variance keeps its own word; anything else too short takes the KPI name
  if (weak(s) && !(s && (dir === '<=' || variance))) { if (s) note = `JD wording: "${s}". `; s = kpi.name; }
  const ratio = ratioOf(kpi.measurement);
  let num, den, m;
  if (ratio) { ({ num, den } = ratio); note += 'Formula taken from the Measurement column.'; }
  else if (variance) {
    const noun = nounOf(s);
    num = `Unexplained difference in ${low(noun || 'stock, fuel and materials')} (KES or units)`; den = 'Total issued / used in the period';
  } else if (dir === '<=') { num = `Number of ${low(s)}`; den = rateBase(s, kpi); }
  else if (STARTS_COND.test(s)) { num = `Number of tickets / jobs ${low(s)}`; den = 'All assigned tickets / jobs in the period'; }
  else if ((m = s.match(/\bon (applicable|all|assigned) ([\w-]+)/i))) { num = `Number of ${low(s)}`; den = `All ${m[1].toLowerCase()} ${m[2]} in the period`; }
  else {
    const noun = nounOf(s);
    if (noun && noun.length > 2) { num = `Number of ${low(s)}`; den = `All ${low(noun)} in the period`; }
    else { num = `${cap(s)} — number met`; den = 'Number required in the period'; }
  }
  return { name: shortName(s), kind: 'percent', formula: `${num} ÷ ${den} × 100`, numerator: num, denominator: den,
    direction: dir, target: value, unit: '%', scoring: 'linear', note: note.trim() };
}

function measureFor(kpi, raw) {
  // keep the first clause; the rest becomes a note
  let p = raw.replace(/\s+/g, ' '), extra = '';
  const dot = p.search(/\.\s+[A-Z]/);
  if (dot > 0) { extra = p.slice(dot + 1).trim(); p = p.slice(0, dot); }
  const c = p.search(/, (with|which|unless|until)\b/i);
  if (c > 0) { extra = [p.slice(c + 2), extra].filter(Boolean).join(' '); p = p.slice(0, c); }
  const m0 = measureOf(kpi, p);
  if (m0 && !m0.skip && extra) m0.note = [m0.note, `Also in the JD: "${extra}"`].filter(Boolean).join(' ');
  return m0;
}

function measureOf(kpi, p) {
  const isAvail = /availability|uptime/i.test(kpi.name + ' ' + p);
  let m;

  // informational parts: "99.99% is FY28+ only", "completion = tested + documented"
  if (/\bFY\d{2}\b.*\bonly\b/i.test(p)) return { skip: true, note: `Not measured now: "${p}".` };
  if (/^[^=≤≥<>]+=[^=]+$/.test(p) && !/=\s*0\s*$/.test(p) &&!/\b(SLA|clock)\b/i.test(p.split('=')[0])) return { skip: true, note: `Definition from the JD: "${p}".` };

  // priority times: "P1 ≤2 hrs", "P1 median ≤5 min"
  if ((m = p.match(/^(P\d)\s*(median)?\s*(≤|<=)\s*(\d+(?:\.\d+)?)\s*(min|minutes|h|hrs?|hours?)\b(.*)$/i))) {
    const unit = /^m/i.test(m[5]) ? 'min' : 'hrs';
    const detect = /MTTD|detect/i.test(kpi.name);
    return { name: `${m[1]} median time to ${detect ? 'detect' : 'restore'}`, kind: 'time',
      formula: `Median of (${detect ? 'ticket + owner time − first symptom time' : 'verified restore time − detection time'}) for all ${m[1]} tickets in the period`,
      numerator: `Median ${m[1]} time to ${detect ? 'detect' : 'restore'} (${unit})`, denominator: '', direction: '<=', target: +m[4], unit, scoring: 'linear',
      note: clean(m[6]) ? `JD adds: "${clean(m[6])}".` : '' };
  }

  // percentage with an operator, anywhere: "≥ 95% of ...", "Aged open ≤2%", "(≤ 3% unexplained)"
  if ((m = p.match(/(≥|>=|≤|<=)\s*(\d+(?:\.\d+)?)\s*%/))) {
    const dir = OPS[m[1]], value = +m[2];
    const before = clean(p.slice(0, m.index)), after = clean(p.slice(m.index + m[0].length));
    const subject = !weak(after) ? after : before && !weak(before) ? before : after || before;
    if (isAvail && dir === '>=') {
      return { name: weak(subject) ? kpi.name : shortName(subject), kind: 'availability',
        formula: '(Minutes in period − outage minutes) ÷ minutes in period × 100, leaving out approved maintenance windows',
        numerator: 'Minutes in period − outage minutes (excluding approved windows)', denominator: 'Minutes in period', direction: '>=', target: value, unit: '%', scoring: 'met',
        note: `Scored met / not met, because small misses in availability matter.${weak(subject) && subject ? ` JD wording: "${subject}".` : ''}` };
    }
    return percentMeasure(kpi, subject, dir, value);
  }

  // plain percentage: "100% TBT", "TBT/EHS 100%"
  if ((m = p.match(/^(\d+(?:\.\d+)?)\s*%\s*(.*)$/))) return percentMeasure(kpi, m[2], '>=', +m[1]);
  if ((m = p.match(/^(.*?)\s+(\d+(?:\.\d+)?)\s*%$/))) return percentMeasure(kpi, m[1], '>=', +m[2]);

  // time limits: "first contact ≤ 15 minutes", "customer contacted ≤15 minutes"
  if ((m = p.match(/^(.*?)\s*(≤|<=)\s*(\d+(?:\.\d+)?)\s*(min|minutes|h|hrs?|hours?)\b(.*)$/i))) {
    const unit = /^m/i.test(m[4]) ? 'min' : 'hrs';
    const subj = clean(m[1].replace(/\(?\s*target$/i, '')) || kpi.name;
    return { name: shortName(subj), kind: 'time', formula: `Median time from assignment for "${low(subj)}", across all jobs in the period`,
      numerator: `Median time (${unit})`, denominator: '', direction: '<=', target: +m[3], unit, scoring: 'linear',
      note: [clean(m[5]) ? `JD adds: "${clean(m[5])}".` : '', `Or as a %: jobs inside ${m[3]} ${unit} ÷ all jobs × 100.`].filter(Boolean).join(' ') };
  }

  // averages: "≥ 7 completed installs/day", "≥ 7 when tickets and access exist"
  if ((m = p.match(/(≥|>=|≤|<=)\s*(\d+(?:\.\d+)?)(?![\d.%])(.*)$/))) {
    const ratio = ratioOf(kpi.measurement);
    const perDay = /\/\s*day|per (available )?(tech-)?day/i.test(p + ' ' + kpi.name);
    const what = clean(m[3]).split(/\b(when|if)\b/)[0].replace(/\/\s*day/, '').trim();
    const num = ratio ? ratio.num : `Number of ${what || 'completed jobs'}`;
    const den = ratio ? ratio.den : perDay ? 'Days worked (available technician-days)' : 'Number of periods';
    const cond = (m[3].match(/\b(?:when|if)\b(.*)$/i) || [])[1];
    return { name: kpi.name, kind: 'average', formula: `${num} ÷ ${den}`, numerator: num, denominator: den, direction: OPS[m[1]], target: +m[2],
      unit: perDay ? 'per day' : '', scoring: 'linear', note: cond ? `Count only days when ${clean(cond)}.` : '' };
  }

  // zero targets: "0 cuts ...", "zero unmanaged MLOS", "unexplained loss = 0", "no false closes"
  if ((m = p.match(/^(0|zero|no)\s+(.*)$/i)) || (m = p.match(/^(.*?)\s*=\s*0$/))) {
    const what = clean(/^(0|zero|no)$/i.test(m[1]) ? m[2] : m[1]);
    const subj = weak(what) ? `${kpi.name}: ${what}` : what;
    return { name: shortName(subj), kind: 'count', formula: `Count of ${low(subj)} in the period`, numerator: `Count of ${low(subj)}`, denominator: '',
      direction: '<=', target: 0, unit: 'count', scoring: 'met', note: '' };
  }

  // "measurable SOP/threshold improvements" -> at least one in the period
  if (/improvements?$/i.test(p)) {
    const what = clean(p.replace(/^measurable\s+/i, ''));
    return { name: cap(what), kind: 'count', formula: `Count of ${low(what)} made and signed off in the period`, numerator: `Count of ${low(what)}`, denominator: '',
      direction: '>=', target: 1, unit: 'count', scoring: 'met', note: 'JD gives no number — at least 1 per period assumed. Confirm with the role owner.' };
  }

  // trend: "MTBF not worse QoQ"
  if (/not worse|QoQ|MoM/i.test(p)) {
    return { name: cap(p), kind: 'trend', formula: "This period's value ÷ the previous period's value × 100", numerator: 'Value this period', denominator: 'Value last period',
      direction: '>=', target: 100, unit: '% of last period', scoring: 'met', note: 'Higher is better for MTBF; check the direction for other figures.' };
  }

  // routine tasks with a frequency: "Daily pack", "Pending board reviewed hourly", "weekly pack to HoI"
  for (const [re, per] of PERIOD) if (re.test(p)) {
    return { name: cap(p), kind: 'percent', formula: `${cap(per)} where it was done ÷ all ${per} in the period × 100`, numerator: `${cap(per)} where "${low(p)}" was done`,
      denominator: `All ${per} in the period`, direction: '>=', target: 100, unit: '%', scoring: 'linear', note: '' };
  }

  // item standards with no number: "complete records", "backups current", "SLDs in 10 days"
  if (ITEMS.test(p)) { const r = percentMeasure(kpi, p, '>=', 100); return { ...r, note: [r.note, 'JD gives no number — 100% assumed. Confirm with the role owner.'].filter(Boolean).join(' ') }; }

  // anything else: a yes / no check by the line manager
  return { name: shortName(p), kind: 'check', formula: 'Line manager confirms Yes / No for the period against the evidence',
    numerator: 'Yes = 1, No = 0', denominator: '', direction: '>=', target: 1, unit: 'yes/no', scoring: 'met',
    note: 'Not measurable as written — agree what counts as done with the role owner.' };
}

function suggest(kpi) {
  // blank KPI name in the JD: fall back to the target's wording, e.g. "FCR & Escalation SLA"
  if (/name missing in JD\]$/.test(kpi.name)) kpi = { ...kpi, name: shortName(String(kpi.target || 'This KPI').replace(/\s*(=|≥|≤|>=|<=|<|>)\s*[\d.]+\s*%?/g, '').replace(/\s*;\s*/g, ' & ')) };
  const notes = [], list = [];
  // the JD's own formula(s) in its Measurement column come first (lib/formula.js); from the Target column then only the
  // "zero …" parts are added (e.g. "zero safety incidents"), as the formulas already cover its percentages
  const jd = require('./formula').measuresFrom(kpi);
  if (jd.length) {
    for (const m of jd) list.push({ ...m, source: kpi.measurement || '', evidence: kpi.evidence || '', frequency: kpi.frequency || '' });
    const extra = m => list.push({ ...m, source: kpi.measurement || '', evidence: kpi.evidence || '', frequency: kpi.frequency || '' });
    const short = /Check: the JD's Target column/.test(jd[0].note);
    for (const part of parts(kpi.target)) {
      const m = measureFor(kpi, part);
      if (!m || m.skip) continue;
      if (m.kind === 'count' && +m.target === 0) { if (!/%/.test(m.name)) extra(m); continue; }
      // the Target column has more than the formulas: a target no formula has (same direction and number) is kept as its own measure
      const words = t => String(t || '').toLowerCase().match(/[a-z]{4,}/g)?.filter(w => !['target', 'rate', 'with', 'within', 'across', 'from'].includes(w)) || [];
      const named = jd.some(j => words(j.name).some(w => words(part).includes(w))); // e.g. "target conversion" and the formula "Conversion"
      if (short && !(m.kind === 'check' && named) && !jd.some(j => j.direction === m.direction && +j.target === +m.target && (j.unit === '%') === (m.unit === '%')))
        extra({ ...m, note: [m.note, 'From the JD\'s Target column: there is no formula for it in the Measurement column.'].filter(Boolean).join(' ') });
    }
    return list.map((m, i) => ({ no: i + 1, ...m, rule: scoreRule(m) }));
  }
  for (const part of parts(kpi.target)) {
    const m = measureFor(kpi, part);
    if (m.skip) { notes.push(m.note); continue; }
    list.push({ ...m, source: kpi.measurement || '', evidence: kpi.evidence || '', frequency: kpi.frequency || '' });
  }
  if (!list.length) list.push({ name: kpi.name, kind: 'check', formula: 'Line manager confirms Yes / No for the period against the evidence', numerator: 'Yes = 1, No = 0',
    denominator: '', direction: '>=', target: 1, unit: 'yes/no', scoring: 'met', source: kpi.measurement || '', evidence: kpi.evidence || '', frequency: kpi.frequency || '',
    note: 'No target in the JD — agree one.' });
  if (notes.length) list[0].note = [list[0].note, ...notes].filter(Boolean).join(' ');
  return list.map((m, i) => ({ no: i + 1, ...m, rule: scoreRule(m) }));
}

// plain-words scoring rule shown next to each measure
function scoreRule(m) {
  const c = require('./scoring').cap(), max = c > 100 ? `max ${c}%` : 'max 100%';
  const t = `${SIGN[m.direction] || ''} ${m.target}${m.unit === '%' ? '%' : m.unit ? ' ' + m.unit : ''}`.trim();
  if (m.kind === 'check') return '100% if Yes, 0% if No';
  if (require('./formula').isInverse(m) && m.direction === '>=') return `100% − (number with a problem ÷ total × 100); then actual ÷ ${m.target}% (${max})`;
  if (m.kind === 'count' && +m.target === 0) return '100% if none, 0% if one or more';
  if (m.scoring === 'met') return `100% if ${t}, otherwise 0%`;
  return m.direction === '<=' ? `100% if ${t}; above that, target ÷ actual` : `Actual ÷ ${m.target}${m.unit === '%' ? '%' : ''} (${max})`;
}

module.exports = { suggest, parts, scoreRule };
