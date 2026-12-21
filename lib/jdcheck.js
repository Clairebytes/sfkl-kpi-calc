// Does a JD have everything HR's JD template asks for? (SFKL Job Description template v1.2, Dec 2026:
// Downloads\SFKL_Job_Description_021226_v1.2.docx; the IT Support Officer "v2 sources" JD is a filled-in example.)
// Reads the JD's text lines (lib/docx.js) and what lib/parse.js made of them, and lists each thing the template asks for
// with whether it is there. Nothing here changes a JD: it is shown on the role page, the Targets page and after an import.
//
// Each item: { group, text, ok, level } — level 'missing' (the template asks for it and it is not there or still blank)
// or 'check' (there, but worth a look: e.g. a KPI with "No source yet", fewer or more than 3 to 5 KPIs).
const cells = l => l.slice(5).split(/ \|\|(?: |$)/).map(x => (x || '').trim());

// text still as the template has it: "[Job title]", "[SF-HR-JD-KPI-XXX-001]", "[Duty]"… — not a real "[Satisfied/Very Satisfied]"
const PLACEHOLDER = /\[(?:job title|sf-hr-jd-kpi-xxx|month year|department \/ division|location\]|reports to|supervises|grade \/ band|permanent \/ contract|hours per week|travel requirement|2 to 3 sentences|duty|deliverable|add any role-specific|who you escalate|escalation or compliance|list\]|minimum qualification|required or added advantage|years and type)/i;
// "[required or added advantage]" after real text is a choice the JD keeps on purpose ("Certifications in ITIL, PMP… [required or added
// advantage]": either is fine — IT Manager JD, 21 Dec 2026). The line is only left from the template when nothing else is written on it.
const ADVANTAGE = /\[required or added advantage\]/ig;
const leftFromTemplate = l => {
  if (!PLACEHOLDER.test(l)) return false;
  const rest = l.replace(ADVANTAGE, '');
  if (rest === l || PLACEHOLDER.test(rest)) return true;
  return !rest.replace(/^[•\-–·●▪]\s*/, '').replace(/^[^:]*:/, '').replace(/[\s.,;:()]/g, '');
};
const blank = v => !v || !String(v).replace(/[_\s.\-–—/]/g, '') || PLACEHOLDER.test(v) || /\bXXX\b/.test(v);

// the two tables of facts at the top: [what the template calls it, how to find its row]
const CONTROL = [['Document Title', /^document title$/i], ['Document Reference', /^document reference$/i], ['Version', /^version$/i],
  ['Effective Date', /^effective date$/i], ['Review Cycle', /^review cycle$/i], ['Owner', /^owner$/i], ['Custodian', /^custodian$/i],
  ['Classification', /^classification$/i], ['Statutory Reference', /^statutory reference$/i]];
const POSITION = [['Job Title', /^(job title|position title)$/i], ['Employer / Division', /^employer\s*\/\s*division$/i], ['Location', /^location$/i],
  ['Reports To', /^reports to$/i], ['Supervises', /^supervises$/i], ['Job Grade / Band', /^job grade\s*\/\s*band$/i], ['Employment Type', /^employment type$/i],
  ['Working Hours', /^working hours$/i], ['Travel Requirement', /^travel requirement$/i], ['Role Purpose (Summary)', /^role purpose/i]];
// the KPI table's columns (3.1)
const COLUMNS = [['Description of KPI', /description of kpi|key performance indicator|^kpi\b/i], ['Target', h => /target/i.test(h) && !/source|basis/i.test(h)],
  ['Source of target (SOP or SLA, exact section)', /source/i], ['Measurement (formula)', /measure/i], ['Evidence', /evidence/i], ['Frequency', /frequency/i], ['Weight', /weight/i]];
// not checked for now (HR, 16 Dec 2026)
const OFF = new Set(['Job Grade / Band', 'Employment Type']);
const SECTIONS = [['3.2 Performance Expectations', /performance expectations/i], ['3.3 Escalation & Compliance Responsibilities', /escalation/i],
  ['3.4 Systems & Operational Tools', /systems?\s*(&|and)\s*operational tools/i], ['3.5 Role Standards & Entry Qualifications', /role standards|entry qualifications/i]];
