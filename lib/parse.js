// Reads the weighted KPI table out of a JD's text lines (from docx.js).
// Returns { title, docTitle, ref, version, effective, kpis[], statedTotal, problem }.
const cells = l => l.slice(5).split(/ \|\|(?: |$)/);
const field = (L, re) => { for (const l of L) { const m = l.match(re); if (m) return m[1].trim(); } return ''; };

// "20%", "20", "0.2", "20 %" -> 20; anything else -> null
function weightOf(s) {
  const t = String(s || '').replace(/\s+/g, '');
  if (!t) return null;
  let m = t.match(/^(\d+(?:\.\d+)?)%?$/);
  if (!m) return null;
  const n = +m[1];
  return n > 0 && n <= 1 && !t.includes('%') ? n * 100 : n;
}

function parseJd(lines) {
  const L = lines.map(s => s.trim()).filter(Boolean);
  const out = {
    title: field(L, /^ROW\| (?:Job Title|Position Title|Position)\s*:?\s*\|\| ([^|]+)/i),
    docTitle: field(L, /^ROW\| Document Title \|\| .*?[—–-]\s*([^—–]+)$/i),
    ref: field(L, /^ROW\| Document Reference \|\| ([^|]+)/i),
    version: field(L, /^ROW\| Version \|\| ([^|]+)/i),
    effective: field(L, /^ROW\| Effective Date \|\| ([^|]+)/i),
    kpis: [], statedTotal: null, tables: 0, problem: ''
  };
  // a Job Title with a dash of its own ("Team Head – SME / Enterprise Sales"): the Document Title ends with all of it,
  // so the role is named after all of it, not just the part after its last dash
  const whole = field(L, /^ROW\| Document Title \|\| ([^|]+)/i), t = (out.title || '').trim();
  if (t && out.docTitle && whole && whole.trim().endsWith(t) && t.endsWith(out.docTitle.trim()) && t.length > out.docTitle.trim().length) out.docTitle = t;
  for (let i = 0; i < L.length; i++) {
    if (!L[i].startsWith('ROW|')) continue;
    const h = cells(L[i]).map(x => x.trim());
    const find = re => h.findIndex(x => re.test(x));
    let kc = find(/key performance indicator|^description of kpi|^(focus area & )?kpi\b/i);
    const wc = find(/weight/i);
    if (kc < 0 || wc < 0 || kc === wc) continue;
    const tc = targetCol(h), mc = find(/measure/i), ec = find(/evidence/i), fc = find(/frequency/i), sc = sourceCol(h);
    const dc = find(KEY_COL); // a "Duty" / "No." column: links the KPI to a separate targets table (see below)
    out.tables++;
    for (i++; i < L.length && L[i].startsWith('ROW|'); i++) {
      const c = cells(L[i]).map(x => (x || '').trim());
      const name = c[kc] || '';
      // the Total row: "Total" in the KPI cell or the first cell — or, when the KPI cell is empty, alone in any cell
      // (the v1.1 Sales JDs put it in the "Core Duty" column)
      // also "TOTAL WEIGHT || 100%" with its cells merged (Geo-Marketing JDs, Dec 2026): the "100%" lands in the KPI column,
      // so "Total" in the first cell counts too — and the weight is then in the row's last cell
      if (/^(sub)?total\b|total weight|overall|final score/i.test(name || c[0]) || (kc > 0 && /^(sub)?total\b/i.test(c[0]))
          || (!name && c.some(x => /^(sub)?total( weight)?:?$/i.test(x)))) {
        const n = weightOf((c[wc] ?? c[c.length - 1] ?? '').replace(/[^\d.%]/g, ''));
        if (n != null) out.statedTotal = n;
        continue;
      }
      const get = j => (j >= 0 ? c[j] || '' : '');
      // the HR template's example row ("EX" / "Example only: …") is not a KPI (lib/jdcheck.js says it is still there)
      if ((dc >= 0 && /^ex$/i.test(get(dc))) || /^example only\b/i.test(name)) continue;
      // A row with a weight or target but a blank KPI cell still counts — it's flagged in the check.
      if (!name && !get(wc) && !get(tc) && !get(mc)) continue;
      const no = out.kpis.length + 1;
      // line / cols: where the KPI sits (its row among the lines, and its columns), so lib/jdwrite.js can change its wording in the file
      out.kpis.push({ no, name: name || `[KPI ${no} — name missing in JD]`, nameMissing: !name, target: get(tc), measurement: get(mc), evidence: get(ec), frequency: get(fc), weightText: get(wc), weight: weightOf(get(wc)),
        targetSource: sc !== kc && sc !== tc ? get(sc) : '',
        line: i, cols: { name: kc, target: tc, measurement: mc }, key: dc >= 0 && dc !== kc ? keyOf(get(dc)) : '' });
    }
    i--;
  }
  if (!out.tables) out.problem = 'No weighted KPI table found (needs a KPI column and a Weight column).';
  else fromTargetsTable(L, out.kpis);
  return out;
}

