// Scoring settings (Dec 2026, Internal Audit's KPI portal brief): "Bands and cap are settings, not hard-coded."
//   - the rating bands: the lowest whole % of each level L5 … L1, and each level's short name
//   - the cap: the most one KPI can score, as a % of its weight (100% = reaching the target earns the full weight, no more)
//   - the total is rounded to the nearest whole % and then read against the bands (70.6 → 71% → Level 3)
// HR or an administrator changes them on Users & access → Scoring rules. A change counts for months still open:
// a closed month keeps the scorecards (with their levels) saved when it was closed.
const { getSetting, setSetting } = require('./db');

const DEFAULT_LEVELS = [
  { level: 5, min: 90, label: 'Outstanding' }, { level: 4, min: 80, label: 'Exceeds Expectations' }, { level: 3, min: 71, label: 'Meets Expectations' },
  { level: 2, min: 60, label: 'Needs Development' }, { level: 1, min: 0, label: 'Does Not Meet Expectations' }
];
const DEFAULT_CAP = 100, CAP_MIN = 100, CAP_MAX = 150;

function levels() {
  try {
    const v = JSON.parse(getSetting('rating_levels', 'null'));
    if (Array.isArray(v) && v.length === 5) return v.map(l => ({ level: +l.level, min: +l.min, label: String(l.label) })).sort((a, b) => b.level - a.level);
  } catch { /* the defaults */ }
  return DEFAULT_LEVELS.map(l => ({ ...l }));
}
const cap = () => { const c = Number(getSetting('score_cap', DEFAULT_CAP)); return Number.isFinite(c) && c >= CAP_MIN && c <= CAP_MAX ? c : DEFAULT_CAP; };

// "90% – 100%", "80% – 89%" … from the bands (the top band runs to the cap's 100% total)
const ranges = ls => ls.map((l, i) => ({ ...l, range: i === 0 ? `${l.min}% – 100%` : `${l.min}% – ${ls[i - 1].min - 1}%` }));
// the level for a total: rounded to the nearest whole % first (as the brief says), then read against the bands
const round = score => Math.round(score);
function levelOf(score, ls = levels()) {
  const r = round(score), l = ls.find(x => r >= x.min) || ls[ls.length - 1];
  return { level: l.level, label: l.label, rounded: r };
}

function save(body) {
  const ls = (Array.isArray(body.levels) ? body.levels : []).map(l => ({ level: +l.level, min: Number(l.min), label: String(l.label || '').trim().slice(0, 40) }))
    .sort((a, b) => b.level - a.level);
  if (ls.length !== 5 || ls.some((l, i) => l.level !== 5 - i)) throw new Error('Give all five levels, L5 to L1.');
  for (const l of ls) {
    if (!l.label) throw new Error(`Give Level ${l.level} a name.`);
    if (!Number.isInteger(l.min) || l.min < 0 || l.min > 100) throw new Error(`Level ${l.level}: the lowest score must be a whole number from 0 to 100.`);
  }
  if (ls[4].min !== 0) throw new Error('Level 1 has to start at 0%, so every score gets a level.');
  for (let i = 1; i < 5; i++) if (ls[i].min >= ls[i - 1].min) throw new Error(`Level ${ls[i].level} must start below Level ${ls[i - 1].level} (${ls[i - 1].min}%).`);
  const c = Number(body.cap);
  if (!Number.isInteger(c) || c < CAP_MIN || c > CAP_MAX) throw new Error(`The cap must be a whole number from ${CAP_MIN} to ${CAP_MAX} (%).`);
  setSetting('rating_levels', JSON.stringify(ls));
  setSetting('score_cap', c);
  return get();
}
const get = () => ({ levels: ranges(levels()), cap: cap(), defaults: { levels: ranges(DEFAULT_LEVELS), cap: DEFAULT_CAP }, capMin: CAP_MIN, capMax: CAP_MAX });

