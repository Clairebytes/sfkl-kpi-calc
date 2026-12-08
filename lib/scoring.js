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

module.exports = { levels, cap, ranges, levelOf, round, save, get, DEFAULT_LEVELS, DEFAULT_CAP };
