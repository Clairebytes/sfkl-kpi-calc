// Reads the formula(s) written in a JD's Measurement column, so a KPI is worked out the way its JD says
// (lib/suggest.js uses these before falling back to the wording of the Target column). No AI: fixed rules.
//
// The JDs write formulas in several ways; all of these are read:
//   Name = (A ÷ B) × 100 ≥ 95%                    the usual one (also with "/" and "*")
//   "Name"=("A" /"B" )×100≥100%                   quoted (Telesales)
//   Name = 100% − (A / B) × 100 = 100%            "100% minus the error rate" (scored as 100 − A ÷ B × 100)
//   Name = (A) × 100 ≥ B 90%                      a fraction typed flat: A over B, then the target
//   Name = (A) × B 100 < 5%                       the same, with B before the 100
//   Name = (A) × 100 ≥ 95%. B                     the same, with B after the target
//   Name = 100% − (A) = 100%. B                   flat "100% minus", B after the target
//   Name=B∑(A)×100≥90%   /   Name=BA×100=100%      pasted from a Word equation: B (the "out of") first, then A
//   1. SLA: (A / B) * 100 2. AHT: A / B           several numbered formulas; one without "× 100" is an average (A ÷ B)
//   AHT = A + B + C ≤ Total Calls Handled 300 sec an average typed flat
// Each formula found: { label, num, den, inverse, times100, op, target, unit, text }.

const OPS = { '≥': '>=', '>=': '>=', '=': '>=', '>': '>=', '≤': '<=', '<=': '<=', '<': '<=' };
const OP = '(≥|>=|≤|<=|=|<|>)';
const NUM = '(\\d+(?:\\.\\d+)?)';
const DEN = '([A-Za-z](?:[^%()]|\\([^()]*\\))*?)'; // an "out of": words, and brackets (which may hold a %, e.g. "(<65% Ret. or <90% QA)")
// lower is better, whatever operator the JD put
const LOWER = /\b(abandon|repeat|breach|defect|discrepan|error|misrout|mismatch|stagnant|loss|late|overdue|churn)/i;
const NOT_LABEL = /^(verification|target criteria|timeliness criteria|covers|requires|evidence|note)$/i;
const NOT_DEN = /^(verification|covers|requires|enforces|ensures|governs|every|any|excludes|delays|pre-existing|evaluated|target criteria|min\.)/i;
const EQ_END = '⁣'; // where a pasted Word equation ended (a zero-width space in the JD)