// The "Target" column — but not a "Source of target" column next to it (which also has the word "target" in its heading)
const SOURCE_HEAD = /source|basis|origin|based on/i;
const targetCol = h => h.findIndex(x => /target/i.test(x) && !SOURCE_HEAD.test(x));
// where the target comes from, e.g. "SLA", "Policy 4" (JDs from late 2026 have this column): "Source of Target", "Target Source",
// "Target Basis", "Source"… — never a column about where the data or the evidence comes from
const sourceCol = h => h.findIndex(x => SOURCE_HEAD.test(x) && !/data|evidence|figure/i.test(x));

// Some JDs (the v1.1 Sales template) keep the KPIs and weights in one table and their Target / Measurement / Evidence /
// Frequency in a second table, row by row against the same Duty number (or the same KPI name). That second table fills in
// what the KPI table left empty — never anything the KPI table already says.
const KEY_COL = /^(duty|duty no\.?|no\.?|#|s\/?no\.?|kpi no\.?|ref\.?)$/i;
const keyOf = s => String(s || '').trim().replace(/\.$/, '').toLowerCase();
function fromTargetsTable(L, kpis) {
  for (let i = 0; i < L.length; i++) {
    if (!L[i].startsWith('ROW|') || (i > 0 && L[i - 1].startsWith('ROW|'))) continue; // the first row of a table
    const h = cells(L[i]).map(x => x.trim()), find = re => h.findIndex(x => re.test(x));
    const wc = find(/weight/i), tc = targetCol(h), mc = find(/measure/i), ec = find(/evidence/i), fc = find(/frequency/i), sc = sourceCol(h);
    if (wc >= 0 || (tc < 0 && mc < 0)) continue;                 // a KPI table (has weights), or not about targets
    const dc = find(KEY_COL), nc = find(/key performance indicator|^description of kpi|^(focus area & )?kpi\b/i);
    if (dc < 0 && nc < 0) continue;                               // nothing to match the rows to the KPIs by
    for (let j = i + 1; j < L.length && L[j].startsWith('ROW|'); j++) {
      const c = cells(L[j]).map(x => (x || '').trim()), get = n => (n >= 0 ? c[n] || '' : '');
      const key = dc >= 0 ? keyOf(get(dc)) : '', name = nc >= 0 ? get(nc).toLowerCase() : '';
      const k = (key && kpis.find(x => x.key && x.key === key)) || (name && kpis.find(x => x.name.toLowerCase() === name));
      if (!k) continue;
      // where the target / measurement were taken from, so lib/jdwrite.js can change them there
      if (!k.at2 && ((!k.target && tc >= 0) || (!k.measurement && mc >= 0))) k.at2 = { line: j, cols: { target: k.target ? -1 : tc, measurement: k.measurement ? -1 : mc } };
      if (!k.target && tc >= 0) k.target = get(tc);
      if (!k.measurement && mc >= 0) k.measurement = get(mc);
      if (!k.evidence && ec >= 0) k.evidence = get(ec);
      if (!k.frequency && fc >= 0) k.frequency = get(fc);
      if (!k.targetSource && sc >= 0 && sc !== tc && sc !== nc) k.targetSource = get(sc);
      k.split = true; // its wording is in two tables
    }
  }
}

module.exports = { parseJd, weightOf };
