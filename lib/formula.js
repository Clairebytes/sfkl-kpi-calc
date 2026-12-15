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
const NOT_LABEL = /^(verification|target criteria|timeliness criteria|covers|requires|evidence|note|average of (the )?\w+ measures)$/i;
const NOT_DEN = /^(verification|covers|requires|enforces|ensures|governs|every|any|excludes|delays|pre-existing|evaluated|target criteria|min\.)/i;
const EQ_END = '⁣'; // where a pasted Word equation ended (a zero-width space in the JD)

function prep(s) {
  return String(s || '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/​/g, EQ_END)
    .replace(/[–—−]/g, '−').replace(/(\d)\s*%?\s*-\s*\(/g, m => m.replace('-', '−'))
    .replace(/\*/g, '×').replace(/\)\s*x\s*100/gi, ') × 100')
    // Dec 2026: square brackets are brackets ("[(A − B) ÷ C] × 100"), and |A − B| (a difference without its sign) is (A − B)
    .replace(/\[([^[\]]*[÷(][^[\]]*)\]/g, '($1)').replace(/\|([^|]{2,200})\|/g, '($1)') // (not "[-15 to -19 dBm]" inside a phrase)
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
// one "/" alone in a bracket that is then × 100, words on both sides: "(Reports Delivered on SLA /Reports Delivered) *100"
function oneCut(inner) {
  const i = inner.indexOf('/');
  return i > 0 && i === inner.lastIndexOf('/') && !/[()]/.test(inner) && /[A-Za-z]{2}/.test(inner.slice(0, i)) && /^\s*[A-Za-z]{2}/.test(inner.slice(i + 1)) ? [inner.slice(0, i), inner.slice(i + 1)] : null;
}
function divide(inner) {
  if (/÷/.test(inner)) {
    // the last ÷ outside inner brackets ("((A ÷ B) × 100) ≥ 85%" has none: it is not this bracket's sum)
    let d = 0, at = -1; for (let i = 0; i < inner.length; i++) { const ch = inner[i]; if (ch === '(') d++; else if (ch === ')') d--; else if (ch === '÷' && d === 0) at = i; }
    if (at < 0) return null;
    return [inner.slice(0, at), inner.slice(at + 1)];
  }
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
  const absd = /\|[^|]{2,200}\|/.test(String(measurement || "")); // |A − B|: the size of the difference, + or −
  // a Word equation scored against its target: "Score = min(100%, ((A ÷ B) × 100) ÷ 85%)" is the sum (A ÷ B) × 100, aiming for 85%
  const s = prep(measurement).replace(/^\s*(?:[A-Za-z ]{1,30}=\s*)?min\s*\(\s*100\s*%\s*,\s*([\s\S]*)\)\s*$/i, '$1')
    .replace(/\)\s*÷\s*(\d+(?:\.\d+)?)\s*%\s*\)/g, ') ≥ $1%)'), out = [], used = [];
  const free = (a, b) => !used.some(([x, y]) => a < y && b > x);
  const take = (from, to, f) => { if (!free(from, to)) return; used.push([from, to]); out.push({ at: from, ...f }); };
  let m;

  // 1) brackets: (A ÷ B) × 100 …, 100% − (A / B), and the flat ones
  for (let start = s.indexOf('('); start >= 0; start = s.indexOf('(', start + 1)) {
    let d = 0, end = -1;
    for (let i = start; i < s.length; i++) { if (s[i] === '(') d++; else if (s[i] === ')' && --d === 0) { end = i; break; } }
    if (end < 0) continue;
    const inner = s.slice(start + 1, end), rest = s.slice(end + 1);
    // "100% − (A ÷ B)", and "(1 − (A ÷ B)) × 100" (Dec 2026): the rate taken away from the whole
    const invM = s.slice(Math.max(0, start - 9), start).match(/(?:100\s*%?|\(\s*1)\s*−\s*\(?\s*$/), inv = !!invM;
    const from = inv ? Math.max(0, start - 9) + invM.index + (invM[0].startsWith('(') ? 1 : 0) : start;
    const strong = /÷/.test(inner) || /"/.test(inner) || /\/\s*"?\s*Total\b/i.test(inner);
    const flat = strong ? null : flatOf(inner, rest, inv);
    if (flat) { take(from, end + 1 + flat.len, { ...flat, text: s.slice(from, end + 1 + flat.len) }); start = end; continue; }
    // Dec 2026: only the top of the fraction in brackets — "(A − B) ÷ C × 100 ≤ 3%"
    const over = !divide(inner) && /(?:^|[=:(•.;])\s*$/.test(s.slice(0, inv ? from : start)) && rest.match(/^\s*÷\s*([A-Za-z][^÷()=;:]{1,120}?)\s*×\s*100\b\s*%?/);
    // (not "… within ±5%": a target either side can't be scored as one number)
    if (over && !NOT_DEN.test(over[1].trim()) && !/^\s*(?:within\b|±)/i.test(rest.slice(over[0].length))) {
      const more = rest.slice(over[0].length), t = targetAfter(more), tail = t ? (more.match(/^[^%]*%/) || [''])[0] : '';
      take(from, end + 1 + over[0].length + tail.length, { num: unwrap(inner), den: unwrap(over[1]), inverse: inv, times100: true,
        op: t && t.op, target: t && t.target, text: s.slice(from, end + 1) + over[0] + tail });
      start = end; continue;
    }
    // × 100 makes it a percentage; Dec 2026: "((A ÷ B) × 50) + ((C ÷ D) × 50)" is the average of two percentages (checked below)
    const tm = rest.match(/^\s*\)?\s*×\s*(100|50|25|20)\b/), times = !!tm, wt = tm ? +tm[1] : 0, parts = divide(inner) || (times ? oneCut(inner) : null);
    if (parts && (times || inv || /^\s*\)?\s*(?:[.;]|\d[.)]|Target\b|Timeliness\b|\(|$)/.test(rest))) {
      const t = targetAfter(rest), tail = t ? (rest.match(/^[^%]*%/) || [''])[0] : (rest.match(/^\s*\)?\s*×\s*\d+/) || [''])[0];
      take(from, end + 1, { num: unwrap(parts[0]), den: unwrap(parts[1]), inverse: inv, times100: times || inv, wt,
        op: t && t.op, target: t && t.target, text: s.slice(from, end + 1) + tail });
      start = end;
    }
  }
  // parts weighted × 50 (or × 25, × 20) are read only when they are equal and add up to 100: the KPI is then their average
  const parts = out.filter(f => f.wt && f.wt !== 100);
  if (parts.length && !(parts.every(f => f.wt === parts[0].wt) && parts.length * parts[0].wt === 100))
    for (const f of parts) out.splice(out.indexOf(f), 1);

  // 2) pasted equations: Label=B∑(A)×100≥90%  /  Label=BA×100=100%  (the "out of" first, no space before A)
  const EQ = new RegExp(`([A-Z][A-Za-z0-9 &/-]{1,40}?)\\s*[=:]\\s*([^=:]{6,220}?)${EQ_END}?\\s*×\\s*100\\s*${OP}\\s*${NUM}\\s*%`, 'g');
  while ((m = EQ.exec(s))) {
    const from = m.index, to = from + m[0].length;
    if (!free(from, to)) continue;
    const body = m[2].split(EQ_END).join('').trim(); let num, den, g;
    if ((g = body.match(/^(.*?)∑\s*\((.*)\)$/))) { den = g[1]; num = g[2]; }
    else { const k = body.search(/[a-z0-9)](?=[A-Z][a-z])/); if (k > 0) { den = body.slice(0, k + 1); num = body.slice(k + 1); } }
    if (num && den) take(from, to, { label: unq(m[1]), num: unwrap(num), den: unwrap(den), inverse: false, times100: true, op: m[3], target: +m[4], text: m[0], eq: true });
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

  // 4) Dec 2026: a formula written plainly with no name before it, when nothing above was found —
  //      "Incoming interactions handled within SLA ÷ Total incoming interactions × 100", "Achieved Quotas/Targets*100",
  //      "Days attended divided by days scheduled on Rota, times 100", and "Acquired vs Target" (what was done against what
  //      was planned; used only when the target is a %, see measuresFrom). A plain "/" needs the "× 100" (or "Total" after it),
  //      so a phrase such as "Uptime/availability of dashboards" is not read as a sum.
  //    Dec 2026: several written one after another in the cell ("A ÷ B × 100 C ÷ D × 100", the JD's lines run together), each
  //    may have a name before it ("Leaver revocation compliance = A ÷ B × 100"), and they are read next to bracketed ones too.
  const t0 = s.replace(/\s+(?:(?:Verification|Target Criteria|Evidence)\b|(?:verification|target criteria|evidence)\s*:).*$/, '');
  const TIMES = '(?:,?\\s*(?:×|\\bx\\b|\\btimes\\b|\\bmultiplied\\s+by\\b)\\s*100\\b\\s*%?)';
  const ENDS = new RegExp(`${TIMES}(?:\\s*${OP}\\s*${NUM}\\s*%)?\\s*[.;]?`, 'gi');
  const cuts = [0]; while ((m = ENDS.exec(t0))) cuts.push(m.index + m[0].length);
  cuts.push(t0.length);
  for (let i = 0; i + 1 < cuts.length; i++) {
    let a = cuts[i]; const b = cuts[i + 1];
    if (b <= a || !free(a, b)) continue;
    let seg = t0.slice(a, b), label = '';
    const skip = (re) => { const x = seg.match(re); if (x) { a += x[0].length; seg = seg.slice(x[0].length); return x; } return null; };
    skip(/^[\s/.;,•·-]*/);
    skip(/^average of (?:the )?\w+ measures\b[.:]?\s*/i);
    skip(/^\d[.)]\s*/);
    const lead = seg.match(/^.*,\s*\/\s*(?=[A-Z])/); if (lead) skip(new RegExp(`^.{${lead[0].length}}`)); // "Monthly assessment of …, / Tickets …"
    const lb = seg.match(/^([A-Z][A-Za-z0-9 %&'()-]{1,60}?)\s*[=:]\s*(?=[A-Za-z])/); if (lb && !NOT_LABEL.test(lb[1].trim())) { label = unq(lb[1]).replace(/\s*%$/, ''); skip(new RegExp(`^.{${lb[0].length}}`)); }
    skip(/^\d{1,3}(?:\.\d+)?\s*%\s+(?:of\s+)?/);
    // with a ÷ (or "divided by") the phrases may hold a "/" ("disclosure/action", "sites / rings"); a plain "/" needs the "× 100" or "Total"
    const div = /÷|\bdivided\s+by\b/i.test(seg);
    const W = div ? '([A-Za-z][^÷=;:]{1,140}?)' : '([A-Za-z][^÷/=;:]{1,140}?)';
    const BARE = new RegExp(`^\\s*${W}\\s*(${div ? '÷|\\bdivided\\s+by\\b' : '\\/'})\\s*${W}\\s*(${TIMES})?\\s*(?:${OP}\\s*${NUM}\\s*%)?\\s*(?:[.;]|$)`, 'i');
    if ((m = seg.match(BARE)) && (m[2] !== '/' || m[4] || /^\s*(?:Total|All)\b/i.test(m[3]))) {
      const num = unwrap(m[1].replace(/\s+(?:is|are)\s*$/i, '').replace(/^.*\(\s*%\s*\)\s*(?=[A-Za-z])/, '')), den = unwrap(m[3].replace(/\.$/, ''));
      if (num && den && !/\d{2,}\s*%/.test(num + den) && !NOT_DEN.test(den) && !/[≥≤<>]\s*\d/.test(den)) // not "Headcount ≥ 24 hrs"
        take(a, a + m[0].length, { label, num, den, inverse: false, times100: !!m[4], pctIf: !m[4], op: m[5] || null, target: m[6] != null ? +m[6] : null, text: m[0].trim().replace(/[.;]$/, '') });
    }
  }
  if (!out.length) {
    const t = t0.replace(/^\s*\d{1,3}(?:\.\d+)?\s*%\s+(?:of\s+)?/, '');
    {
      const VS = /^\s*([A-Za-z][A-Za-z0-9 '&()/-]{1,60}?)\s+(?:vs\.?|versus)\s+([A-Za-z][A-Za-z0-9 '&()/-]{1,60}?)(?:\s+at\s+\d{1,3}\s*%)?\s*\.?\s*$/i;
      // only "done vs planned": the second half is the target, plan, schedule, budget… ("PM calendar vs completed job cards" or
      // "SavBill vs category" name where the figures come from, not a sum)
      if ((m = t.match(VS)) && /\b(target|plan|planned|schedule|scheduled|rota|designed|constructed|delivered|budget|quota|forecast)s?\b/i.test(m[2]) && !/^(savbill|nms|crm|erp|sap|freshdesk)\b/i.test(m[1])) {
        let num = unwrap(m[1]); const den = unwrap(m[2]);
        if (/^SLA$/i.test(num)) num = `${den} within SLA`; // "SLA vs Reports Delivered": the reports delivered within the SLA, out of all delivered
        take(0, m[0].length, { num, den, inverse: false, times100: true, vs: true, text: m[0].trim().replace(/\.$/, '') });
      }
    }
  }

  // a pasted Word equation guessed upside down, when the JD also writes the same sum out plainly: the plain one is kept
  const key = (a, b) => `${String(a).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}÷${String(b).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
  for (const f of out.filter(f => f.eq)) if (out.some(g => !g.eq && (key(g.num, g.den) === key(f.den, f.num) || key(g.num, g.den) === key(f.num, f.den)))) out.splice(out.indexOf(f), 1);
  return out.sort((a, b) => a.at - b.at).map(f => ({ vs: !!f.vs, pctIf: !!f.pctIf,
    label: f.label || labelBefore(s, f.at), num: cap(f.num) + (absd && /\s[−-]\s/.test(f.num) ? " (the difference, without a minus sign)" : ""), den: cap(f.den), inverse: !!f.inverse, times100: !!f.times100,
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
  const tg0 = targetsOf(kpi.target), pctOnly = tg0.some(t => t.unit === '%') && !tg0.some(t => t.unit && t.unit !== '%');
  // a plain "A ÷ B" with no "× 100": a percentage when the KPI's target is one, else an average (A ÷ B)
  // "Acquired vs Target": used when the target is a % or names no number at all ("Achieve assigned ROE Targets per month" = 100% of it);
  // not when the target is a count ("≥ 20 sites"), which is scored on the count itself
  const fs = read(kpi.measurement).filter(f => !f.vs || tg0.some(t => t.unit === '%') || !tg0.length).map(f => f.pctIf && pctOnly ? { ...f, times100: true } : f);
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
        || (f.times100 ? crit.filter(t => t.unit === '%')[same.indexOf(f)] : crit.find(t => t.unit !== '%'))
        || (pool.length > same.length ? pool[same.indexOf(f)] : null); // more targets than formulas: the one in the same place (the first measure says to check it)
      if (t) { op = t.op || '>='; target = t.target; if (!f.times100) unit = t.unit; }
      else { op = '>='; target = f.times100 ? 100 : 0; note.push(f.vs && /\btargets?\b/i.test(`${f.den} ${kpi.target}`) ? 'Reaching the target given is 100%.' : 'The JD gives no number for this formula — 100% assumed. Confirm with the role owner.'); }
    }
    let dir = OPS[op] || '>=';
    if (!f.inverse && op !== '≥' && op !== '>=' && LOWER.test(`${f.label} ${f.num}`) && !(op === '=' && +target === 100 && unit === '%')) dir = '<='; // "… = 100%" is never lower-is-better
    const name = f.label || (fs.length > 1 ? `${kpi.name} (${i + 1})` : kpi.name);
    const g = t => /\s[−+-]\s/.test(t) ? `(${t})` : t; // "(Total Operating Hours − Unplanned Downtime) ÷ …"
    const formula = f.inverse ? `100% − (${g(f.num)} ÷ ${g(f.den)}) × 100` : f.times100 ? `(${g(f.num)} ÷ ${g(f.den)}) × 100` : `${g(f.num)} ÷ ${g(f.den)}`;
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

// Dec 2026 (user): the figure boxes laid out as the JD writes the formula, word for word — "Score = min(100%, ((( [ ] ÷ [ ] ) × 100) ÷ 85%))",
// with a box for each part of a sum ("( [ ] − [ ] − [ ] ) ÷ [ ] × 100"). For each measure (same order): a list of
//   { t: 'text from the JD' } and { f: 'numerator' | 'denominator', w: 'the JD's words for that box' } and { op: '−' | '+', f } between parts,
// or null when the JD's wording can't be matched (the plain [ ] ÷ [ ] layout is used then).
const HINT = /\s*\(the difference, without a minus sign\)\s*$/;
function phraseRe(p) {
  const w = String(p || '').replace(HINT, '').match(/[A-Za-z0-9%≥≤]+/g);
  return w ? new RegExp(w.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^A-Za-z0-9%≥≤]{1,8}'), 'i') : null;
}
function findFrom(text, re, from) { const m = re && re.exec(text.slice(from)); return m ? { at: from + m.index, end: from + m.index + m[0].length } : null; }
// the parts of a phrase written as a sum ("A − B − C", "A + B"), split where the JD has a spaced − or + outside brackets
function termsOf(span) {
  const out = []; let d = 0, last = 0;
  for (let i = 0; i < span.length; i++) {
    const ch = span[i];
    if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--;
    else if (d === 0 && /[−–+-]/.test(ch) && span[i - 1] === ' ' && span[i + 1] === ' ') { out.push(span.slice(last, i - 1), ch === '+' ? '+' : '−'); last = i + 2; }
  }
  out.push(span.slice(last));
  return out.map(x => typeof x === 'string' ? x.trim() : x);
}
function layout(measurement, measures) {
  const M = String(measurement || '').replace(/[\u200b\u2063]/g, '').replace(/\s+/g, ' ');
  let prev = 0;
  return (measures || []).map(m => {
    if (!m || !m.numerator || !m.denominator) return null;
    const n = findFrom(M, phraseRe(m.numerator), prev); if (!n) return null;
    const d = findFrom(M, phraseRe(m.denominator), n.end); if (!d) return null;
    const mid = M.slice(n.end, d.at);
    if (!/^["\s)\]|]*(÷|\/|divided by)["\s(\[|]*$/i.test(mid)) return null;
    // what comes before: the formula's name ("Wastage Rate = [(", "Score =min(100%, (((") or only its brackets / "100% − ("
    let start = prev; const B = /\.\s+(?=\S)|;\s*|\s\/\s|(?:^|\s)\d[.)]\s+|•\s*/g; let b;
    while ((b = B.exec(M)) && b.index < n.at) if (b.index + b[0].length <= n.at && b.index + b[0].length > start) start = b.index + b[0].length;
    let pre = M.slice(start, n.at);
    if (!/^[^=:]{1,60}[=:]\s*(?:min\s*\(\s*100\s*%\s*,)?["\s(\[|]*$/i.test(pre)) pre = (pre.match(/(?:(?:100\s*%?|\(\s*1|\[\s*1|1)\s*[−–-]\s*)?["\s(\[|]*$/) || [''])[0];
    // what comes after: brackets, × 100, "÷ 85%", and the target written next to it ("≤ 3%")
    const post = (M.slice(d.end).match(/^["\s)\]|]*(?:[×x*]\s*100\b\s*%?)?["\s)\]|]*(?:÷\s*\d+(?:\.\d+)?\s*%["\s)\]]*)?(?:\s*(?:[≥≤<>]=?|=)\s*\d+(?:\.\d+)?\s*(?:%|sec(?:onds?)?|min(?:utes?)?|hrs?|hours?|days?)?)?/i) || [''])[0].replace(/\s+$/, '');
    prev = d.end + post.length;
    const out = [];
    const tq = x => x.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim(); // the quote marks some JDs put round each phrase
    if (tq(pre)) out.push({ t: tq(pre) });
    const box = (f, span) => termsOf(span).forEach(x => out.push(x === '−' || x === '+' ? { op: x, f } : { f, w: x.replace(/^["\s]+|["\s]+$/g, '') }));
    box('numerator', M.slice(n.at, n.end)); out.push({ t: tq(mid) || '÷' }); box('denominator', M.slice(d.at, d.end));
    if (tq(post)) out.push({ t: tq(post) });
    return out;
  });
}

// the figures typed in each box (lib/month.js and lib/own.js save them, so the boxes show them again): JSON text or null
function partsOf(v) {
  let o = v; if (typeof v === 'string') { if (!v.trim()) return null; try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== 'object') return null;
  const out = {};
  for (const f of ['numerator', 'denominator']) if (Array.isArray(o[f]) && o[f].length <= 12) out[f] = o[f].map(x => String(x ?? '').slice(0, 60));
  return Object.keys(out).length && Object.values(out).some(a => a.some(x => x.trim())) ? JSON.stringify(out) : null;
}
// each measure of a KPI with its layout (only those made from the JD's formula: the others don't follow the JD's words)
function layoutsOf(kpiMeasurement, measures) {
  const jd = measures.filter(m => /^Formula from the JD's Measurement column/.test(m.note || '') && m.numerator && m.denominator);
  const L = layout(kpiMeasurement, jd), by = new Map(jd.map((m, i) => [m.id, L[i]]));
  return measures.map(m => by.get(m.id) || null);
}

module.exports = { read, targetsOf, measuresFrom, isInverse, follows, layout, partsOf, layoutsOf };