function prep(s) {
  return String(s || '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/​/g, EQ_END)
    .replace(/[–—−]/g, '−').replace(/(\d)\s*%?\s*-\s*\(/g, m => m.replace('-', '−'))
    .replace(/\*/g, '×').replace(/\)\s*x\s*100/gi, ') × 100')
    .replace(/\s+/g, ' ').trim();
}
const unq = s => String(s || '').replace(/"/g, '').split(EQ_END).join('').replace(/\s+/g, ' ').replace(/^[\s=:,.;/]+|[\s=:,.;/]+$/g, '').trim();
function balanced(s) { let d = 0; for (const ch of s) { if (ch === '(') d++; if (ch === ')' && --d < 0) return false; } return d === 0; }
// drop brackets round the whole phrase, and an unbalanced one at either end
function unwrap(s) {
  let t = unq(s);
  for (let i = 0; i < 3 && /^\(.*\)$/.test(t) && balanced(t.slice(1, -1)); i++) t = t.slice(1, -1).trim();
  const o = (t.match(/\(/g) || []).length, c = (t.match(/\)/g) || []).length;
  if (c > o && /\)$/.test(t)) t = t.slice(0, -1).trim();
  if (o > c && /^\(/.test(t)) t = t.slice(1).trim();
  return unq(t);
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// "A ÷ B" or "A / B" inside one bracket: ÷ wins; otherwise a "/" outside inner brackets — between quoted phrases,
// or before "Total", or after an inner bracket, or the last one with spaces round it
function divide(inner) {
  if (/÷/.test(inner)) { const i = inner.lastIndexOf('÷'); return [inner.slice(0, i), inner.slice(i + 1)]; }
  const cuts = []; let d = 0;
  for (let i = 0; i < inner.length; i++) { const ch = inner[i]; if (ch === '(') d++; else if (ch === ')') d--; else if (ch === '/' && d === 0) cuts.push(i); }
  if (!cuts.length) return null;
  const pick = cuts.find(i => /"\s*$/.test(inner.slice(0, i)) && /^\s*"/.test(inner.slice(i + 1)))
    ?? cuts.find(i => /^\s*"?\s*Total\b/i.test(inner.slice(i + 1)))
    ?? cuts.find(i => /\)\s*$/.test(inner.slice(0, i)))
    ?? [...cuts].reverse().find(i => inner[i - 1] === ' ' && inner[i + 1] === ' ');
  return pick == null ? null : [inner.slice(0, pick), inner.slice(pick + 1)];
}

// a fraction typed flat after "(A)"
function flatOf(inner, rest, inv) {
  const tries = [
    [new RegExp(`^\\s*×\\s*100\\s*${OP}\\s*${DEN}\\s+${NUM}\\s*%`), f => ({ op: f[1], den: f[2], target: f[3] })],
    [new RegExp(`^\\s*×\\s*${DEN}\\s+100\\s*${OP}\\s*${NUM}\\s*%`), f => ({ den: f[1], op: f[2], target: f[3] })],
    [new RegExp(`^\\s*(×\\s*100\\s*)?${OP}\\s*${NUM}\\s*%\\.?\\s*([A-Z][^.]*?)(?=\\s+Verification\\b|\\.|$)`), f => ({ times: !!f[1], op: f[2], target: f[3], den: f[4] }), true],
  ];
  for (const [re, get, after] of tries) {
    const f = rest.match(re); if (!f) continue;
    const g = get(f);
    if (after && !inv && !g.times) continue; // "(A) = N%. B" only after "100% −"
    const den = unwrap(g.den.replace(/\s+Verification\b.*$/i, ''));
    if (!den || NOT_DEN.test(den) || /=/.test(den) || den.length > 120) continue;
    return { num: unwrap(inner), den, inverse: inv, times100: true, op: g.op, target: +g.target, len: f[0].length };
  }
  return null;
}

// the name written before a formula: "Collection Completion Rate =", "1. SLA:", "\"Quota Achievement\"="
function labelBefore(s, at) {
  const before = s.slice(Math.max(0, at - 90), at).replace(/100\s*%?\s*−\s*\(?\s*$/, '').trimEnd();
  const m = before.match(/(?:^|[.;:]\s+|\d[.)]\s+|\)\s+|%\s+|\s)("?[A-Z][A-Za-z0-9 &/'-]{1,48}?"?)\s*[=:]\s*\(?\s*$/);
  const l = m ? unq(m[1]).replace(/^\d+[.)]\s*/, '') : '';
  return NOT_LABEL.test(l) ? '' : l;
}
const targetAfter = s => { const m = s.match(new RegExp(`^\\s*\\)?\\s*(?:×\\s*100\\s*)?${OP}\\s*${NUM}\\s*%`)); return m ? { op: m[1], target: +m[2] } : null; };

// all formulas in one Measurement text
function read(measurement) {
  const s = prep(measurement), out = [], used = [];
  const free = (a, b) => !used.some(([x, y]) => a < y && b > x);
  const take = (from, to, f) => { if (!free(from, to)) return; used.push([from, to]); out.push({ at: from, ...f }); };
  let m;

  // 1) brackets: (A ÷ B) × 100 …, 100% − (A / B), and the flat ones
  for (let start = s.indexOf('('); start >= 0; start = s.indexOf('(', start + 1)) {
    let d = 0, end = -1;
    for (let i = start; i < s.length; i++) { if (s[i] === '(') d++; else if (s[i] === ')' && --d === 0) { end = i; break; } }
    if (end < 0) continue;
    const inner = s.slice(start + 1, end), rest = s.slice(end + 1);
    const inv = /100\s*%?\s*−\s*\(?\s*$/.test(s.slice(Math.max(0, start - 9), start));
    const from = inv ? s.lastIndexOf('100', start) : start;
    const strong = /÷/.test(inner) || /"/.test(inner) || /\/\s*"?\s*Total\b/i.test(inner);
    const flat = strong ? null : flatOf(inner, rest, inv);
    if (flat) { take(from, end + 1 + flat.len, { ...flat, text: s.slice(from, end + 1 + flat.len) }); start = end; continue; }
    const parts = divide(inner), times = /^\s*\)?\s*×\s*100\b/.test(rest);
    if (parts && (times || inv || /^\s*\)?\s*(?:[.;]|\d[.)]|Target\b|Timeliness\b|\(|$)/.test(rest))) {
      const t = targetAfter(rest), tail = t ? (rest.match(/^[^%]*%/) || [''])[0] : (rest.match(/^\s*\)?\s*×\s*100/) || [''])[0];
      take(from, end + 1, { num: unwrap(parts[0]), den: unwrap(parts[1]), inverse: inv, times100: times || inv,
        op: t && t.op, target: t && t.target, text: s.slice(from, end + 1) + tail });
      start = end;
    }
  }

  // 2) pasted equations: Label=B∑(A)×100≥90%  /  Label=BA×100=100%  (the "out of" first, no space before A)
  const EQ = new RegExp(`([A-Z][A-Za-z0-9 &/-]{1,40}?)\\s*[=:]\\s*([^=:]{6,220}?)${EQ_END}?\\s*×\\s*100\\s*${OP}\\s*${NUM}\\s*%`, 'g');
  while ((m = EQ.exec(s))) {
    const from = m.index, to = from + m[0].length;
    if (!free(from, to)) continue;
    const body = m[2].split(EQ_END).join('').trim(); let num, den, g;
    if ((g = body.match(/^(.*?)∑\s*\((.*)\)$/))) { den = g[1]; num = g[2]; }
    else { const k = body.search(/[a-z0-9)](?=[A-Z][a-z])/); if (k > 0) { den = body.slice(0, k + 1); num = body.slice(k + 1); } }
    if (num && den) take(from, to, { label: unq(m[1]), num: unwrap(num), den: unwrap(den), inverse: false, times100: true, op: m[3], target: +m[4], text: m[0] });
  }

  // 3) averages: "AHT: A / B" (no × 100), and "AHT = A + B + C ≤ Total Calls Handled 300 sec"
  const AV = /(?:^|\s)(?:\d[.)]\s*)?([A-Z][A-Za-z0-9 &-]{1,30}?):\s*([A-Z][^/().;:]{2,80}?)\s+\/\s+([A-Z][^/().;:]{2,80}?)(?=\s+(?:Target|Verification|\d[.)])|[.;]|$)/g;
  while ((m = AV.exec(s))) {
    const from = m.index, to = from + m[0].length;
    if (!free(from, to) || NOT_LABEL.test(m[1].trim())) continue;
    take(from, to, { label: unq(m[1]), num: unwrap(m[2]), den: unwrap(m[3]), inverse: false, times100: false, text: m[0].trim() });
  }
  const AV2 = new RegExp(`([A-Z][A-Za-z ]{1,30}?)\\s*=\\s*([A-Z][^=]{3,160}?)\\s*${OP}\\s*((?:Total|All)\\b[^.%]*?)\\s+${NUM}\\s*(sec(?:onds?)?|min(?:utes?)?|hrs?|hours?)\\b`, 'g');
  while ((m = AV2.exec(s))) {
    const from = m.index, to = from + m[0].length;
    if (!free(from, to)) continue;
    take(from, to, { label: unq(m[1]), num: unwrap(m[2].replace(/\s*\+\s*/g, ' + ')), den: unwrap(m[4]), inverse: false, times100: false, op: m[3], target: +m[5],
      unit: /^s/.test(m[6]) ? 'sec' : /^m/.test(m[6]) ? 'min' : 'hrs', text: m[0] });
  }

  return out.sort((a, b) => a.at - b.at).map(f => ({
    label: f.label || labelBefore(s, f.at), num: cap(f.num), den: cap(f.den), inverse: !!f.inverse, times100: !!f.times100,
    op: f.op || null, target: f.target ?? null, unit: f.unit || '', text: f.text.split(EQ_END).join('').trim() }))
    .filter(f => f.num && f.den && f.num.length < 200 && f.den.length < 200);
}

