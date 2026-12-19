// Reports: every scorecard in a department, with the evidence behind it, in one zip file (HR, administrators, management).
// SFKL scorecards - DEPT - MONTH.zip ("Extract All" puts it all in a folder of that name)
//   Contents.html                        everyone in the department, their score and rating, with links to the rest
//   All scorecards - DEPT - MONTH.html   every scorecard one after another, one per printed page (print all in one go)
//   ROLE/
//     Evidence - whole role/             documents attached for the whole role (e.g. one team report), stored once
//     NAME (STAFF NO)/
//       Scorecard - NAME.html            the scorecard exactly as on screen; opens in any browser and prints / saves as PDF
//       Evidence/                        documents attached for that person only
// Names are kept short: Windows cannot open a file whose whole path is over 260 characters, and the zip is often
// extracted somewhere like C:\Users\NAME\Downloads\SFKL scorecards - DEPT - MONTH\.
// Each evidence file is named "KPI 3 - <its own name>", and the scorecard links to it, so the zip has to be extracted first.
// The scorecards are the month's as Monthly Scores shows them (lib/month.js): a closed month uses the scorecards saved at closing.
const fs = require('fs'), path = require('path');
const month = require('./month');
const evidence = require('./evidence');
const review = require('./review');
const { db } = require('./db');
// archiver comes with exceljs (it writes .xlsx files): found from where exceljs is, so it works however npm laid out node_modules
const archiver = require(require.resolve('archiver', { paths: [path.dirname(require.resolve('exceljs'))] }));

const LOGO = (() => { try { return `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '..', 'public', 'logo.png')).toString('base64')}`; } catch { return ''; } })();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = v => v == null ? '—' : (Math.round(v * 10) / 10).toString();
const unitOf = m => m.unit === '%' ? '%' : m.unit ? ` ${m.unit}` : '';
const SIGN = { '>=': '≥', '<=': '≤' };
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;
const when = iso => iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const ratingPill = r => r ? `<span class="rate r${r.level}">L${r.level} · ${esc(r.label)}</span>` : '<span class="rate r0">Provisional — not final</span>';
// what each level means (the rating & reward matrix), the scorecard's own level marked — as on the scorecard on screen
// (columns as on HR's scorecard template; HR words it on Scoring rules), then Not Rated for a provisional scorecard
const levelsMatrix = (levels, rating, nr) => !levels.some(l => l.meaning) ? '' : `<div class="sc-levels-print"><b>Savanna Fibre 5-point performance rating &amp; reward matrix</b>
  <table class="sc-matrix"><tr><th>Level and score</th><th>Classification</th><th>Performance definition and standards</th><th>Merit eligibility</th><th>Mandatory governance and career action</th></tr>${levels.map(l => `<tr class="${rating && rating.level === l.level ? 'on' : ''}">
    <td><span class="rate r${l.level}">L${l.level}</span><div class="muted">${esc(l.range || '')}</div></td><td><b>${esc(l.title || l.label)}</b></td><td>${esc(l.meaning)}</td><td>${esc(l.merit)}</td><td>${esc(l.action)}</td></tr>`).join('')}
    ${nr && nr.meaning ? `<tr class="${rating ? '' : 'on'}"><td><span class="rate r0">NR</span><div class="muted">Not Rated</div></td><td><b>${esc(nr.title)}</b></td><td>${esc(nr.meaning)}</td><td>${esc(nr.merit)}</td><td>${esc(nr.action)}</td></tr>` : ''}</table>
  <table class="sc-matrix sc-rules"><colgroup><col style="width:22%"><col></colgroup><tr><th colspan="2">Rules that apply to all ratings</th></tr>${require('./scoring').RULES.map(r => `<tr><td><b>${esc(r.title)}</b></td><td>${esc(r.text)}</td></tr>`).join('')}</table></div>`;