// What each level means: the rating & reward matrix shown on every scorecard and in Help. HR or an administrator changes the
// wording on Users & access → Scoring rules (setting level_info); these defaults are HR's template
// (SFKL_HR_PerformanceScorecard_IndividualKPIs_091226_v1.1.docx). "nr" is Not Rated: a scorecard that is provisional.
// The wording is the same for every month, closed ones included; the bands (what score gives which level) are set above.
const INFO_KEYS = ['5', '4', '3', '2', '1', 'nr'];
const INFO_FIELDS = { title: 80, meaning: 1200, merit: 400, action: 1200 };
const DEFAULT_INFO = {
  5: { title: 'Outstanding Performance', merit: 'Yes, top tier (subject to the approved merit pool)',
    meaning: 'Delivers all, or almost all, targets in full, to a high quality standard and with verified evidence. Needs little oversight, improves how work is done and supports the team.',
    action: 'Calibration panel and CEO confirm. All KPI evidence verified by Internal Audit. CEO commendation. Priority fast-track on the promotion and succession bench. Priority for advanced training, and certification sponsorship where budget allows.' },
  4: { title: 'Exceeds Expectations', merit: 'Yes, above average (subject to the approved merit pool)',
    meaning: 'Delivers most targets in full and the rest close to target. Quality and evidence are consistently good, and the person takes on extra duties without being asked.',
    action: 'Recognition by the HOD. Specialised skills training. Considered for a lateral move or promotion when a role opens.' },
  3: { title: 'Meets Expectations (Baseline Benchmark)', merit: 'Yes, standard (subject to the approved merit pool)',
    meaning: 'The expected rating for a competent, reliable performer. Meets the main targets in the JD, on time and with verified evidence, with normal supervision. Most staff are expected here.',
    action: 'Continue in role. Standard in-house training. Targets agreed for the next cycle.' },
  2: { title: 'Needs Development', merit: 'No merit increase this cycle. Reviewed at the next cycle.',
    meaning: 'Misses several targets, or one major target. Some areas are strong but results are inconsistent or evidence is weak. Support and a clear plan are needed to reach the standard.',
    action: 'Written 90-day Development Plan agreed with the manager. Monthly reviews, HR copied. Training or coaching aimed at the specific gaps. A second Level 2 in a row is treated as Level 1.' },
  1: { title: 'Does Not Meet Expectations', merit: 'No merit increase. No bonus or incentive.',
    meaning: 'Falls well below target on most KPIs, or fails a critical KPI, despite support. The role is not being delivered at an acceptable standard.',
    action: 'Formal written Performance Improvement Plan of 60 days, run with HR, with fortnightly reviews. Capability action only after a failed PIP and a fair hearing, under the Employment Act 2007 (sections 41, 43 and 45). A second Level 1 in a row goes to HR for decision.' },
  nr: { title: 'Provisional or Not Rated', merit: 'Decided by HR. No automatic penalty.',
    meaning: 'Used when the employee was in role for under 3 months of the period, was on approved leave for over half of it, or the evidence was not verified by the cut-off. The score is shown as provisional.',
    action: 'Rated at the next cycle. A KPI with no verifiable evidence by the cut-off scores zero until the evidence is verified.' }
};
// Rules that apply to all ratings (HR's scorecard template, 16 Dec 2026): shown under "What each level means" and on the printed scorecard
const RULES = [
  ['1. One scale', 'The same KPI weights, scoring formula, achievement cap and rating bands apply to every employee. They are held on the Rating Scale sheet.'],
  ['2. Evidence', 'A rating is provisional until Internal Audit has verified the evidence. A KPI with no verifiable evidence by the cut-off scores zero until it is verified.'],
  ['3. Outside your control', 'A KPI may be marked N/A for a documented cause outside the employee\'s control (force majeure, system outage, supplier or customer delay). The HOD proposes and HR approves. The remaining weights rescale automatically.'],
  ['4. Critical breach', 'A confirmed critical HSE, fraud, data protection or ethics breach in the period caps the rating at Level 2, whatever the score. HR confirms the breach before the cap applies.'],
  ['5. Calibration', 'HR reviews ratings across managers and departments before they are final. A department with more than 40% of staff at Level 4 or 5, or a manager who rates everyone the same, is reviewed.'],
  ['6. Right to respond', 'The employee may record disagreement in Section E and appeal to the HOD, then HR, within 5 working days. The employee\'s signature confirms the discussion took place, not agreement.'],
  ['7. Department score', 'Not on this card. It is reported separately. Management decides how the individual and department scores combine for merit and bonus.'],
  ['8. Merit and local law', 'Merit eligibility means eligible, not entitled: it depends on the approved merit pool. Every action in the matrix is subject to the Employment Act (2007) and HR policy. HR confirms before any action is taken.']
].map(([title, text]) => ({ title, text }));
const pickInfo = (x, fallback) => Object.fromEntries(Object.keys(INFO_FIELDS).map(f => [f, typeof x?.[f] === 'string' ? x[f] : fallback[f]]));
function info() {
  let v = null; try { v = JSON.parse(getSetting('level_info', 'null')); } catch { /* the defaults */ }
  return Object.fromEntries(INFO_KEYS.map(k => [k, pickInfo(v && v[k], DEFAULT_INFO[k])]));
}
function saveInfo(body) {
  const src = body && body.info, out = {};
  if (!src || typeof src !== 'object') throw new Error('Nothing to save.');
  for (const k of INFO_KEYS) {
    const name = k === 'nr' ? 'Not Rated' : `Level ${k}`, x = src[k] || {};
    out[k] = {};
    for (const [f, max] of Object.entries(INFO_FIELDS)) {
      const t = String(x[f] ?? '').replace(/\r\n/g, '\n').trim();
      if (t.length > max) throw new Error(`${name}: keep it under ${max} characters.`);
      out[k][f] = t;
    }
    if (!out[k].title) throw new Error(`${name}: give the classification (e.g. "${DEFAULT_INFO[k].title}").`);
    if (!out[k].meaning) throw new Error(`${name}: say what the level means (performance definition and standards).`);
  }
  setSetting('level_info', JSON.stringify(out));
  return getInfo();
}
const getInfo = () => ({ info: info(), defaults: DEFAULT_INFO, fields: INFO_FIELDS });

module.exports = { RULES, levels, cap, ranges, levelOf, round, save, get, info, saveInfo, getInfo, DEFAULT_LEVELS, DEFAULT_CAP, DEFAULT_INFO };