const SIGNERS = [['Incumbent (employee)', /incumbent|employee name/i], ['Line Manager', /line manager/i], ['Head of Department', /head of department|\bHOD\b/i], ['HR', /human resource|HR manager/i]];
const NO_SOURCE = /^\s*(no source( yet)?|none|n\/a|tbc|tbd|-+|—)\s*\.?\s*$/i;

function checkJd(lines, jd) {
  const L = lines.map(s => String(s).trim()).filter(Boolean), items = [];
  const add = (group, text, ok, level = 'missing') => items.push({ group, text, ok: !!ok, level });
  const rowVal = re => { for (const l of L) { if (!l.startsWith('ROW|')) continue; const c = cells(l); if (c.length >= 2 && re.test(c[0])) return { found: true, value: c.slice(1).join(' ').trim() }; } return { found: false }; };

  // Document control and Section 1: each row there and filled in (not left as the template's [placeholder])
  for (const [group, list] of [['Document control', CONTROL], ['Section 1: Position overview', POSITION]])
    for (const [name, re] of list) {
      const r = rowVal(re);
      // Job Grade / Band and Employment Type: not checked for now (HR, 16 Dec 2026) — not in the Follow up, the to-do lists or the JD check
      if (OFF.has(name)) continue;
      add(group, !r.found ? `${name} — row missing` : blank(r.value) ? `${name} — still blank` : name, r.found && !blank(r.value));
    }
  // the Document Title should name the same job as the Job Title (a copied JD keeps the old title: the Support Manager JD did)
  const dt = rowVal(CONTROL[0][1]), jt = rowVal(POSITION[0][1]);
  if (dt.found && jt.found && !blank(dt.value) && !blank(jt.value)) {
    // most of the words of one are in the other ("… — Dispatcher (Service Delivery)" and "Dispatcher / Dispatch Officer — Service Delivery")
    const words = s => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !['and', 'the', 'for'].includes(w)));
    const role = dt.value.split(/\s[–—-]\s/).slice(1).join(' ') || dt.value, a = words(role), b = words(jt.value);
    const share = (x, y) => x.size ? [...x].filter(w => y.has(w)).length / x.size : 0;
    add('Document control', `Document Title names the same job as the Job Title (“${jt.value}”)`, Math.max(share(a, b), share(b, a)) >= 0.6, 'check');
  }

  // Section 2: duties under at least one duty area, and the key deliverables
  const s2 = L.findIndex(l => /^section 2\b|core responsibilities/i.test(l)), s3 = L.findIndex(l => /^section 3\b|kpis? & performance standards/i.test(l));
  const part2 = s2 >= 0 ? L.slice(s2 + 1, s3 > s2 ? s3 : undefined) : [];
  // a written duty: a bullet or a paragraph under a duty heading — not a heading ("2.1 …"), the guidance note, or "• [Duty]"
  const point = l => !l.startsWith('ROW|') && !/^\d+(\.\d+)+\s/.test(l) && !/^guidance\b/i.test(l) && !blank(l.replace(/^[•\-–·●▪]\s*/, ''));
  const kd = part2.findIndex(l => /key deliverables/i.test(l));
  const duties = (kd >= 0 ? part2.slice(0, kd) : part2).filter(point), kdItems = kd >= 0 ? part2.slice(kd + 1).filter(point) : [];
  add('Section 2: Responsibilities', 'Section 2: Core responsibilities & detailed duties', s2 >= 0);
  add('Section 2: Responsibilities', duties.length ? `Duties written (${duties.length})` : 'Duties — none written yet', duties.length);
  add('Section 2: Responsibilities', kd < 0 ? '2.4 Key Deliverables — heading missing' : kdItems.length ? `2.4 Key Deliverables (${kdItems.length})` : '2.4 Key Deliverables — none written yet', kd >= 0 && kdItems.length);

  // Section 3.1: the KPI table with every column, 3 to 5 KPIs, every cell filled, weights 100%
  const head = L.find(l => l.startsWith('ROW|') && cells(l).some(c => /weight/i.test(c)) && cells(l).some(c => COLUMNS[0][1].test(c)));
  const h = head ? cells(head) : [];
  add('Section 3.1: KPI table', 'Weighted KPI table', !!head);
  // the whole JD pasted into the file twice (Geo-Marketing Team Leader, Dec 2026): two KPI tables, so twice the KPIs and 200%
  if ((jd.tables || 0) > 1) add('Section 3.1: KPI table', `The KPI table is in the JD ${jd.tables} times — keep one (the JD may have been pasted into the file twice)`, false);
  if (head) for (const [name, re] of COLUMNS) add('Section 3.1: KPI table', `Column: ${name}`, h.some(x => typeof re === 'function' ? re(x) : re.test(x)));
  const ks = jd.kpis || [], n = ks.length;
  add('Section 3.1: KPI table', `${n} KPI${n === 1 ? '' : 's'} (the template asks for 3 to 5)`, n >= 3 && n <= 5, n ? 'check' : 'missing');
  const total = Math.round(ks.reduce((a, k) => a + (k.weight || 0), 0) * 100) / 100;
  add('Section 3.1: KPI table', `Weights add up to ${total}%${total === 100 ? '' : ' — must be 100%'}`, n && Math.abs(total - 100) < 0.01);
  if (jd.statedTotal != null && Math.abs(jd.statedTotal - total) >= 0.01) add('Section 3.1: KPI table', `The TOTAL row says ${jd.statedTotal}% but the KPIs add up to ${total}%`, false);
  const hasSourceCol = h.some(x => /source/i.test(x));
  for (const k of ks) {
    const gaps = [['description', k.nameMissing ? '' : k.name], ['target', k.target], ...(hasSourceCol ? [['source of target', k.targetSource]] : []), ['measurement', k.measurement],
      ['evidence', k.evidence], ['frequency', k.frequency], ['weight', k.weight != null ? 'x' : '']].filter(([, v]) => blank(v)).map(([w]) => w);
    add('Section 3.1: KPI table', gaps.length ? `KPI ${k.no}: ${gaps.join(', ')} blank` : `KPI ${k.no}: every column filled`, !gaps.length);
    if (hasSourceCol && !blank(k.targetSource) && NO_SOURCE.test(k.targetSource)) add('Section 3.1: KPI table', `KPI ${k.no}: “No source yet” — the Head of Department is to be told`, false, 'check');
  }

  // Sections 3.2–3.5 and the four-way sign-off
  for (const [name, re] of SECTIONS) add('Section 3: Standards', name, L.some(l => !l.startsWith('ROW|') && re.test(l)));
  const signOff = L.findIndex(l => /^section 4\b|sign-?off/i.test(l)), signText = signOff >= 0 ? L.slice(signOff).join(' ') : '';
  add('Section 4: Sign-off', 'Section 4: Four-way governance sign-off', signOff >= 0);
  if (signOff >= 0) for (const [name, re] of SIGNERS) add('Section 4: Sign-off', `Signature block: ${name}`, re.test(signText));

  // left over from the template
  const ph = L.filter(leftFromTemplate).length;
  if (ph) add('Left from the template', `${ph} line${ph === 1 ? '' : 's'} still with [placeholder] text`, false);
  if (L.some(l => l.startsWith('ROW|') && (/^ex$/i.test(cells(l)[0]) || /^example only/i.test(cells(l)[0] + ' ' + (cells(l)[1] || ''))))) add('Left from the template', 'The EX example row is still in the KPI table — delete it', false);
  if (L.some(l => /^guidance \(delete before signing\)|^EX row is an example only/i.test(l))) add('Left from the template', '"Guidance (delete before signing)" notes still in', false, 'check');

  const bad = items.filter(i => !i.ok);
  return { ok: !bad.length, missing: bad.filter(i => i.level === 'missing').length, checks: bad.filter(i => i.level === 'check').length, of: items.length, items };
}

module.exports = { checkJd, NO_SOURCE };