// targets written in the KPI's Target column (or the JD's "Target Criteria"), in order: [{ label, op, target, unit }]
function targetsOf(target) {
  const out = [], s = prep(target).replace(/\([^()]*\)/g, ' '); // "≤ 300 sec (5 min)": the bracket repeats the same target
  const re = new RegExp(`([A-Za-z]+)?\\s*${OP}?\\s*${NUM}\\s*(%|sec(?:onds?)?\\b|min(?:utes?)?\\b|hrs?\\b|hours?\\b)?`, 'g');
  let m;
  while ((m = re.exec(s))) {
    if (!m[4] && !m[2]) continue;             // a bare number: not a target
    if (!m[4] && +m[3] <= 1) continue;        // a weight such as 0.85
    const u = m[4] || '';
    out.push({ label: (m[1] || '').trim(), op: m[2] || null, target: +m[3], unit: u === '%' ? '%' : /^s/.test(u) ? 'sec' : /^m/.test(u) ? 'min' : /^h/.test(u) ? 'hrs' : '' });
  }
  return out;
}

// the formulas as measures for lib/suggest.js (same shape as its own), or [] when the Measurement column has none
function measuresFrom(kpi) {
  const fs = read(kpi.measurement);
  if (!fs.length) return [];
  const tg = targetsOf(kpi.target), crit = targetsOf((String(kpi.measurement).match(/Target Criteria:([\s\S]*)$/i) || [])[1] || '');
  const first = l => ((l || '').toLowerCase().match(/[a-z]{2,}/) || [''])[0];
  // the Target column lists more targets than the formulas read: said on the first measure, for HR to check
  const short = tg.filter(t => t.unit === '%').length > fs.filter(f => f.times100).length || tg.filter(t => t.unit && t.unit !== '%').length > fs.filter(f => !f.times100).length;
  return fs.map((f, i) => {
    let op = f.op, target = f.target, unit = f.times100 ? '%' : f.unit, note = [];
    if (target == null) {
      // from the Target column: the same place in the list (when the numbers of each kind match), else the same name, else the Target Criteria
      const same = fs.filter(x => x.times100 === f.times100), pool = tg.filter(t => f.times100 ? t.unit === '%' : t.unit !== '%');
      const t = (pool.length === same.length ? pool[same.indexOf(f)] : null)
        || tg.find(t => t.label && first(t.label) === first(f.label))
        || (f.times100 ? crit.filter(t => t.unit === '%')[same.indexOf(f)] : crit.find(t => t.unit !== '%'));
      if (t) { op = t.op || '>='; target = t.target; if (!f.times100) unit = t.unit; }
      else { op = '>='; target = f.times100 ? 100 : 0; note.push('The JD gives no number for this formula — 100% assumed. Confirm with the role owner.'); }
    }
    let dir = OPS[op] || '>=';
    if (!f.inverse && op !== '≥' && op !== '>=' && LOWER.test(`${f.label} ${f.num}`)) dir = '<=';
    const name = f.label || (fs.length > 1 ? `${kpi.name} (${i + 1})` : kpi.name);
    const formula = f.inverse ? `100% − (${f.num} ÷ ${f.den}) × 100` : f.times100 ? `(${f.num} ÷ ${f.den}) × 100` : `${f.num} ÷ ${f.den}`;
    return { name: cap(name), kind: f.times100 ? 'percent' : 'average', formula, numerator: f.num, denominator: f.den, direction: dir,
      target: target ?? 0, unit, scoring: 'linear',
      note: [`Formula from the JD's Measurement column: "${f.text}".`,
        short && i === 0 ? `Check: the JD's Target column (${String(kpi.target || '').replace(/\s+/g, ' ')}) has more targets than the ${fs.length === 1 ? 'formula' : `${fs.length} formulas`} in its Measurement column — add the missing formula to the JD, or a measure here.` : '',
f.inverse ? 'Scored as 100% minus the rate: enter the number with a problem and the total.' : '', ...note].filter(Boolean).join(' ') };
  });
}

// a measure scored as "100% − rate" (lib/month.js, lib/own.js and the figures screen work it out this way)
const isInverse = m => /^\s*100\s*%?\s*[−–-]\s*\(/.test((m && m.formula) || '');

// whether a KPI's calculation (its measures) follows every formula in its JD's Measurement column (true when the JD has none)
const norm = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const followsOne = (ms, f) => ms.some(m => norm(m.numerator) === norm(f.numerator) && norm(m.denominator) === norm(f.denominator)
  && m.direction === f.direction && +m.target === +f.target && isInverse(m) === isInverse(f));
function follows(kpi, measures, jd = measuresFrom(kpi)) { return jd.every(f => followsOne(measures, f)); }

module.exports = { read, targetsOf, measuresFrom, isInverse, follows };