// a file or folder name that works on Windows and in a zip: no \ / : * ? " < > |, no trailing dots or spaces, not too long
const safe = (s, max = 45) => String(s || '').replace(/\s*[\\/]\s*/g, ' - ').replace(/[:*?"<>|\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/, '') || 'Untitled';
// the same for a file name: the name is shortened, its extension (.xlsx etc.) kept
const safeFile = (s, max) => { const m = String(s).match(/^(.*?)(\.[a-z0-9]{1,5})?$/i); return safe(m[1], max - (m[2] || '').length) + (m[2] || '').toLowerCase(); };
// a link to a file in the zip (spaces and the like encoded, the slashes kept)
const link = p => p.split('/').map(encodeURIComponent).join('/');
// already packed (PDFs, pictures, Office files, zips): stored as they are, which is much quicker than squeezing them again
const PACKED = /\.(pdf|jpe?g|png|gif|webp|heic|xlsx|xlsm|docx|pptx|zip)$/i;

// the stylesheet of the on-screen scorecard (public/style.css), standalone so the file looks the same wherever it is opened
const CSS = `
:root { --ink:#302219; --ink-2:#4B3B2F; --muted:#786B5E; --muted-2:#A08F7E; --line:#E2D5C5; --line-2:#D2C2AE; --head:#F0E7DA; --card:#FFFCF7; --bg:#F7F2EA;
  --orange:#B85A12; --orange-dark:#96450D; --warn:#FBEDC9; --warn-ink:#7A5200; --no:#F5DED6; --no-ink:#993021; --plain:#EEE5D9; --yes:#E4EDD9; --yes-ink:#3B6328; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px 16px; font: 14px/1.5 "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; color: var(--ink); background: var(--bg); }
a { color: var(--orange-dark); }
.muted { color: var(--muted); font-size: 13px; }
table { width: 100%; border-collapse: collapse; background: var(--card); }
th, td { border: 1px solid var(--line); padding: 8px 10px; text-align: left; vertical-align: top; }
th { background: var(--head); color: var(--muted); font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
td.num, th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.scorecard { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 22px 26px; max-width: 980px; margin: 0 auto 24px; }
.sc-conf { text-transform: uppercase; letter-spacing: .08em; font-size: 10.5px; font-weight: 700; color: var(--no-ink); border: 1px solid #e3b6ab; border-radius: 3px; text-align: center; padding: 3px; margin-bottom: 12px; }
.sc-head { display: flex; align-items: center; gap: 14px; border-bottom: 3px solid var(--orange); padding-bottom: 12px; margin-bottom: 14px; }
.sc-head img { width: 54px; height: 54px; } .sc-head b { color: var(--orange-dark); font-size: 17px; } .sc-title { font-weight: 600; }
.sc-total { margin-left: auto; text-align: right; } .sc-total span.big { display: block; font-size: 32px; font-weight: 700; line-height: 1; margin-top: 6px; }
.sc-total small { color: var(--muted); }
.scorecard table { margin-bottom: 14px; } .sc-info th { width: 110px; }
.sc-kpis tr.tot td { font-weight: 700; background: var(--head); }
table.sc-matrix { width: 100%; border-collapse: collapse; font-size: 10.5px; margin: 4px 0 12px; } table.sc-matrix th, table.sc-matrix td { border: 1px solid var(--line); padding: 4px 6px; text-align: left; vertical-align: top; }
table.sc-rules { margin-top: 8px; } table.sc-rules th { background: #6B2FA0; color: #fff; text-transform: uppercase; -webkit-print-color-adjust: exact; print-color-adjust: exact; } table.sc-rules { table-layout: fixed; } table.sc-rules td:first-child { width: 22%; white-space: normal; } table.sc-rules td:last-child { width: 78%; }
table.sc-matrix tr.on td { background: #F8EADB; outline: 2px solid var(--ink); outline-offset: -2px; } .sc-levels-print { break-inside: avoid; font-size: 11px; }
table.sc-scale { font-size: 11.5px; } table.sc-scale td { padding: 5px 6px; vertical-align: middle; }
table.sc-scale td.on { outline: 2px solid var(--ink); outline-offset: -2px; font-weight: 700; } table.sc-scale small { display: block; color: var(--muted); font-weight: 400; }
.rate { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; white-space: nowrap; line-height: 1.6; border: 1px solid transparent; }
.rate.r5 { background: #DCEAD0; color: #2F5520; border-color: #C3D9AE; } .rate.r4 { background: #E8F0DD; color: #3B6328; border-color: #D2E2C0; }
.rate.r3 { background: #EFE4D3; color: #5A4636; border-color: #DCCAB2; } .rate.r2 { background: var(--warn); color: var(--warn-ink); border-color: #EBD49A; }
.rate.r1 { background: var(--no); color: var(--no-ink); border-color: #E9BFB1; } .rate.r0 { background: var(--plain); color: var(--ink-2); border-color: var(--line-2); }
.sc-ev { margin: 14px 0; font-size: 13px; }
.sc-ev .ev-list { list-style: none; padding-left: 0; margin: 6px 0 0; border: 1px solid var(--line); border-radius: 8px; }
.sc-ev .ev-list li { display: grid; grid-template-columns: minmax(200px, 42%) 1fr; gap: 12px; padding: 6px 12px; border-top: 1px solid var(--line); }
.sc-ev .ev-list li:first-child { border-top: 0; } .sc-ev .ev-k { font-weight: 600; } .sc-ev .ev-none { color: var(--no-ink); font-weight: 700; }
.sc-ev a { overflow-wrap: anywhere; }
.sc-box { border: 1px solid var(--line); border-radius: 7px; padding: 8px 10px; margin: 10px 0; } .sc-box .lines { height: 60px; }
.sc-text { white-space: pre-wrap; margin: 4px 0; } .sc-ch { font-size: 13px; text-transform: uppercase; letter-spacing: .05em; margin: 18px 0 4px; }
@media print { .sc-box { break-inside: avoid; } }
.sc-sign { display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px; margin-top: 26px; }
.sc-sign div { font-size: 12px; color: var(--muted); display: grid; gap: 26px; } .sc-sign span { border-bottom: 1px solid var(--muted-2); height: 1px; }
.sc-foot { margin-top: 18px; padding-top: 6px; border-top: 1px solid var(--line); font-size: 10.5px; color: var(--muted); text-align: center; }
.page { max-width: 1100px; margin: 0 auto; } table.list { table-layout: fixed; } .page h1 { font-size: 20px; margin: 0 0 4px; } .page h2 { font-size: 16px; margin: 22px 0 6px; }
.note { background: var(--warn); color: var(--warn-ink); border-radius: 7px; padding: 8px 12px; margin: 10px 0; font-size: 13px; }
.hint { max-width: 980px; margin: 0 auto 14px; } .pill { display: inline-block; padding: 1px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.pill.ok { background: var(--yes); color: var(--yes-ink); } .pill.warn { background: var(--warn); color: var(--warn-ink); }
@page { size: A4; margin: 14mm 12mm; }
@media print {
  body { background: #fff; padding: 0; } .noprint { display: none !important; }
  .scorecard { font-size: 12px; border: 0; padding: 0; margin: 0; max-width: none; background: #fff; }
  .scorecard + .scorecard { break-before: page; } .sc-kpis tr { break-inside: avoid; }
  .scorecard table, .scorecard td { background: #fff !important; color: #111 !important; } .scorecard th { background: #f1f1f1 !important; color: #222 !important; }
  .scorecard th, .scorecard td { border-color: #bbb !important; } .sc-head b { color: #111 !important; } .sc-head { border-bottom-color: #111 !important; }
  .scorecard a { color: inherit; text-decoration: none; }
  .rate, .sc-scale td, .sc-conf, th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;
const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head>
<body>${body}</body></html>`;

// the review comments (lib/review.js), as the scorecard shows them: A by the employee, B and C by their line manager, D by the HOD
function commentsHtml(c) {
  const box = (title, text, by, at) => `<div class="sc-box"><b>${title}</b>${text ? `<div class="sc-text">${esc(text)}</div>${by ? `<div class="muted">— ${esc(by)}${at ? `, ${esc(when(at))}` : ''}</div>` : ''}` : '<div class="lines"></div>'}</div>`;
  const rec = c && c.rec ? Object.entries(review.RECS).map(([k, v]) => `${k === c.rec ? '☒' : '☐'} ${esc(v)}`).join('&nbsp;&nbsp; ') : Object.values(review.RECS).map(v => `☐ ${esc(v)}`).join('&nbsp;&nbsp; ');
  return `<h3 class="sc-ch">Employee &amp; managerial review comments</h3>
    ${box('A. Employee self-reflection &amp; achievements', c && c.self_text, c && c.self_by, c && c.self_at)}
    ${box('B. Manager appraisal summary &amp; strengths', c && c.strengths)}
    ${box('C. Areas for performance improvement &amp; action plan', c && c.improve, c && c.mgr_by, c && c.mgr_at)}
    <div class="sc-box"><b>D. HOD final recommendation</b><div>${rec}</div>${c && c.rec_why ? `<div class="sc-text"><span class="muted">Justification:</span> ${esc(c.rec_why)}</div>` : '<div class="lines" style="height:36px"></div>'}
      ${c && c.hod_by ? `<div class="muted">— ${esc(c.hod_by)}${c.hod_at ? `, ${esc(when(c.hod_at))}` : ''}</div>` : ''}</div>
    ${hrHtml(c)}
    ${responseHtml(c)}
    ${iaHtml(c)}`;
}
// HR's calibration & governance verification (lib/review.js) — shown once HR has signed; blank lines before that
function hrHtml(c) {
  const H = c && c.hr_signed_at ? c : {}, tk = on => on ? '☒' : '☐', acts = review.actionsOf(H);
  const l = H.cal_level != null ? require('./scoring').levels().find(x => x.level === +H.cal_level) : null;
  return `<div class="sc-box"><b>Human Resources calibration &amp; governance verification</b>
    <div>Is there any critical breach? ${tk(H.hr_breach === 'yes')} Yes&nbsp;&nbsp; ${tk(H.hr_breach === 'no')} No</div>
    <div>HR verification status: ${Object.entries(review.STATUSES).map(([k, v]) => `${tk(H.hr_status === k)} ${esc(v)}`).join('&nbsp;&nbsp; ')}</div>
    <div>Calibrated level: <b>${l ? `L${l.level} — ${esc(l.label)}` : '__________'}</b>&nbsp;&nbsp; Final score: <b>${H.cal_score != null ? `${Math.round(H.cal_score * 10) / 10}%` : '_____%'}</b></div>
    <div>Mandated HR action: ${Object.entries(review.ACTIONS).map(([k, v]) => `${tk(acts.includes(k))} ${esc(v)}`).join('&nbsp;&nbsp; ')}</div>
    ${H.hr_notes ? `<div class="sc-text"><span class="muted">HR Manager observations &amp; compliance notes:</span> ${esc(H.hr_notes)}</div>` : '<div>HR Manager observations &amp; compliance notes:</div><div class="lines" style="height:36px"></div>'}
    ${H.hr_by ? `<div class="muted">— ${esc(H.hr_by)}${H.hr_at ? `, ${esc(when(H.hr_at))}` : ''}</div>` : ''}</div>`;
}
// Internal Audit's evidence verification (lib/review.js verify): All KPIs / Sample / Not yet verified, initials and date
function iaHtml(c) {
  const st = (c && c.ia_status) || 'none', tk = on => on ? '☒' : '☐', d = c && c.ia_at ? new Date(c.ia_at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const ini = String((c && c.ia_by) || '').split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('');
  return `<div class="sc-box"><b>Internal Audit evidence verification</b>
    <div>${Object.entries(review.IA).map(([k, v]) => `${tk(st === k)} ${esc(v)}`).join('&nbsp;&nbsp; ')}&nbsp;&nbsp;&nbsp; Verified by (initials and date): <b>${ini && st !== 'none' ? `${esc(ini)} · ${esc(d)}` : '______________'}</b></div>
    ${c && c.ia_note ? `<div class="sc-text"><span class="muted">Internal Audit's note:</span> ${esc(c.ia_note)}</div>` : ''}</div>`;
}
// E. the employee's response to the rating (lib/review.js): ticked when they sign, last (after HR)
function responseHtml(c) {
  const v = c && c.emp_view, tick = k => v === k ? '☒' : '☐';
  return `<div class="sc-box"><b>E. Employee response to the rating</b>
    <div>${tick('agree')} I agree with the rating&nbsp;&nbsp;&nbsp; ${tick('disagree')} I disagree (give reasons below; appeal within ${review.APPEAL_DAYS} working days${c && c.appeal_by ? `, by ${esc(c.appeal_by)}` : ''})</div>
    ${c && c.emp_view_text ? `<div class="sc-text"><span class="muted">Comments:</span> ${esc(c.emp_view_text)}</div>` : '<div class="lines" style="height:36px"></div>'}
    ${c && c.hr_reply ? `<div class="sc-text"><b>HR's follow-up:</b> ${esc(review.OUTCOMES[c.hr_outcome] || '')} — ${esc(c.hr_reply)}<div class="muted">— ${esc(c.hr_reply_by || 'HR')}${c.hr_reply_at ? `, ${esc(when(c.hr_reply_at))}` : ''}</div></div>` : ''}</div>`;
}

// one scorecard, as public/app.js cardPage draws it. ev: this person's evidence (theirs and the role's), each with .href
// (its place in the zip, from where this page is) or .missing when the file is no longer on the server
function card(s, p, ev, printed) {
  const rows = s.kpis.map(k => k.measures.map((m, i) => {
    const r = p.results[m.id], ks = p.kpis[k.id];
    return `<tr>
      ${i === 0 ? `<td rowspan="${k.measures.length}">${k.no}</td><td rowspan="${k.measures.length}"><b>${esc(k.name)}</b></td><td class="num" rowspan="${k.measures.length}">${n1(k.weight)}%</td>` : ''}
      <td>${esc(m.name)}${r && r.denominator != null ? `<div class="muted">${n1(r.numerator)} of ${n1(r.denominator)}</div>` : ''}</td>
      <td class="num">${SIGN[m.direction] || ''} ${m.target ?? ''}${unitOf(m)}</td>
      <td class="num">${r ? n1(r.value) + unitOf(m) : '<span class="muted">no data</span>'}</td>
      <td class="num">${r ? n1(r.score) + '%' : '—'}</td>
      ${i === 0 ? `<td class="num" rowspan="${k.measures.length}"><b>${ks ? n1(ks.weighted_score) : '—'}</b></td>` : ''}
    </tr>`;
  }).join('')).join('');
  const missing = s.kpis.filter(k => !p.kpis[k.id]);
  const auto = k => k.measures.some(m => s.sources?.[m.source_key]), has = k => ev.some(e => e.kpi_id === k.id);
  const need = s.kpis.filter(k => !auto(k)), without = need.filter(k => !has(k));
  return `<div class="scorecard">
    <div class="sc-conf">Confidential — for the employee, their line manager and HR only</div>
    <div class="sc-head">${LOGO ? `<img src="${LOGO}" alt="">` : ''}<div><b>Savanna Fibre (Kenya) Limited</b><div class="sc-title">Monthly KPI Scorecard · ${esc(s.period.label)}</div></div>
      <div class="sc-total">${ratingPill(p.rating)}<span class="big">${n1(p.earned)}</span><small>points out of ${n1(p.withData)} available</small></div></div>
    <table class="sc-info">
      <tr><th>Name</th><td>${esc(p.name)}</td><th>Month</th><td>${esc(s.period.label)}</td></tr>
      <tr><th>Role</th><td>${esc(s.role.name)}</td><th>Department</th><td>${esc(s.role.dept)}</td></tr>
      <tr><th>Staff no.</th><td>${esc(p.staff_no || '—')}</td><th>Reports to</th><td>${p.reports_to ? `${esc(p.reports_to.name)}${p.reports_to.role ? `<div class="muted">${esc(p.reports_to.role)}</div>` : ''}` : '—'}</td></tr>
      <tr><th>Rating</th><td colspan="3">${p.rating ? `<b>Level ${p.rating.level} of 5 — ${esc(p.rating.label)}</b>${p.rating.rounded != null && Math.abs(p.rating.rounded - p.earned) > 0.004 ? ` <span class="muted">· total ${n1(p.earned)} rounded to ${p.rating.rounded}%</span>` : ''}${(l => l && l.meaning ? `<div>${esc(l.meaning)}</div><div class="muted">Merit eligibility: ${esc(l.merit)}<br>Governance and career action: ${esc(l.action)}</div>` : '')(s.levels.find(x => x.level === p.rating.level))}`
        : `Not final — ${n1(p.withData)} of 100 weight has data so far${p.ofAvailable != null ? ` (${n1(p.ofAvailable)}% on those KPIs)` : ''}`}</td></tr>
    </table>
    <table class="sc-kpis">
      <tr><th>#</th><th>KPI</th><th class="num">Weight</th><th>Measure</th><th class="num">Target</th><th class="num">Actual</th><th class="num">Score</th><th class="num">Points</th></tr>
      ${rows}
      <tr class="tot"><td colspan="7">Total points</td><td class="num">${n1(p.earned)}</td></tr>
    </table>
    <table class="sc-scale" aria-label="SFKL rating scale"><tr>${s.levels.map(l => `<td class="${p.rating && p.rating.level === l.level ? 'on' : ''}" title="${esc(l.meaning || '')}"><span class="rate r${l.level}">L${l.level}</span> ${esc(l.label)}<small>${esc(l.range || `${l.min}${l.level === 5 ? ' and above' : '+'}`)}</small></td>`).join('')}</tr></table>
    ${levelsMatrix(s.levels, p.rating, s.notRated)}
    <div class="sc-ev"><b>Evidence attached</b> <span class="muted">· ${without.length ? `${need.length - without.length} of ${plural(need.length, 'KPI')} have evidence` : '✓ every KPI has evidence'}</span>
      <ul class="ev-list">${s.kpis.map(k => `<li><span class="ev-k">${k.no}. ${esc(k.name)}</span><span>${has(k)
        ? ev.filter(e => e.kpi_id === k.id).map(e => e.missing ? `${esc(e.file_name)} <span class="muted">(file no longer on the server)</span>` : `<a href="${link(e.href)}">${esc(e.file_name)}</a>${e.description ? ` <span class="muted">(${esc(e.description)})</span>` : ''}`).join(', ')
        : auto(k) ? '<span class="muted">Counted by the system — no document needed</span>' : '<span class="ev-none">✕ No evidence attached</span>'}</span></li>`).join('')}</ul></div>
    ${missing.length ? `<p class="muted">No data this month for: ${missing.map(k => `${k.no}. ${esc(k.name)}`).join(', ')}.</p>` : ''}
    <p class="muted">Score: higher is better = actual ÷ target, so reaching the target earns the full weight (75% against an 85% target = 88.2%, 13.2 of 15 points; ${(s.cap || 100) > 100 ? `up to ${s.cap}% above the target` : 'max 100%'}); lower-is-better = 100% at or under target, else target ÷ actual; met / not met = 100% or 0%.
      Points = KPI score × weight. Rating (SFKL 5-point): ${s.levels.map(l => `L${l.level} ${l.min}+`).join(' · ')}.</p>
    ${(c => `${commentsHtml(c)}
    <div class="sc-sign">${[['Line manager', 'mgr'], ['HOD', 'hod'], ['HR', 'hr'], ['Employee', 'emp']].map(([l, k]) => `<div>${l}${c && c[`${k}_signed_at`] ? `<b>✓ ${esc(c[`${k}_signed_by`])}</b>${esc(when(c[`${k}_signed_at`]))}` : '<span></span>Date'}</div>`).join('')}${p.comments && p.comments.iaNeeded ? `<div>Internal Audit${review.iaVerified(c) ? `<b>✓ ${esc(c.ia_by)}</b>${esc(when(c.ia_at))}` : '<span></span>Date'}</div>` : ''}</div>`)(review.get(s.period.id, p.id))}
    <div class="sc-foot">${s.period.closed ? `Month closed ${esc(when(s.period.closed_at))} — final for the month · ` : ''}Printed ${esc(printed)} · SFKL KPI &amp; Performance System · Confidential</div>
  </div>`;
}

// everything that goes in the zip, worked out before anything is sent (so a problem is still a plain error message)
function plan(periodId, dept, finalOnly) {
  const period = db.prepare('SELECT * FROM periods WHERE id = ?').get(periodId);
  if (!period) throw new Error('Month not found.');
  const roles = month.rolesIn(periodId).map(id => month.scores(periodId, id))
    .filter(s => s.role && s.role.dept === dept && s.kpis.some(k => k.measures.length))
    // evidence only for the KPIs on the scorecard, as on screen: a file attached to a KPI since taken out of the role
    // (e.g. before a JD was replaced, then attached again to the new KPI) is left out
    .map(s => ({ s, people: s.people.filter(p => !finalOnly || p.rating), ev: evidence.list(periodId, s.role.id).filter(e => s.kpis.some(k => k.id === e.kpi_id)) }))
    .filter(r => r.people.length).sort((a, b) => a.s.role.name.localeCompare(b.s.role.name));
  if (!roles.length) throw new Error(finalOnly ? `Nobody in ${dept} has a final scorecard for ${period.label} yet.` : `Nobody in ${dept} is scored for ${period.label}.`);
  const top = safe(`SFKL scorecards - ${dept} - ${period.label}`, 100), files = [], used = new Set();
  const unique = p => { let out = p, i = 2; while (used.has(out.toLowerCase())) out = p.replace(/(\.[^./]+)?$/, ` (${i++})$1`); used.add(out.toLowerCase()); return out; };
  const people = [];
  for (const r of roles) {
    const roleDir = unique(safe(r.s.role.name, 60));
    const kpiNo = id => (r.s.kpis.find(k => k.id === id) || {}).no;
    const dirs = new Map(r.people.map(p => [p.id, unique(`${roleDir}/${safe(`${p.name}${p.staff_no ? ` (${p.staff_no})` : ''}`)}`)]));
    // each file goes in once per folder — the role's folder, or the person's own — even when it was attached to several KPIs
    // (one team report for 6 KPIs): named after all of them, "KPI 1, 3, 5 - report.xlsx", and every one links to it
    const folderOf = e => e.employee_id ? `${dirs.get(e.employee_id)}/Evidence` : `${roleDir}/Evidence - whole role`;
    const groups = new Map(), at = new Map();
    for (const e of r.ev.filter(e => !e.employee_id || dirs.has(e.employee_id))) {
      let f = null; try { f = evidence.file(e.id).path; } catch { /* no longer on the server */ }
      if (!f) { at.set(e.id, null); continue; }
      const key = `${folderOf(e)}|${f}`;
      if (!groups.has(key)) groups.set(key, { folder: folderOf(e), from: f, name: e.file_name, rows: [] });
      groups.get(key).rows.push(e);
    }
    for (const g of groups.values()) {
      const nos = [...new Set(g.rows.map(e => kpiNo(e.kpi_id)).filter(n => n != null))].sort((a, b) => a - b);
      const place = unique(`${g.folder}/${safeFile(`${nos.length ? `KPI ${nos.join(', ')} - ` : ''}${g.name}`, 70)}`);
      files.push({ from: g.from, at: place });
      for (const e of g.rows) at.set(e.id, place);
    }
    for (const p of r.people) {
      const dir = dirs.get(p.id);
      // the role's documents and their own
      const ev = r.ev.filter(e => !e.employee_id || e.employee_id === p.id).map(e => ({ ...e, at: at.get(e.id), missing: !at.get(e.id) }));
      people.push({ s: r.s, p, ev, dir, card: `${dir}/${safe(`Scorecard - ${p.name}`, 50)}.html` });
    }
  }
  return { period, top, people, files, name: `${top}.zip` };
}

// relative link from a page at `from` (a path in the zip) to `to`
const rel = (from, to) => '../'.repeat(from.split('/').length - 1) + to;

async function zip(res, periodId, dept, finalOnly) {
  const z = plan(periodId, dept, finalOnly), { period, top, people } = z;
  const printed = when(new Date().toISOString());
  const zipper = archiver('zip', { zlib: { level: 6 } });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${z.name.replace(/[^\w .()-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(z.name)}`);
  const done = new Promise((ok, bad) => { res.on('finish', ok); res.on('close', ok); zipper.on('error', bad); });
  zipper.on('warning', e => console.error('scorecards zip:', e.message));
  res.on('close', () => { if (!res.writableFinished) zipper.abort(); }); // the download was cancelled: stop reading files
  zipper.pipe(res);
  const add = (text, at) => zipper.append(text, { name: at });

  // each person's scorecard, its evidence links from where it sits
  for (const x of people) add(page(`Scorecard - ${x.p.name} - ${period.label}`, card(x.s, x.p, x.ev.map(e => ({ ...e, href: e.at && rel(x.card, e.at) })), printed)), x.card);
  // all of them in one file, one per printed page
  const allName = `${safe(`All scorecards - ${dept} - ${period.label}`, 80)}.html`;
  add(page(`All scorecards - ${dept} - ${period.label}`, `<p class="hint noprint muted">Every scorecard in ${esc(dept)} for ${esc(period.label)}, one per printed page. Print / save as PDF: press Ctrl+P.</p>`
    + people.map(x => card(x.s, x.p, x.ev.map(e => ({ ...e, href: e.at })), printed)).join('')), allName);
  // the contents page
  const fin = people.filter(x => x.p.rating), avg = fin.length ? fin.reduce((a, x) => a + x.p.earned, 0) / fin.length : null;
  const roles = [...new Set(people.map(x => x.s.role.name))];
  add(page(`Contents - ${dept} - ${period.label}`, `<div class="page">
    <h1>${esc(dept)} — scorecards and evidence</h1>
    <p class="muted">Reporting month <b>${esc(period.label)}</b>${period.closed ? ' (closed — final)' : ' (open — scores could still change until the month is closed)'} ·
      ${plural(people.length, 'scorecard')}${finalOnly ? ' (final scorecards only)' : ` · ${fin.length} final`}${avg != null ? ` · average final score <b>${n1(avg)}</b> / 100` : ''} · produced ${esc(printed)} · confidential</p>
    <div class="note">Extract the zip first (right-click it → <b>Extract All</b>), then open this page: the links to the scorecards and evidence only work once the files are extracted.</div>
    <p><a href="${link(allName)}"><b>All scorecards in one file</b></a> <span class="muted">— to print them all in one go (one per page)</span></p>
    ${roles.map(rn => `<h2>${esc(rn)}</h2><table class="list"><colgroup><col style="width:34%"><col style="width:12%"><col style="width:12%"><col style="width:20%"><col style="width:10%"><col style="width:12%"></colgroup><tr><th>Person</th><th>Status</th><th class="num">Score</th><th>Rating</th><th class="num">Evidence files</th><th></th></tr>
      ${people.filter(x => x.s.role.name === rn).map(x => `<tr><td><b>${esc(x.p.name)}</b>${x.p.staff_no ? ` <span class="muted">${esc(x.p.staff_no)}</span>` : ''}</td>
        <td>${x.p.rating ? '<span class="pill ok">✓ Final</span>' : '<span class="pill warn">Not final</span>'}</td>
        <td class="num"><b>${n1(x.p.earned)}</b> <span class="muted">/ ${x.p.rating ? 100 : n1(x.p.withData)}</span></td><td>${ratingPill(x.p.rating)}</td>
        <td class="num">${new Set(x.ev.filter(e => !e.missing).map(e => e.at)).size}</td><td class="num"><a href="${link(x.card)}">Scorecard</a> · <a href="${link(x.dir)}/">Folder</a></td></tr>`).join('')}</table>`).join('')}
  </div>`), 'Contents.html');
  // the evidence files themselves, streamed from disk
  for (const f of z.files) zipper.file(f.from, { name: f.at, store: PACKED.test(f.at) });
  await zipper.finalize();
  await done;
}

module.exports = { zip, plan };
