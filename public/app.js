// SFKL KPI System — screens: Overview (#), Departments & KPIs (#depts, #dept/NAME, #role/ID), People (#people),
// Data & Sources: where figures come from (#data); a department's monthly figures (#manager/DEPT/figures — old #data/month links go there),
// Monthly Scores (#month/PERIOD/ROLE), one person's scorecard (#card/PERIOD/ROLE/PERSON), Reports (#reports/averages|people|detail/PERIOD/DEPT),
// and the manager view (#manager, #manager/DEPT).
// Figures from work systems (IT Helpdesk upload, APIs) are hidden for the pilot, until people are used to the system.
// To bring them back: set this to true and run "node systems-switch.js on".
const SYSTEMS = false;
// "From a work system" and "From an Excel sheet" are shown, but marked "coming later" and can't be picked yet: for now
// every figure is entered manually. Set to true when reading from a system (API) or an Excel sheet is built — and LIVE in lib/sources.js too.
const LIVE = { system: false, excel: false };
const isLive = v => LIVE[v] !== false;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = n => `${Math.round(n * 100) / 100}%`;
const KIND = { percent: '%', time: 'Time', count: 'Count', average: 'Average', availability: 'Availability', check: 'Yes / No', trend: 'Trend' };
const SIGN = { '>=': '≥', '<=': '≤' };
const fileSize = b => b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
// the source of a KPI's target: these kinds of file only (lib/targets.js). Evidence takes any kind of file (lib/evidence.js).
const EV_ACCEPT = '.pdf,.jpg,.jpeg,.png,.gif,.webp,.heic,.xlsx,.xlsm,.xls,.csv,.docx,.doc,.txt,.pptx,.ppt,.msg,.eml,.zip';
// '2026-12-01' → 'December 2026'
const monthName = iso => iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '';
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

async function api(url, opts = {}) {
  // no reply at all (e.g. the server is waking up or restarting): try reading again a couple of times; saves are never repeated
  const get = !opts.method || opts.method === 'GET';
  let r;
  for (let i = 0; ; i++) {
    try { r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined }); break; }
    catch { if (!get || i === 2) throw new Error(`Could not reach the KPI system. Check the internet connection, then reload the page.${get ? '' : ' Check whether your change was saved before doing it again.'}`);
      await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); }
  }
  const j = await r.json().catch(() => ({}));
  if (!get && r.ok) followAt = 0; // something changed: the Follow up count is read again on the next page
  // signed out (or never signed in), or still on a temporary password: show that screen instead of an error
  if (j.codes !== undefined) CODES = !!j.codes;
  if (j.firstOpen !== undefined) FIRST_OPEN = !!j.firstOpen;
  if (r.status === 401 && j.signedOut) { signInPage(j.setup); throw Object.assign(new Error('Please sign in.'), { quiet: true }); }
  if (r.status === 403 && j.mustChange) { passwordPage(true); throw Object.assign(new Error(j.error), { quiet: true }); }
  // a reply that isn't the system's own (e.g. a page from the web server in between): say so, with its code, instead of a vague message
  if (!r.ok || j.error) throw new Error(j.error || `The KPI system did not answer properly (code ${r.status}). Reload the page (check the address starts with https://) and try again.`);
  return j;
}
function toast(msg, bad) { const t = $('#toast'); t.textContent = msg; t.classList.toggle('bad', !!bad); t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), bad ? 6000 : 2600); }
// questions in the page's own dialog instead of the browser's: the first line is the title, the button says what will happen,
// and the safe choice (Cancel) has the focus. With input: asks for text (null when cancelled).
const VERBS = { Remove: 'Remove', Delete: 'Delete', Replace: 'Replace', Give: 'Reset password', 'Turn off': 'Turn off access', Clear: 'Clear' };
function ask(message, { ok, danger, input, cancel } = {}) {
  const d = $('#dlg'), [title, ...rest] = String(message).split('\n\n');
  const verb = ok || VERBS[(title.match(/^(Remove|Delete|Replace|Give|Turn off|Clear)/) || [])[1]] || 'Continue';
  $('#dlgT').textContent = title;
  $('#dlgB').innerHTML = rest.map(p => `<p>${esc(p)}</p>`).join('') + (input != null ? `<input id="dlgIn" value="${esc(input)}" aria-label="${esc(title)}">` : '');
  $('#dlgYes').textContent = verb; $('#dlgNo').textContent = cancel || 'Cancel';
  $('#dlgYes').className = (danger ?? /^(Remove|Delete|Turn off|Clear)/.test(verb)) ? 'danger' : '';
  return new Promise(res => {
    d.onclose = () => res(d.returnValue === 'yes' ? (input != null ? $('#dlgIn').value : true) : (input != null ? null : false));
    d.returnValue = '';
    d.showModal();
    if (input != null) { const i = $('#dlgIn'); i.focus(); i.select(); i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); d.close('yes'); } }; }
    else $('#dlgNo').focus();
  });
}
// small line icons for buttons and indicators (they take the text colour); always next to words, never on their own
const ICON = Object.fromEntries(Object.entries({
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
  out: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M4 4h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  building: '<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 10h4a1 1 0 0 1 1 1v10M8 8h3M8 12h3M8 16h3M2 21h20"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14.6c2.6.2 4.4 1.9 5 4.9"/>',
  scale: '<path d="M12 4v16M6 20h12M5 8h14M5 8l-3 6a3 3 0 0 0 6 0zM19 8l-3 6a3 3 0 0 0 6 0z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.4 2.4 0 1 1 3.4 2.2c-.9.4-1.2.9-1.2 1.8M12 17h.01"/>'
}).map(([k, d]) => [k, `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`]));
// the five SFKL performance levels, always shown with their words (not by colour alone)
// hovering shows what the level means (the rating & reward matrix on the appraisal scorecard: /api/levels)
let RATING_INFO = [], RATING_NR = null, RATING_RULES = []; // RATING_NR: Not Rated (a provisional scorecard), worded by HR like the levels; RATING_RULES: rules that apply to all ratings
const loadLevels = () => api('/api/levels/all').then(x => { RATING_INFO = x.levels; RATING_NR = x.nr; RATING_RULES = x.rules || []; });
const rulesTable = () => RATING_RULES.length ? `<table class="sc-matrix sc-rules"><colgroup><col style="width:22%"><col></colgroup><tr><th colspan="2">Rules that apply to all ratings</th></tr>${RATING_RULES.map(r => `<tr><td><b>${esc(r.title)}</b></td><td>${esc(r.text)}</td></tr>`).join('')}</table>` : '';
// the most one KPI can score, as a % of its weight (Users & access → Scoring rules; lib/scoring.js)
let SCORE_CAP = 100;
const capWords = c => (c || SCORE_CAP) > 100 ? `up to ${c || SCORE_CAP}% above the target` : 'max 100%';
const levelTip = level => { const l = RATING_INFO.find(x => x.level === level); return l ? `Level ${l.level} (${l.range}): ${l.title}\n\n${l.meaning}\n\nMerit eligibility: ${l.merit}\nGovernance and career action: ${l.action}` : ''; };
const ratingPill = r => r ? `<span class="rate r${r.level}" title="${esc(levelTip(r.level))}">L${r.level} · ${esc(r.label)}</span>` : '<span class="rate r0">Provisional — not final</span>';
// the five levels on a scorecard: the scale (the person's own level marked; hover a level for what it means), then
// "What each level means" with the full matrix — open on screen to read, always printed in full
// (the columns of HR's scorecard template; HR words them on Users & access → Scoring rules), then Not Rated (provisional)
function levelsKey(levels, rating, nr = RATING_NR) {
  const on = l => rating && rating.level === l.level;
  const rows = levels.map(l => `<tr class="${on(l) ? 'on' : ''}"><td><span class="rate r${l.level}">L${l.level}</span><div class="muted">${esc(l.range || `${l.min}+`)}</div></td>
    <td><b>${esc(l.title || l.label)}</b>${on(l) ? ' <span class="pill ok">this scorecard</span>' : ''}</td><td>${esc(l.meaning || '')}</td><td>${esc(l.merit || '')}</td><td>${esc(l.action || '')}</td></tr>`).join('')
    + (nr && nr.meaning ? `<tr><td><span class="rate r0">NR</span><div class="muted">Not Rated</div></td><td><b>${esc(nr.title)}</b></td><td>${esc(nr.meaning)}</td><td>${esc(nr.merit || '')}</td><td>${esc(nr.action || '')}</td></tr>` : '');
  const table = `<table class="sc-matrix"><tr><th>Level and score</th><th>Classification</th><th>Performance definition and standards</th><th>Merit eligibility</th><th>Mandatory governance and career action</th></tr>${rows}</table>`;
  return `<table class="sc-scale" aria-label="SFKL rating scale"><tr>${levels.map(l => `<td class="${on(l) ? 'on' : ''}" title="${esc(levelTip(l.level) || l.meaning || '')}"><span class="rate r${l.level}">L${l.level}</span> ${esc(l.label)}<small>${esc(l.range || `${l.min}${l.level === 5 ? ' and above' : '+'}`)}</small></td>`).join('')}</tr></table>
    ${levels.some(l => l.meaning) ? `<details class="sc-levels noprint"><summary>What each level (L1 – L5) means — see more</summary>
      <p class="muted">The Savanna Fibre 5-point performance rating &amp; reward matrix. ${rating ? `This scorecard is <b>Level ${rating.level}</b>, highlighted below.` : 'A level is given once the scorecard is final.'}</p>${table}${rulesTable()}</details>
    <div class="print-only sc-levels-print"><b>Savanna Fibre 5-point performance rating &amp; reward matrix</b>${table}${rulesTable()}</div>` : ''}`;
}
const fail = e => e.quiet || toast(/Failed to fetch|NetworkError|Load failed/.test(e.message) ? 'The KPI system is not responding. Check it is running, then try again.' : e.message, true);

$('#scan').onclick = async () => {
  try { const r = await api('/api/scan', { method: 'POST' }); r.error ? toast(r.error, true) : toast(`Read ${plural(r.files, 'JD file')}${r.errors.length ? ` — ${r.errors.length} could not be read` : ''}`); route(); } catch (e) { fail(e); }
};

const bar = (n, of) => `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${of}" aria-valuenow="${n}"><span style="width:${of ? Math.round(100 * n / of) : 0}%"></span></div>`;
const crumbs = (...parts) => `<nav class="crumbs" aria-label="Breadcrumb"><a href="#depts">Departments</a>${parts.map(([label, href]) => ` <span>›</span> ${href ? `<a href="${href}">${esc(label)}</a>` : `<b>${esc(label)}</b>`}`).join('')}</nav>`;
const deptHref = name => `#dept/${encodeURIComponent(name)}`;
// a number card that takes you to what it counts: a page ('#…'), a page opened on its Pending tab ({ href, tab }),
// or ({ filter }) just those people in the scores table on the same page. null: nothing to open
const statCard = (to, n, t, sub, done) => {
  const inner = `<span class="n">${n}</span><span class="t">${t}</span>${sub ? `<span class="muted">${sub}</span>` : ''}`, cls = `metric ${done ? 'done' : 'todo'}`;
  if (!to) return `<div class="${cls}">${inner}</div>`;
  if (to.filter) return `<button type="button" class="${cls}" data-filter="${to.filter}" aria-pressed="false">${inner}</button>`;
  return `<a class="${cls}" href="${to.href || to}"${to.tab ? ` data-figtab="${to.tab}"` : ''}>${inner}</a>`;
};
// a link to My team's figures can choose its tab, or (Edit scorecard) the role to open, on whichever tab that role is
document.addEventListener('click', e => { const a = e.target.closest('[data-figtab], [data-figrole]'); if (a) { if (a.dataset.figtab) figTab = a.dataset.figtab; figFocus = +a.dataset.figrole || null; } });
// the Final / Not final cards: a click shows just those people in the table below, a second click everyone again
// (and on the manager's page, how far each person's scorecard has got: rows carry data-stage)
let cardFilter = null; // 'final' | 'notfinal' | a stage | null; cleared when another page opens
const FILTER_WORDS = { final: ['final scorecard', 'final scorecards'], notfinal: ['scorecard that is not final', 'scorecards that are not final'],
  done: ['completed scorecard', 'completed scorecards'], filled: ['scorecard with figures filled in but evidence missing', 'scorecards with figures filled in but evidence missing'],
  progress: ['scorecard in progress', 'scorecards in progress'], none: ['scorecard not started', 'scorecards not started'] };
const filterNote = '<div class="hint filter-note" id="filterNote" hidden><span></span><button type="button" class="ghost small" id="filterAll">Show everyone</button></div>';
function bindCardFilter() {
  const hit = tr => cardFilter === 'final' ? tr.dataset.final === '1' : cardFilter === 'notfinal' ? tr.dataset.final === '0' : tr.dataset.stage === cardFilter;
  const apply = () => {
    document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', b.dataset.filter === cardFilter));
    document.querySelectorAll('tr[data-final]').forEach(tr => { tr.hidden = !!cardFilter && !hit(tr); });
    const note = $('#filterNote'), n = document.querySelectorAll('tr[data-final]:not([hidden]):not(.detail)').length;
    if (note) { note.hidden = !cardFilter; if (cardFilter) note.querySelector('span').innerHTML = `Showing only the ${plural(n, ...FILTER_WORDS[cardFilter])}.`; }
  };
  document.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => {
    cardFilter = cardFilter === b.dataset.filter ? null : b.dataset.filter; apply();
    if (cardFilter) $('#filterNote')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  if ($('#filterAll')) $('#filterAll').onclick = () => { cardFilter = null; apply(); };
  apply();
}
const pageHead = (title, lead, right = '') => `<div class="page-head"><div><h1>${title}</h1>${lead ? `<p class="lead">${lead}</p>` : ''}</div>${right}</div>`;
// Rename / Remove buttons for a department or role; Rename opens a box with the current name in it
const manageBar = ({ rename, what, move }) => `<div class="manage">
  ${move ? `<button class="ghost small" data-m="mv">Move to another department</button>
    <span class="mvbox" hidden><select aria-label="Department to move this JD to"><option value="">— Pick the department —</option>${move.map(d => `<option>${esc(d)}</option>`).join('')}</select><button class="small" data-m="mvsave">Move</button><button class="ghost small" data-m="mvx">Cancel</button></span>` : ''}
  ${rename != null ? `<button class="ghost small" data-m="ren">Rename</button>
    <span class="renbox" hidden><input value="${esc(rename)}" aria-label="New ${what} name"><button class="small" data-m="save">Save</button><button class="ghost small" data-m="x">Cancel</button></span>` : ''}
  <button class="ghost small danger" data-m="del">Remove ${what}</button></div>`;
function bindManage({ onRename, onRemove, onMove }) {
  const bar = $('.manage'); if (!bar) return;
  const mv = bar.querySelector('.mvbox');
  if (mv) { const b = bar.querySelector('[data-m="mv"]'), sel = mv.querySelector('select'), tog = on => { mv.hidden = !on; b.hidden = on; };
    b.onclick = () => tog(true); bar.querySelector('[data-m="mvx"]').onclick = () => tog(false);
    bar.querySelector('[data-m="mvsave"]').onclick = async () => { if (!sel.value) { toast('Pick the department first.', true); return; } try { await onMove(sel.value); } catch (e) { fail(e); } }; }
  const box = bar.querySelector('.renbox'), btns = [...bar.querySelectorAll('[data-m="ren"],[data-m="del"]')];
  const show = on => { if (!box) return; box.hidden = !on; btns.forEach(b => { b.hidden = on; }); if (on) box.querySelector('input').select(); };
  const save = async () => { try { await onRename(box.querySelector('input').value.trim()); } catch (e) { fail(e); } };
  bar.querySelector('[data-m="ren"]')?.addEventListener('click', () => show(true));
  bar.querySelector('[data-m="x"]')?.addEventListener('click', () => show(false));
  bar.querySelector('[data-m="save"]')?.addEventListener('click', save);
  box?.querySelector('input').addEventListener('keydown', e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') show(false); });
  bar.querySelector('[data-m="del"]').addEventListener('click', async () => { try { await onRemove(); } catch (e) { fail(e); } });
}
// what is removed along with a department or role, in words
// the people in a removed role are kept: they stay on the staff list with no KPI role until they are put on another
const whatGoes = c => [c.roles > 1 && plural(c.roles, 'role'), plural(c.kpis, 'KPI'), plural(c.figures, 'monthly figure')].filter(Boolean).join(', ') +
  (c.people ? `.\n\n${plural(c.people, 'person', 'people')} in it ${c.people === 1 ? 'stays' : 'stay'} on the staff list, and the system remembers ${c.people === 1 ? 'their' : 'each person\'s'} role. When a JD with the same role name is uploaded again, ${c.people === 1 ? 'they go' : 'they all go'} straight back on it — nobody has to be linked again by hand` : '');
const JD_KEEP = 'Its JD files stay in the folder but are no longer read. You can bring it back on Departments & KPIs, but its agreed calculations and figures will not come back.';
// the reporting month is already in the top bar, and each page that can change month has its own Month box — so pages no longer repeat it
const monthChip = () => '';
// weights in plain words: complete, short or over
const sameAs100 = t => Math.abs(t - 100) < 0.001;
const weightWords = t => sameAs100(t) ? '100% — weights complete' : t < 100 ? `${pct(t)} — ${pct(100 - t)} still unallocated` : `${pct(t)} — weights exceed 100%`;

// ---------- Overview: what needs attention, the five stages, departments with outstanding work ----------
const deptTotals = d => {
  const sum = f => d.roles.reduce((a, r) => a + r[f], 0);
  return { roles: d.roles.length, ok: d.roles.filter(r => r.ok).length, measures: sum('measures'), agreed: sum('agreed'), kpis: sum('kpis'), sourced: sum('sourced') };
};
// one stage of a department's set-up: the count, a bar, and the state in words (never colour alone).
// Weights not at 100% block final scores, so they show as a problem, not as "in progress".
const stage = (done, of, weights) => {
  const [cls, word] = !of ? ['none', 'Nothing yet'] : done === of ? ['ok', '✓ Complete'] : weights ? ['bad', `${of - done} not at 100%`] : done ? ['part', 'In progress'] : ['todo', 'Not started'];
  return `<div class="stage s-${cls}"><div class="stage-top"><b>${done}</b><span class="muted">of ${of}</span><span class="stage-word">${word}</span></div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${of}" aria-valuenow="${done}" aria-label="${done} of ${of}"><span style="width:${of ? Math.round(100 * done / of) : 0}%"></span></div></div>`;
};
// mo: the reporting month, so each department also shows stages 4 and 5 — figures in and scorecards final (Overview and Departments & KPIs)
// rep (Reports, report 1): the same table with each department's average final score, an "All departments" row,
// "See people →" to report 2 and "Scorecards + evidence" (a zip) — { byName: { [dept]: { average, rating } }, total: { average, rating }, people: dept => href, cards: dept => url, noTotal }
function deptTable(depts, mo, rep) {
  const su = !rep; // set-up columns: on Departments & roles, not on the report
  const cols = rep ? 6 : (mo ? 8 : 6);
  const avgCell = a => !a || a.average == null ? '<td><span class="muted">No final scorecards yet</span></td>'
    : `<td><div class="rep-avg"><b>${n1(a.average)}</b><span class="muted">/ 100</span></div>${bar(Math.round(a.average), 100)}<div class="rep-rate">${ratingPill(a.rating)}</div></td>`;
  const line = (d, total) => {
    const t = deptTotals(d), out = [], m = mo && (total ? mo : (mo.byDept || {})[d.name]) || { people: 0, expected: 0, figures: 0, final: 0 };
    if (d.noJds) out.push('<span class="pill warn">No JDs yet — HR imports them</span>');
    if (t.ok < t.roles) out.push(`<span class="pill bad">✕ ${plural(t.roles - t.ok, 'role')} not at 100%</span>`);
    if (t.agreed < t.measures) out.push(`<span class="pill warn">${plural(t.measures - t.agreed, 'calculation')} to agree</span>`);
    if (t.sourced < t.kpis) out.push(`<span class="pill info">${plural(t.kpis - t.sourced, 'KPI')} without a source</span>`);
    return `<tr${total ? ' class="rep-total"' : ` data-dept="${esc(d.name.toLowerCase())}"`}><td>${total ? `<b class="dept-name">${esc(d.name)}</b>` : `<a class="dept-name" href="${deptHref(d.name)}">${esc(d.name)}</a>`}<div class="muted">${plural(t.roles, 'role')} · ${plural(t.kpis, 'KPI')}</div></td>
      ${su ? `<td>${stage(t.ok, t.roles, true)}</td><td>${stage(t.agreed, t.measures)}</td><td>${stage(t.sourced, t.kpis)}</td>` : ''}
      ${mo ? `<td>${stage(m.figures, m.expected)}</td><td>${stage(m.final, m.people)}</td>` : ''}
      ${rep ? avgCell(total ? rep.total : rep.byName[d.name]) : ''}
      ${su ? `<td class="out"><div class="out-list">${out.join('') || `<span class="pill ok">${mo ? 'Set-up complete' : 'Nothing outstanding'}</span>`}</div></td>` : ''}
      <td class="num${rep ? ' noprint' : ''}">${total ? '' : rep ? `<div class="rep-btns"><a class="btn ghost small" href="${rep.people(d.name)}" aria-label="See the people in ${esc(d.name)}">See people →</a>${rep.cards && rep.cards(d.name) ? `<a class="btn ghost small" href="${rep.cards(d.name)}" title="Every scorecard in ${esc(d.name)} with its evidence, in one zip file">${ICON.download}Scorecards + evidence</a>` : ''}</div>`
        : `<a class="btn ghost small" href="${deptHref(d.name)}" aria-label="Open ${esc(d.name)}">Open →</a>`}</td></tr>`;
  };
  const rows = depts.map(d => line(d)).join('') + (rep && !rep.noTotal && depts.length > 1 ? line({ name: 'All departments', roles: depts.flatMap(d => d.roles) }, true) : '');
  return `<div class="wrap"><table class="depts${mo ? ' with-month' : ''}${rep ? ' with-avg' : ''}"><colgroup><col class="c-dept">${su ? '<col class="c-stage"><col class="c-stage"><col class="c-stage">' : ''}${mo ? '<col class="c-stage"><col class="c-stage">' : ''}${rep ? '<col class="c-avg">' : ''}${su ? '<col class="c-out">' : ''}<col class="c-act${rep ? ' noprint' : ''}"></colgroup>
    <tr><th>Department</th>${su ? `<th>KPI weights<div class="th-sub">roles adding up to 100%</div></th><th>Calculations<div class="th-sub">agreed by HR</div></th>
      <th>Data sources<div class="th-sub">KPIs with a source</div></th>` : ''}
      ${mo ? `<th>Monthly figures<div class="th-sub">in for ${esc(mo.label)}</div></th><th>Scorecards<div class="th-sub">final for ${esc(mo.label)}</div></th>` : ''}
      ${rep ? '<th>Average score<div class="th-sub">of final scorecards</div></th>' : ''}
      ${su ? `<th>${mo ? 'Set-up outstanding' : 'Outstanding'}</th>` : ''}<th${rep ? ' class="noprint"' : ''}></th></tr>
    ${rows || `<tr><td colspan="${cols}" class="muted">No departments yet — add the JDs to the JD folder (one sub-folder per department), then click <b>Refresh JDs</b>.</td></tr>`}
    <tr id="dqNone" hidden><td colspan="${cols}" class="muted">No department matches that search.</td></tr></table></div>`;
}

// ---------- Dashboard: one start page, arranged for each role (HR, Administrator, Management). Managers and employees have their own. ----------
const dashMetric = (href, n, title, sub, done) => `<a class="metric ${done ? 'done' : 'todo'}" href="${href}"><span class="n">${n}</span><span class="t">${title}</span><span class="muted">${sub}</span></a>`;
async function home() {
  if (ME.role === 'management') return managementHome();
  const [s, src, periods, pre, acks] = await Promise.all([api('/api/summary'), api('/api/sources'), api('/api/periods'), api('/api/cycle/pre'), can.hr() ? api('/api/jdacks/outstanding').catch(() => null) : null]), c = s.counts;
  const period = periods[0], r = period ? await api(`/api/cycle/month/${period.id}`) : null, t = r && monthTotals(r), P = period?.id;
  const follow = followItems(src, s), fu = hrFollowItems(pre, acks, s);
  followBadge(fu); // the count on the menu's Dashboard, from the same list
  // weights not at 100% are in the Follow up box (errors), so the set-up cards below leave them out
  // the notes on the JDs are in the Follow up box now, so the "To follow up" card counts only figure sources and staff suggestions
  const followRest = follow.n - follow.jds.length;
  const unsourced = c.kpis - c.sourced, setupOut = (c.measures - c.agreed) + unsourced + followRest;
  $('#view').innerHTML = `
    ${pageHead(can.admin() ? 'Administrator dashboard' : 'HR dashboard', 'What is wrong and must be fixed, where the month has got, and what needs attention now.')}
    ${s.scan?.error ? `<div class="hint bad">${esc(s.scan.error)}</div>` : ''}
    ${s.scan?.errors?.length ? `<div class="hint">${plural(s.scan.errors.length, 'JD file')} could not be read: ${s.scan.errors.map(e => esc(e.file)).join('; ')}. Check they open in Word, then click Refresh JDs.</div>` : ''}
    ${followBox(fu, '', 'HR').replace('<th>Role or department</th>', '<th>Role, or document</th>')}
    <div id="issuesBox"></div>
    <h2>${period ? `${esc(period.label)} — where the month is now` : 'The month'}</h2>
    ${monthTracker(period, r, s, true)}
    <h2>Needs attention</h2>
    <div class="metrics">
      ${period ? `${t.tdocsOf ? dashMetric(`#figures/${P}`, t.tdocsOf - t.tdocs, 'Sources of target missing', `${t.tdocs} of ${t.tdocsOf} KPIs have one · figures wait for it`, t.tdocs === t.tdocsOf) : ''}
        ${dashMetric(`#todo/figures/${P}`, t.expected - t.figures, 'Figures missing', `${t.figures} of ${t.expected} in`, t.expected === t.figures)}
        ${dashMetric(`#todo/evidence/${P}`, t.evidenceOf - t.evidence, 'Evidence missing', `KPIs without a document · ${t.evidence} of ${t.evidenceOf} have one`, t.evidence === t.evidenceOf)}
        ${r.needsComments ? dashMetric(`#todo/comments/${P}`, t.people - t.manager, 'Manager comments missing', `B &amp; C written for ${t.manager} of ${t.people}`, t.manager === t.people) : ''}
        ${r.needsComments ? dashMetric(`#cycle/sign/${P}`, t.manager - t.signedEM, 'Waiting for signatures', `comments written, not yet signed by the line manager, the HOD, HR and the employee · ${t.signedEM} of ${t.manager} signed by all four`, t.manager === t.signedEM) : ''}
        ${r.needsComments ? dashMetric(`#cycle/sign/${P}`, t.hrReady, 'Ready for HR to sign', `${t.hrDone} of ${t.people} signed by HR · open HR signatures`, !t.hrReady) : ''}
        ${dashMetric(`#todo/notfinal/${P}`, t.people - t.final, 'Scorecards not final', `${t.final} of ${t.people} final`, t.final === t.people)}`
        : dashMetric('#thismonth', '—', 'No month yet', 'Add the first month', false)}
    </div>
    ${setupOut ? `<h2>KPI &amp; JD set-up</h2><div class="metrics">
      ${c.measures - c.agreed ? dashMetric('#todo/calcs', c.measures - c.agreed, 'Calculations to agree', `${c.agreed} of ${c.measures} agreed`, false) : ''}
      ${unsourced ? dashMetric('#data', unsourced, 'KPIs without a figure source', `${c.sourced} of ${c.kpis} have one`, false) : ''}
      ${followRest ? dashMetric('#data', followRest, 'To follow up', 'figure sources, staff suggestions · on Figure sources', false) : ''}</div>`
      : `<p class="setup-ok">✓ KPI &amp; JD set-up complete — ${plural(c.roles, 'role')} in ${plural(s.depts.length, 'department')}, calculations agreed, every KPI has a figure source. <a href="#depts">Departments &amp; roles →</a></p>`}
    ${can.admin() ? '<div id="sysBox"></div>' : ''}`;
  bindSugDone();
  issuesBox($('#issuesBox')).catch(() => {});
  if (can.admin()) adminSystem($('#sysBox')).catch(e => { $('#sysBox').innerHTML = `<div class="hint bad">${esc(e.message)}</div>`; });
}
// each department's errors as an Excel file, for HR to send to that department (lib/issues.js)
const issuesHref = d => `/api/issues/xlsx${d ? `?dept=${encodeURIComponent(d)}` : ''}`;
async function issuesBox(el) {
  if (!el || !can.hr()) return;
  const list = await api('/api/issues');
  if (!list.length) { el.innerHTML = ''; return; }
  const n = list.reduce((a, d) => a + d.n, 0);
  el.innerHTML = `<section class="card iss-box" aria-labelledby="issH"><h3 id="issH">Send each department its errors</h3>
    <p class="muted">Download a department's list as an Excel file and send it to them: what is wrong in their JDs (KPI count, weights, HR's JD template, source of target), notes on their JDs (such as two JDs with the same Document Reference), the source documents still to come, and the people on the staff list with no JD yet — each with what to do.</p>
    <div class="iss-list">${list.map(d => `<a class="btn ghost small" href="${issuesHref(d.dept)}" title="Download ${esc(d.dept)}'s errors (Excel)">${ICON.download}${esc(d.dept)} <span class="count">${d.n}</span></a>`).join('')}
      <a class="btn small" href="${issuesHref('')}" title="One Excel file, a sheet per department">${ICON.download}All departments <span class="count">${n}</span></a></div></section>`;
}
// a line manager (HOD): what is wrong in their own departments — the same list HR downloads and sends (lib/issues.js), on screen,
// with the Excel file to keep. Only their departments come back from the server (auth.deptScope).
async function deptErrors(el) {
  if (!el || ME.role !== 'manager') return;
  const list = await api('/api/issues/rows');
  if (!list.length) { el.innerHTML = ''; return; }
  const n = list.reduce((a, d) => a + d.rows.length, 0), locked = list.reduce((a, d) => a + d.rows.filter(x => x.locked && /^Figures locked|^Locked/.test(x.locked)).length, 0);
  // many departments (the CEO: 14, 434 lines): one closed line with the counts until opened (17 Dec 2026)
  const many = list.length > 3;
  el.innerHTML = `<section class="card iss-box mgr-iss" aria-labelledby="miH"><div class="section-head"><h3 id="miH">Errors to fix in your department${list.length > 1 ? 's' : ''} <span class="count">${n}</span></h3>
      <span class="sh-right">${locked ? `<span class="pill bad">${plural(locked, 'item')} keeping figures locked</span>` : ''}<a class="btn ghost small" href="${issuesHref('')}">${ICON.download}Excel</a></span></div>
    <p class="muted">What is wrong in your department's JDs and set-up — the same list HR has. Each line says what to do; most are fixed by sending HR a corrected JD or the missing document.</p>
    ${many ? `<details class="iss-all"><summary>Show them, department by department (${list.length} departments)</summary>` : ''}
    ${list.map(d => `<details class="iss-dept"${list.length === 1 ? ' open' : ''}><summary><b>${esc(d.dept)}</b> <span class="count">${d.rows.length}</span></summary>
      <div class="wrap"><table class="iss-t"><tr><th>Role</th><th>What is wrong</th><th>What to do</th></tr>
        ${d.rows.map(x => `<tr><td><b>${esc(x.role)}</b>${x.kpi ? `<div class="muted">${esc(x.kpi)}</div>` : ''}<div><span class="pill ${x.locked ? 'bad' : 'warn'}">${esc(x.kind)}</span></div></td>
          <td>${esc(x.problem)}${x.locked ? `<div class="iss-lock">🔒 ${esc(x.locked)}</div>` : ''}</td><td>${esc(x.fix)}</td></tr>`).join('')}</table></div></details>`).join('')}${many ? '</details>' : ''}</section>`;
}
// the administrator's System panel: accounts and sign-in, from Users & access, and the latest activity
async function adminSystem(el) {
  const [u, act] = await Promise.all([api('/api/users'), api('/api/activity')]), us = u.users, log = (act.activity || act).slice(0, 6);
  const active = us.filter(x => x.active), never = active.filter(x => !x.lastLogin), locked = us.filter(x => x.locked);
  el.innerHTML = `<h2>System</h2><div class="metrics">
      ${dashMetric('#users', active.length, 'Active accounts', `${us.length - active.length} switched off`, true)}
      ${dashMetric('#users', never.length, 'Never signed in', 'active accounts', !never.length)}
      ${dashMetric('#users', locked.length, 'Locked accounts', 'after 5 wrong passwords', !locked.length)}
      ${dashMetric('#users', u.firstOpen.on ? 'On' : 'Off', 'First sign-in without a password', u.firstOpen.on ? `${u.firstOpen.waiting} managers still waiting` : 'every sign-in needs a password', !u.firstOpen.on)}
    </div>
    <div class="wrap"><table class="sys-log"><caption><div class="row" style="justify-content:space-between"><b>Latest activity</b><a href="#users/activity">Activity log →</a></div></caption>
      <tr><th>When</th><th>Who</th><th>What</th></tr>
      ${log.map(a => `<tr><td class="muted">${esc(when(a.at))}</td><td>${esc(a.who || '')}</td><td>${esc(a.action)}${a.detail ? `<div class="muted">${esc(a.detail)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Nothing yet.</td></tr>'}</table></div>`;
}
// Management (view only): how the company and each department did in the month, with links to the scorecards and reports
async function managementHome(periodId) {
  const periods = await api('/api/periods'), period = periods.find(p => p.id === periodId) || periods[0];
  const head = pageHead('Performance overview', 'Where the month has got, how far each department is (figures, comments, signatures) and how it performed. Averages count final scorecards only.', monthChip(period?.label))
    + (ME.approvals ? `<div class="hint"><b>${plural(ME.approvals, 'KPI revision')} waiting for your approval as Auditor.</b> <a href="#revisions">Open KPI revisions →</a></div>` : '');
  if (!period) { $('#view').innerHTML = `${head}<div class="card">HR has not opened a month yet.</div>`; return; }
  const [r, s, cy] = await Promise.all([api(`/api/reports?period=${period.id}`), api('/api/summary'), api(`/api/cycle/month/${period.id}`)]), T = r.total;
  // how far each department has got this month: figures, comments B and C, the four signatures (as HR sees it on Scorecard filling)
  const mt = monthTotals(cy), byDept = Object.fromEntries(mt.depts.map(d => [d.name, d])), needs = cy.needsComments;
  const prog = (n, of) => of ? `${n} of ${of}${bar(n, of)}` : '<span class="muted">—</span>';
  $('#view').innerHTML = `${head}<div class="card filters">${monthSelect('mhP', periods, period.id)}</div>
    ${monthTracker(period, cy, s, true)}
    <div class="metrics">
      ${dashMetric(`#cycle/post/${period.id}`, T.average != null ? n1(T.average) : '—', 'Company average', T.rating ? `${esc(T.rating.label)} · final scorecards` : 'no final scorecards yet', T.average != null)}
      ${dashMetric(`#cycle/post/${period.id}`, `${T.final} <small>of ${T.people}</small>`, 'Final scorecards', 'open Final scorecards', T.final === T.people)}
      ${dashMetric(`#cycle/fill/${period.id}`, T.notFinal, 'Not final yet', 'see Scorecard filling', !T.notFinal)}
    </div>
    <h2>Departments</h2>
    <div class="wrap"><table class="month-depts"><tr><th>Department</th><th>People</th><th>Figures in</th>${needs ? '<th>Comments B &amp; C<div class="th-sub">by the line manager</div></th><th>Signed<div class="th-sub">manager, HOD, HR &amp; employee</div></th>' : ''}<th>Final scorecards</th><th>Average score</th><th>Rating of the average</th><th></th></tr>
      ${r.depts.map(d => { const m = byDept[d.name] || { figures: 0, expected: 0, manager: 0, hrDone: 0, people: 0 };
        return `<tr><td><b>${esc(d.name)}</b></td><td>${d.people}</td><td>${prog(m.figures, m.expected)}</td>
        ${needs ? `<td>${prog(m.manager, m.people)}</td><td>${prog(m.signedEM || 0, m.people)}</td>` : ''}<td>${d.final} of ${d.people}${bar(d.final, d.people)}</td>
        <td>${d.average != null ? `<b>${n1(d.average)}</b> <span class="muted">/ 100</span>` : '<span class="muted">No final scorecards yet</span>'}</td><td>${ratingPill(d.rating)}</td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end"><a class="btn ghost small" href="#reports/people/${period.id}/${encodeURIComponent(d.name)}">Scores →</a><a class="btn ghost small" href="#cycle/post/${period.id}/${encodeURIComponent(d.name)}">Scorecards →</a></div></td></tr>`; }).join('')}</table></div>
    <p class="muted">To see each person's figures, comments and signatures, open <a href="#cycle/fill/${period.id}">Scorecard filling</a>; for who has signed, <a href="#cycle/sign/${period.id}">HR signatures</a>.</p>`;
  $('#mhP').onchange = e => { managementHome(+e.target.value); };
}

// ---------- Follow-ups: the lists behind the Dashboard's cards — not final, figures / evidence / comments missing, final, all, set-up ----------
const TODO_TABS = [['notfinal', 'Not final'], ['figures', 'Figures missing'], ['evidence', 'Evidence missing'], ['comments', 'Manager comments missing'], ['final', 'Final'], ['all', 'All scorecards'], ['calcs', 'Calculations to agree'], ['weights', 'Weights not at 100%']];
const NO_MONTH = t => t === 'calcs' || t === 'weights'; // lists about the JDs, not about a month
async function todoPage(tab, periodId) {
  const [s, periods] = await Promise.all([api('/api/summary'), api('/api/periods')]);
  const period = periods.find(p => p.id === periodId) || periods.find(p => p.id === s.month?.id) || periods[0];
  const [list, cy] = period ? await Promise.all([api(`/api/periods/${period.id}/cards`), api(`/api/cycle/month/${period.id}`)]) : [[], null];
  // per person, from the month's scorecards: KPIs with no document yet; line manager comments (B and C) not written yet (from November 2026)
  const cyPeople = cy ? cy.roles.flatMap(r => r.people.map(p => ({ ...p, role: r.name, role_id: r.id, dept: r.dept, kpis: r.kpis }))) : [];
  const evGap = cyPeople.filter(p => p.kpisWithEvidence < p.kpis.length), cmGap = cy && cy.needsComments ? cyPeople.filter(p => !p.comments.manager) : [];
  const roles = s.depts.flatMap(d => d.roles.map(r => ({ ...r, dept: d.name })));
  // the figures still to come in, per role
  const byRole = [...list.reduce((m, p) => { const r = m.get(p.role_id) || { id: p.role_id, name: p.role, dept: p.dept, people: 0, figures: 0, expected: 0 }; r.people++; r.figures += p.figures; r.expected += p.expected; return m.set(p.role_id, r); }, new Map()).values()];
  const notFinal = list.filter(p => !p.rating), final = list.filter(p => p.rating), short = byRole.filter(r => r.figures < r.expected), toAgree = roles.filter(r => r.agreed < r.measures), badW = roles.filter(r => !r.ok);
  const count = { all: list.length, notfinal: notFinal.length, final: final.length, figures: short.reduce((a, r) => a + r.expected - r.figures, 0), calcs: toAgree.reduce((a, r) => a + r.measures - r.agreed, 0), weights: badW.length,
    evidence: evGap.length, comments: cmGap.length };
  const good = t => t === 'final' ? count.final > 0 : t === 'all' ? count.all > 0 && !count.notfinal : !count[t];
  const perRole = !['all', 'notfinal', 'final', 'evidence', 'comments'].includes(tab); // a line per role, not per person
  const href = (t, p = period) => `#todo/${t}${p && !NO_MONTH(t) ? `/${p.id}` : ''}`;
  const figuresHref = r => `#manager/${encodeURIComponent(r.dept)}/figures/${period.id}`;
  // grouped by department, A–Z, with a heading each
  const grouped = (rows, draw) => [...new Set(rows.map(r => r.dept))].sort().map(d => `<section class="todo-dept" data-q="${esc(d.toLowerCase())}"><h2 class="role-h"><span>${esc(d)}</span><span class="dept-tag">${plural(rows.filter(r => r.dept === d).length, perRole ? 'role' : 'person', perRole ? 'roles' : 'people')}</span></h2>
    <div class="wrap"><table class="todo-table">${draw(rows.filter(r => r.dept === d).sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)))}</table></div></section>`).join('');
  const why = p => !sameAs100(p.roleWeight) ? `The role's KPI weights add up to ${pct(p.roleWeight)}, not 100% — <a href="#role/${p.role_id}">fix the weights →</a>`
    : p.locked ? `🔒 Locked: the role's JD ${esc(p.locked.replace(/^it /, ''))} — upload a corrected JD <a href="#role/${p.role_id}">open the role →</a>`
    : p.srcGap ? `Source of target not uploaded for ${plural(p.srcGap, 'KPI')} <a href="${srcHref(p.dept, period.id)}">upload it →</a>`
    : p.figures >= p.expected && p.comments && p.comments.needed && !p.comments.manager ? `All figures are in — waiting for the line manager's comments (B and C) <a href="#card/${period.id}/${p.role_id}/${p.id}">on the scorecard →</a>`
    // comments written: the four signatures, in order (line manager, HOD, HR, employee last)
    : p.figures >= p.expected && p.comments && p.comments.needed && p.comments.signed && !p.comments.done ? (() => { const g = p.comments.signed;
        if (p.comments.escalated) return `The employee disagrees with the rating — HR follows it up <a href="#card/${period.id}/${p.role_id}/${p.id}">on the scorecard →</a>`;
        if (g.manager && g.hod && !g.hr) return `Signed by the line manager and the HOD — ready for HR to sign <a href="#cycle/sign/${period.id}">HR signatures →</a>`;
        const wait = !g.manager ? 'the line manager to sign B and C' : !g.hod ? 'the HOD to write and sign D' : 'the employee to answer E and sign';
        return `Waiting for ${wait} <a href="#card/${period.id}/${p.role_id}/${p.id}">on the scorecard →</a>`; })()
    : `${p.expected - p.figures} of ${p.expected} ${p.expected === 1 ? 'figure' : 'figures'} missing${period.closed ? ' (month closed)' : ''}`;
  const card = p => `<a class="btn small ghost" href="#card/${period.id}/${p.role_id}/${p.id}">View scorecard</a>`;
  const who = p => `<td class="who" data-q="${esc(`${p.name} ${p.staff_no || ''} ${p.role}`.toLowerCase())}"><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}<div class="muted">${esc(p.role)}</div></td>`;
  // everyone at once: a summary line per department, then each person's score, rating and whether it is final
  const deptSum = d => { const ps = list.filter(p => p.dept === d), fin = ps.filter(p => p.rating), avg = fin.length ? fin.reduce((a, p) => a + p.earned, 0) / fin.length : null;
    return `<div class="dept-sum">${plural(ps.length, 'person', 'people')} · <b>${fin.length}</b> final${ps.length - fin.length ? ` · ${ps.length - fin.length} not final yet` : ''}${avg != null ? ` · average final score <b>${n1(avg)}</b> / 100` : ''}${bar(fin.length, ps.length)}</div>`; };
  const body = !period && !NO_MONTH(tab) ? `<div class="card">No month is open yet. ${can.hr() ? 'Add one on <a href="#thismonth">This month</a>.' : ''}</div>`
    : tab === 'all' ? (list.length ? grouped(list, rows => `<caption>${deptSum(rows[0].dept)}</caption><tr><th>Person</th><th>Status</th><th class="num">Score</th><th>Rating</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${p.rating ? '<span class="pill ok">✓ Final</span>' : `<span class="pill warn">Not final</span><div class="muted">${why(p)}</div>`}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span>${p.rating ? '' : '<div class="muted">so far</div>'}</td>
        <td>${ratingPill(p.rating)}</td><td class="num">${card(p)}</td></tr>`).join('')}`)
        : `<div class="card muted">Nobody is scored in ${esc(period.label)} yet.</div>`)
    : tab === 'notfinal' ? (notFinal.length ? grouped(notFinal, rows => `<tr><th>Person</th><th>Why it isn't final</th><th class="num">Score so far</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${why(p)}${sameAs100(p.roleWeight) ? bar(p.figures, p.expected) : ''}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${n1(p.withData)}</span><div class="muted">provisional</div></td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end">${can.hr() && !period.closed && sameAs100(p.roleWeight) && p.figures < p.expected ? `<a class="btn small" href="${figuresHref(p)}">Add figures →</a>` : ''}${card(p)}</div></td></tr>`).join('')}`)
        : `<div class="hint good">✓ Every scorecard for ${esc(period.label)} is final.</div>`)
    : tab === 'final' ? (final.length ? grouped(final, rows => `<tr><th>Person</th><th class="num">Score</th><th>Rating</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ 100</span></td><td>${ratingPill(p.rating)}</td><td class="num">${card(p)}</td></tr>`).join('')}`)
        : `<div class="card muted">No scorecard is final yet for ${esc(period.label)}. A scorecard is final once every figure is in and the role's weights add up to 100% (from November 2026, also once A to D are written and the line manager, the HOD, HR and the employee have signed).</div>`)
    : tab === 'figures' ? (short.length ? `${byRole.length > short.length ? `<p class="muted">${plural(byRole.length - short.length, 'role has', 'roles have')} all ${byRole.length - short.length === 1 ? 'its' : 'their'} figures in, so ${byRole.length - short.length === 1 ? 'it is' : 'they are'} not listed.</p>` : ''}
        ${grouped(short.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th class="num">People</th><th>Figures in</th><th class="num">Missing</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b></td>
        <td class="num">${r.people}</td><td>${r.figures} of ${r.expected}${bar(r.figures, r.expected)}</td><td class="num"><b>${r.expected - r.figures}</b></td>
        <td class="num">${period.closed ? '<span class="muted">Month closed</span>' : `<a class="btn small" href="${figuresHref(r)}">${can.hr() ? 'Add figures' : 'See figures'} →</a>`}</td></tr>`).join('')}`)}`
        : `<div class="hint good">✓ Every figure for ${esc(period.label)} is in.</div>`)
    : tab === 'evidence' ? (evGap.length ? grouped(evGap, rows => `<tr><th>Person</th><th>KPIs with evidence</th><th>KPIs still without a document</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${p.kpisWithEvidence} of ${p.kpis.length}${bar(p.kpisWithEvidence, p.kpis.length)}</td>
        <td>${p.kpis.filter(k => !p.evidence.some(e => e.kpi_id === k.id)).map(k => `<div>${k.no}. ${esc(k.name)}</div>`).join('')}</td>
        <td class="num">${period.closed ? '<span class="muted">Month closed</span>' : `<a class="btn small" href="${figuresHref(p)}">${can.hr() ? 'Attach evidence' : 'See figures'} →</a>`}</td></tr>`).join('')}`)
        : `<div class="hint good">✓ Every KPI on every scorecard for ${esc(period.label)} has evidence.</div>`)
    : tab === 'comments' ? (!cy || !cy.needsComments ? `<div class="hint">${esc(period.label)} does not need the line manager's comments to be final — they start with November 2026.</div>`
        : cmGap.length ? grouped(cmGap, rows => `<tr><th>Person</th><th>Line manager (writes B &amp; C)</th><th>Figures in</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${p.reports_to ? esc(p.reports_to.name) : '<span class="muted">nobody set — HR to fix the reporting line</span>'}</td>
        <td>${p.figures} of ${p.expected}${bar(p.figures, p.expected)}</td><td class="num">${card(p)}</td></tr>`).join('')}`)
        : `<div class="hint good">✓ The line managers have written B and C on every scorecard for ${esc(period.label)}.</div>`)
    : tab === 'weights' ? (badW.length ? grouped(badW.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th>What is wrong</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b><div class="muted">${r.file.startsWith('manual:') ? 'Typed in — no JD' : esc(r.file)}</div></td>
        <td>${r.issues.filter(i => i.level === 'error').map(i => `<div>✕ ${esc(i.text)}</div>`).join('')}</td><td class="num"><a class="btn small" href="#role/${r.id}">Open the role →</a></td></tr>`).join('')}`)
        : '<div class="hint good">✓ Every role\'s KPI weights add up to 100%.</div>')
    : (toAgree.length ? grouped(toAgree.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th>Agreed</th><th class="num">To agree</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b></td>
        <td>${r.agreed} of ${r.measures}${bar(r.agreed, r.measures)}</td><td class="num"><b>${r.measures - r.agreed}</b></td><td class="num"><a class="btn small" href="#role/${r.id}">Open the role →</a></td></tr>`).join('')}`)
        : `<div class="hint good">✓ All ${s.counts.measures} calculations are agreed.</div>`);
  const lead = { all: 'Everyone\'s scorecard for the month on one page, department by department: their score, rating, and whether it is final. Click View scorecard for the full card.',
    notfinal: 'Everyone whose scorecard is not final yet, and why. A scorecard is final once every figure is in and the role\'s KPI weights add up to 100% — from November 2026 also once each KPI has its source of target, the employee has written A, the line manager B and C, the HOD D, and the line manager, the HOD, HR and the employee have signed, in that order.',
    final: 'Everyone whose scorecard is final: every figure is in, their role\'s weights add up to 100% and (from November 2026) the scorecard is signed by the line manager, then the HOD, then HR, and the employee last.',
    figures: 'The roles still waiting for monthly figures. Open a role\'s department to fill them in.',
    evidence: 'Everyone with a KPI that has no evidence document yet (their own, or one for everyone in the role), and which KPIs.',
    comments: 'Everyone whose line manager has not written comments B and C yet (they don\'t wait for the employee\'s self-reflection, A). From November 2026 a scorecard is only final once they are written. Only the line manager can write them, on the person\'s scorecard; the HOD writes D after.',
    calcs: 'The roles with KPI calculations HR has not agreed yet. Open a role to check and agree them.',
    weights: 'The roles whose KPI weights do not add up to 100%. Nobody in them can get a final score until it is fixed — usually in the JD, then Replace the JD.' }[tab];
  $('#view').innerHTML = `${pageHead('Follow-ups', `<b>${esc(TODO_TABS.find(t => t[0] === tab)[1])}:</b> ${lead}`, `<div class="head-actions">${tab === 'all' && period ? `<a class="btn" href="#scores/${period.id}">Scores →</a>` : ''}<a class="btn ghost" href="#">← Dashboard</a></div>`)}
    <div class="card filters">${!NO_MONTH(tab) && periods.length ? `<label class="field">Month<select id="tdP">${periods.map(p => `<option value="${p.id}"${p.id === period?.id ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('')}</select></label>` : ''}
      <label class="search">${ICON.search}<input type="search" id="tdQ" placeholder="${perRole ? 'Search roles' : 'Search people or roles'}" aria-label="Search"></label></div>
    ${period?.closed && !NO_MONTH(tab) ? closedNote(period) : ''}
    <nav class="fig-tabs todo-tabs" aria-label="Lists">${TODO_TABS.map(([t, label]) => `<a class="ftab ${good(t) ? 't-ok' : 't-todo'}" href="${href(t)}"${t === tab ? ' aria-current="page"' : ''}>${label} <span class="n">${NO_MONTH(t) || period ? count[t] : '—'}</span></a>`).join('')}</nav>
    <div class="todo-body">${body}</div>
    <p class="muted" id="tdNone" hidden>Nothing matches that search.</p>`;
  if ($('#tdP')) $('#tdP').onchange = e => { location.hash = `todo/${tab}/${e.target.value}`; };
  // search: hides the rows (and departments) that don't match; nothing is fetched again
  $('#tdQ').oninput = e => {
    const q = e.target.value.trim().toLowerCase(); let n = 0;
    document.querySelectorAll('.todo-dept').forEach(sec => {
      let shown = 0;
      sec.querySelectorAll('td.who').forEach(td => { const hit = !q || td.dataset.q.includes(q) || sec.dataset.q.includes(q); td.parentElement.hidden = !hit; if (hit) shown++; });
      sec.hidden = !shown; n += shown;
    });
    $('#tdNone').hidden = !q || n > 0;
  };
}

// ---------- Departments & KPIs: every department, then one department's roles ----------
// New JDs for every role (Dec 2026): HR takes the old roles off — everyone stays on Staff & reporting lines with their designation and
// manager, with no KPI role — then imports the new JDs; people are linked to them by designation, and anyone left is flagged
const offRolesBox = (s, dept = null) => {
  const n = dept ? (s.roles || []).length : s.counts.roles;
  if (!can.hr() || !n) return '';
  return `<section class="panel or-box hr-only"><div class="or-row"><div><h2>${dept ? `Putting in new JDs for ${esc(dept)}?` : 'Putting in new JDs for every role?'}</h2>
    <p class="muted">Take the old roles off first. <b>Nobody is removed:</b> everyone stays on <a href="#people">Staff &amp; reporting lines</a> with their designation and manager,
    just with no KPI role until the new JD is in. Then <b>Import JDs</b>: each person is linked to the new role that matches their designation, and the Dashboard
    lists anyone still without a JD. Closed months keep their scorecards and the JDs they were scored against.</p></div>
    <button class="ghost" id="offRoles" data-dept="${esc(dept || '')}">Take off ${dept ? `its ${plural(n, 'role')}` : `all ${plural(n, 'role')}`}, keep the staff</button></div></section>`;
};
function bindOffRoles() {
  const b = $('#offRoles'); if (!b) return;
  b.onclick = async () => {
    const dept = b.dataset.dept || null;
    try {
      const pv = await api(`/api/roles/off${dept ? `?dept=${encodeURIComponent(dept)}` : ''}`);
      if (!await ask(`Take off ${dept ? `${dept}'s` : 'all'} ${plural(pv.roles, 'role')}?\n\n• ${plural(pv.people, 'person', 'people')} in ${pv.roles === 1 ? 'it' : 'them'} stay on Staff & reporting lines — same designation, manager, sign-in and history — with no KPI role for now\n• the old JD files are kept in the archive, not deleted\n• closed months (${pv.closed || 'none yet'}) keep their scorecards and JDs as they were\n• figures already typed in for ${pv.open || 'the open month'} on the old KPIs no longer count\n\nThen import the new JDs: people are linked to the new roles by their designation.`, { ok: `Take off ${plural(pv.roles, 'role')}` })) return;
      const r = await api('/api/roles/off', { method: 'POST', body: { dept } });
      toast(`${plural(r.roles, 'role')} taken off — ${plural(r.people, 'person', 'people')} kept, waiting for their new JD`); route();
    } catch (e) { fail(e); }
  };
}
async function deptsPage() {
  const s = await api('/api/summary'), c = s.counts;
  const open = jdMsg && jdMsg.dept === '' ? 'jd' : null; // the last import's result stays on show
  $('#view').innerHTML = `
    ${pageHead('Departments &amp; roles', 'KPI &amp; JD management: each department\'s roles and the KPIs read from their job descriptions. Open a department, then a role, to check its KPIs, weights, targets and calculations.',
      `<div class="head-actions"><button class="ghost hr-only" id="dScan">${ICON.refresh}Refresh JDs</button><a class="btn ghost" href="/api/export">${ICON.download}Export to Excel</a>
        <button class="ghost hr-only" id="dDept" aria-controls="addDeptBox">${ICON.plus}Add a department</button>
        <button class="ghost hr-only" id="dAdd" aria-controls="addRoleBox">${ICON.plus}Add a role</button><button class="hr-only" id="dImp" aria-controls="jdBox">${ICON.upload}Import JDs</button></div>`)}
    ${(() => { // the five indicators, all from the live counts: green when nothing is waiting, burnt orange / amber when something is
      // each one opens what it counts: a list, or (departments, roles) the table below
      const tile = (icon, n, label, sub, tone, href) => `<a class="ind ind-${tone}" href="${href}"${href === '#depts' ? ' data-jump="deptList"' : ''}><span class="ind-ico">${ICON[icon]}</span><span class="ind-n">${n}</span><span class="ind-t">${label}</span><span class="ind-s">${sub}</span></a>`;
      const wIss = c.roles - c.ok, toAgree = c.measures - c.agreed, noSrc = c.kpis - c.sourced;
      return `<div class="indicators">
        ${tile('building', s.depts.length, 'Departments', (n => n ? `${n} still without JDs` : 'every one has its JDs')(s.depts.filter(d => d.noJds).length), 'plain', '#depts')}
        ${tile('people', c.roles, 'Roles loaded', `${plural(c.kpis, 'KPI')} in total`, 'plain', '#depts')}
        ${tile(wIss ? 'scale' : 'check', wIss, 'KPI weight issues', wIss ? `${plural(wIss, 'role does', 'roles do')} not add up to 100%` : '✓ every role adds up to 100%', wIss ? 'bad' : 'ok', '#todo/weights')}
        ${tile('check', toAgree, 'Calculations to agree', `${c.agreed} of ${c.measures} agreed`, toAgree ? 'att' : 'ok', '#todo/calcs')}
        ${tile('db', noSrc, 'KPIs without a data source', `${c.sourced} of ${c.kpis} have one`, noSrc ? 'warn' : 'ok', '#data')}</div>`;
    })()}
    ${offRolesBox(s)}
    <section class="panel action-panel hr-only" id="addDeptBox" hidden aria-labelledby="adH">
      <div class="panel-head"><div><h2 id="adH">Add a department</h2><p class="muted">Give it a name, then add its roles: import their JDs, or type a role in if its JD is not written yet. The department shows in the list once it has its first role.</p></div>
        <button class="ghost small" data-close="addDeptBox">Close</button></div>
      <div class="nd-steps">
        <label class="field"><span><b>1.</b> Department name <span class="req">*</span></span><input id="ndName" placeholder="e.g. IT, Finance, Human Resources" style="min-width:280px" maxlength="80"></label>
        <div class="nd-two"><b><b>2.</b> Add its roles</b>
          <div class="nd-way"><label class="btn small">${ICON.upload}Import its JDs (Word)<input type="file" id="ndFiles" accept=".docx" multiple hidden></label>
            <span class="muted">Choose all its JDs at once — each JD becomes a role, with its KPIs read straight away.</span></div>
          <div class="nd-way"><span class="muted">or, no JD yet:</span><input id="ndRole" placeholder="Type a role, e.g. Systems Administrator" style="min-width:260px" maxlength="120"><button class="small" id="ndRoleGo">Add this role</button></div>
        </div>
      </div>
      <p class="muted">Next: the new department opens. A role added without a JD opens so you can type its KPIs in; its JD can be uploaded later on the role page.</p></section>
    <section class="panel action-panel hr-only" id="addRoleBox" hidden aria-labelledby="arH">
      <div class="panel-head"><div><h2 id="arH">Add a role without a JD</h2><p class="muted">For a role whose JD is not written yet: you then type its KPIs in. Type a new department name to add a department.</p></div>
        <button class="ghost small" data-close="addRoleBox">Close</button></div>
      ${addRoleForm(s.depts.map(d => d.name))}</section>
    ${jdImport(s.depts.map(d => d.name), '', { panel: true, open: open === 'jd' })}
    <div class="section-head" id="deptList"><h2>Departments <span class="count">${s.depts.length}</span></h2>
      <span class="sh-right"><span class="muted">Red stops scores being final · amber is waiting for HR · grey is waiting for the department's manager</span>
        <label class="search">${ICON.search}<input type="search" id="dq" placeholder="Search departments" aria-label="Search departments"></label></span></div>
    ${deptTable(s.depts)}
    ${removedBlock(s.removed)}`;
  bindAddRole();
  bindJdImport();
  // the two actions open their panel (one at a time) and put the cursor in it
  const show = id => { ['addDeptBox', 'addRoleBox', 'jdBox'].forEach(x => { const p = $(`#${x}`); if (p) p.hidden = x !== id || !p.hidden; }); const p = $(`#${id}`); if (p && !p.hidden) { p.scrollIntoView({ block: 'nearest' }); p.querySelector('input:not([type=file])')?.focus(); } };
  if ($('#dAdd')) $('#dAdd').onclick = () => show('addRoleBox');
  if ($('#dDept')) $('#dDept').onclick = () => show('addDeptBox');
  // a new department: its name first (not one that is already here), then its JDs or a typed-in role
  const newDept = () => {
    const n = $('#ndName').value.trim().replace(/\s+/g, ' ');
    if (!n) { toast('Type the department name first', true); $('#ndName').focus(); return null; }
    const same = s.depts.find(d => d.name.toLowerCase() === n.toLowerCase());
    if (same) { toast(`${same.name} is already here. Open it to add roles or import JDs.`, true); return null; }
    return n;
  };
  if ($('#ndFiles')) $('#ndFiles').onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    const n = newDept(); if (!n) return;
    const got = await importJds(files, n, n);
    if (got) location.hash = deptHref(n).replace(/^#/, ''); else route();
  };
  if ($('#ndRoleGo')) $('#ndRoleGo').onclick = async () => {
    const n = newDept(); if (!n) return;
    const role = $('#ndRole').value.trim();
    if (!role) { toast('Type the role name', true); $('#ndRole').focus(); return; }
    try { const r = await api('/api/roles', { method: 'POST', body: { dept: n, name: role } }); toast(`${n} added, with the role ${role}`); location.hash = `role/${r.id}`; } catch (e) { fail(e); }
  };
  bindOffRoles();
  if ($('#dScan')) $('#dScan').onclick = () => $('#scan').click(); // the same as the sidebar's Refresh JDs
  document.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => { e.preventDefault(); $(`#${a.dataset.jump}`).scrollIntoView({ behavior: 'smooth' }); });
  // search: hides the departments whose name doesn't match (the table is drawn once; nothing is fetched again)
  if ($('#dq')) $('#dq').oninput = e => { const q = e.target.value.trim().toLowerCase(); let n = 0;
    document.querySelectorAll('table.depts tr[data-dept]').forEach(tr => { const show = !q || tr.dataset.dept.includes(q); tr.hidden = !show; n += show; });
    $('#dqNone').hidden = n > 0; };
  if ($('#dImp')) $('#dImp').onclick = () => show('jdBox');
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => { $(`#${b.dataset.close}`).hidden = true; if (b.dataset.close === 'jdBox') jdMsg = null; });
  document.querySelectorAll('[data-back]').forEach(b => b.onclick = async () => {
    try { await api('/api/removed/back', { method: 'POST', body: { [b.dataset.back]: b.dataset.name } }); toast('Brought back — the JDs were read again'); route(); } catch (e) { fail(e); }
  });
}

// Importing JDs: Word files saved into the department's folder in the JD folder, then read straight away.
// Several files (or a whole folder) for a new department; one file for a role that was missed.
let jdMsg = null; // { dept, html } — what the last import did, shown under it
// panel: shown as a titled panel opened from the page's "Import JDs" button (Departments & KPIs); otherwise a fold-out
const jdImport = (depts, dept = '', { panel, open } = {}) => `${panel ? `<section class="panel action-panel hr-only" id="jdBox"${open ? '' : ' hidden'} aria-labelledby="jdH">
    <div class="panel-head"><div><h2 id="jdH">Import JDs${dept ? ` into ${esc(dept)}` : ''}</h2><p class="muted">${dept ? 'A role that was missed, or a new role. To update a JD that is already here, use <b>Replace JDs</b>.' : 'A whole department at once, or one JD that was missed.'}</p></div><button class="ghost small" data-close="jdBox">Close</button></div>`
    : `<details class="add" id="jdBox"${jdMsg && jdMsg.dept === dept ? ' open' : ''}><summary>⬆ Import JDs ${dept ? `into ${esc(dept)} (e.g. a role that was missed)` : '(a whole department, or one JD that was missed)'}</summary>`}
  <p class="muted">Word (.docx) JDs are saved into ${dept ? `the ${esc(dept)} folder` : 'the department\'s folder'} in the JD folder and read straight away. Choose several files at once for a whole department.</p>
  <div class="row" style="align-items:end">${dept ? '' : `<label class="field">Department<input id="jdDept" list="jdDepts" placeholder="Pick one, or type a new name"></label><datalist id="jdDepts">${depts.map(d => `<option value="${esc(d)}">`).join('')}</datalist>`}
    <label class="btn small">Choose JD files<input type="file" id="jdFiles" accept=".docx" multiple hidden></label>
    <label class="btn ghost small">Choose a whole folder<input type="file" id="jdFolder" webkitdirectory hidden></label></div>
  ${jdMsg && jdMsg.dept === dept ? jdMsg.html : ''}${panel ? '</section>' : '</details>'}`;
// Word JDs saved into a department's folder and read; what happened is kept in jdMsg, shown on the page given by msgDept
async function importJds(files, dept, msgDept) {
    const docs = [...files].filter(f => /\.docx$/i.test(f.name) && !f.name.startsWith('~$'));
    if (!docs.length) { toast('No Word (.docx) JDs in what was chosen', true); return 0; }
    const saved = [], problems = [], skipped = [];
    for (const f of docs) {
      const send = replace => fetch(`/api/jd?dept=${encodeURIComponent(dept)}&name=${encodeURIComponent(f.name)}${replace ? '&replace=1' : ''}`,
        { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f }).then(x => x.json());
      try {
        let r = await send(false);
        if (r.exists) { if (!await ask(`${f.name} is already in ${dept}. Replace it with the one you chose?`)) { skipped.push(f.name); continue; } r = await send(true); }
        if (r.error) throw new Error(r.error);
        saved.push(r);
      } catch (e) { problems.push(e.message); }
    }
    const scan = saved.length ? await api('/api/scan', { method: 'POST' }).catch(e => ({ error: e.message })) : {};
    const scanErr = (scan.errors || []).filter(x => saved.some(s => s.file === x.file.split('\\').join('/'))).map(x => `${x.file}: ${x.error}`);
    jdMsg = { dept: msgDept, html: `<div class="hint${problems.length || scanErr.length ? '' : ' good'}" role="status">
      ${saved.length ? `<b>✓ ${plural(saved.length, 'JD')} saved to ${esc(dept)} and read:</b><ul>${saved.map(s => `<li>${esc(s.title)} <span class="muted">· ${plural(s.kpis, 'KPI')}${s.kpis ? '' : ' — no KPI table found, check the JD'}</span>${jdTemplateLine(s.check)}</li>`).join('')}</ul>
        ${scan.linked ? `<div>✓ ${plural(scan.linked, 'person', 'people')} linked to ${scan.linked === 1 ? 'their' : 'their'} new role by designation. Anyone still without a JD is listed on the Dashboard.</div>` : ''}
        <a href="${deptHref(dept)}">Open ${esc(dept)} →</a>` : ''}
      ${skipped.length ? `<div>Not replaced: ${skipped.map(esc).join(', ')}.</div>` : ''}
      ${[...problems, ...scanErr, ...(scan.error ? [scan.error] : [])].map(p => `<div>⚠ ${esc(p)}</div>`).join('')}</div>` };
    return saved.length;
}
function bindJdImport(fixedDept = '') {
  const run = async (files, folderName) => {
    const dept = fixedDept || $('#jdDept').value.trim() || folderName || '';
    if (!dept) return toast('Pick or type the department first', true);
    await importJds(files, dept, fixedDept);
    route();
  };
  $('#jdFiles').onchange = e => { run(e.target.files); e.target.value = ''; };
  $('#jdFolder').onchange = e => { const f = e.target.files[0]; run(e.target.files, f && f.webkitRelativePath.split('/')[0]); e.target.value = ''; };
}

// JD folders and files removed on the screens: left out when the JDs are read, until brought back
const removedBlock = ({ depts, files }) => depts.length + files.length ? `<details class="add"><summary>Removed (${depts.length + files.length}) — bring one back</summary>
  <p class="muted">These JD folders and files are still in the JD folder, but are left out when the JDs are read. Bringing one back reads it again, and its KPIs come back as new suggestions to agree.</p>
  <div class="wrap"><table>
    ${depts.map(f => `<tr><td><b>${esc(f)}</b> <span class="muted">· whole department</span></td><td class="num"><button class="ghost small" data-back="dept" data-name="${esc(f)}">Bring back</button></td></tr>`).join('')}
    ${files.map(f => `<tr><td><b>${esc(f.split('/').pop())}</b> <span class="muted">· one role, in ${esc(f.split('/')[0])}</span></td><td class="num"><button class="ghost small" data-back="file" data-name="${esc(f)}">Bring back</button></td></tr>`).join('')}
  </table></div></details>` : '';
// ---------- replacing JDs with newer versions: one role's JD (role page), or a department's at once (department page) ----------
// Nothing is saved until Replace is clicked: the server first says what each new file would change.
let jdSwap = null;   // { roleId, file, p } — one role's new JD, waiting to be confirmed
let deptSwap = null; // { dept, items: [{ file, p, to }] } while choosing; { dept, result } after; to = a role id, 'new' or 'skip'
const postFile = (url, f) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f })
  .then(async x => { const r = await x.json().catch(() => ({ error: 'The KPI system did not answer properly. Try again.' })); if (r.error) throw new Error(r.error); return r; });
const previewJd = (f, q = {}) => postFile(`/api/jd/preview?name=${encodeURIComponent(f.name)}${Object.entries(q).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `&${k}=${encodeURIComponent(v)}`).join('')}`, f);
const normT = s => String(s || '').toLowerCase().replace(/\.docx$/i, '').replace(/[^a-z0-9]+/g, ' ').trim();
const totalPill = p => `<span class="pill ${sameAs100(p.total) ? 'ok' : 'bad'}">${sameAs100(p.total) ? '✓ ' : ''}weights ${pct(p.total)}</span>`;
const wOf = k => k.weight != null ? `${n1(k.weight)}%` : '—';
// KPI by KPI: what stays, what changes, what is new and what is taken off
const changeTable = p => `<div class="wrap"><table class="swap-t"><thead><tr><th class="num">#</th><th>KPI</th><th class="num">Weight</th><th>What changes</th></tr></thead><tbody>
  ${p.kpis.map(k => `<tr class="ch-${k.state}"><td class="num">${k.no}</td><td>${esc(k.name)}</td><td class="num">${wOf(k)}</td><td>${
    k.state === 'new' ? '<span class="pill tag">New KPI</span> <span class="muted">a calculation is suggested for it</span>'
    : k.state === 'changed' ? `<span class="pill warn">Changed</span> ${esc(k.what.join(' · '))}${k.check ? '<div class="muted">Its calculation was already edited or agreed, so it is kept. Check it after replacing.</div>' : ''}`
    : '<span class="muted">No change</span>'}</td></tr>`).join('')}
  ${(p.gone || []).map(k => `<tr class="ch-gone"><td class="num">${k.no}</td><td><s>${esc(k.name)}</s></td><td class="num">${wOf(k)}</td>
    <td><span class="pill bad">Taken off</span> <span class="muted">not in the new JD${k.figures ? `. ${plural(k.figures, 'figure')} already entered for open months stay saved but no longer count` : ''}</span></td></tr>`).join('')}
  </tbody></table></div>`;
const changeWords = p => {
  if (!p.role) return `New role · ${plural(p.count, 'KPI')}`;
  const n = s => p.kpis.filter(k => k.state === s).length, bits = [n('changed') && `${n('changed')} changed`, n('new') && `${n('new')} new`, p.gone.length && `${p.gone.length} taken off`].filter(Boolean);
  return bits.length ? bits.join(' · ') : 'No KPI changes';
};
const SWAP_NOTES = `<li>People, figures and agreed calculations stay with the role. KPIs are matched by name, so a renamed KPI counts as a new one.</li>
  <li>Closed months keep their saved scores. Months still open are scored with the new KPIs and weights.</li>`;
// the role page's panel: one new JD, checked before it replaces the old one
// HR's JD template (v1.2): what the new file is missing. A line manager's JD is only saved when nothing is missing.
const tplMissing = ch => ch ? ch.items.filter(i => !i.ok && i.level === 'missing') : [];
const tplGate = ch => !ch ? '' : tplMissing(ch).length
  ? `<div class="hint bad">⚠ <b>This JD does not follow HR's JD template (v1.2) yet</b>${ME.role === 'manager' ? ' — it cannot be saved until it does' : ''}. Missing: ${esc(tplMissing(ch).map(i => i.text).join('; '))}. Fill these in the Word file and choose it again. <a href="/api/jd/template">Download the template</a></div>`
  : '<div class="hint good">✓ Follows HR\'s JD template (v1.2)</div>';
const swapPanel = (r, x) => {
  const own = r.manual ? '' : r.file.split('/').pop();
  return `<section class="panel action-panel swap" id="swapBox" aria-labelledby="swH">
  <div class="panel-head"><div><h2 id="swH">${r.manual ? `Use ${esc(x.file.name)} as this role's JD?` : `Replace the JD with ${esc(x.file.name)}?`}</h2>
    <p class="muted">Nothing has changed yet. Check what the new JD changes, then click <b>Replace the JD</b>.</p></div>
    <button class="ghost small" data-swx>Cancel</button></div>
  <div class="swap-facts"><span>New JD: <b>${esc(x.p.title)}</b></span><span>${plural(x.p.count, 'KPI')}</span>${totalPill(x.p)}</div>
  ${normT(x.p.title) !== normT(r.name) ? `<div class="hint">⚠ The new file's title is <b>${esc(x.p.title)}</b>, but this role is <b>${esc(r.name)}</b>. Make sure it is the right JD: if you replace it, the role takes the new title.</div>` : ''}
  ${x.p.problem ? `<div class="hint bad">⚠ ${esc(x.p.problem)}</div>` : ''}
  ${changeTable(x.p)}
  <ul class="swap-notes">${SWAP_NOTES}
    <li>${r.manual ? 'The file is saved into the department\'s JD folder, and the KPIs typed in are matched to it by name.'
      : `The old file is kept on the server${own && own !== x.file.name ? `. The new one is saved as <b>${esc(own)}</b> so the role stays linked to it` : ''}.`}</li></ul>
  ${tplGate(x.p.check)}
  <div class="row swap-go"><button id="swGo"${ME.role === 'manager' && tplMissing(x.p.check).length ? ' disabled' : ''}>Replace the JD</button><button class="ghost" data-swx>Cancel</button></div></section>`;
};
function bindSwap(r) {
  if ($('#jdNew')) $('#jdNew').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try { jdSwap = { roleId: r.id, file: f, p: await previewJd(f, { role: r.id }) }; await route(); $('#swapBox')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch (err) { fail(err); }
  };
  document.querySelectorAll('[data-swx]').forEach(b => b.onclick = () => { jdSwap = null; route(); });
  if ($('#swGo')) $('#swGo').onclick = async () => {
    const b = $('#swGo'); b.disabled = true; b.textContent = 'Replacing…';
    try {
      const x = await postFile(`/api/role/${r.id}/jd?name=${encodeURIComponent(jdSwap.file.name)}`, jdSwap.file);
      const scan = await api('/api/scan', { method: 'POST' }).catch(e => ({ error: e.message }));
      jdSwap = null;
      scan.error ? toast(scan.error, true) : toast(`JD replaced — ${plural(x.kpis, 'KPI')} read`);
      route();
    } catch (e) { b.disabled = false; b.textContent = 'Replace the JD'; fail(e); }
  };
}
// the department page's panel: several new JDs, each matched to the role it replaces (by file name, else by title)
const deptSwapPanel = d => {
  const x = deptSwap && deptSwap.dept === d.name ? deptSwap : null, roles = d.roles;
  // a titled panel, opened from the department page's "Replace JDs" button (open while files are being checked, and after)
  const head = lead => `<section class="panel action-panel hr-only" id="swapDept"${x ? '' : ' hidden'} aria-labelledby="swDH">
    <div class="panel-head"><div><h2 id="swDH">Replace JDs in ${esc(d.name)} with newer versions</h2><p class="muted">${lead}</p></div><button class="ghost small" data-close="swapDept">Close</button></div>`;
  if (!x || !x.items) return `${head('Choose the new Word (.docx) JDs, one or many. Each one is matched to the role it replaces, and you see what changes before anything is saved. Roles you don\'t choose a file for stay as they are.')}
    <div class="row"><label class="btn small">${ICON.upload}Choose the new JD files<input type="file" id="swFiles" accept=".docx" multiple hidden></label>
      <label class="btn ghost small">Choose a whole folder<input type="file" id="swFolder" webkitdirectory hidden></label></div>
    ${x && x.result ? x.result : ''}</section>`;
  const count = {}; x.items.forEach(it => { if (+it.to) count[it.to] = (count[it.to] || 0) + 1; });
  const twice = x.items.some(it => count[it.to] > 1), nRep = x.items.filter(it => +it.to).length, nNew = x.items.filter(it => it.to === 'new').length;
  const untouched = roles.filter(r => !count[r.id]);
  return `${head('Nothing has changed yet. Check which role each file replaces (change it if it\'s wrong), then click the button at the bottom.')}
    <div class="wrap"><table class="swap-list"><thead><tr><th>File</th><th>New JD</th><th>Replaces</th><th>What changes</th></tr></thead><tbody>
    ${x.items.map((it, i) => `<tr${count[it.to] > 1 ? ' class="clash"' : ''}><td><b>${esc(it.file.name)}</b></td>
      <td>${esc(it.p.title)}<div class="muted">${plural(it.p.count, 'KPI')} · ${totalPill(it.p)}</div>${it.p.problem ? `<div class="muted">⚠ ${esc(it.p.problem)}</div>` : ''}</td>
      <td><select data-swto="${i}" aria-label="Role that ${esc(it.file.name)} replaces"><option value="new"${it.to === 'new' ? ' selected' : ''}>Add as a new role</option>
        ${roles.map(r => `<option value="${r.id}"${+it.to === r.id ? ' selected' : ''}>${esc(r.name)}${roles.filter(x => x.name === r.name).length > 1 ? ` (${esc(r.file.split('/').pop())})` : ''}</option>`).join('')}<option value="skip"${it.to === 'skip' ? ' selected' : ''}>Leave this file out</option></select>
        ${count[it.to] > 1 ? '<div class="muted bad-t">⚠ Two files are set to replace this role — pick one.</div>' : ''}</td>
      <td>${it.to === 'skip' ? '<span class="muted">Left out</span>' : `${esc(changeWords(it.p))}${it.p.role ? `<details class="more"><summary>See the changes</summary>${changeTable(it.p)}</details>` : ''}`}</td></tr>`).join('')}
    </tbody></table></div>
    ${untouched.length ? `<p class="muted">Not replaced, staying as they are: ${untouched.map(r => esc(r.name)).join(', ')}.</p>` : ''}
    <ul class="swap-notes">${SWAP_NOTES}<li>The old files are kept on the server.</li></ul>
    <div class="row swap-go"><button id="swAll"${twice || !(nRep + nNew) ? ' disabled' : ''}>${nRep ? `Replace ${plural(nRep, 'JD')}` : ''}${nRep && nNew ? ' and add ' : nNew ? 'Add ' : ''}${nNew ? plural(nNew, 'new role') : ''}${!(nRep + nNew) ? 'Nothing chosen' : ''}</button>
      <button class="ghost" id="swCancel">Cancel</button></div></section>`;
};
function bindDeptSwap(d) {
  const pick = async files => {
    const docs = [...files].filter(f => /\.docx$/i.test(f.name) && !f.name.startsWith('~$'));
    if (!docs.length) return toast('No Word (.docx) JDs in what was chosen', true);
    const items = [], taken = [], problems = [];
    toast(`Reading ${plural(docs.length, 'JD')}…`);
    for (const f of docs) {
      try { const p = await previewJd(f, { dept: d.name, taken: taken.join(',') }); if (p.role) taken.push(p.role.id); items.push({ file: f, p, to: p.role ? p.role.id : 'new' }); }
      catch (e) { problems.push(e.message); }
    }
    deptSwap = { dept: d.name, items, result: problems.length ? `<div class="hint bad">${problems.map(p => `<div>⚠ ${esc(p)}</div>`).join('')}</div>` : '' };
    if (!items.length) delete deptSwap.items;
    await route(); $('#swapDept')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  if ($('#swFiles')) $('#swFiles').onchange = e => { pick(e.target.files); e.target.value = ''; };
  if ($('#swFolder')) $('#swFolder').onchange = e => { pick(e.target.files); e.target.value = ''; };
  if ($('#swCancel')) $('#swCancel').onclick = () => { deptSwap = null; route(); };
  // a different role (or a new one): what the file changes is worked out again against it
  document.querySelectorAll('[data-swto]').forEach(sel => sel.onchange = async () => {
    const it = deptSwap.items[+sel.dataset.swto]; it.to = sel.value === 'new' || sel.value === 'skip' ? sel.value : +sel.value;
    try { if (it.to !== 'skip') it.p = await previewJd(it.file, it.to === 'new' ? {} : { role: it.to }); } catch (e) { fail(e); }
    route();
  });
  if ($('#swAll')) $('#swAll').onclick = async () => {
    const b = $('#swAll'); b.disabled = true; b.textContent = 'Saving the JDs…';
    const done = [], problems = [];
    for (const it of deptSwap.items) {
      if (it.to === 'skip') continue;
      const name = encodeURIComponent(it.file.name);
      try {
        if (it.to === 'new') {
          const r = await postFile(`/api/jd?dept=${encodeURIComponent(d.name)}&name=${name}`, it.file);
          if (r.exists) throw new Error(`${it.file.name}: a JD with this file name is already in ${d.name}. Pick the role it replaces instead of "Add as a new role".`);
          done.push(`${esc(r.title)} <span class="muted">· added as a new role</span>`);
        } else {
          const r = await postFile(`/api/role/${it.to}/jd?name=${name}`, it.file);
          done.push(`${esc(r.title)} <span class="muted">· replaced (${plural(r.kpis, 'KPI')})</span>`);
        }
      } catch (e) { problems.push(e.message); }
    }
    const scan = done.length ? await api('/api/scan', { method: 'POST' }).catch(e => ({ error: e.message })) : {};
    if (scan.error) problems.push(scan.error);
    deptSwap = { dept: d.name, result: `<div class="hint${problems.length ? '' : ' good'}" role="status">${done.length ? `<b>✓ ${plural(done.length, 'JD')} saved and read:</b><ul>${done.map(x => `<li>${x}</li>`).join('')}</ul>` : ''}
      ${problems.map(p => `<div>⚠ ${esc(p)}</div>`).join('')}</div>` };
    route();
  };
}
const addRoleForm = (depts, dept = '') => `<div class="row" style="margin-top:8px;align-items:end">
  <label class="field">Department<input id="nDept" placeholder="e.g. IT" list="deptList" value="${esc(dept)}"></label><datalist id="deptList">${depts.map(d => `<option value="${esc(d)}">`).join('')}</datalist>
  <label class="field">Role<input id="nRole" placeholder="e.g. Systems Administrator" style="min-width:260px"></label><button id="addRole">Add role</button></div>`;
function bindAddRole() {
  $('#addRole').onclick = async () => {
    try { const r = await api('/api/roles', { method: 'POST', body: { dept: $('#nDept').value, name: $('#nRole').value } }); toast('Role added'); location.hash = `role/${r.id}`; } catch (e) { fail(e); }
  };
}

async function deptPage(name) {
  const s = await api('/api/summary'), d = s.depts.find(x => x.name === name), mo = s.month;
  if (!d) throw new Error(`There is no department called "${name}". It may have been renamed — go back to Departments.`);
  // a count with its bar: green when complete, orange while in progress (the same colours as the Overview's stages)
  const fact = (done, of, words) => `<span class="fact ${!of ? 'f-none' : done === of ? 'f-ok' : done ? 'f-part' : 'f-todo'}"><b>${done} / ${of}</b><small>${words}</small>${bar(done, of)}</span>`;
  // the department's actions are buttons at the top; each opens its panel just under the title (one at a time)
  const swapOpen = deptSwap && deptSwap.dept === d.name, impOpen = jdMsg && jdMsg.dept === d.name;
  $('#view').innerHTML = `${crumbs([d.name])}
    ${pageHead(esc(d.name), 'Open a role to check its KPIs, agree how each one is calculated and see where its figures come from.',
      `<div class="head-actions"><button class="ghost hr-only" id="dAdd" aria-controls="addRoleBox">${ICON.plus}Add a role</button>
        <button class="ghost hr-only" id="dImp" aria-controls="jdBox">${ICON.upload}Import JDs</button>
        <button class="hr-only" id="dSwap" aria-controls="swapDept">${ICON.refresh}Replace JDs</button>
        <a class="btn ghost hr-only" id="dIss" href="${issuesHref(d.name)}" title="Everything wrong in ${esc(d.name)}'s JDs, as an Excel file to send to the department" hidden>${ICON.download}Download errors</a></div>`)}
    ${manageBar({ rename: d.name, what: 'department' })}
    <section class="panel action-panel hr-only" id="addRoleBox" hidden aria-labelledby="arH">
      <div class="panel-head"><div><h2 id="arH">Add a role to ${esc(d.name)} without a JD</h2><p class="muted">For a role whose JD is not written yet: you then type its KPIs in. When its JD is ready, open the role and click <b>Upload its JD</b>.</p></div>
        <button class="ghost small" data-close="addRoleBox">Close</button></div>
      ${addRoleForm(s.depts.map(x => x.name), d.name)}</section>
    ${jdImport([], d.name, { panel: true, open: impOpen && !swapOpen })}
    ${deptSwapPanel(d)}
    ${offRolesBox(d, d.name)}
    ${mo ? `<p class="muted role-month">Figures in and scorecards final are for <b>${esc(mo.label)}</b>.</p>` : ''}
    <div class="role-list">
      ${d.noJds ? `<div class="card muted">No JDs in ${esc(d.name)} yet. HR: click <b>Import JDs</b> above and choose its JDs — each JD becomes a role, with its KPIs read straight away.</div>` : ''}
      ${d.roles.map(r => `<a class="role-row" href="#role/${r.id}">
        <div class="who"><b>${esc(r.name)}</b><span class="muted">${r.file.startsWith('manual:') ? 'Added in the app — no JD file yet' : esc(r.file.split('/').pop())}</span>
          ${r.issues.some(i => i.level === 'error') ? `<ul class="issues">${r.issues.filter(i => i.level === 'error').map(i => `<li class="${i.level}">${esc(i.text)}</li>`).join('')}</ul>` : ''}</div>
        <div class="facts${mo ? ' with-month' : ''}">
          <span><span class="pill ${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓ ' : ''}${pct(r.total)}</span><small>${r.ok ? 'weights complete' : r.total < 100 ? `${pct(100 - r.total)} unallocated` : 'over 100%'}</small></span>
          ${fact(r.agreed, r.measures, 'calculations agreed')}${fact(r.sourced, r.kpis, 'data sources')}
          ${mo ? (m => m ? `${fact(m.figures, m.expected, "figures in")}${fact(m.final, m.people, "scorecards final")}`
            // nobody in the role yet: the same two bars, empty, so every role card has all five
            : `${fact(0, 0, 'figures in · nobody yet')}${fact(0, 0, 'scorecards final · nobody yet')}`)((mo.byRole || {})[r.id]) : ''}
        </div><span class="go">Open →</span></a>`).join('')}
    </div>`;
  bindAddRole();
  bindJdImport(d.name);
  bindDeptSwap(d);
  const show = id => { ['addRoleBox', 'jdBox', 'swapDept'].forEach(x => { const p = $(`#${x}`); if (p) p.hidden = x !== id || !p.hidden; });
    const p = $(`#${id}`); if (p && !p.hidden) { p.scrollIntoView({ block: 'nearest' }); p.querySelector('input:not([type=file])')?.focus(); } };
  $('#dAdd').onclick = () => show('addRoleBox');
  $('#dImp').onclick = () => show('jdBox');
  $('#dSwap').onclick = () => show('swapDept');
  // Download errors: only when the department has something to fix (HR)
  if (can.hr()) api('/api/issues').then(l => { const x = l.find(i => i.dept === d.name), b = $('#dIss'); if (x && b) { b.hidden = false; b.insertAdjacentHTML('beforeend', ` <span class="count">${x.n}</span>`); } }).catch(() => {});
  bindOffRoles();
  // Close: hides the panel and forgets what the last import or replacement said
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => {
    $(`#${b.dataset.close}`).hidden = true;
    if (b.dataset.close === 'jdBox') jdMsg = null;
    if (b.dataset.close === 'swapDept') deptSwap = null;
  });
  bindManage({
    onRename: async to => { await api(`/api/dept?dept=${encodeURIComponent(d.name)}`, { method: 'PUT', body: { name: to } }); toast('Department renamed'); location.hash = deptHref(to); },
    onRemove: async () => {
      const c = await api(`/api/dept/counts?dept=${encodeURIComponent(d.name)}`), jd = d.roles.some(r => !r.file.startsWith('manual:'));
      if (!await ask(`Remove the ${d.name} department?\n\nThis also removes ${whatGoes(c)}.${jd ? `\n\n${JD_KEEP}` : ''}`)) return;
      await api(`/api/dept?dept=${encodeURIComponent(d.name)}`, { method: 'DELETE' }); toast(`${d.name} removed`); location.hash = '#depts';
    }
  });
}

// ---------- one role ----------
let editing = null, editingKpi = null, sources = {}, dataSources = [], HOWS = {};
const openKpis = new Set(); // KPIs whose "Details & edit" is open
async function rolePage(id) {
  const r = await api(`/api/role/${id}`);
  sources = SYSTEMS ? r.sources : {}; dataSources = r.dataSources;
  HOWS = r.how;
  const all = r.kpiList.reduce((a, k) => a + k.measures.length, 0);
  const todo = r.kpiList.reduce((a, k) => a + k.measures.filter(m => m.status !== 'Agreed').length, 0);
  const notAgreed = r.kpiList.reduce((a, k) => a + k.measures.filter(m => m.status === 'Not agreed').length, 0);
  const noSource = r.kpiList.filter(k => !k.data_from).length;
  const weightIssue = i => /^Weights add up to/.test(i.text); // already said in the checklist
  const missing = [!r.ok && 'the weights do not add up to 100%', todo && plural(todo, 'calculation') + ' still to agree', noSource && plural(noSource, 'KPI') + ' without a data source'].filter(Boolean);
  $('#view').innerHTML = `${crumbs([r.dept, deptHref(r.dept)], [r.name])}
    <div class="title-row"><div><h1>${esc(r.name)}</h1>
      <div class="muted">${esc(r.dept)} · ${r.manual ? 'added in the app — no JD file yet' : esc(r.file.split('/').pop())}${r.doc_ref ? ` · ${esc(r.doc_ref)}` : ''}${r.version ? ` · v${esc(r.version)}` : ''}${r.effective ? ` · effective ${esc(r.effective)}` : ''}</div></div>
      <div class="row">${r.manual ? '<button id="jumpAdd">+ Add a KPI</button>' : `<a class="btn ghost hr-only" href="/api/role/${r.id}/jd">${ICON.download}Download the JD</a>`}
        <label class="btn ghost hr-only">${ICON.upload}${r.manual ? 'Upload its JD' : 'Replace the JD'}<input type="file" id="jdNew" accept=".docx" hidden></label>
        <a class="btn ghost" href="#month//${r.id}">Monthly scores →</a></div></div>
    ${manageBar({ rename: r.manual ? r.name : null, what: 'role', move: can.hr() ? (await api('/api/depts/names').catch(() => [])).filter(n => n !== r.dept) : null })}
    ${jdSwap && jdSwap.roleId === r.id ? swapPanel(r, jdSwap) : ''}
    ${missing.length ? `<div class="hint bad"><b>KPI set-up incomplete:</b> ${missing.join('; ')}. Scores for this role are not final until this is fixed.</div>` : ''}
    <div class="checklist">
      <div class="${r.ok ? 'ok' : 'bad'}"><b>${r.ok ? '✓ ' : ''}${weightWords(r.total)}</b><span>${plural(r.kpis, 'KPI')}${r.ok ? '' : r.manual ? ' — add or edit KPIs below' : ' — the JD owner needs to fix the KPI table'}</span></div>
      <div class="${todo ? 'warn' : 'ok'}"><b>${todo ? `${all - todo} of ${all} calculations agreed` : `✓ All ${all} calculations agreed`}</b>
        <span>${todo ? `${todo} pending${notAgreed ? ` (${notAgreed} not agreed — with the manager)` : ''} — check each one below${todo > notAgreed ? '<span class="edit-only">, or <button class="small" id="agreeAll">Agree all</button></span>' : ''}` : 'Change one under "Details & edit"'}</span></div>
      <div class="${noSource ? 'warn' : 'ok'}"><b>${noSource ? `${r.kpis - noSource} of ${r.kpis} KPIs have a data source` : '✓ Every KPI has a data source'}</b>
        <span>${noSource ? 'The department manager chooses these on their manager view' : 'Change one under "Figures come from"'}</span></div>
    </div>
    ${r.manual ? '' : jdTemplateLine(r.jdCheck)}
    ${r.manual ? '' : '<div id="jdAcks"></div>'}
    ${r.issues.filter(i => !weightIssue(i)).length ? `<div class="hint"><b>Notes on this JD</b><ul class="issues">${r.issues.filter(i => !weightIssue(i)).map(i => `<li class="${i.level}">${esc(i.text)}</li>`).join('')}</ul></div>` : ''}
    ${r.kpiList.map(k => editingKpi === k.id ? kpiForm(k) : kpiCard(k, r.manual)).join('') || '<div class="card">No KPIs yet.</div>'}
    ${r.manual ? `<details class="add" id="addKpi" ${r.kpiList.length ? '' : 'open'}><summary>+ Add ${r.kpiList.length ? 'another' : 'a'} KPI
      <span class="muted">(${pct(Math.max(0, 100 - r.total))} of the weight is still free)</span></summary>${kpiForm(null)}</details>` : ''}
    ${peopleBlock(r)}`;
  bindPeople(r.id);
  bindSwap(r);
  const drawAcks = () => api(`/api/role/${r.id}/jdacks`).then(a => { const el = $('#jdAcks'); if (el) { el.innerHTML = jdAcksBox(a); bindJdReplies(el, drawAcks); } }).catch(() => {});
  if ($('#jdAcks')) drawAcks();
  bindManage({
    onRename: async to => { await api(`/api/role/${r.id}`, { method: 'PUT', body: { name: to } }); toast('Role renamed'); route(); },
    onMove: async to => {
      if (!await ask(`Move ${r.name} to ${to}?\n\nIts JD file moves to ${to}'s folder. Everyone on it stays on it, with their KPIs, figures, sources of target and "I agree" answers.`)) return;
      await api(`/api/role/${r.id}/move`, { method: 'POST', body: { dept: to } }); toast(`${r.name} is now in ${to}`); route(); },
    onRemove: async () => {
      const c = await api(`/api/role/${r.id}/counts`);
      if (!await ask(`Remove the role "${r.name}"?\n\nThis also removes ${whatGoes(c)}.${r.manual ? '' : `\n\n${JD_KEEP.replace('Its JD files stay', 'Its JD file stays')}`}`)) return;
      const out = await api(`/api/role/${r.id}`, { method: 'DELETE' }); toast('Role removed'); location.hash = out.deptGone ? '#depts' : deptHref(out.dept);
    }
  });
  if ($('#jumpAdd')) $('#jumpAdd').onclick = () => { const d = $('#addKpi'); d.open = true; d.scrollIntoView({ behavior: 'smooth' }); };
  if ($('#agreeAll')) $('#agreeAll').onclick = async () => {
    try { const x = await api(`/api/role/${r.id}/agree`, { method: 'POST' }); toast(x.notAgreed ? `Agreed — except ${plural(x.notAgreed, 'calculation')} marked Not agreed, which ${x.notAgreed === 1 ? 'is' : 'are'} with the manager` : 'All calculations agreed'); route(); } catch (e) { fail(e); }
  };
  document.querySelectorAll('[data-act]').forEach(b => b.onclick = () => act(b.dataset.act, +b.dataset.id, r.id));
  if (rejecting && $(`#rj${rejecting}`)) {
    const box = $(`#rj${rejecting}`); box.focus();
    box.onkeydown = e => { if (e.key === 'Enter') act('rejectsend', rejecting, r.id); if (e.key === 'Escape') act('rejectx', rejecting, r.id); };
  }
  document.querySelectorAll('.src[data-k]').forEach(bindSource);
  document.querySelectorAll('.mform').forEach(bindMeasureForm);
  document.querySelectorAll('details.more').forEach(d => d.ontoggle = () => { d.open ? openKpis.add(+d.dataset.kpi) : openKpis.delete(+d.dataset.kpi); });
}

// "Figures come from": how a KPI is measured, and which system or Excel sheet
const statusPill = st => `<span class="pill ${st.level === 'ok' ? 'ok' : st.level === 'warn' ? 'warn' : 'plain'}">${esc(st.label)}</span>`;
// only what the dropdowns next to it don't already say
const SHORT = { unset: 'Waiting for data source', unsure: 'Manager not sure — HR to follow up', connected: '✓ Fills in by itself', waiting: 'Not connected yet — entered manually for now', other: 'Not in the systems list yet', nosource: 'Pick which one' };
const isListed = kind => kind === 'system' || kind === 'excel';
function sourceOptions(kind, k) {
  const other = !k.source_id && k.source_other;
  return `<option value="">— which ${kind === 'excel' ? 'sheet' : 'system'}? —</option>`
    + dataSources.filter(s => s.kind === kind).map(s => `<option value="${s.id}"${s.id === k.source_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')
    + `<option value="other"${other ? ' selected' : ''}>Other — not in the list</option>`;
}
function sourceBar(k) {
  const kind = isListed(k.data_from) ? k.data_from : null;
  return `<div class="src" data-k="${k.id}" data-sid="${k.source_id || ''}"><span class="lbl">Figures come from</span>
    <select data-s="from"><option value="">— choose —</option>${Object.entries(HOWS).map(([v, l]) => `<option value="${v}"${v === k.data_from ? ' selected' : ''}${isLive(v) ? '' : ' disabled'}>${esc(l)}${isLive(v) ? '' : ' — coming later'}</option>`).join('')}</select>
    <select data-s="id"${kind ? '' : ' hidden'}>${kind ? sourceOptions(kind, k) : ''}</select>
    <input data-s="other" placeholder="Name of the system or sheet" value="${esc(k.source_other)}"${kind && !k.source_id && k.source_other ? '' : ' hidden'}>
    <button class="small" data-s="save" hidden>Save</button>
    <label class="btn ghost small" data-s="up"${k.data_from === 'excel' ? '' : ' hidden'}>Upload the sheet from this computer<input type="file" data-s="file" accept=".xlsx,.xlsm,.xls,.csv" hidden></label>
    ${SHORT[k.status.key] ? statusPill({ ...k.status, label: SHORT[k.status.key] }) : ''}</div>`;
}
function bindSource(bar) {
  const from = bar.querySelector('[data-s="from"]'), id = bar.querySelector('[data-s="id"]'), other = bar.querySelector('[data-s="other"]'), save = bar.querySelector('[data-s="save"]');
  const k = { source_id: +bar.dataset.sid || null, source_other: other.value };
  const dirty = () => { save.hidden = false; };
  from.onchange = () => { const kind = isListed(from.value) ? from.value : null; id.hidden = !kind; id.innerHTML = kind ? sourceOptions(kind, k) : ''; other.hidden = !kind || id.value !== 'other'; bar.querySelector('[data-s="up"]').hidden = kind !== 'excel'; dirty(); };
  // the Excel sheet itself, from this computer: saved and linked to the KPI straight away
  bar.querySelector('[data-s="file"]').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await fetch(`/api/kpi/${bar.dataset.k}/sheet?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      toast(`Uploaded ${f.name}`); route();
    } catch (err) { fail(err); e.target.value = ''; }
  };
  id.onchange = () => { other.hidden = id.value !== 'other'; if (!other.hidden) other.focus(); dirty(); };
  other.oninput = dirty;
  save.onclick = async () => {
    const listed = isListed(from.value);
    if (listed && !id.value) return toast('Pick which one, or "Other" and type its name.');
    try {
      await api(`/api/kpi/${bar.dataset.k}/source`, { method: 'PUT', body: { data_from: from.value, source_id: listed && id.value !== 'other' ? +id.value : null, source_other: listed && id.value === 'other' ? other.value : '' } });
      toast('Saved'); route();
    } catch (e) { fail(e); }
  };
}

// KPI typed into the app: the same columns as a JD's KPI table
function kpiForm(k) {
  const v = f => esc(k ? k[f] : '');
  return `<div class="kpi"><div class="form kform" id="kf${k ? k.id : 'new'}">
    <label style="grid-column:1/-1">KPI name<input name="name" value="${v('name')}" placeholder="e.g. Ticket Resolution Time"></label>
    <label style="grid-column:1/-1">Target<input name="target" value="${v('target')}" placeholder="e.g. ≥ 85% of tickets resolved within the priority SLA"></label>
    <label style="grid-column:1/-1">Measurement (how it is worked out)<textarea name="measurement">${v('measurement')}</textarea></label>
    <label>Evidence / data from<input name="evidence" value="${v('evidence')}" placeholder="IT Helpdesk ticket log"></label>
    <label>Frequency<input name="frequency" value="${v('frequency') || (k ? '' : 'Monthly')}"></label>
    <label>Weight %<input name="weight" type="number" step="any" min="0" max="100" value="${k ? k.weight ?? '' : ''}"></label>
  </div><div class="row" style="padding:0 14px 12px">${k
    ? `<button class="small" data-act="kpisave" data-id="${k.id}">Save KPI</button><button class="ghost small" data-act="kpicancel" data-id="${k.id}">Cancel</button>`
    : '<button class="small" data-act="kpiadd" data-id="0">Add KPI</button><span class="muted">The calculation is suggested from the target — check it after adding.</span>'}</div></div>`;
}

const targetOf = m => `${SIGN[m.direction] || ''} ${m.target ?? '?'}${m.unit === '%' ? '%' : m.unit ? ' ' + esc(m.unit) : ''}`;
// a figure as it will be scored: "count out of total" is worked out the way the server does it (lib/month.js valueOf)
const isPct = m => m.unit === '%' || m.kind === 'percent' || m.kind === 'availability';
// "100% − (A ÷ B) × 100" in the JD: the count typed in is the problems (lib/formula.js isInverse)
const isInv = m => /^\s*100\s*%?\s*[−–-]\s*\(/.test((m && m.formula) || '');
// two boxes (count and "out of") for shares and trends, and for an average the JD writes as A ÷ B
const twoOf = m => ['percent', 'trend'].includes(m.kind) || (m.kind === 'average' && !!String(m.denominator || '').trim());
// the figure boxes laid out like the formula, e.g. [ ____ ] ÷ [ ____ ] × 100, with the words for each box (from the JD) greyed under it
function fxBoxes(m, two, v = {}, lbl = '', extra = '') {
  // laid out word for word as the JD writes its formula, a box for each part (public/fxlayout.js); else the plain [ ] ÷ [ ] × 100
  if (two && window.FxLayout) { const h = FxLayout.render(m, v, { lbl, extra }); if (h) return h; }
  // a number, or a sum typed instead ("45/50*100", "=45/50"): what it comes to shows beside the box (public/arith.js, worked out the same on the server)
  const box = (f, words, hint, ph = '______') => `<label class="fx-box"><input data-f="${f}" type="text" autocomplete="off" spellcheck="false" placeholder="${ph}" title="A number, or a sum such as 45/50*100" aria-label="${esc(lbl ? `${lbl}: ` : '')}${esc(words || hint)}" value="${v[f] ?? ''}"${extra}><span class="fx-sum" aria-live="polite"></span><span class="fx-w"${words ? ` title="${esc(words)}"` : ''}>${esc(words || hint)}</span></label>`;
  const op = t => `<span class="fx-op">${t}</span>`;
  if (!two) return `<div class="fx">${m.kind === 'check' ? box('value', '', '1 = yes, 0 = no', '1 or 0') : box('value', m.numerator, 'the figure')}${m.kind !== 'check' && m.unit ? op(esc(m.unit)) : ''}</div>`;
  const inv = isInv(m), times = inv || isPct(m);
  return `<div class="fx">${inv ? op('100 −&nbsp;(') : ''}${box('numerator', m.numerator, 'count')}${op('÷')}${box('denominator', m.denominator, 'total')}${inv ? op(')') : ''}${times ? op('× 100') : ''}</div>`;
}
// a saved "count out of total" written the same way: 12 ÷ 15 × 100
const fxText = (m, num, den, r) => { const jd = r && window.FxLayout ? FxLayout.text(m, r, n1) : null; if (jd) return jd; const inv = isInv(m), times = inv || isPct(m);
  return `${inv ? '100 − (' : ''}<b>${n1(num)}</b> <span class="muted">÷</span> <b>${n1(den)}</b>${inv ? ')' : ''}${times ? ' <span class="muted">× 100</span>' : ''}`; };
// the saved figure (r) is already the person's own figure from their form (o): it was approved, or typed in the same
const sameAsOwn = (r, o) => !!r && !!o && o.value != null && Math.abs((r.value ?? NaN) - o.value) < 1e-9
  && (o.denominator == null || (r.numerator === o.numerator && r.denominator === o.denominator));
// a box's figure: a number, or a sum typed instead of one; null when empty, NaN when it can't be worked out
const figIn = t => { const v = window.Arith ? Arith.evaluate(t) : (String(t).trim() === '' ? null : Number(t)); return v == null ? null : v; };
// beside a box typed as a sum: what it comes to ("= 90"), or that it can't be worked out
function sumHint(i) {
  const h = i.parentElement && i.parentElement.querySelector('.fx-sum'); if (!h) return;
  const t = i.value, v = figIn(t), on = window.Arith && t.trim() !== '' && Arith.isSum(t);
  h.textContent = !on ? '' : Number.isFinite(v) ? `= ${n1(v)}` : '⚠ not a number';
  h.classList.toggle('bad', on && !Number.isFinite(v));
}
document.addEventListener('input', e => { if (e.target.matches && e.target.matches('.fx-box input')) sumHint(e.target); });
function figureNow(m, tr) {
  const g = f => { const i = tr.querySelector(`input[data-f="${f}"]`); return !i ? undefined : figIn(i.value); };
  const num = g('numerator'), den = g('denominator');
  if (num === undefined) return { value: g('value') };
  if (Number.isNaN(num) || Number.isNaN(den)) return { value: NaN, bad: true };
  if (num == null || den == null) return { value: null };
  return { value: den ? (isInv(m) ? 100 - 100 * num / den : isPct(m) ? 100 * num / den : num / den) : null, num, den };
}
// the result under the boxes while typing (and under a saved "count out of total"): the figure as it will be scored
function calcText(m, v, num, den) {
  if (Number.isNaN(v) && den !== 0) return '<span class="calc-bad">⚠ Numbers only — or a sum such as 45/50*100</span>';
  if (v == null || !Number.isFinite(v)) return den === 0 ? '<span class="calc-bad">⚠ "Out of" can\'t be 0</span>' : '';
  const shown = m.kind === 'check' ? (v ? 'Yes' : 'No') : `${n1(v)}${unitOf(m)}`;
  // over 100% is a mistake for a share of a total (e.g. calls answered, goal 80%), but not when the goal itself is 100% or more:
  // quota achievement, e.g. 90 sales out of a target of 80 = 112.5%, beats the goal
  const over = v > 100 && !(m.direction !== '<=' && +m.target >= 100);
  const odd = isPct(m) && (over || v < 0) ? ` <span class="calc-bad">⚠ ${over ? 'over 100%: is the count bigger than the total?' : 'below 0%'} Check the numbers.</span>` : '';
  return `<span class="calc-v">= ${esc(shown)}</span>${odd}`; // the target is shown beside the measure already
}

// HR agreeing a calculation, or not: "Not agreed" asks what should change, and sends it to the department manager
let rejecting = null; // the measure whose "what should change?" box is open
const agreePill = s => `<span class="pill ${s === 'Not agreed' ? 'bad' : s}">${s === 'Agreed' ? '✓ Agreed' : s}</span>`;
const agreeBtns = m => rejecting === m.id
  ? `<span class="reject"><input id="rj${m.id}" placeholder="What should the manager change?" aria-label="What should the manager change?"><button class="small" data-act="rejectsend" data-id="${m.id}">Send to manager</button><button class="ghost small" data-act="rejectx" data-id="${m.id}">Cancel</button></span>`
  : `${m.status !== 'Agreed' ? `<button class="small" data-act="agree" data-id="${m.id}">Agree</button>` : m.changed ? `<button class="small" data-act="agree" data-id="${m.id}" title="The calculation still fits the JD's new target — keep it as agreed">Still right</button>` : ''}${m.status !== 'Not agreed' ? `<button class="ghost small" data-act="reject" data-id="${m.id}">Not agreed</button>` : ''}`;
// HR's comment, while it is with the manager, and once the manager has changed it
const hrNote = m => !m.hr_comment ? '' : m.status === 'Not agreed'
  ? `<div class="hrnote bad">✗ HR did not agree: “${esc(m.hr_comment)}” — waiting for the manager to change it</div>`
  : m.status === 'Edited' ? `<div class="hrnote">↻ Changed by the manager after HR's comment “${esc(m.hr_comment)}” — check it again, then Agree</div>` : '';
// the JD's target changed after this calculation was edited or agreed (e.g. a new JD): HR checks it still fits
const targetNote = (k, m) => !m.changed ? '' : `<div class="hrnote">⚠ The JD target changed after this was ${m.status === 'Agreed' ? 'agreed' : 'edited'}${m.suggested_for ? ` — it was “${esc(m.suggested_for)}”` : ''}, now “${esc(k.target || 'none')}”. If the calculation still fits, click <b>${m.status === 'Agreed' ? 'Still right' : 'Agree'}</b>; if not, change it under Details &amp; edit.</div>`;

// one KPI: the plain summary up front, the full calculation table under "Details & edit"
function kpiCard(k, manual) {
  const open = openKpis.has(k.id) || k.measures.some(m => m.id === editing);
  // the calculation's state: incomplete (no weight, nothing to measure, or no number to aim for) > not agreed > to agree > agreed
  const state = k.weight == null || !k.measures.length || k.measures.some(m => m.target == null) ? '<span class="pill bad">Incomplete</span>'
    : k.measures.some(m => m.status === 'Not agreed') ? '<span class="pill bad">Not agreed — with the manager</span>'
    : k.measures.some(m => m.changed) ? '<span class="pill warn">Check — the JD target changed</span>'
    : k.jdFormula && !k.jdFormula.follows ? '<span class="pill warn">Check — not the JD\'s formula</span>'
    : k.measures.some(m => m.status !== 'Agreed') ? '<span class="pill Suggested">Suggested — to agree</span>' : '<span class="pill Agreed">✓ Agreed</span>';
  return `<div class="kpi">
    <div class="head"><span class="kno">${k.no}</span><b>${esc(k.name)}</b>${state}<span class="w">${k.weight == null ? `<span class="pill bad">${esc(k.weight_text || 'no weight')}</span>` : `<small>Weight</small>${pct(k.weight)}`}</span></div>
    <div class="meta">
      <div class="line"><span class="lbl">Target</span><span>${esc(k.target) || '<i>none in the JD</i>'}</span></div>
      ${k.target_source || k.target_basis ? `<div class="line"><span class="lbl">Source of target</span><span>${esc(k.target_source || k.target_basis)}${k.target_source ? '' : ' <span class="muted">(noted by HR)</span>'}</span></div>` : ''}
      <div class="line"><span class="lbl">Worked out as</span><ul class="calc-sum">${k.measures.map(m => `<li><span>${esc(m.formula || m.name)} <span class="muted">· target ${targetOf(m)}</span>${hrNote(m)}${targetNote(k, m)}</span>
        <span class="row nowrap">${agreePill(m.status)}${agreeBtns(m)}</span></li>`).join('')
        || '<li class="muted">Nothing yet — open "Details &amp; edit" to add how it is worked out.</li>'}</ul></div>
      ${k.jdFormula ? (k.jdFormula.follows ? '<div class="line"><span class="lbl"></span><span class="muted">✓ Worked out with the formula in the JD\'s Measurement column.</span></div>'
        : `<div class="hint warn jd-f"><b>⚠ This calculation does not follow the JD's formula.</b> The JD's Measurement column says:
          <ul>${k.jdFormula.formulas.map(f => `<li><b>${esc(f.name)}</b>: ${esc(f.formula)} <span class="muted">· target ${targetOf(f)}</span></li>`).join('')}</ul>
          ${!can.hr() ? '<span class="muted">HR can switch it to the JD\'s formula.</span>'
            : `<button class="small" data-act="jdformula" data-id="${k.id}" data-open="${k.jdFormula.open}">Use the JD's formula</button> <span class="muted">${k.jdFormula.open
              ? `${k.jdFormula.open} figure${k.jdFormula.open === 1 ? ' is' : 's are'} already entered for this KPI in a month that is still open, so it was not switched by itself. Switching means entering ${k.jdFormula.open === 1 ? 'it' : 'them'} again with the JD's formula.`
              : 'Works this KPI out with the JD\'s formula from now on.'} Closed months keep their scorecards as they were.</span>`}</div>`) : ''}
    </div>
    ${sourceBar(k)}
    <details class="more" data-kpi="${k.id}"${open ? ' open' : ''}><summary>Details &amp; edit</summary>
      <div class="muted" style="padding:2px 14px 8px">In the JD — measurement: ${esc(k.measurement) || '—'} · evidence: ${esc(k.evidence) || '—'} · frequency: ${esc(k.frequency) || '—'}</div>
      <div class="wrap"><table>
        <tr><th>#</th><th>Measure</th><th>How to calculate</th><th>Target</th><th>How it is scored</th><th>Status</th><th></th></tr>
        ${k.measures.map(m => editing === m.id ? editRow(k, m) : viewRow(k, m)).join('') || '<tr><td colspan="7" class="muted">No measures.</td></tr>'}
      </table></div>
      <div class="foot row"><button class="ghost small" data-act="add" data-id="${k.id}">+ Add measure</button><button class="ghost small" data-act="resuggest" data-id="${k.id}">Suggest again</button>
        ${manual ? `<button class="ghost small" data-act="kpiedit" data-id="${k.id}" style="margin-left:auto">Edit KPI</button><button class="ghost small danger" data-act="kpidel" data-id="${k.id}">Delete KPI</button>` : ''}</div>
    </details>
  </div>`;
}

function viewRow(k, m) {
  const t = `${SIGN[m.direction] || ''} ${m.target ?? ''}${m.unit === '%' ? '%' : m.unit ? ' ' + esc(m.unit) : ''}`;
  return `<tr>
    <td>${k.no}.${m.no}</td>
    <td><b>${esc(m.name)}</b><div><span class="pill kind">${KIND[m.kind] || esc(m.kind)}</span></div></td>
    <td class="calc"><div class="f">${esc(m.formula)}</div>
      ${m.numerator ? `<div class="cnt">Counts: ${esc(m.numerator)}</div>` : ''}${m.denominator ? `<div class="cnt">Out of: ${esc(m.denominator)}</div>` : ''}
      ${m.source ? `<div class="muted">Data from: ${esc(m.source)}</div>` : ''}
      ${m.source_key ? `<div><span class="pill auto">Fills itself: ${esc(sources[m.source_key] || m.source_key)}</span></div>` : ''}
      ${m.note ? `<div class="note">${esc(m.note)}</div>` : ''}${targetNote(k, m)}${hrNote(m)}</td>
    <td class="num">${t}</td>
    <td>${esc(m.rule)}</td>
    <td>${agreePill(m.status)}</td>
    <td><div class="row"><button class="ghost small" data-act="edit" data-id="${m.id}">Edit</button></div></td>
  </tr>`;
}

// the measure form: plain questions, used on HR's role page and on the manager's page
function measureForm(m) {
  const opt = (list, v) => list.map(([val, label]) => `<option value="${val}"${val === v ? ' selected' : ''}>${label}</option>`).join('');
  const ratio = RATIO_KINDS.includes(m.kind), check = m.kind === 'check';
  return `<div class="mform" id="f${m.id}">
    <div class="q"><b>What is measured?</b><input name="name" value="${esc(m.name)}"></div>
    <div class="q"><b>What kind of number is it?</b><select name="kind">${opt(Object.entries(KIND_PLAIN), m.kind)}</select>${kindHelp(m.kind)}
      <div class="ratio"${ratio ? '' : ' hidden'}><textarea name="numerator" rows="2" placeholder="What is counted, e.g. backups that ran and were checked">${esc(m.numerator)}</textarea>
        <span>out of</span><textarea name="denominator" rows="2" placeholder="The total, e.g. backups scheduled">${esc(m.denominator)}</textarea></div>
      <div class="muted calc"${ratio ? '' : ' hidden'}>Worked out as: <span>${esc(m.formula)}</span></div></div>
    <div class="q"${check ? ' hidden' : ''}><b>What is the goal?</b><div class="goal"><select name="direction">${opt([['>=', 'Higher is better — at least'], ['<=', 'Lower is better — at most']], m.direction)}</select>
      <input name="target" type="number" step="any" value="${m.target ?? ''}" aria-label="Target"><input name="unit" value="${esc(m.unit)}" placeholder="unit" aria-label="Unit"></div></div>
    <div class="q"${check ? ' hidden' : ''}><b>If someone misses the target?</b><select name="scoring">${opt([['linear', 'Partial credit — the closer they get, the more points'], ['met', 'All or nothing — no points unless the target is hit']], m.scoring)}</select></div>
    <p class="example"></p>
    ${SYSTEMS ? `<div class="q"><b>Can the system count it by itself?</b><select name="source_key">${opt([['', 'No — the number is brought in each month (see “Figures come from” above)'], ...Object.entries(sources).map(([key, label]) => [key, `Yes — ${label}`])], m.source_key || '')}</select></div>` : ''}
    <details class="edopt"><summary>More details (optional)</summary><div class="form">
      <label style="grid-column:1/-1">How it is worked out, in words<textarea name="formula">${esc(m.formula)}</textarea></label>
      <label>What the JD says (for reference)<input name="source" value="${esc(m.source)}"></label>
      <label>How often<input name="frequency" value="${esc(m.frequency)}"></label>
      <label style="grid-column:1/-1">Note<textarea name="note">${esc(m.note)}</textarea></label>
    </div></details>
  </div>`;
}
function editRow(k, m) {
  return `<tr class="editing"><td>${k.no}.${m.no}</td><td colspan="6">${measureForm(m)}<div class="row"><button class="small" data-act="save" data-id="${m.id}">Save</button><button class="small" data-act="saveagree" data-id="${m.id}">Save &amp; agree</button>
    <button class="ghost small" data-act="cancel" data-id="${m.id}">Cancel</button><button class="ghost small danger" data-act="del" data-id="${m.id}" style="margin-left:auto">Delete measure</button></div></td></tr>`;
}

const RATIO_KINDS = ['percent', 'availability', 'average', 'trend']; // entered as a count and an out of
const KIND_PLAIN = { percent: 'A percentage — a count out of a total', availability: 'Availability — time up out of total time (%)', average: 'An average — a total divided by a number',
  trend: 'A change — this period compared with the last', count: 'A number or count', time: 'A time (minutes, hours or days)', check: 'Yes or no' };
// the "which kind do I pick?" table under question 2: kind, use it when, example, what comes in each month
const KIND_HELP = [
  ['percent', '"X out of Y"', 'Tickets resolved within SLA out of all tickets: 41 of 46 = 89%', 'Two numbers: 41 and 46'],
  ['availability', 'Uptime of a system or network', 'Network up 718 of 720 hours = 99.7%', 'Two numbers: hours up and total hours'],
  ['average', '"On average…"', 'Total repair hours ÷ number of faults = 3.5 hours per fault', 'Two numbers: the total and how many'],
  ['trend', 'Growth or reduction', 'Sales this month ÷ sales last month', 'Two numbers: this month and last month'],
  ['count', 'A plain quantity', 'New customers connected = 25', 'One number'],
  ['time', 'How long something takes', 'Average time to restore a fault = 4 hours', 'One number'],
  ['check', 'Done or not done', 'Monthly backup report submitted?', 'Yes (1) or No (0)']];
const kindHelp = kind => `<details class="kindhelp"><summary>Not sure which to pick? See examples</summary>
  <p class="muted">Tip: if the JD says "÷" or "out of", it is a percentage. One figure is a number or a time. Done / not done is yes or no. Click a row to pick it.</p>
  <table><thead><tr><th>Kind of number</th><th>Use it when the KPI is…</th><th>Example</th><th>What comes in each month</th></tr></thead><tbody>
  ${KIND_HELP.map(([k, use, ex, inn]) => `<tr data-kind="${k}"${k === kind ? ' class="on"' : ''}><td><b>${esc(KIND_PLAIN[k])}</b></td><td>${esc(use)}</td><td>${esc(ex)}</td><td>${esc(inn)}</td></tr>`).join('')}
  </tbody></table></details>`;
const autoFormula =(kind, num, den) => kind === 'average' ? `${num} ÷ ${den}` : `${num} ÷ ${den} × 100`;

// the example under the goal, worked out the same way as the score in the database (v_measure_scores)
function scoreExample(kind, direction, target, unit, scoring) {
  if (kind === 'check') return 'Yes earns all the points for this measure; No earns none.';
  const t = parseFloat(target);
  if (!Number.isFinite(t)) return 'Type a target to see how it is scored.';
  const r = v => { const d = Math.abs(v) < 10 ? 100 : 10; return String(Math.round(v * d) / d); }, u = unit === '%' ? '%' : unit ? ` ${unit}` : '', at = v => `<b>${r(v)}${u}</b>`;
  if (direction === '<=') {
    if (scoring === 'met') return `For example: ${at(t)} or less earns all the points; ${at(t > 0 ? t * 1.1 : 1)} earns none.`;
    if (t <= 0) return `For example: ${at(0)} earns all the points; anything above that earns none.`;
    return `For example: ${at(t)} or less earns all the points; ${at(t * 1.25)} earns 80% of them (${r(t)} ÷ ${r(t * 1.25)}).`;
  }
  if (t <= 0) return 'With a target of 0 everyone earns all the points — set a target above 0.';
  if (scoring === 'met') return `For example: ${at(t)} or more earns all the points; ${at(t * 0.95)} earns none.`;
  return `For example: ${at(t)} or more earns all the points; ${at(t * 0.9)} earns 90% of them (${r(t * 0.9)} ÷ ${r(t)}).${SCORE_CAP > 100 ? ` Above the target earns more, up to ${SCORE_CAP}% of the points.` : ''}`;
}

function bindMeasureForm(f) {
  const el = n => f.querySelector(`[name="${n}"]`), formula = el('formula');
  let lastAuto = autoFormula(el('kind').value, el('numerator').value.trim(), el('denominator').value.trim());
  const refresh = () => {
    const kind = el('kind').value, ratio = RATIO_KINDS.includes(kind), check = kind === 'check';
    f.querySelector('.ratio').hidden = f.querySelector('.calc').hidden = !ratio;
    el('direction').closest('.q').hidden = el('scoring').closest('.q').hidden = check;
    // keep the wording in step with "count out of total" unless someone has written their own
    const auto = autoFormula(kind, el('numerator').value.trim(), el('denominator').value.trim());
    if (ratio && (!formula.value.trim() || formula.value.trim() === lastAuto)) formula.value = auto;
    lastAuto = auto;
    f.querySelector('.calc span').textContent = formula.value;
    f.querySelectorAll('.kindhelp tr[data-kind]').forEach(tr => tr.classList.toggle('on', tr.dataset.kind === kind));
    f.querySelector('.example').innerHTML = scoreExample(kind, el('direction').value, el('target').value, el('unit').value.trim(), el('scoring').value);
  };
  // Yes / No needs target 1, all or nothing; switching back puts the earlier goal back
  const GOAL = ['direction', 'target', 'scoring', 'unit'];
  let beforeCheck = null;
  el('kind').addEventListener('change', () => {
    const kind = el('kind').value;
    if (kind === 'check') {
      beforeCheck ||= Object.fromEntries(GOAL.map(n => [n, el(n).value]));
      el('direction').value = '>='; el('target').value = 1; el('scoring').value = 'met'; el('unit').value = '';
    } else {
      if (beforeCheck) { GOAL.forEach(n => { el(n).value = beforeCheck[n]; }); beforeCheck = null; }
      if (['percent', 'availability'].includes(kind)) el('unit').value = '%';
    }
  });
  f.querySelectorAll('.kindhelp tr[data-kind]').forEach(tr => tr.onclick = () => {
    el('kind').value = tr.dataset.kind; el('kind').dispatchEvent(new Event('change'));
  });
  f.querySelectorAll('[name]').forEach(x => x.addEventListener('input', refresh));
  f.querySelectorAll('select').forEach(x => x.addEventListener('change', refresh));
  refresh();
}

async function act(a, id, roleId) {
  try {
    if (a === 'edit') { editing = id; return route(); }
    if (a === 'cancel') { editing = null; return route(); }
    const kpiFields = f => { const b = {}; document.querySelectorAll(`#kf${f} [name]`).forEach(el => { b[el.name] = el.value; }); return b; };
    if (a === 'kpiadd') { await api(`/api/role/${roleId}/kpi`, { method: 'POST', body: kpiFields('new') }); toast('KPI added — check the suggested calculation'); }
    if (a === 'kpiedit') { editingKpi = id; return route(); }
    if (a === 'kpicancel') { editingKpi = null; return route(); }
    if (a === 'kpisave') { await api(`/api/kpi/${id}`, { method: 'PUT', body: kpiFields(id) }); editingKpi = null; toast('Saved'); }
    if (a === 'kpidel') { if (!await ask('Delete this KPI and its calculations?')) return; await api(`/api/kpi/${id}`, { method: 'DELETE' }); }
    if (a === 'agree') await api(`/api/measure/${id}`, { method: 'PUT', body: { status: 'Agreed' } });
    if (a === 'reject') { rejecting = id; return route(); }
    if (a === 'rejectx') { rejecting = null; return route(); }
    if (a === 'rejectsend') {
      await api(`/api/measure/${id}`, { method: 'PUT', body: { status: 'Not agreed', hr_comment: $(`#rj${id}`).value } });
      rejecting = null; toast('Sent to the department manager to change');
    }
    if (a === 'save' || a === 'saveagree') {
      const body = {};
      document.querySelectorAll(`#f${id} [name]`).forEach(el => { body[el.name] = el.value; });
      if (a === 'saveagree') body.status = 'Agreed';
      await api(`/api/measure/${id}`, { method: 'PUT', body });
      editing = null; toast('Saved');
    }
    if (a === 'del') { if (!await ask('Delete this measure?')) return; await api(`/api/measure/${id}`, { method: 'DELETE' }); editing = null; }
    if (a === 'add') await api(`/api/kpi/${id}/measure`, { method: 'POST' });
    if (a === 'jdformula') {
      const open = +(document.querySelector(`[data-act="jdformula"][data-id="${id}"]`) || { dataset: {} }).dataset.open || 0;
      if (!await ask(`Work this KPI out with the formula in its JD from now on?${open ? ` The ${open} figure${open === 1 ? '' : 's'} already entered for the open month will have to be entered again.` : ''} Closed months keep their scorecards as they were.`)) return;
      await api(`/api/kpi/${id}/jdformula`, { method: 'POST' });
    }
    if (a === 'resuggest') { if (!await ask('Replace this KPI\'s measures with fresh suggestions? Edits to them will be lost.')) return; await api(`/api/kpi/${id}/resuggest`, { method: 'POST' }); }
    route();
  } catch (e) { fail(e); }
}

// ---------- shared: month and role pickers ----------
let openTickets = null; // "employee:measure" whose ticket list is showing
let openPerson = null;  // the person whose breakdown is open under their row
const isOpen = id => openPerson === id || (openTickets || '').startsWith(`${id}:`);
const n1 = v => v == null ? '—' : (Math.round(v * 10) / 10).toString();
const unitOf = m => m.unit === '%' ? '%' : m.unit ? ` ${m.unit}` : '';

// a closed month: what it means, at the top of every page that shows it
const when = iso => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
const closedNote = p => p && p.closed ? `<div class="hint closed-note" role="note"><b>🔒 ${esc(p.label)} is closed.</b>
  These are the scores as they were saved on ${when(p.closed_at)}${p.closed_by ? ` by ${esc(p.closed_by)}` : ''}. Figures and evidence can't be changed,
  and later changes to JDs, weights or people don't change them.</div>` : '';
// for a closed month, the roles (and people) are the ones saved when it was closed
const rolesFor = periodId => api(`/api/roles${periodId ? `?period=${periodId}` : ''}`);
async function monthAndRole(periodId, roleId) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  const roles = await rolesFor(periodId);
  if (!roleId || !roles.some(r => r.id === roleId)) roleId = (roles.find(r => r.people) || roles[0] || {}).id;
  return { periods, roles, periodId, roleId };
}
// Month, then Department (narrows the role list), then Role
const pickers = ({ periods, roles, periodId, roleId }) => {
  const dept = (roles.find(r => r.id === roleId) || {}).dept, depts = [...new Set(roles.map(r => r.dept))], cur = periods.find(p => p.id === periodId);
  return `<div class="card filters">
  <label class="field">Month<select id="selP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('') || '<option value="">— add a month —</option>'}</select></label>
  <label class="field">Department<select id="selD">${depts.map(d => `<option${d === dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
  <label class="field">Role<select id="selR">${personal() ? '' : '<option value="">All roles</option>'}${roles.filter(r => r.dept === dept).map(r => `<option value="${r.id}"${r.id === roleId ? ' selected' : ''}>${esc(r.name)}${r.people ? ` (${plural(r.people, 'person', 'people')})` : ' (nobody yet)'}</option>`).join('')}</select></label>
  ${cur && cur.closed ? `<span class="pill closed" title="Closed ${esc(when(cur.closed_at))}">🔒 Closed</span>` : ''}
  </div>`;
};
function bindPickers(base, { periods, periodId, roleId, roles }) {
  $('#selP').onchange = e => { location.hash = `${base}/${e.target.value}/${roleId || ''}`; };
  $('#selR').onchange = e => { location.hash = !e.target.value && base === 'month' ? `#scores/${periodId || ''}/${encodeURIComponent($('#selD').value)}` : `${base}/${periodId || ''}/${e.target.value}`; };
  // a department opens its first role that has people (or its first role)
  $('#selD').onchange = e => { const rs = roles.filter(r => r.dept === e.target.value); location.hash = `${base}/${periodId || ''}/${(rs.find(r => r.people) || rs[0]).id}`; };
}

// ---------- Figure sources (was "Data & Sources"): where each KPI's figures come from. The month's figures are under Monthly performance. ----------
const dataTabs = () => pageHead('Figure sources', 'Where each KPI\'s monthly figure comes from, as each department\'s manager said. The month\'s figures themselves are under <a href="#figures">Monthly figures</a>.');

// old links to "#data/month/PERIOD/ROLE" now open that role's department monthly page
async function dataMonthPage(periodId, roleId) {
  if (ME.role === 'manager') return location.replace(`#team/figures${periodId ? `/${periodId}` : ''}`);
  const pr = await monthAndRole(periodId, roleId), role = pr.roles.find(r => r.id === pr.roleId);
  if (!role) throw new Error('There are no roles yet — add the JDs first.');
  location.replace(`#manager/${encodeURIComponent(role.dept)}/figures${pr.periodId ? `/${pr.periodId}` : ''}`);
}

// the people in a role, on the role page: who gets scored each month
let editingPerson = null; // { id, roles } while a person's details are open for editing
const bossLabel = x => x ? `${x.name}${x.staff_no ? ` (${x.staff_no})` : ''}` : '';
const personForm = (p, roleId, cols = 2) => {
  const depts = [...new Set(editingPerson.roles.map(x => x.dept))];
  return `<tr class="editing"><td colspan="${cols}"><div class="row" id="pe" style="align-items:end">
    <label class="field">Name<input name="name" value="${esc(p.name)}" style="min-width:240px"></label>
    <label class="field">Staff no.<input name="staff_no" value="${esc(p.staff_no)}"></label>
    ${'designation' in p ? `<label class="field">Designation<input name="designation" value="${esc(p.designation || '')}" placeholder="their job title" style="min-width:200px"></label>` : ''}
    <label class="field">Work email<input name="email" type="email" value="${esc(p.email || '')}" placeholder="for signing in with a code" style="min-width:230px"></label>
    <label class="field">Reports to<input name="boss" list="bossList" value="${esc(bossLabel(editingPerson.people.find(x => x.id === editingPerson.people.find(y => y.id === p.id)?.reports_to)))}" placeholder="Their manager — type a name" style="min-width:220px"></label>
    <datalist id="bossList">${editingPerson.people.filter(x => x.id !== p.id).map(x => `<option value="${esc(bossLabel(x))}">`).join('')}</datalist>
    <label class="field">KPI role<select name="role_id"><option value="">— No KPI role yet —</option>${depts.map(d => `<optgroup label="${esc(d)}">${editingPerson.roles.filter(x => x.dept === d).map(x => `<option value="${x.id}"${x.id === roleId ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
    <button class="small" id="peSave" data-id="${p.id}">Save</button><button class="ghost small" id="peX">Cancel</button></div>
    <div class="muted" style="margin-top:4px">${'designation' in p ? '<b>Designation</b> is their job title from the staff list: change it in the staff list file too, or the next import puts the old one back. ' : ''}Changing the role moves them. Figures already entered stay with them. <b>Reports to</b> is their manager: their manager (and everyone above) can see their scores. Leave it empty for the top of the line.</div></td></tr>`;
};
function peopleBlock(r) {
  return `<h2 id="people">People in this role <span class="muted">· ${r.people.length}</span></h2>
    <div class="wrap"><table>${r.people.map(p => editingPerson && editingPerson.id === p.id ? personForm(p, r.id) : `<tr><td><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}</td>
      <td class="num"><div class="row nowrap" style="justify-content:flex-end"><button class="ghost small" data-pedit="${p.id}">Edit</button><button class="ghost small danger" data-rm="${p.id}">Remove person</button></div></td></tr>`).join('') ||'<tr><td class="muted">Nobody yet — add the first person below. Only people listed here are scored each month.</td></tr>'}</table></div>
    <div class="row edit-only" style="margin-top:8px;align-items:end"><label class="field">Name${SYSTEMS ? ', exactly as in the helpdesk "Assigned to"' : ''}<input id="pName" style="min-width:300px"></label>
      <label class="field">Staff no. (optional)<input id="pNo"></label><button id="addPerson">Add person</button></div>`;
}
function bindPeople(roleId) {
  $('#addPerson').onclick = async () => { try { await api(`/api/role/${roleId}/employees`, { method: 'POST', body: { name: $('#pName').value, staff_no: $('#pNo').value } }); toast('Person added'); route(); } catch (e) { fail(e); } };
  bindPersonEdit(roleId);
}
// Edit (name, staff no., KPI role) and Remove, on the role page and on People
function bindPersonEdit(roleId) {
  document.querySelectorAll('[data-pedit]').forEach(b => b.onclick = async () => {
    try { const [roles, people] = await Promise.all([api('/api/roles'), api('/api/people')]); editingPerson = { id: +b.dataset.pedit, roles, people }; await route(); $('#pe input')?.focus(); } catch (e) { fail(e); }
  });
  if ($('#peX')) $('#peX').onclick = () => { editingPerson = null; route(); };
  if ($('#peSave')) $('#peSave').onclick = async () => {
    const body = {}; document.querySelectorAll('#pe [name]').forEach(el => { body[el.name] = el.value; });
    // "Reports to" is typed or picked as "Name (SFKL no.)"
    const boss = body.boss.trim(); delete body.boss;
    if (!boss) body.reports_to = '';
    else { const m = editingPerson.people.find(x => bossLabel(x) === boss) || editingPerson.people.filter(x => x.name.toLowerCase() === boss.toLowerCase()).reduce((a, x, i, all) => all.length === 1 ? x : a, null);
      if (!m) return toast(`"${boss}" is not in the staff list — pick their manager from the list as you type.`, true); body.reports_to = m.id; }
    try { await api(`/api/employee/${$('#peSave').dataset.id}`, { method: 'PUT', body }); editingPerson = null; toast(!roleId || +body.role_id === roleId ? 'Saved' : 'Saved — moved to the other role'); route(); } catch (e) { fail(e); }
  };
  document.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    // removing a person takes them off the staff list everywhere (not only this role): say so, and say where their team goes
    if (!await ask('Remove this person from the staff list? They leave every page (their role, teams, follow-ups, reports). Their saved figures and scorecards stay. Anyone who reports to them will report to their manager instead, and their sign-in is switched off. Adding them again with the same staff no. brings them back.', { ok: 'Remove', danger: true })) return;
    try { const r = await api(`/api/employee/${b.dataset.rm}`, { method: 'DELETE' });
      toast(`${r.name || 'Person'} removed${r.moved && r.moved.length ? ` — ${plural(r.moved.length, 'person', 'people')} now report to ${r.to || 'nobody (no manager above them)'}` : ''}${r.accountOff ? '; their sign-in is off' : ''}`); route(); } catch (e) { fail(e); }
  });
}

// one file sent to the server, reporting how much has gone up so far (fetch can't, so this uses XMLHttpRequest).
// Errors read the same as send(): the server's own message, or a plain one when the answer isn't JSON.
let uploading = 0; // files going up now: leaving the page would stop them
function sendWithProgress(url, f, onProgress, headers = {}) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    for (const [h, v] of Object.entries(headers)) x.setRequestHeader(h, v);
    x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    x.onerror = () => no(new Error('Could not reach the server. Check the internet connection, then try again.'));
    x.onload = () => {
      let r; try { r = JSON.parse(x.responseText); } catch { r = { error: x.status === 413 ? 'The file is too big. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.' : `The server could not take the file (error ${x.status}). Try again, or tell the system administrator.` }; }
      r.error ? no(new Error(r.error)) : ok(r);
    };
    onProgress(0, f.size || 1);
    x.send(f);
  });
}

// Evidence photos straight off a phone are 3–10 MB; made at most 1600 px wide as a JPEG they stay readable at a few hundred KB.
// Anything else (PDF, Excel, Word…) is sent as it is. If the picture can't be read, or comes out no smaller, the original is sent.
const EV_MAX_MB = 20; // same as MAX_MB in lib/evidence.js
// evidence can be any kind of file, but a photo or screenshot must say what it shows (lib/evidence.js checks it too):
// asked for each picture before anything is sent; Cancel leaves that picture out. Returns [{ f, desc }] in the order picked.
const isPictureFile = f => /^image\//.test(f.type || '') || /\.(jpe?g|jfif|png|gif|webp|heic|heif|bmp|tiff?|avif)$/i.test(f.name || '');
async function describePictures(files) {
  const out = [];
  for (const f of files) {
    if (!isPictureFile(f)) { out.push({ f, desc: '' }); continue; }
    let desc = '', again = false;
    for (;;) {
      desc = await ask(`What does this photo or screenshot show?\n\n${again ? 'A description is needed for every photo or screenshot. ' : ''}${f.name}: say what it shows and where it comes from, e.g. "NMS screen showing uptime for October" or "signed delivery note, 12 Nov".`, { input: desc || '', ok: 'Attach it' });
      if (desc == null) { toast(`${f.name} was not attached (no description).`, true); break; }
      desc = desc.trim(); if (desc) break; again = true;
    }
    if (desc) out.push({ f, desc: desc.slice(0, 500) });
  }
  return out;
}
async function shrinkPicture(f) {
  if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size < 400 * 1024) return f;
  try {
    const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); // see-through PNG parts become white, not black
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.82));
    return blob && blob.size < f.size ? new File([blob], f.name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg', { type: 'image/jpeg' }) : f;
  } catch { return f; }
}

// One role's numbers for one month, as a to-do list: one card per KPI saying where its number comes from, what to do, and whether it is done.
// The same page for HR and the department manager.
let lastUpload = null; // { roleId, html } — what the last upload did, shown at the top of that role
async function collectPanel(el, periodId, roleId, opts = {}) {
  // a manager enters figures only for the people below them, so the server leaves them out (entry=1)
  const [s] = await Promise.all([api(`/api/month?period=${periodId}&role=${roleId}${ME.role === 'manager' ? '&entry=1' : ''}`), loadSrcNames()]);
  if (opts.only) s.people = s.people.filter(p => opts.only.includes(p.id)); // "Reports to you directly": just those people
  const again = justSaved => collectPanel(el, periodId, roleId, { ...opts, justSaved, failed: null });
  const isAuto = m => !!s.sources[m.source_key];
  const ms = s.kpis.flatMap(k => k.measures.map(m => ({ ...m, k })));
  // how many KPIs fall under each tab of My team's figures (figures / evidence are parts of pending)
  const counted = (pending, done, figures = 0, evidence = 0, targets = 0) => {
    Object.assign(el.dataset, { pending, done, figures, evidence, targets });
    el.classList.toggle('has-pending', pending > 0); el.classList.toggle('has-done', done > 0); opts.onDraw?.();
  };
  if (!ms.length) { counted(0, 0); el.innerHTML = '<div class="card muted">This role has no KPIs yet — add them under Departments &amp; KPIs first.</div>'; return; }
  if (!s.people.length) { counted(0, 0); el.innerHTML = `<div class="card muted">Nobody is listed in this role yet, so there is nothing to fill in. HR adds people on the role page (Departments &amp; KPIs → the role → People in this role).</div>`; return; }
  const filled = list => list.reduce((a, m) => a + s.people.filter(p => p.results[m.id]).length, 0);
  const overridden = m => s.people.filter(p => { const r = p.results[m.id]; return r && r.entered_by !== s.autoBy; }).length;
  // one person's number for one measure
  const line = (m, p) => {
    const r = p.results[m.id], key = `${p.id}:${m.id}`, typedOver = isAuto(m) && r && r.entered_by !== s.autoBy, own = r && (!isAuto(m) || typedOver);
    const lbl = `${esc(p.name)}, KPI ${m.k.no}`;
    // "count out of total" for percentages; a single number otherwise, or when the saved number was typed as one
    const fields = fxBoxes(m, own ? r.denominator != null : twoOf(m), own ? r : {}, `${p.name}, KPI ${m.k.no}`);
    const tag = !r ? '<span class="pill warn">Still to fill</span>' : typedOver ? '<span class="pill warn">Typed in — replacing the helpdesk number</span>' : isAuto(m) ? '<span class="pill ok">Counted from the helpdesk</span>'
      : /^From Excel/.test(r.entered_by || '') ? '<span class="pill ok">From the sheet</span>' : '<span class="pill ok">✓ Saved</span>';
    // a saved figure is shown locked, as text; Edit opens the boxes again and Cancel puts the saved figure back
    const view = own ? `<div class="fig-view${r.denominator != null ? ' ratio' : ''}">${r.denominator != null ? fxText(m, r.numerator, r.denominator, r) : `<b>${m.kind === 'check' ? (r.value ? 'Yes' : 'No') : n1(r.value)}</b>${m.kind !== 'check' && m.unit ? ` <span class="muted">${esc(m.unit)}</span>` : ''}`}</div>` : '';
    // what the person put on their own figures form (People → Own figures forms): a guide only, the manager types the real figure
    const o = p.own && p.own[m.id];
    // Approve copies it into the real figure (the same save as typing it in); once the saved figure is the same, it says Approved
    const ownFig = !o ? '' : `<div class="own-fig">📝 ${esc(p.name.split(' ')[0])}'s own figure: ${o.value == null ? '<span class="muted">none, only a comment</span>'
      : o.denominator != null ? `${fxText(m, o.numerator, o.denominator, o)} = ${n1(o.value)}${unitOf(m)}` : m.kind === 'check' ? `<b>${o.value ? 'Yes' : 'No'}</b>` : `<b>${n1(o.value)}</b>${unitOf(m)}`}${o.note ? ` <span class="muted">— “${esc(o.note)}”</span>` : ''}
      ${o.value == null ? '' : ({ approved: ' <span class="pill ok">✓ Approved</span>', rejected: ' <span class="pill bad">Sent back</span>', waiting: ' <span class="pill warn">Waiting for you — see above</span>' })[p.ownReview?.[m.k.id]?.state] || ''}</div>`;
    // data-label: the column name, shown above each box when the table is stacked on a narrow screen
    return `<tr data-row="${key}"${own ? ' class="locked"' : ''}><td class="who" data-label="Person"><b>${esc(p.name)}</b>${p.staff_no ? `<span class="sno">${esc(p.staff_no)}</span>` : ''}</td>
      <td class="fields" data-label="Figure">${view}<div class="fig">${fields}</div><div class="calc" data-calc aria-live="polite">${calcText(m, own ? r.value : null)}</div>${ownFig}</td>
      <td class="src" data-label="Where it came from">${own ? `<div class="src-view">${r.evidence_ref ? esc(r.evidence_ref) : '<span class="muted">—</span>'}</div>` : ''}<input data-f="evidence_ref" class="ev" aria-label="${lbl}: where it came from" placeholder="${isAuto(m) ? 'Why it is typed in (needed)' : 'Where it came from, e.g. NMS report 5 Oct'}" value="${esc(own ? r.evidence_ref : '')}"></td>
      <td class="acts"><div class="row nowrap">${own ? `<button class="ghost small accent" data-fedit="${key}" aria-label="Edit ${lbl}">Edit</button>` : ''}<button class="small" data-save="${key}">Save</button>${own ? `<button class="ghost small" data-fcancel="${key}">Cancel</button><button class="ghost small" data-clear="${key}" title="Delete this number">Clear</button>` : ''}${typedOver ? `<button class="ghost small" data-sys="${key}">Use the helpdesk number</button>` : ''}</div></td>
      <td class="st" data-label="Status">${tag}${own && r.entered_at ? `<span class="saved-at">${new Date(r.entered_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>` : ''}</td></tr>`;
  };
  // the result under a row's boxes, worked out from what is typed in them now
  function showCalc(tr) {
    const m = ms.find(x => x.id === +tr.dataset.row.split(':')[1]), c = tr.querySelector('[data-calc]'); if (!m || !c) return;
    const f = figureNow(m, tr); c.innerHTML = calcText(m, f.value, f.num, f.den);
  }
  // a measure: its name, then its target on its own, then a row per person
  const table = m => `<div class="entry"><div class="entry-head"><span class="m-name">${esc(m.name)}</span>
      <span class="tgt"><span class="tgt-l">Target</span> <b>${targetOf(m)}</b>${m.kind !== 'check' && SIGN[m.direction] ? `<span class="tgt-d">${m.direction === '<=' ? 'lower is better' : 'higher is better'}</span>` : ''}</span></div>
    <div class="wrap"><table class="tt fig-table"><thead><tr><th>Person</th><th>Figure</th><th>Where it came from</th><th aria-label="Save or clear"></th><th>Status</th></tr></thead>
      <tbody>${s.people.map(p => line(m, p)).join('')}</tbody></table></div>
    ${s.people.length > 1 ? `<div class="bulk-save"><button class="small" data-saveall="${m.id}" disabled>Save all</button>
      <span class="muted" data-bulkn>Type several people's figures, then save them all at once (or each with its own Save).</span></div>` : ''}</div>`;
  const month = esc(s.period.label);
  // evidence: the documents a KPI's figures were taken from; typed-in figures are not "done" without one
  const evOf = k => (s.evidence || []).filter(e => e.kpi_id === k.id);
  // one row per person, each with their own Attach button, then one document for everyone in the role (e.g. a team report)
  const evBlock = k => {
    const list = evOf(k), forAll = list.filter(e => !e.employee_id);
    const ext = n => ((String(n).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'file').toUpperCase();
    const file = e => `<li><span class="ext" aria-hidden="true">${esc(ext(e.file_name))}</span>
        <div class="ev-file"><a href="/api/evidence/${e.id}/file" target="_blank" rel="noopener">${esc(e.file_name)}</a>${e.description ? `<span class="ev-desc">${esc(e.description)}</span>` : ''}
          <span class="muted">${fileSize(e.size)} · added by ${esc(e.uploaded_by || '')}, ${new Date(e.uploaded_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>
        <button class="ghost small rm" data-evdel="${e.id}" aria-label="Remove ${esc(e.file_name)}">Remove</button></li>`;
    const attach = (who, word, lbl) => `<label class="btn small${who ? ' ghost' : ''}">📎 ${word}<input type="file" multiple data-ev="${k.id}" data-evp="${who}" hidden aria-label="${lbl}"></label>`;
    const without = s.people.filter(p => !forAll.length && !list.some(e => e.employee_id === p.id)).length;
    return `<div class="evid${list.length ? ' has' : ' none'}">
      <div class="ev-top">${k.tdoc ? '<span class="step-n">3</span>' : ''}<span class="ev-title">Evidence</span><span class="ev-why">The document each person's figures were taken from, so nobody has to guess them.</span>
        ${!list.length ? '' : without ? `<span class="pill ev-miss">${without} of ${s.people.length} still without a document</span>` : '<span class="pill ok">✓ Everyone has a document</span>'}</div>
      ${list.length ? '' : '<div class="ev-none">⚠ Nothing attached yet. Until a document is attached, this KPI is not counted as done.</div>'}
      <ul class="ev-people">${s.people.map(p => {
        const own = list.filter(e => e.employee_id === p.id);
        return `<li class="ev-p${own.length || forAll.length ? ' ok' : ''}"><div class="ev-who"><b>${esc(p.name)}</b>${p.staff_no ? `<span class="sno">${esc(p.staff_no)}</span>` : ''}</div>
          <div class="ev-has">${own.length ? `<ul class="ev-list">${own.map(file).join('')}</ul>`
            : forAll.length ? '<span class="ev-cover">✓ Covered by the document for everyone below</span>' : '<span class="ev-nothing">No document yet</span>'}</div>
          <div class="ev-act">${attach(p.id, 'Attach', `Attach evidence for ${esc(p.name)}, KPI ${k.no}`)}</div></li>`;
      }).join('')}</ul>
      <div class="ev-all"><div class="ev-all-h"><b>One document for everyone in this role</b> <span class="muted">— e.g. a team report that has all their figures</span></div>
        ${forAll.length ? `<ul class="ev-list">${forAll.map(file).join('')}</ul>` : ''}
        <div class="ev-add">${attach('', 'Attach for everyone', `Attach one evidence document for everyone in this role, KPI ${k.no}`)}
        <span class="muted">Any kind of file (PDF, Excel, Word, email, photo, screenshot…) · up to ${EV_MAX_MB} MB each. A photo or screenshot needs a short description of what it shows (photos are made smaller for you)</span></div></div></div>`;
  };
  // step 1 of each KPI: its source of target — the document its target comes from (lib/targets.js). From November 2026 the
  // figure boxes stay locked until it is attached; it then counts for every month until the JD or the target changes
  // (a target set each period needs one each month)
  const tdocOk = k => !k.tdoc || !k.tdoc.needed || k.tdoc.ok;
  const tdocLocked = k => !tdocOk(k) && !s.period.closed;
  const stamp = at => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const extOfName = n => ((String(n).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'file').toUpperCase();
  const tdocBlock = k => {
    const t = k.tdoc; if (!t) return '';
    const d = t.doc;
    // a standing target (not set each month): its source is the SOP / SLA / policy the JD names, kept once in the source
    // documents and checked there; anything uploaded here goes into the source documents too, for every KPI that names it
    if (!t.monthly && t.src) {
      // the documents are uploaded in ONE place (Source documents); here the KPI only refers to one: document + section
      // the JD's Source of target column names the document and the section; nothing is picked here — the system checks it
      const c = t.src, need = c.cites.filter(x => !x.doc);
      const upHref = ME.role === 'manager' ? '#srcdocs' : `#manager/${encodeURIComponent(s.role.dept)}/targets`;
      // the dropdown: a document uploaded once on "Upload sources of target", and its section — the system checks the target is in it
      const pickHere = !s.period.closed && !ME.preview && (can.hr() || ME.role === 'manager');
      return `<div class="tdoc evid ${t.ok ? 'has' : 'none'}">
        <div class="ev-top"><span class="step-n">1</span><span class="ev-title">Source of the target</span><span class="ev-why">The SOP, SLA or policy the target${t.target ? ` <b>${esc(t.target)}</b>` : ''} comes from, and the section — as the JD states it. The system checks it.</span>
          ${t.ok ? '<span class="pill ok">✓ Source of target checked</span>' : ''}</div>
        ${t.jdSource ? `<div class="src-jd"><span class="muted">The JD says:</span> <b>${esc(t.jdSource)}</b></div>` : ''}
        ${c.state !== 'none' ? srcCheck(c, { kpi: k.id, canConfirm: !s.period.closed }) : ''}
        ${!t.ok ? `<div class="ev-none">⚠ ${need.length ? `${need.map(x => `<b>${esc(x.name)}${x.version ? ` v${esc(x.version)}` : ''}</b>`).join(', ')} ${need.length === 1 ? 'is' : 'are'} not uploaded yet. <a href="${upHref}">Upload ${need.length === 1 ? 'it' : 'them'} →</a> — or pick the document it is in below. The figures open once the source of target is in.`
          : 'Pick the document this target comes from and its section, below. The figures open once the source of target is in.'}</div>` : ''}
        ${pickHere ? (c.level === 'ok' ? `<details class="src-chg"><summary>Change the document</summary>${srcPick(k.id, { picked: c.pick?.doc, section: c.pick?.section || '', dept: s.role.dept })}</details>`
          : srcPick(k.id, { picked: c.pick?.doc, section: c.pick?.section || '', dept: s.role.dept })) : ''}
        ${d ? `<ul class="ev-list"><li><span class="ext" aria-hidden="true">${esc(extOfName(d.file_name))}</span><div class="ev-file"><a href="/api/targets/${d.id}/file" target="_blank" rel="noopener">${esc(d.file_name)}</a>
          <span class="muted">${fileSize(d.size)} · added by ${esc(d.by || '')}, ${stamp(d.at)}</span></div><button class="ghost small rm" data-tdel="${d.id}" aria-label="Remove ${esc(d.file_name)}">Remove</button></li></ul>` : ''}
        </div>`;
    }
    const keep = t.monthly ? `This target is set each period, so every month needs its own document.` : 'One document counts for every month after it, until the JD or the target changes.';
    const attach = word => `<label class="btn small${d ? ' ghost' : ''}">📎 ${word}<input type="file" data-tdoc="${k.id}" accept="${EV_ACCEPT}" hidden aria-label="${word}, KPI ${k.no}"></label>`;
    const why = t.stale ? `⚠ The JD or the target changed after <b>${esc(t.stale.file_name)}</b> was attached on ${stamp(t.stale.at)}${t.stale.target ? ` (it was for “${esc(t.stale.target)}”)` : ''}. Attach the document for the new target.`
      : t.monthly && t.other ? `⚠ <b>${esc(t.other.file_name)}</b> was for another month. Attach ${month}'s source of target.`
      : '⚠ Not attached yet.';
    return `<div class="tdoc evid ${t.ok ? 'has' : 'none'}">
      <div class="ev-top"><span class="step-n">1</span><span class="ev-title">Source of target</span><span class="ev-why">Where the target${t.target ? ` <b>${esc(t.target)}</b>` : ''} comes from — e.g. the SLA, the policy, the approved budget or the target sheet.</span>
        ${t.ok ? '<span class="pill ok">✓ Attached</span>' : ''}</div>
      ${d ? `<ul class="ev-list"><li><span class="ext" aria-hidden="true">${esc(extOfName(d.file_name))}</span><div class="ev-file"><a href="/api/targets/${d.id}/file" target="_blank" rel="noopener">${esc(d.file_name)}</a>
          <span class="muted">${fileSize(d.size)} · added by ${esc(d.by || '')}, ${stamp(d.at)}</span></div><button class="ghost small rm" data-tdel="${d.id}" aria-label="Remove ${esc(d.file_name)}">Remove</button></li></ul>` : `<div class="ev-none">${why}</div>`}
      <div class="ev-add">${attach(d ? 'Replace it' : 'Upload the source of target')}<span class="muted">${keep}</span></div></div>`;
  };
  let done = 0, figGaps = 0, evGaps = 0;
  const states = []; // per KPI, for the "jump to a KPI" row: done / evidence (figures in, no document yet) / figures (some missing)
  // My figures & evidence: what each person sent for this KPI, and the line manager's answer — Approve / Change & approve / Send back
  const ownFigText = (m, o) => !o || o.value == null ? '<span class="muted">—</span>' : o.denominator != null ? `<b>${n1(o.numerator)}</b> out of <b>${n1(o.denominator)}</b> = ${n1(o.value)}${unitOf(m)}` : m.kind === 'check' ? `<b>${o.value ? 'Yes' : 'No'}</b>` : `<b>${n1(o.value)}</b>${unitOf(m)}`;
  const ownBlock = k => {
    const kms = k.measures, rows = s.people.filter(p => p.ownReview?.[k.id]);
    if (!rows.length) return '';
    const canAct = !s.period?.closed && !ME.preview && (can.hr() || (ME.team || []).length);
    return `<div class="own-rev"><div class="or-h">📝 <b>Sent by ${rows.length === 1 ? esc(rows[0].name.split(' ')[0]) : 'your people'}</b> <span class="muted">— their own figures and evidence. Check them, then approve, change, or send back.</span></div>
      ${rows.map(p => { const rv = p.ownReview[k.id], key = `${p.id}:${k.id}`, note = kms.map(m => p.own?.[m.id]?.note).find(Boolean);
        const ev = (s.evidence || []).filter(e => e.kpi_id === k.id && e.employee_id === p.id && !e.hidden).length;
        const st = rv.state === 'approved' ? `<span class="pill ok">✓ Approved</span> <span class="muted">${esc(rv.by || '')} · ${esc(fmtDay(rv.at))}</span>${rv.changes ? `<div class="muted">Changed: ${rv.changes.map(c => `${kms.length > 1 ? `${esc(c.name)}: ` : ''}<s>${esc(c.from ?? '—')}</s> → <b>${esc(c.to)}</b>`).join('; ')}</div>` : ''}`
          : rv.state === 'rejected' ? `<span class="pill bad">✕ Sent back</span> <span class="muted">${esc(rv.by || '')} · ${esc(fmtDay(rv.at))} — waiting for ${esc(p.name.split(' ')[0])} to correct it</span><div class="muted">“${esc(rv.note || '')}”</div>`
          : '<span class="pill warn">⏳ Waiting for you</span>';
        return `<div class="or-row or-${rv.state}" data-orow="${key}">
          <div class="or-who"><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}</div>
          <div class="or-figs">${kms.map(m => `<div>${kms.length > 1 ? `<span class="muted">${esc(m.name)}:</span> ` : ''}${ownFigText(m, p.own?.[m.id])}</div>`).join('')}
            ${note ? `<div class="muted">Their comment: “${esc(note)}”</div>` : ''}<div class="muted">${ev ? `📎 ${plural(ev, 'document')} attached — see Evidence below` : '📎 No document attached'}</div></div>
          <div class="or-st">${st}</div>
          ${canAct && rv.state !== 'rejected' ? `<div class="or-acts">${rv.state === 'waiting' ? `<button class="small" data-orok="${key}">✓ Approve</button>` : ''}<button class="ghost small" data-orchg="${key}">✎ ${rv.state === 'approved' ? 'Change' : 'Change &amp; approve'}</button><button class="ghost small danger" data-orno="${key}">✕ Send back</button></div>` : ''}
          <div class="or-form" data-orform="${key}" hidden></div></div>`; }).join('')}</div>`;
  };
  const cards = s.kpis.map(k => {
    const kms = ms.filter(m => m.k.id === k.id), kind = kms.some(isAuto) ? 'auto' : k.data_from === 'excel' && LIVE.excel ? 'excel' : 'typed';
    const of = kms.length * s.people.length, n = filled(kms), over = kind === 'auto' ? kms.reduce((a, m) => a + overridden(m), 0) : 0;
    const needsEv = kind !== 'auto', evIn = evOf(k).length > 0, complete = n === of && (!needsEv || evIn) && tdocOk(k);
    if (complete) done++;
    // for the Figures missing / Evidence missing tabs: someone's figure still to fill; someone with every figure in
    // but no document for them (theirs or one for the whole role) — the same test as the count on My team
    const figGap = n < of, evGap = needsEv && s.people.some(p => kms.every(m => p.results[m.id]) && !evOf(k).some(e => !e.employee_id || e.employee_id === p.id));
    if (figGap) figGaps++; if (evGap) evGaps++;
    const comes = kind === 'auto' ? 'the IT Helpdesk (it.savannafibre.co.ke)' : kind === 'excel' ? `an Excel sheet${k.source ? ` — ${esc(k.source)}` : ''}`
      : k.data_from === 'system' ? `${esc(k.source || 'a system')}, which is not connected yet — so it is typed in` : 'typed in by hand';
    const todo = kind === 'auto' ? `Export ${month}'s tickets from the helpdesk and upload the file. The system counts each person's tickets for you.
        <div class="row" style="margin-top:6px"><label class="btn small">Upload ticket list<input type="file" data-up="csv" accept=".xlsx,.csv,text/csv" hidden></label>
        <span class="muted">${plural(s.tickets, 'ticket')} uploaded for ${month} so far</span></div>`
      : kind === 'excel' ? `Download the sheet, type the numbers into the orange cells, save it, then upload it.
        <div class="row" style="margin-top:6px"><a class="btn ghost small" href="/api/month/sheet?period=${periodId}&role=${roleId}">Download sheet</a><label class="btn small">Upload filled sheet<input type="file" data-up="figs" accept=".xlsx" hidden></label></div>`
      : 'Type each person\'s number below with a short note of where it came from, then Save. Then attach the document you took the figures from (Excel, Word, PDF or a photo).';
    // the numbers so far, in one line, when there is one measure (a typed-in KPI shows its boxes instead)
    const summary = kind !== 'typed' && kms.length === 1 && n ? `<div class="muted">${s.people.map(p => { const r = p.results[kms[0].id]; return `${esc(p.name)} <b>${r ? n1(r.value) + unitOf(kms[0]) : '—'}</b>`; }).join(' · ')}</div>` : '';
    const state = !tdocOk(k) ? 'target' : complete ? 'done' : n === of ? 'evidence' : 'figures';
    states.push({ k, state, word: state === 'target' ? 'source of target needed first' : complete ? 'done' : n === of ? 'figures in, evidence missing' : `${of - n} of ${of} figures still to fill` });
    const lockedNow = tdocLocked(k);
    return `<section class="todo-k ${complete ? 'ok' : n === of && tdocOk(k) ? 'evwait' : 'warn'}${lockedNow ? ' k-locked' : ''}" id="k-${roleId}-${k.id}" data-state="${complete ? 'done' : 'pending'}"${figGap ? ' data-fig="1"' : ''}${evGap ? ' data-evgap="1"' : ''}>
      <div class="top"><span class="kno">${k.no}</span><h3 class="k-name">${esc(k.name)}</h3>${k.weight != null ? `<span class="k-w">weight ${n1(k.weight)}</span>` : ''}
        ${!tdocOk(k) ? '<span class="pill warn">Step 1: give the source of target</span>' : complete ? '<span class="pill ok">✓ Done</span>' : n === of ? '<span class="pill warn ev">Figures in — attach the evidence</span>' : `<span class="pill warn">${of - n} of ${of} still to fill</span>`}</div>
      <dl class="kv"><dt>Figures come from</dt><dd>${comes}</dd>${kind === 'typed' && k.tdoc ? '' : `<dt>What to do</dt><dd>${todo}</dd>`}</dl>
      ${tdocBlock(k)}
      ${k.tdoc ? `<div class="step-h"><span class="step-n">2</span><b>Figures</b>${lockedNow ? '<span class="lock-note">🔒 Opens once step 1 is done</span>' : kind === 'typed' ? '<span class="muted">Type each person\'s number with a short note of where it came from, then Save.</span>' : ''}</div>` : ''}
      ${ownBlock(k)}
      ${summary}${over ? `<div class="hint">⚠ ${plural(over, 'number')} typed in by hand instead of the helpdesk count — open "See the numbers" below.</div>` : ''}
      <div class="k-figs">${kind === 'typed' ? kms.map(table).join('') : `<details class="more"${over ? ' open' : ''}><summary>See the numbers${kind === 'auto' ? ', or type one in if the helpdesk is down' : ', or type one in'}</summary>${kms.map(table).join('')}</details>`}</div>
      ${needsEv ? evBlock(k) : ''}
    </section>`;
  }).join('');
  // own figures (from the people's own figures forms) not approved yet: "Approve all" at the top of the role
  // KPIs people sent themselves (My figures & evidence) that wait for an answer: "Approve all" at the top of the role
  const toApprove = s.people.flatMap(p => s.kpis.filter(k => p.ownReview?.[k.id]?.state === 'waiting').map(k => ({ p, k })));
  const approveBar = !toApprove.length || s.period?.closed || ME.preview ? '' : `<div class="approve-bar">📝 <span><b>${[...new Set(toApprove.map(x => x.p.name.split(' ')[0]))].map(esc).join(', ')}</b> sent ${plural(toApprove.length, 'KPI')} with their own figures, waiting for you.</span>
    <button class="small" data-approveall>✓ Approve all ${toApprove.length} as sent</button><span class="muted">Check each one below first. To correct one or send it back, use the buttons on that KPI.</span></div>`;
  // numbers typed in other rows but not saved yet are kept when the panel is drawn again (e.g. after one row is saved)
  const typed = [...el.querySelectorAll('tr.dirty[data-row]')].map(tr => [tr.dataset.row, [...tr.querySelectorAll('input[data-f]')].map(i => [i.dataset.f, i.value])]);
  const STATE_WORD = { target: 'Source of target missing', done: 'Done', evidence: 'Evidence missing', figures: 'Figures missing' };
  el.innerHTML = `
    <div class="todo-head">
      <div class="th-prog">${done === s.kpis.length ? `<span class="pill ok">✓ All done for ${month} (${plural(s.kpis.length, 'KPI')})</span>` : `<span><b>${done} of ${s.kpis.length} KPIs done</b> <span class="muted">for ${month}</span></span>${bar(done, s.kpis.length)}`}</div>
      <div class="k-index" role="group" aria-label="Jump to a KPI">${states.map(x => `<button type="button" class="link kdot ${x.state}" data-jump="k-${roleId}-${x.k.id}" title="KPI ${x.k.no}: ${esc(x.k.name)} (${x.word})" aria-label="KPI ${x.k.no}, ${x.word}">${x.k.no}</button>`).join('')}
        <span class="k-key">${states.some(x => x.state === 'target') ? `<i class="kdot-key target"></i>${STATE_WORD.target} ` : ''}<i class="kdot-key figures"></i>${STATE_WORD.figures} <i class="kdot-key evidence"></i>${STATE_WORD.evidence} <i class="kdot-key done"></i>${STATE_WORD.done}</span></div>
      <div class="th-who muted">Scored this month: ${s.people.map(p => esc(p.name)).join(', ')} · ${can.hr() ? `<a href="#role/${roleId}">change who is listed</a>` : 'HR keeps this list'}</div></div>
    ${s.rule && s.rule.soon ? `<div class="hint warn">⚠ <b>This role's JD needs correcting:</b> it ${esc(s.rule.problems.join(', and '))}. You can still fill in ${month}. From <b>${monthName(s.rule.from)}</b> the role will be locked until a corrected JD is uploaded. ${jdUpWords(`#role/${roleId}`, 'Upload the corrected JD →')}</div>` : ''}
    ${s.rule && s.rule.locked ? `<div class="hint bad rule-lock" role="alert">🔒 <b>This role is locked for ${month}:</b> its JD ${s.rule.kpis < s.rule.min || s.rule.kpis > s.rule.max ? `has <b>${plural(s.rule.kpis, 'KPI')}</b> — HR's JD template allows ${s.rule.min} to ${s.rule.max}` : ''}${s.rule.kpis < s.rule.min || s.rule.kpis > s.rule.max ? (sameAs100(s.rule.total) ? '' : ', and ') : ''}${sameAs100(s.rule.total) ? '' : `its KPI weights add up to <b>${n1(s.rule.total)}%</b>, not 100%`}.
      Nobody can fill in its figures or scorecards until a corrected JD is uploaded. ${jdUpWords(`#role/${roleId}`, 'Upload the corrected JD →', 'btn small')}</div>` : ''}
    ${lastUpload && lastUpload.roleId === roleId ? lastUpload.html : ''}
    ${approveBar}
    <div class="tab-empty for-pending">✓ Nothing pending for this role: every KPI is done for ${month}.</div>
    <div class="tab-empty for-done">No KPI is done yet for this role this month.</div>
    ${cards}`;
  el.dataset.locked = s.rule && s.rule.locked ? '1' : ''; // read by the role list (before the counts are passed on)
  counted(s.kpis.length - done, done, figGaps, evGaps, states.filter(x => x.state === 'target').length);
  // a closed month: everything shows, nothing can be changed (the server refuses changes too)
  el.classList.toggle('is-closed', !!s.period.closed);
  // a closed month, or a preview (nothing can be saved): the boxes and buttons are switched off, so nothing can be typed in and lost
  if (s.period.closed || ME.preview) el.querySelectorAll('input, select, textarea, button:not(.kdot)').forEach(x => { x.disabled = true; if (ME.preview) x.title = 'This is a preview, so nothing can be entered'; });
  // a KPI without its source of target: its figure boxes (and Approve) stay switched off until step 1 is done (the server refuses them too)
  el.querySelectorAll('.k-locked .k-figs input, .k-locked .k-figs button, .k-locked [data-approve]').forEach(x => { x.disabled = true; x.title = 'Upload the source of target (step 1) first'; });
  // a role that breaks HR's rule (3 to 5 KPIs, 100%): every figure box is off until a corrected JD is uploaded (the server refuses them too)
  if (s.rule && s.rule.locked) el.querySelectorAll('.k-figs input, .k-figs button, [data-approve], [data-approveall]').forEach(x => { x.disabled = true; x.title = 'Locked: upload a corrected JD (3 to 5 KPIs adding up to 100%) first'; });
  el.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    const k = document.getElementById(b.dataset.jump); if (!k) return;
    if (!k.offsetParent) document.querySelector(`[data-ftab="${k.dataset.state}"]`)?.click(); // on the other tab: switch to it first
    k.scrollIntoView({ behavior: 'smooth', block: 'start' }); k.querySelector('input:not([hidden]), button')?.focus({ preventScroll: true });
  });

  for (const [key, vals] of typed) {
    const tr = key !== opts.justSaved && el.querySelector(`tr[data-row="${key}"]`); if (!tr) continue;
    tr.classList.add('dirty'); tr.classList.remove('locked'); for (const [f, v] of vals) { const i = tr.querySelector(`input[data-f="${f}"]`); if (i) i.value = v; } if (window.FxLayout) FxLayout.fill(tr);
    showCalc(tr);
    // Save all could not save this one: say why, on the row itself
    const why = opts.failed && opts.failed[key];
    if (why) { tr.classList.add('save-err'); tr.querySelector('td.fields').insertAdjacentHTML('beforeend', `<div class="row-err" role="alert">Not saved: ${esc(why)}</div>`); }
  }
  // Save all: the rows of a list with a figure typed in and not saved yet (a row with only the "where it came from" note is left alone)
  const hasFigure = tr => [...tr.querySelectorAll('input[data-f]:not([data-f="evidence_ref"])')].some(i => i.value.trim() !== '');
  const waiting = entry => [...entry.querySelectorAll('tr.dirty[data-row]')].filter(hasFigure);
  const bulkCount = entry => {
    const b = entry.querySelector('[data-saveall]'); if (!b || s.period.closed || ME.preview) return;
    const n = waiting(entry).length;
    b.disabled = !n; b.textContent = n ? `Save all ${n}` : 'Save all';
    entry.querySelector('[data-bulkn]').textContent = n ? `${plural(n, 'figure')} typed and not saved yet` : 'Type several people\'s figures, then save them all at once (or each with its own Save).';
  };
  el.querySelectorAll('.entry').forEach(bulkCount);
  el.querySelectorAll('tr[data-row] input[data-f]').forEach(i => i.addEventListener('input', () => { const tr = i.closest('tr'); tr.classList.add('dirty'); showCalc(tr); bulkCount(tr.closest('.entry')); }));
  // Edit: open a saved figure's boxes; Cancel: put the saved figure back and lock it again
  el.querySelectorAll('[data-fedit]').forEach(b => b.onclick = () => {
    const tr = b.closest('tr'); tr.classList.remove('locked'); tr.querySelector('.fx input:not([type="hidden"]), input[data-f]:not([type="hidden"])')?.focus();
  });
  el.querySelectorAll('[data-fcancel]').forEach(b => b.onclick = () => {
    const tr = b.closest('tr'); tr.querySelectorAll('input[data-f]').forEach(i => { i.value = i.defaultValue; }); if (window.FxLayout) FxLayout.fill(tr);
    tr.classList.remove('dirty'); tr.classList.add('locked'); showCalc(tr); bulkCount(tr.closest('.entry')); tr.querySelector('[data-fedit]')?.focus();
  });
  // Save all: each waiting row saved the same way as its own Save button, one after another. A row that can't be saved
  // keeps what was typed and says why; the others are still saved.
  el.querySelectorAll('[data-saveall]').forEach(b => b.onclick = async () => {
    const entry = b.closest('.entry'), rows = waiting(entry);
    if (!rows.length) return;
    b.disabled = true; b.textContent = 'Saving…';
    let saved = 0; const failed = {};
    for (const tr of rows) {
      const [emp, mea] = tr.dataset.row.split(':'), body = { period: periodId, employee: +emp, measure: +mea };
      tr.querySelectorAll('input[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
      try { await api('/api/month/result', { method: 'PUT', body }); tr.classList.remove('dirty'); saved++; }
      catch (e) {
        if (e.quiet) return; // signed out: the sign-in screen is showing
        failed[tr.dataset.row] = e.message;
        if (/Could not reach/.test(e.message)) break; // no connection: the rest would fail too, and stay typed in
      }
    }
    const notSaved = rows.length - saved;
    toast(notSaved ? `Saved ${saved} of ${rows.length}. ${plural(notSaved, 'figure was', 'figures were')} not saved — see the row${notSaved === 1 ? '' : 's'} marked in red.` : `Saved ${plural(saved, 'figure')}`, !!notSaved);
    collectPanel(el, periodId, roleId, { ...opts, justSaved: null, failed });
  });
  const send = async (url, f) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() })
      .catch(() => { throw new Error('Could not reach the server. Check the internet connection, then try again.'); })
      .then(x => x.json().catch(() => ({ error: x.status === 413 ? 'The file is too big. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.' : `The server could not take the file (error ${x.status}). Try again, or tell the system administrator.` })));
    if (r.error) throw new Error(r.error);
    return r;
  };
  const note = (ok, html) => { lastUpload = { roleId, html: `<div class="hint${ok ? ' good' : ''}" role="status">${html}</div>` }; };
  // the ticket list: upload it, then count straight away
  el.querySelectorAll('[data-up="csv"]').forEach(up => up.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await send('/api/helpdesk/import', f);
      const c = await api('/api/month/calculate', { method: 'POST', body: { period: periodId, role: roleId } });
      note(!r.warnings.length, `<b>✓ ${esc(f.name)}: ${plural(r.imported, 'ticket')} uploaded and counted — ${plural(c.filled, 'number')} filled in.</b>${c.kept ? ` ${plural(c.kept, 'number')} typed in by hand ${c.kept === 1 ? 'was' : 'were'} kept.` : ''}
        ${c.locked ? `<div>🔒 ${plural(c.locked, 'figure')} not filled in: ${c.locked === 1 ? 'its KPI is' : 'their KPIs are'} still waiting for the document the target comes from.</div>` : ''}
        ${r.warnings.map(w => `<div>⚠ ${esc(w)}</div>`).join('')}`);
      again();
    } catch (err) { fail(err); e.target.value = ''; }
  });
  el.querySelectorAll('[data-up="figs"]').forEach(figs => figs.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await send(`/api/month/sheet?period=${periodId}&role=${roleId}&name=${encodeURIComponent(f.name)}`, f);
      note(!r.warnings.length, `<b>✓ ${esc(f.name)}: ${plural(r.filled, 'number')} saved for ${plural(r.people, 'person', 'people')}.</b>${r.warnings.map(w => `<div>⚠ ${esc(w)}</div>`).join('')}`);
      again();
    } catch (err) { fail(err); e.target.value = ''; }
  });
  // evidence: a progress line under the button while each file goes up (a big file on a slow line takes a minute or more),
  // and every Attach button on the panel is switched off until it is done, so nobody clicks again thinking it is stuck
  el.querySelectorAll('[data-ev]').forEach(inp => inp.onchange = async e => {
    const picked = [...e.target.files], who = inp.dataset.evp; e.target.value = '';
    if (!picked.length) return;
    const files = await describePictures(picked); // a photo or screenshot needs a description
    if (!files.length) return;
    const got = [], btns = [...el.querySelectorAll('[data-ev]')], line = document.createElement('div');
    line.className = 'ev-up'; line.setAttribute('role', 'status'); inp.closest('label').after(line);
    const busy = on => btns.forEach(x => { x.disabled = on; x.closest('label').classList.toggle('busy', on); });
    const mb = n => (n / 1048576).toFixed(1);
    busy(true); uploading++;
    try {
      for (const [i, { f: raw, desc }] of files.entries()) {
        const of = files.length > 1 ? ` (${i + 1} of ${files.length})` : '';
        line.innerHTML = `<span>Getting ${esc(raw.name)} ready${of}…</span>`;
        const f = await shrinkPicture(raw);
        if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
        await sendWithProgress(`/api/evidence?period=${periodId}&role=${roleId}&kpi=${inp.dataset.ev}${who ? `&employee=${who}` : ''}&name=${encodeURIComponent(f.name)}`, f, (sent, total) => {
          const pc = Math.floor(100 * sent / total);
          line.innerHTML = sent < total
            ? `<span>Uploading <b>${esc(f.name)}</b>${of}… ${pc}% · ${mb(sent)} of ${mb(total)} MB — keep this page open</span><progress max="100" value="${pc}"></progress>`
            : `<span>Saving <b>${esc(f.name)}</b>${of}…</span><progress max="100" value="100"></progress>`;
        }, desc ? { 'X-Evidence-Desc': encodeURIComponent(desc) } : {});
        got.push(f.name);
      }
      const p = s.people.find(x => x.id === +who);
      toast(`Attached ${got.length === 1 ? got[0] : plural(got.length, 'file')} ${p ? `for ${p.name}` : 'for everyone in this role'}`);
    } catch (err) { fail(err); }
    uploading--; busy(false); line.remove();
    if (got.length) again();
  });
  // step 1: the source of target — one file, with a progress line while it goes up
  bindSrcChecks(el, again); // a scanned source document: the manager says whether it states the target
  bindSrcPick(el, again);   // the KPI's source of target: an uploaded document + section
  el.querySelectorAll('[data-tdoc]').forEach(inp => inp.onchange = async e => {
    const raw = e.target.files[0]; if (!raw) return;
    const k = s.kpis.find(x => x.id === +inp.dataset.tdoc), line = document.createElement('div');
    line.className = 'ev-up'; line.setAttribute('role', 'status'); inp.closest('label').after(line);
    uploading++;
    try {
      const f = await shrinkPicture(raw);
      if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
      await sendWithProgress(`/api/targets?period=${periodId}&role=${roleId}&kpi=${k.id}&name=${encodeURIComponent(f.name)}`, f, (sent, total) => {
        const pc = Math.floor(100 * sent / total);
        line.innerHTML = `<span>${sent < total ? `Uploading <b>${esc(f.name)}</b>… ${pc}%` : `Saving <b>${esc(f.name)}</b>…`}</span><progress max="100" value="${pc}"></progress>`;
      });
      toast(k.tdoc && !k.tdoc.monthly ? `Saved in the source documents and checked for KPI ${k.no}` : `Source of target attached for KPI ${k.no} — its figures can now be typed in`);
      uploading--; again();
    } catch (err) { uploading--; line.remove(); e.target.value = ''; fail(err); }
  });
  el.querySelectorAll('[data-tdel]').forEach(b => b.onclick = async () => {
    if (!await ask('Remove this source of target? It is kept on record (with who removed it). Until another one is attached, no new figures can be typed in for this KPI.')) return;
    try { await api(`/api/targets/${b.dataset.tdel}`, { method: 'DELETE' }); toast('Source of target removed'); again(); } catch (e) { fail(e); }
  });
  el.querySelectorAll('[data-evdel]').forEach(b => b.onclick = async () => {
    if (!await ask('Remove this evidence file? It is kept on record (with who removed it), but no longer counts for this KPI.')) return;
    try { await api(`/api/evidence/${b.dataset.evdel}`, { method: 'DELETE' }); toast('Evidence removed'); again(); } catch (e) { fail(e); }
  });
  // My figures & evidence: approve as sent / change & approve / send back (lib/own.js review); an approved KPI's figures count
  const ownOf = key => { const [emp, kpi] = key.split(':'); return { p: s.people.find(x => x.id === +emp), k: s.kpis.find(x => x.id === +kpi) }; };
  const review = body => api('/api/own-review', { method: 'POST', body: { period: periodId, ...body } });
  el.querySelectorAll('[data-orok]').forEach(b => b.onclick = async () => {
    const { p, k } = ownOf(b.dataset.orok); b.disabled = true;
    try { await review({ employee: p.id, kpi: k.id, action: 'approve' }); toast(`KPI ${k.no} approved — ${p.name.split(' ')[0]}'s figures now count`); again(); } catch (e) { b.disabled = false; fail(e); }
  });
  el.querySelectorAll('[data-orchg]').forEach(b => b.onclick = () => {
    const key = b.dataset.orchg, { p, k } = ownOf(key), box = el.querySelector(`[data-orform="${key}"]`);
    // the boxes start with what they sent (or the figure already approved); the manager types their own
    box.innerHTML = `<div class="or-edit"><b>Your figures for ${esc(p.name.split(' ')[0])}, KPI ${k.no}</b>
      ${k.measures.map(m => { const o = p.own?.[m.id] || {}, r = p.results?.[m.id], v = r || o, two = v.denominator != null || (!r && !p.own?.[m.id] && twoOf(m));
        return `<div class="or-m" data-orm="${m.id}">${k.measures.length > 1 ? `<span class="muted">${esc(m.name)}</span>` : ''}
          ${fxBoxes(m, two, v)}</div>`; }).join('')}
      <label class="field">Why you changed it <span class="muted">(optional — ${esc(p.name.split(' ')[0])} sees this)</span><input data-ornote maxlength="500"></label>
      <div class="row"><button class="small" data-orsave>Save &amp; approve</button><button class="ghost small" data-orx>Cancel</button></div></div>`;
    box.hidden = false; box.querySelector('input')?.focus();
    box.querySelector('[data-orx]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
    box.querySelector('[data-orsave]').onclick = async e => {
      const measures = [...box.querySelectorAll('[data-orm]')].map(d => { const x = { measure: +d.dataset.orm }; d.querySelectorAll('[data-f]').forEach(i => { x[i.dataset.f] = i.value; }); return x; });
      e.target.disabled = true;
      try { const r = await review({ employee: p.id, kpi: k.id, action: 'approve', measures, note: box.querySelector('[data-ornote]').value });
        toast(r.changed ? `KPI ${k.no} changed and approved` : `KPI ${k.no} approved`); again(); } catch (err) { e.target.disabled = false; fail(err); }
    };
  });
  el.querySelectorAll('[data-orno]').forEach(b => b.onclick = () => {
    const key = b.dataset.orno, { p, k } = ownOf(key), box = el.querySelector(`[data-orform="${key}"]`), first = p.name.split(' ')[0];
    box.innerHTML = `<div class="or-edit bad"><label class="field">What should ${esc(first)} correct? <span class="muted">(${esc(first)} sees this)</span><textarea data-ornote maxlength="1000" placeholder="e.g. The figure doesn't match the attached report — use the NMS report for the whole month"></textarea></label>
      <div class="muted">Their figures for KPI ${k.no} stop counting until they correct them and you approve again.</div>
      <div class="row"><button class="small danger" data-orsend>Send back to ${esc(first)}</button><button class="ghost small" data-orx>Cancel</button></div></div>`;
    box.hidden = false; box.querySelector('textarea').focus();
    box.querySelector('[data-orx]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
    box.querySelector('[data-orsend]').onclick = async e => {
      e.target.disabled = true;
      try { await review({ employee: p.id, kpi: k.id, action: 'reject', note: box.querySelector('[data-ornote]').value }); toast(`KPI ${k.no} sent back to ${first}`); again(); } catch (err) { e.target.disabled = false; fail(err); }
    };
  });
  el.querySelectorAll('[data-approveall]').forEach(b => b.onclick = async () => {
    if (!await ask(`Approve all ${plural(toApprove.length, 'KPI')} exactly as they were sent?\n\nTheir figures then count on their scorecards. You can still change one or send it back afterwards.`, { ok: 'Approve all' })) return;
    b.disabled = true; let n = 0;
    for (const { p, k } of toApprove) {
      try { await review({ employee: p.id, kpi: k.id, action: 'approve' }); n++; }
      catch (e) { fail(e); break; }
    }
    toast(`${plural(n, 'KPI')} approved`); again();
  });
  el.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const [emp, mea] = b.dataset.save.split(':'), body = { period: periodId, employee: +emp, measure: +mea };
    b.closest('tr').querySelectorAll('input[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
    try { await api('/api/month/result', { method: 'PUT', body }); toast('Saved'); again(b.dataset.save); } catch (e) { fail(e); }
  });
  // an empty save deletes the figure
  el.querySelectorAll('[data-clear]').forEach(b => b.onclick = async () => {
    const [emp, mea] = b.dataset.clear.split(':'), who = s.people.find(p => p.id === +emp);
    if (!await ask(`Delete ${who.name}'s number for this KPI? It goes back to "Still to fill".`)) return;
    try { await api('/api/month/result', { method: 'PUT', body: { period: periodId, employee: +emp, measure: +mea, value: '' } }); toast('Number deleted'); again(b.dataset.clear); } catch (e) { fail(e); }
  });
  el.querySelectorAll('[data-sys]').forEach(b => b.onclick = async () => {
    const [emp, mea] = b.dataset.sys.split(':');
    if (!await ask('Replace the number typed in by hand with the helpdesk count?')) return;
    try { await api('/api/month/use-system', { method: 'POST', body: { period: periodId, employee: +emp, measure: +mea } }); toast('Now using the helpdesk number'); again(); } catch (e) { fail(e); }
  });
}

// ---------- Monthly Scores: results and scorecards only ----------
async function monthPage(periodId, roleId) {
  const pr = await monthAndRole(periodId, roleId);
  ({ periodId, roleId } = pr);
  const label = (pr.periods.find(p => p.id === periodId) || {}).label;
  const dept = (pr.roles.find(r => r.id === roleId) || {}).dept;
  const head = ME.role === 'manager' ? `${myHead('Scores &amp; comments', 'scores', 'Your own score and the scores of everyone below you, for the month. Pick a role below; click a person to see how their score was worked out, or open their printable scorecard.')}
    ${teamSplit() ? `<div class="card filters scope-bar">${whoSwitch(`#team/scores/${periodId || ''}`, `#team/scores/${periodId || ''}/all`, true, 'Whose scores to show')}</div>` : ''}
    ${pickers(pr)}` : `${pageHead('Scores', 'One role\'s scores for the month. Pick <b>All roles</b> to see everyone. Click a person to see how their score was worked out.', `<div class="head-actions">${can.view() ? `<a class="btn ghost" href="#todo/all/${periodId || ''}">One line per person</a>` : ''}${monthChip(label)}</div>`)}
    ${pickers(pr)}`;
  if (!periodId || !roleId) { $('#view').innerHTML = head + `<div class="card">${can.hr() ? 'No month is open yet. Add one on <a href="#thismonth">This month</a>.' : 'HR has not opened a month yet.'}</div>`; return bindPickers('month', pr); }
  const s = await api(`/api/month?period=${periodId}&role=${roleId}`);
  const final = s.people.filter(p => p.rating).length;
  const gaps = s.people.reduce((a, p) => a + s.kpis.reduce((b, k) => b + k.measures.filter(m => !p.results[m.id]).length, 0), 0);
  $('#view').innerHTML = head + closedNote(s.period) + `
    ${s.people.length ? `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(s.people.length, 'person', 'people')} · click to list them`, final === s.people.length)}
      ${statCard({ filter: 'notfinal' }, s.people.length - final, 'Not final', 'missing figures, weights or comments · click to list them', final === s.people.length)}
      ${statCard(gaps && !s.period.closed ? `#data/month/${periodId}/${roleId}` : null, gaps, 'Figures missing', !gaps ? 'all in' : s.period.closed ? 'month closed' : 'add them →', !gaps)}
      ${statCard(can.hr() ? `#role/${roleId}` : null, pct(s.roleWeight), 'KPI weights', sameAs100(s.roleWeight) ? 'complete' : `${pct(100 - s.roleWeight)} unallocated${can.hr() ? ' →' : ''}`, sameAs100(s.roleWeight))}
    </div>${filterNote}` : ''}
    ${s.roleWeight < 100 ? `<div class="hint">⚠ This role's KPI weights only add up to ${n1(s.roleWeight)}%, so nobody in it can get a final rating yet. <a href="#role/${roleId}">See the role →</a></div>` : ''}
    ${s.people.length ? summaryTable(s)
      : `<div class="card">No people in this role yet — ${can.hr() ? `add them on <a href="#role/${roleId}">the role page</a>` : 'HR adds them'}.</div>`}
    ${monthHow(s)}`;
  bindPickers('month', pr);
  bindScoreRows(periodId);
  bindCardFilter();
}
// on a scores table: click (or Enter / Space on) a person's row to open their breakdown under it, one at a time; again to close it
function bindScoreRows(periodId) {
  const toggle = tr => {
    const id = +tr.dataset.person;
    openPerson = isOpen(id) ? null : id;
    if (openTickets && !openTickets.startsWith(`${openPerson}:`)) openTickets = null;
    route().then(() => document.querySelector(`tr[data-person="${id}"]`)?.focus());
  };
  document.querySelectorAll('tr[data-person]').forEach(tr => {
    tr.onclick = e => { if (!e.target.closest('a,button')) toggle(tr); };
    tr.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === tr) { e.preventDefault(); toggle(tr); } };
  });
  document.querySelectorAll('[data-tix]').forEach(b => b.onclick = () => { openTickets = openTickets === b.dataset.tix ? null : b.dataset.tix; route(); });
  if (openTickets) {
    const [emp, mea] = openTickets.split(':'), box = $(`#tix-${emp}-${mea}`);
    if (box) api(`/api/month/tickets?period=${periodId}&employee=${emp}&measure=${mea}`).then(t => { box.innerHTML = ticketTable(t); }).catch(fail);
  }
}

// a person's comments B and C (the line manager's): written, ready to write (every figure is in), or waiting for the figures
const figsIn = (s, p) => s.kpis.reduce((a, k) => a + k.measures.filter(m => p.results[m.id]).length, 0);
const figsOf = s => s.kpis.reduce((a, k) => a + k.measures.length, 0);
function cmCell(s, p, { big = false } = {}) {
  const href = `#card/${s.period.id}/${s.role.id}/${p.id}`, c = p.comments;
  if (!c || !c.needed) return '<span class="muted">Not needed this month</span>';
  if (c.manager) return `<span class="pill ok">✓ Written</span> <a class="small-link" href="${href}">${s.period.closed ? 'Read' : 'Edit'}</a>`;
  const left = figsOf(s) - figsIn(s, p);
  if (p.srcGap) return `<span class="muted">After the sources of target</span><div class="muted-h">${plural(p.srcGap, 'KPI')} without one</div>`;
  if (left > 0) return `<span class="muted">After the figures</span><div class="muted-h">${plural(left, 'figure')} still missing</div>`;
  if (s.period.closed) return '<span class="pill warn">Not written</span>';
  return `<a class="btn small${big ? '' : ' cm-go'}" href="${href}">✍ Write comments →</a>`;
}
function summaryTable(s) {
  return `<div class="wrap"><table class="sum">
    <tr><th>Person</th>${s.kpis.map(k => `<th class="num">${k.no}. ${esc(k.name)}<div class="muted-h">weight ${n1(k.weight)}</div></th>`).join('')}
      <th class="num">Total</th><th>Comments B &amp; C<div class="muted-h">line manager</div></th><th>Status</th><th>Rating</th><th></th></tr>
    ${s.people.map(p => `<tr class="click${isOpen(p.id) ? ' opened' : ''}" data-person="${p.id}" data-final="${p.rating ? 1 : 0}" tabindex="0" aria-expanded="${isOpen(p.id)}"><td><span class="caret" aria-hidden="true">${isOpen(p.id) ? '▾' : '▸'}</span> <b>${esc(p.name)}</b></td>
      ${s.kpis.map(k => { const x = p.kpis[k.id]; return `<td class="num">${x ? `<b>${n1(x.weighted_score)}</b> <span class="muted">/ ${n1(k.weight)}</span>` : '<span class="pill warn">no figure</span>'}</td>`; }).join('')}
      <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${n1(p.withData)}</span>${!p.complete && p.ofAvailable != null ? '<div class="muted">provisional</div>' : ''}</td>
      <td>${p.comments && p.comments.manager ? '<span class="pill ok">✓ Written</span>' : p.comments && p.comments.needed ? `<a class="pill warn" href="#card/${s.period.id}/${s.role.id}/${p.id}">Not yet →</a>` : '<span class="muted">—</span>'}</td>
      <td>${p.rating ? '<span class="pill ok">Final</span>' : `<span class="pill warn">Not final</span><div class="muted">${p.complete && waitWhy(p.comments) ? esc(waitWhy(p.comments).replace(/^w/, 'W')) + ' on the scorecard' : `${n1(p.withData)} of 100 weight has figures`}</div>`}</td>
      <td>${p.rating ? ratingPill(p.rating) : '<span class="muted">Not rated yet</span>'}</td>
      <td class="num"><a class="btn small ghost" href="#card/${s.period.id}/${s.role.id}/${p.id}">View scorecard</a></td></tr>
      ${isOpen(p.id) ? `<tr class="detail" data-final="${p.rating ? 1 : 0}"><td colspan="${s.kpis.length + 6}">${personDetail(s, p)}</td></tr>` : ''}`).join('')}
  </table></div>`;
}

// one person's breakdown, opened under their row: every measure, with the working shown (read only)
function personDetail(s, p) {
  const rows = s.kpis.map(k => k.measures.map((m, i) => {
    const r = p.results[m.id], ks = p.kpis[k.id], key = `${p.id}:${m.id}`, auto = !!s.sources[m.source_key];
    const data = r ? (r.denominator != null ? `${n1(r.numerator)} of ${n1(r.denominator)}` : 'entered') : '—';
    // where the figure came from: imported from a system, uploaded on an Excel sheet, or entered manually (and whether that overrides the system)
    const ev = r && r.evidence_ref ? ` — ${esc(r.evidence_ref)}` : '';
    const from = !r ? '<span class="pill warn">No figure yet</span>' : r.entered_by === s.autoBy ? `<span class="pill tag">Imported</span> worked out from the IT Helpdesk${ev}`
      : /^From Excel/.test(r.entered_by || '') ? `<span class="pill tag">Excel sheet</span> ${esc(r.entered_by.replace(/^From Excel sheet:?\s*/, ''))}${ev}`
      : auto ? `<span class="pill warn">Entered manually — overriding the helpdesk</span>${ev}` : `<span class="pill tag">Entered manually</span>${ev}`;
    return `<tr>
      ${i === 0 ? `<td rowspan="${k.measures.length}"><b>${k.no}. ${esc(k.name)}</b><div class="muted">weight ${n1(k.weight)}</div></td>` : ''}
      <td class="mname">${esc(m.name)}</td>
      <td class="num">${data}</td><td class="num"><b>${r ? n1(r.value) + unitOf(m) : '—'}</b></td><td class="num">${SIGN[m.direction] || ''} ${m.target ?? ''}${unitOf(m)}</td>
      <td class="num">${r ? `<b>${n1(r.score)}%</b>` : '—'}</td>
      ${i === 0 ? `<td class="num" rowspan="${k.measures.length}">${ks ? `${n1(ks.kpi_score)}% × ${n1(k.weight)} = <b>${n1(ks.weighted_score)}</b>` : '—'}</td>` : ''}
      <td class="working">${r ? workingOf(m, r) : ''}<div>${from}</div>${auto ? `<button class="link" data-tix="${key}">${openTickets === key ? 'Hide' : 'Show'} the tickets</button>` : ''}</td>
    </tr>${openTickets === key ? `<tr><td colspan="8" id="tix-${p.id}-${m.id}" class="tix">Loading tickets…</td></tr>` : ''}`;
  }).join('')).join('');
  const missing = s.kpis.filter(k => !p.kpis[k.id]).length;
  return `<div class="person">
    <div class="row" style="margin-bottom:8px"><b>How ${esc(p.name)}'s score was worked out</b>${p.staff_no ? `<span class="muted">${esc(p.staff_no)}</span>` : ''}
      ${missing ? `<span class="pill warn">${missing} KPI${missing === 1 ? '' : 's'} without a figure</span> <a href="#data/month/${s.period.id}/${s.role.id}">add the figures →</a>` : ''}</div>
    <div class="wrap"><table>
      <tr><th>KPI</th><th>Measure</th><th class="num">Data</th><th class="num">Actual</th><th class="num">Target</th><th class="num">Score</th><th class="num">KPI points</th><th>How it was worked out</th></tr>
      ${rows || '<tr><td colspan="8" class="muted">This role has no measures yet.</td></tr>'}
    </table></div></div>`;
}

// the calculation in words, matching the database views
function workingOf(m, r) {
  const t = m.target, v = r.value, u = unitOf(m);
  const actual = r.denominator != null ? `${n1(r.numerator)} ÷ ${n1(r.denominator)}${u === '%' ? ' × 100' : ''} = ${n1(v)}${u}` : `${n1(v)}${u}`;
  let score;
  if (m.scoring === 'met') score = (m.direction === '<=' ? v <= t : v >= t) ? `target ${SIGN[m.direction]} ${t}${u} met → 100%` : `target ${SIGN[m.direction]} ${t}${u} missed → 0%`;
  // the score is the view's own (r.score), so the words always match it, whatever the cap
  else if (m.direction === '<=') score = v <= t ? `at or under ${t}${u} → ${n1(r.score)}%` : `over target: ${t} ÷ ${n1(v)} = ${n1(r.score)}%`;
  else if (!(t > 0)) score = `→ ${n1(r.score)}%`;
  else { const raw = 100 * v / t; score = `${n1(v)} ÷ ${t} = ${n1(raw)}%${raw > r.score + 0.05 ? ` → capped at ${n1(r.score)}%` : ''}`; }
  return `${actual}; ${score}`;
}

function ticketTable(t) {
  const shown = t.tickets;
  return `<div class="muted" style="margin-bottom:6px">${esc(t.source)}: <b>${t.numerator} of ${t.denominator}</b> counted tickets met the rule.
    ${shown.filter(x => !x.counted).length ? `${shown.filter(x => !x.counted).length} not counted (shown greyed).` : ''}</div>
    <table class="tt"><tr><th>Ticket</th><th>Subject</th><th>Priority</th><th>Created</th><th>What happened</th><th>Met?</th></tr>
    ${shown.map(x => `<tr class="${x.counted ? '' : 'skip'}"><td>${esc(x.ticket_no)}</td><td>${esc(x.subject)}</td><td>${esc(x.priority)}</td><td>${esc(x.created_at)}</td><td>${esc(x.why)}</td>
      <td>${!x.counted ? '<span class="muted">not counted</span>' : x.ok ? '<span class="pill ok">Yes</span>' : '<span class="pill bad">No</span>'}</td></tr>`).join('')}</table>`;
}

const monthHow = s => `<details class="how"><summary>How month-end works</summary>
  <div class="flow" style="margin:10px 0">
    <div><b>1. ${SYSTEMS ? 'Raw data' : 'Figures'}</b><span>${SYSTEMS ? 'e.g. the helpdesk ticket list' : LIVE.excel ? 'from an Excel sheet, or typed in' : 'typed in each month'}</span></div>
    <div><b>2. Count per person</b><span>e.g. 41 of 46 tickets answered within SLA</span></div>
    <div><b>3. Actual</b><span>41 ÷ 46 = 89.1%</span></div>
    <div><b>4. Score</b><span>actual ÷ target, ${capWords(s.cap)}: 89.1 ÷ 95 = 93.8%</span></div>
    <div><b>5. Points</b><span>KPI score × weight: 93.8% × 30 = 28.1 (the target earns all 30)</span></div>
    <div><b>6. Total &amp; rating</b><span>all KPIs' points, out of 100 → level 1–5</span></div>
  </div>
  ${SYSTEMS ? `<p><b>1. Raw data comes in.</b> Helpdesk tickets are uploaded (today: the helpdesk's Export or an Excel report of the raw tickets; later: through its API).
  KPIs kept in an Excel sheet come in on the figures sheet. Figures with no system behind them are entered manually on the department's monthly figures page.
  If a system or its API is not working, its figure can be entered manually instead, with the reason — <i>Work out figures</i> keeps it until <i>Use the helpdesk figure</i> is clicked.</p>
  <p><b>2. Calculate.</b> For each person, each measure that "fills itself" counts their tickets for the month by its rule:</p>
  <ul>${Object.values(s.sources).map(x => `<li><b>${esc(x.label)}.</b> ${esc(x.explain)}</li>`).join('')}</ul>
  <p>`
  : `<p><b>1. Figures come in.</b> ${LIVE.excel ? 'KPIs kept in an Excel sheet come in on the figures sheet. Everything else is' : 'For now every figure is'} typed in on the department's monthly figures page, with a note of the evidence. Reading figures straight from a system or an Excel sheet comes later.</p>
  <p><b>2. Saved.</b>`} The result (count, out of, actual) is saved in the <code>results</code> table — one row per measure, person and month.</p>
  <p><b>3. Score.</b> The database views turn each result into a score: higher is better = actual ÷ target, so reaching the target earns the full weight (75% against an 85% target = 88.2%, 13.2 of 15 points; ${capWords(s.cap)}); lower-is-better = 100% at or under target, otherwise target ÷ actual; met / not met = 100% or 0%.
  A KPI's score is the average of its measures; its points = KPI score × weight. The total is the sum of points, out of 100.</p>
  <p><b>4. Rating</b> (SFKL 5-point scale): ${s.levels.map(l => `Level ${l.level} ${esc(l.label)} (${l.min}+)`).join(' · ')}. Shown once every KPI of the role has data;
  before that, the total shows how the person is doing so far.</p>
  <p>A person with no tickets in the month has <i>no data</i> for that measure (not zero), so it does not pull their score down.</p>
</details>`;

// ---------- one person's monthly scorecard (printable) ----------
async function cardPage(periodId, roleId, empId, mine = null) {
  const s = await api(`/api/month?period=${periodId}&role=${roleId}`);
  const p = s.people.find(x => x.id === empId);
  if (!p) throw new Error('Person not found in this role.');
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
  $('#view').innerHTML = `
    ${mine ? `<div class="noprint">${myHead('My scorecard', 'mine')}</div>` : ''}
    <div class="row noprint" style="margin-bottom:10px;align-items:end">${mine ? `<label class="field">Month<select id="myP">${mine.periods.map(x => `<option value="${x.id}"${x.id === periodId ? ' selected' : ''}>${esc(x.label)}${x.closed ? " · closed" : ""}</option>`).join('')}</select></label>` : `${(() => { // back to the list: a manager returns to Scores & comments, on the tab this person is on now
        const toScores = ME.role === 'manager' && (!BACK || /^#team\/scores/.test(BACK));
        const tab = scTab === 'progress' ? 'progress' : p.rating ? 'final' : p.complete && !p.srcGap && p.comments && p.comments.needed ? 'pending' : 'scores';
        return toScores ? `<a class="btn ghost small" href="${BACK || `#team/scores/${periodId}`}" data-stabgo="${tab}">← Back to Scores &amp; comments</a>`
          : `<a class="btn ghost small" href="${BACK || `#month/${periodId}/${roleId}`}">← Back</a>`; })()}`}
      <button id="print" style="margin-left:auto">Print / save as PDF</button></div>
    <div class="noprint">${closedNote(s.period)}${s.period.closed && s.jd && s.jd.kept ? `<div class="hint">JD this month was scored against, kept when ${esc(s.period.label)} was closed: <a href="/api/periods/${periodId}/jd/${roleId}">${esc(s.jd.name)}</a>${s.jd.version ? ` · version ${esc(s.jd.version)}` : ''}${s.jd.doc_ref ? ` · ${esc(s.jd.doc_ref)}` : ''}</div>` : ''}</div>
    <div id="scCall" class="noprint"></div>
    <div class="scorecard">
      <div class="sc-conf">Confidential — for the employee, their line manager and HR only</div>
      <div class="sc-head"><img src="logo.png" alt=""><div><b>Savanna Fibre (Kenya) Limited</b><div class="sc-title">Monthly KPI Scorecard · ${esc(s.period.label)}</div></div>
        <div class="sc-total">${p.rating ? ratingPill(p.rating) : '<div class="sc-flag">Provisional — not final</div>'}<span>${n1(p.earned)}</span><small>points out of ${n1(p.withData)} available</small></div></div>
      <table class="sc-info">
        <tr><th>Name</th><td>${esc(p.name)}</td><th>Month</th><td>${esc(s.period.label)}</td></tr>
        <tr><th>Role</th><td>${esc(s.role.name)}</td><th>Department</th><td>${esc(s.role.dept)}</td></tr>
        <tr><th>Staff no.</th><td>${esc(p.staff_no || '—')}</td><th>Reports to</th><td>${p.reports_to ? `${esc(p.reports_to.name)}${p.reports_to.role ? `<div class="muted">${esc(p.reports_to.role)}</div>` : ''}` : '—'}</td></tr>
        <tr><th>Rating</th><td colspan="3">${p.rating ? `<b>Level ${p.rating.level} of 5 — ${esc(p.rating.label)}</b>${iaPill(p.comments)}${p.rating.calibrated ? ` <span class="pill${p.rating.breach ? ' bad' : ''}">${p.rating.breach ? `Critical breach — set to L${p.rating.level} by HR` : p.rating.adjusted ? 'Adjusted by HR (Joint Calibration Committee)' : 'Confirmed by HR'}</span> <span class="muted">· final score ${n1(p.rating.rounded)}%${p.rating.worked !== p.rating.level ? ` (the figures gave L${p.rating.worked})` : ''}</span>` : ''}${!p.rating.calibrated && p.rating.rounded != null && Math.abs(p.rating.rounded - p.earned) > 0.004 ? ` <span class="muted">· total ${n1(p.earned)} rounded to ${p.rating.rounded}%</span>` : ''}${(() => { const l = s.levels.find(x => x.level === p.rating.level);
            return l && l.meaning ? `<div class="sc-mean">${esc(l.meaning)}</div><div class="muted">Merit eligibility: ${esc(l.merit)}<br>Governance and career action: ${esc(l.action)}</div>` : ''; })()}`
          : p.locked ? `Not final — 🔒 the role is locked: its JD ${esc(p.locked.replace(/^it /, ''))}. A corrected JD has to be uploaded first`
        : p.srcGap ? `Not final — the source of target is not uploaded for ${plural(p.srcGap, 'KPI')}, so this scorecard can't be filled in yet`
          : p.complete && waitWhy(p.comments) ? `Not final — every figure is in (${n1(p.earned)} / 100); ${esc(waitWhy(p.comments))} below${p.comments.cal ? `<div><b>HR's calibrated level: L${p.comments.cal.level} — ${esc((s.levels.find(l => l.level === p.comments.cal.level) || {}).label || '')}, final score ${n1(p.comments.cal.score)}%</b>${p.comments.cal.breach ? ' <span class="pill bad">Critical breach</span>' : ''}</div>` : ''}`
          : `Not final — ${n1(p.withData)} of 100 weight has data so far${p.ofAvailable != null ? ` (${n1(p.ofAvailable)}% on those KPIs)` : ''}`}</td></tr>
      </table>
      <table class="sc-kpis">
        <tr><th>#</th><th>KPI</th><th class="num">Weight</th><th>Measure</th><th class="num">Target</th><th class="num">Actual</th><th class="num">Score</th><th class="num">Points</th></tr>
        ${rows}
        <tr class="tot"><td colspan="7">Total points</td><td class="num">${n1(p.earned)}</td></tr>
      </table>
      ${levelsKey(s.levels, p.rating, s.notRated || RATING_NR)}
      ${(() => { // the documents behind this person's figures (those for everyone in the role, and their own), KPI by KPI —
        // including the KPIs with none yet, by name; a KPI counted by a system needs no document
        const ev = (s.evidence || []).filter(e => !e.employee_id || e.employee_id === p.id);
        const auto = k => k.measures.some(m => s.sources?.[m.source_key]), has = k => ev.some(e => e.kpi_id === k.id);
        const need = s.kpis.filter(k => !auto(k)), without = need.filter(k => !has(k));
        return `<div class="sc-ev"><b>Evidence attached</b> <span class="muted">· ${without.length ? `${need.length - without.length} of ${plural(need.length, 'KPI')} have evidence` : '✓ every KPI has evidence'}</span>
          <ul class="ev-list">${s.kpis.map(k => `<li><span class="ev-k">${k.no}. ${esc(k.name)}</span>${has(k)
            // an employee is told only that there is evidence: the files are for managers, HR and auditors
            ? !ev.some(e => e.kpi_id === k.id && !e.hidden) ? '<span class="ev-yes">✓ Evidence attached</span>'
            : ev.filter(e => e.kpi_id === k.id && !e.hidden).map(e => `<a href="/api/evidence/${e.id}/file" target="_blank" rel="noopener">${esc(e.file_name)}</a>${e.description ? ` <span class="muted">(${esc(e.description)})</span>` : ''}`).join(', ')
            : auto(k) ? '<span class="muted">Counted by the system — no document needed</span>'
            : '<span class="ev-none">✕ No evidence attached</span>'}</li>`).join('')}</ul></div>`;
      })()}
      ${missing.length ? `<p class="muted">No data this month for: ${missing.map(k => `${k.no}. ${esc(k.name)}`).join(', ')}.</p>` : ''}
      <p class="muted">Score: higher is better = actual ÷ target, so reaching the target earns the full weight (75% against an 85% target = 88.2%, 13.2 of 15 points; ${capWords(s.cap)}); lower-is-better = 100% at or under target, else target ÷ actual; met / not met = 100% or 0%.
        Points = KPI score × weight. Rating (SFKL 5-point): ${s.levels.map(l => `L${l.level} ${l.min}+`).join(' · ')}.
        ${SYSTEMS && s.imported ? `Helpdesk figures as imported on ${new Date(s.imported).toLocaleString('en-GB')}.` : ''}</p>
      <div id="scNotes"><div class="muted noprint">Loading the comments…</div></div>
      <div class="sc-sign" id="scSign"><div>Line manager<span></span>Date</div><div>HOD<span></span>Date</div><div>HR<span></span>Date</div><div>Employee<span></span>Date</div></div>
      <div class="sc-foot">${s.period.closed ? `Month closed ${esc(when(s.period.closed_at))} — final for the month · ` : ''}Printed ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · SFKL KPI &amp; Performance System · Confidential</div>
    </div>`;
  $('#print').onclick = () => window.print();
  if ($('#myP')) $('#myP').onchange = e => { location.hash = `mine/${e.target.value}`; };
  await cardNotes($('#scNotes'), s, p).catch(e => { $('#scNotes').innerHTML = `<div class="hint bad noprint">The comments could not be loaded: ${esc(e.message)}</div>`; });
}

// ---------- Follow up: what HR still has to find out (Data & Sources step 2, and repeated at the top of the Overview) ----------
// src = /api/sources, sum = /api/summary. Two kinds: KPIs whose figure source is not clear yet, and notes on the JDs
// (warnings from the JD check — e.g. two JDs with the same Document Reference). Weights not at 100% are not here: they have their own list.
function followItems(src, sum) {
  const kpis = [...src.unsure.kpis.map(k => ({ ...k, why: 'The manager was not sure where the figure comes from' })),
    ...src.nosource.kpis.map(k => ({ ...k, why: SYSTEMS ? 'A system or Excel sheet was picked, but not which one' : 'An Excel sheet was picked, but not which one' })),
    ...src.other.flatMap(o => o.kpis.map(k => ({ ...k, why: `The manager named ${o.kind === 'excel' ? 'a sheet' : 'a system'}, <b>${esc(o.name)}</b>, that is not in the systems list`, add: o })))];
  const jds = sum.depts.flatMap(d => d.roles.flatMap(r => r.issues.filter(i => i.level === 'warn').map(i => ({ dept: d.name, role_id: r.id, role: r.name, text: i.text }))));
  const sugs = sum.suggestions || []; // from the own figures forms: a KPI's wording / target changed, or a KPI that is missing
  return { kpis, jds, sugs, n: kpis.length + jds.length + sugs.length };
}
// one suggestion: only what they changed (old → new), or the whole new KPI
function sugWords(s) {
  const L = { name: 'Wording', target: 'Target', measurement: 'How it is measured', weight: 'Weight' };
  const was = { name: s.kpi_name, target: s.kpi_target, measurement: s.kpi_measurement, weight: s.kpi_weight != null ? String(s.kpi_weight) : '' };
  const parts = s.kpi_id ? Object.keys(L).filter(k => (s[k] || '') !== String(was[k] ?? '').trim()).map(k => `<div><span class="muted">${L[k]}:</span> <s class="muted">${esc(was[k] || '—')}</s> → <b>${esc(s[k] || '—')}</b></div>`)
    : Object.keys(L).filter(k => s[k]).map(k => `<div><span class="muted">${k === 'name' ? 'KPI' : L[k]}:</span> ${esc(s[k])}</div>`);
  return `${s.kpi_id ? `<div><b>KPI ${s.kpi_no}. ${esc(s.kpi_name)}</b></div>` : '<div><span class="pill info">New KPI</span></div>'}${parts.join('')}${s.why ? `<div><span class="muted">Why:</span> ${esc(s.why)}</div>` : ''}`;
}
// "Dealt with" on a suggestion (Overview and Data & Sources)
function bindSugDone() {
  document.querySelectorAll('[data-sugdone]').forEach(b => b.onclick = async () => {
    try { await api(`/api/own-suggestions/${b.dataset.sugdone}/done`, { method: 'PUT' }); toast('Marked as dealt with'); route(); } catch (e) { fail(e); }
  });
}
// overview: no "Add it to the list" buttons there (they work on Data & Sources)
function followBlock(f, { overview } = {}) {
  if (!f.n) return '<div class="card">✓ Nothing to follow up — no KPI is marked "Not sure", the JDs have no notes and no KPI change is waiting.</div>';
  return `${f.sugs.length ? `<h3 class="follow-h">KPI changes suggested by staff <span class="count">${f.sugs.length}</span></h3>
      <p class="muted">Sent on their own figures form. If you agree, change the KPI on the role page (or in the JD, then Replace the JD), then click <b>Dealt with</b>.</p>
      <div class="wrap"><table>
        <tr><th>Department</th><th>Role</th><th>From</th><th>What they suggest</th><th></th></tr>
        ${f.sugs.map(s => `<tr><td>${esc(s.dept || '')}</td><td>${s.role_id ? `<a href="#role/${s.role_id}">${esc(s.role)}</a>` : '—'}</td><td>${esc(s.person)}</td><td>${sugWords(s)}</td>
          <td class="num"><button class="ghost small hr-only" data-sugdone="${s.id}">Dealt with</button></td></tr>`).join('')}
      </table></div>` : ''}
    ${f.kpis.length ?`<h3 class="follow-h">Where a KPI's figure comes from <span class="count">${f.kpis.length}</span></h3>
      <p class="muted">These KPIs have an answer, but HR needs to find out more. Click a role to set the answer under "Figures come from".</p>
      <div class="wrap"><table>
        <tr><th>Department</th><th>Role</th><th>KPI</th><th>What to find out</th></tr>
        ${f.kpis.map(k => `<tr><td>${esc(k.dept)}</td><td><a href="#role/${k.role_id}">${esc(k.role)}</a></td><td>${k.no}. ${esc(k.name)}</td><td>${k.why}${k.add && !overview ? ` <button class="small" data-addname="${esc(k.add.name)}" data-kind="${k.add.kind}">Add it to the list</button>` : ''}</td></tr>`).join('')}
      </table></div>` : ''}
    ${f.jds.length ? `<h3 class="follow-h">Notes on the JDs <span class="count">${f.jds.length}</span></h3>
      <p class="muted">Found when the JDs were read. They do not stop scores — fix them in the Word file, then open the role and use <b>Replace the JD</b>.</p>
      <div class="wrap"><table>
        <tr><th>Department</th><th>Role</th><th>What to check</th><th></th></tr>
        ${f.jds.map(j => `<tr><td>${esc(j.dept)}</td><td><a href="#role/${j.role_id}">${esc(j.role)}</a></td><td>${esc(j.text)}</td><td class="num"><a class="btn ghost small" href="#role/${j.role_id}">Open the role →</a></td></tr>`).join('')}
      </table></div>` : ''}`;
}

// ---------- where the figures come from: ask the departments, then ask for system access ----------
let openGroup = null, editingSource = null;
const API_WORDS = { 'Not requested': 'not asked for yet', 'Requested': 'asked for — waiting', 'Available': 'available — not set up yet', 'Connected': 'connected' };

async function systemsPage() {
  const [r, sum] = await Promise.all([api('/api/sources'), api('/api/summary')]), c = r.counts;
  const undecided = c.unset + c.unsure + c.other;
  // answered, but HR still has to find out more; and the notes on the JDs
  const follow = followItems(r, sum);
  const kpiList = g => `<table class="tt"><tr><th>Department</th><th>Role</th><th>KPI</th></tr>${g.kpis.map(k => `<tr><td>${esc(k.dept)}</td>
    <td><a href="#role/${k.role_id}">${esc(k.role)}</a></td><td>${k.no}. ${esc(k.name)}</td></tr>`).join('')}</table>`;
  // "3 KPIs ▸" in a row; the KPIs open in a full-width row under it
  const toggleBtn = (key, g) => `<button class="link" data-g="${key}">${g.kpis.length} KPI${g.kpis.length === 1 ? '' : 's'} ${openGroup === key ? '▾' : '▸'}</button>`;
  const listRow = (key, g) => openGroup === key ? `<tr class="detail"><td colspan="6">${kpiList(g)}</td></tr>` : '';
  const listed = SYSTEMS ? r.sources : r.sources.filter(s => s.kind === 'excel');
  const blank = { id: 0, name: '', kind: SYSTEMS ? 'system' : 'excel', url: '', owner: '', access: 'export', api_status: 'Not requested', notes: '' };
  const editing = editingSource && (editingSource.id ? r.sources.find(s => s.id === editingSource.id) : editingSource);
  const form = s => { const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
    return `<div class="form" id="sf">
      <label>Name<input name="name" value="${esc(s.name)}" placeholder="e.g. SavBill, or Sales tracker"></label>
      ${SYSTEMS ? `<label>It is a<select name="kind">${opt(r.kinds, s.kind)}</select></label>` : ''}
      <label>Web address<input name="url" value="${esc(s.url)}" placeholder="https://…"></label>
      <label>Owner / who to ask<input name="owner" value="${esc(s.owner)}"></label>
      <label>How we get the data today<select name="access">${opt(r.access, s.access)}</select></label>
      ${SYSTEMS ? `<label>API access<select name="api_status">${r.apiStatus.map(a => `<option value="${a}"${a === s.api_status ? ' selected' : ''}>${esc(API_WORDS[a])}</option>`).join('')}</select></label>` : ''}
      <label style="grid-column:1/-1">Notes<textarea name="notes">${esc(s.notes)}</textarea></label></div>
      <div class="row"><button class="small" id="sSave" data-id="${s.id}">${s.id ? 'Save' : 'Add to the list'}</button><button class="ghost small" id="sCancel">Cancel</button>
        ${s.id ? `<button class="ghost small danger" id="sDel" data-id="${s.id}" style="margin-left:auto">Remove from the list</button>` : ''}
        <span class="muted">Never put API keys or passwords here.</span></div>`; };

  $('#view').innerHTML = `
    ${dataTabs('setup')}
    <p class="muted">Managers say where each KPI's figure comes from on their manager view. Here you check they have, and follow up. <b>Sources</b> opens a department's answers.</p>

    <h2 class="step"><span>1</span> Check every department has answered <small class="muted">· ${c.kpis - undecided} of ${c.kpis} KPIs so far</small></h2>
    <div class="wrap"><table>
      <tr><th>Department</th><th>Answered</th><th></th></tr>
      ${r.depts.map(d => `<tr><td><b>${esc(d.name)}</b></td>
        <td style="min-width:240px">${d.answered} of ${d.kpis} KPIs${d.answered === d.kpis ? ' <span class="pill ok">✓ all answered</span>' : ''}${bar(d.answered, d.kpis)}</td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end"><a class="btn ghost small" href="#manager/${encodeURIComponent(d.name)}">Sources</a></div></td></tr>`).join('')}
    </table></div>

    <h2 class="step" id="followUp"><span>2</span> Follow up${follow.n ? ` <small class="muted">· ${follow.n} to follow up</small>` : ''}</h2>
    ${followBlock(follow)}

    ${!SYSTEMS && !LIVE.excel ? '<p class="muted">For now every figure is entered manually. Managers see "From a work system" and "From an Excel sheet" marked <i>coming later</i>.</p>' : ''}
    <details class="add" id="listBox"${editing || openGroup ? ' open' : ''}${SYSTEMS || LIVE.excel ? '' : ' hidden'}><summary>${SYSTEMS ? `Systems list (${listed.length}) — add a system, or note its API access` : `Excel sheets (${listed.length}) — the sheets managers keep their figures in`}</summary>
    <p class="muted">${SYSTEMS ? 'The list managers pick from.' : 'Managers pick from this list, or upload a new sheet on their page.'}</p>
    ${editing ? `<div class="card"><b>${editing.id ? `Edit ${esc(editing.name)}` : 'Add a system or Excel sheet'}</b>${form({ ...blank, ...editing })}</div>`
      : SYSTEMS ? '<button class="ghost small" id="sNew" style="margin-bottom:10px">+ Add a system or Excel sheet</button>' : ''}
    <div class="wrap"><table>
      <tr><th>Name</th><th>It is a</th><th>KPIs using it</th><th>Who to ask</th>${SYSTEMS ? '<th>API access</th>' : ''}<th></th></tr>
      ${[...listed].sort((a, b) => b.kpis.length - a.kpis.length).map(s => `<tr><td><b>${esc(s.name)}</b>${s.url ? `<div class="muted">${esc(s.url)}</div>` : ''}
          ${s.file_name ? `<div><a class="dl" href="/api/sources/${s.id}/file">Download the sheet</a></div>` : ''}</td><td>${esc(r.kinds[s.kind])}</td>
        <td>${s.kpis.length ? toggleBtn(`s${s.id}`, s) : '<span class="muted">none yet</span>'}</td>
        <td>${esc(s.owner) || '<span class="muted">—</span>'}</td>
        ${!SYSTEMS ? '' : `<td>${s.kind === 'excel' ? '<span class="muted">not needed</span>' : s.api_status === 'Connected' ? '<span class="pill ok">✓ connected</span>'
          : s.api_status === 'Not requested' && s.kpis.length ? '<span class="pill warn">ask for it</span>' : esc(API_WORDS[s.api_status])}</td>`}
        <td class="num"><button class="ghost small" data-edit="${s.id}">Edit</button></td></tr>${listRow(`s${s.id}`, s)}`).join('')}
    </table></div></details>`;

  document.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { openGroup = openGroup === b.dataset.g ? null : b.dataset.g; route(); });
  const openForm = s => { editingSource = s; route(); setTimeout(() => $('#sf')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); };
  bindSugDone();
  document.querySelectorAll('[data-addname]').forEach(b => b.onclick = () => openForm({ ...blank, name: b.dataset.addname, kind: b.dataset.kind, access: b.dataset.kind === 'excel' ? 'excel' : 'export' }));
  document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openForm({ id: +b.dataset.edit }));
  if ($('#sNew')) $('#sNew').onclick = () => openForm({ ...blank });
  if ($('#sCancel')) $('#sCancel').onclick = () => { editingSource = null; route(); };
  if ($('#sSave')) $('#sSave').onclick = async e => {
    const body = {}; document.querySelectorAll('#sf [name]').forEach(el => { body[el.name] = el.value; });
    const id = +e.target.dataset.id;
    try { await api(id ? `/api/sources/${id}` : '/api/sources', { method: id ? 'PUT' : 'POST', body }); editingSource = null; toast('Saved'); route(); } catch (err) { fail(err); }
  };
  if ($('#sDel')) $('#sDel').onclick = async e => { if (!await ask('Remove this system or sheet from the list? Managers will no longer be able to pick it.')) return; try { await api(`/api/sources/${e.target.dataset.id}`, { method: 'DELETE' }); editingSource = null; route(); } catch (err) { fail(err); } };
}

// ---------- People: everyone who can be scored, and importing HR's staff list ----------
let staffImport = null, staffMsg = '', peopleQuery = '', peopleShow = '';
const HOW_WORDS = { same: '✓ same name', close: '≈ similar name — check', saved: 'chosen last time' };
// People has two tabs: the list (with "Move people under a manager"), and the reporting lines drawn as a tree
let picked = new Set(), moveTo = '';   // ticked people, and the manager typed in the "move" bar
// ---------- People → Own figures forms: a private link for one person and one month (lib/own.js, public/own.html) ----------
// They fill in their own figures, attach documents and suggest KPI changes without signing in. Their figures never count by
// themselves: the line manager sees them beside the boxes on the monthly figures page and enters the real ones.
let ownOpen = null, ownMade = null; // the form whose answers are open; the link just made (shown with Copy)
const ownUrl = t => `${location.origin}/own/${t}`;
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Link copied — paste it into an email or WhatsApp to them'); }
  catch { const i = document.createElement('textarea'); i.value = t; document.body.append(i); i.select(); document.execCommand('copy'); i.remove(); toast('Link copied'); }
}
function ownAnswers(a) {
  const fig = (m, f) => !f || f.value == null ? '<span class="muted">—</span>' : f.denominator != null ? `<b>${n1(f.numerator)}</b> <span class="muted">out of</span> <b>${n1(f.denominator)}</b> = ${n1(f.value)}${unitOf(m)}`
    : m.kind === 'check' ? `<b>${f.value ? 'Yes' : 'No'}</b>` : `<b>${n1(f.value)}</b>${unitOf(m)}`;
  const rows = a.kpis.map(k => {
    const fs = a.files.filter(f => f.kpi_id === k.id), note = a.figures.find(f => f.measure_id === k.measures[0]?.id)?.note;
    return `<tr><td><b>${k.no}. ${esc(k.name)}</b>${k.target ? `<div class="muted">Target ${esc(k.target)}</div>` : ''}</td>
      <td>${k.measures.map(m => `<div>${k.measures.length > 1 ? `<span class="muted">${esc(m.name)}:</span> ` : ''}${fig(m, a.figures.find(f => f.measure_id === m.id))}</div>`).join('')}${note ? `<div class="muted">“${esc(note)}”</div>` : ''}</td>
      <td>${fs.map(f => `<div><a href="/api/evidence/${f.id}/file" target="_blank" rel="noopener">${esc(f.file_name)}</a>${f.description ? `<span class="ev-desc">${esc(f.description)}</span>` : ''}</div>`).join('') || '<span class="muted">none</span>'}</td></tr>`;
  }).join('');
  return `<table class="tt"><tr><th>KPI (as it reads now)</th><th>Their figure</th><th>Documents</th></tr>${rows}</table>`;
}
async function ownFormsPage() {
  const r = await api('/api/own-links');
  const open = ownOpen && r.links.find(l => l.id === ownOpen) ? await api(`/api/own-links/${ownOpen}`) : null;
  const status = l => l.stopped_at ? '<span class="pill">Stopped</span>' : l.closed ? '<span class="pill">Month closed</span>'
    : l.filled === l.measures && l.measures ? '<span class="pill ok">✓ All filled in</span>' : l.filled || l.files ? '<span class="pill warn">Started</span>' : '<span class="pill">Not opened yet</span>';
  $('#view').innerHTML = `
    ${pageHead('Staff &amp; reporting lines', 'Everyone who can be scored, the KPI role they are scored on, and who they report to. Import HR\'s staff list, then check each person\'s role and manager.')}
    ${peopleTabs('own')}
    <div class="card imp">
      <h2 class="step"><span>1</span> Make a form link</h2>
      <p class="muted">A private link for one person and one month. It opens only once they <b>sign in with their own KPI account</b>, so everything on it is theirs; then they fill in their <b>own figures</b> for each KPI of their role, <b>attach the documents</b> they come from, and can <b>change a KPI's wording</b> (name, target, how it is measured — never the weight), which is saved straight into their JD when they are the only person in that role. Their figures do not count by themselves: their line manager sees them beside the boxes on the monthly figures page and clicks <b>Approve</b>. Wording changes are listed on Users &amp; access → Activity.</p>
      ${r.periods.length ? `<div class="row" style="align-items:end">
        <label class="field">Person<select id="ofP" style="min-width:300px"><option value="">— pick someone with a KPI role —</option>${r.people.map(p => `<option value="${p.id}">${esc(p.name)} — ${esc(p.role)}</option>`).join('')}</select></label>
        <label class="field">Month<select id="ofM">${r.periods.map(p => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></label>
        <button class="small" id="ofGo">Make the link</button></div>` : '<div class="hint">No month is open. Add a month on This month first.</div>'}
      ${ownMade ? `<div class="hint good" role="status"><b>${ownMade.again ? 'Their link (it was already made)' : 'Link made'} for ${esc(ownMade.name)}, ${esc(ownMade.period)}</b> — they sign in as <b>${esc(ownMade.username)}</b>:
        <div class="row" style="margin-top:6px"><input readonly id="ofUrl" value="${esc(ownUrl(ownMade.token))}" style="flex:1;min-width:260px"><button class="small" data-copy="${esc(ownMade.token)}">Copy link</button></div>
        <div class="muted" style="margin-top:4px">Next: send it to ${esc(ownMade.name.split(' ')[0])} yourself, by email or WhatsApp. It opens only for them, signed in with their own account. You can open it too, to look (read only).</div></div>` : ''}
    </div>
    <h2 class="step"><span>2</span> Form links <small class="muted">· ${plural(r.links.length, 'link')}</small></h2>
    ${r.links.length ? `<div class="wrap"><table>
      <tr><th>Person</th><th>Month</th><th>Filled in</th><th class="num">Documents</th><th>Last change</th><th></th></tr>
      ${r.links.map(l => `<tr${l.stopped_at ? ' class="muted"' : ''}><td><b>${esc(l.name)}</b><div class="muted">${esc(l.role || 'No KPI role')}${l.dept ? ` · ${esc(l.dept)}` : ''}</div>${l.username ? `<div class="muted">Signs in as ${esc(l.username)}</div>` : '<span class="pill bad">No sign-in account</span>'}</td>
        <td>${esc(l.period)}</td><td style="min-width:150px">${status(l)}<div>${l.filled} of ${l.measures}${bar(l.filled, l.measures)}</div></td>
        <td class="num">${l.files}</td><td>${l.changed_at ? esc(when(l.changed_at)) : '<span class="muted">—</span>'}</td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end">
          ${l.stopped_at ? `<button class="ghost small" data-restart="${l.employee_id}:${l.period_id}">Start again (new link)</button>` : `<button class="small" data-copy="${esc(l.token)}">Copy link</button>`}
          <button class="ghost small" data-ans="${l.id}">${ownOpen === l.id ? 'Hide answers' : 'See answers'}</button>
          ${l.stopped_at ? '' : `<button class="ghost small" data-stop="${l.id}" data-name="${esc(l.name)}">Stop link</button>`}</div></td></tr>
        ${ownOpen === l.id && open ? `<tr class="detail"><td colspan="6">${ownAnswers(open)}</td></tr>` : ''}`).join('')}
    </table></div>` : '<div class="card muted">No form links yet. Make one above.</div>'}`;
  const make = async (employee, period) => {
    try { ownMade = await api('/api/own-links', { method: 'POST', body: { employee, period } }); await ownFormsPage(); $('#ofUrl')?.select(); } catch (e) { fail(e); }
  };
  if ($('#ofGo')) $('#ofGo').onclick = () => { if (!$('#ofP').value) return toast('Pick a person first.', true); make(+$('#ofP').value, +$('#ofM').value); };
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => copyText(ownUrl(b.dataset.copy)));
  document.querySelectorAll('[data-ans]').forEach(b => b.onclick = () => { ownOpen = ownOpen === +b.dataset.ans ? null : +b.dataset.ans; ownFormsPage().catch(fail); });
  document.querySelectorAll('[data-restart]').forEach(b => b.onclick = () => { const [e, p] = b.dataset.restart.split(':'); make(+e, +p); });
  document.querySelectorAll('[data-stop]').forEach(b => b.onclick = async () => {
    if (!await ask(`Stop ${b.dataset.name}'s link?\n\nIt stops working straight away. What they filled in is kept, and you can start it again with a new link.`, { ok: 'Stop the link', danger: true })) return;
    try { await api(`/api/own-links/${b.dataset.stop}`, { method: 'DELETE' }); ownMade = null; toast('Link stopped'); ownFormsPage(); } catch (e) { fail(e); }
  });
}

// (a third tab, Own figures forms: a private link for one person to fill in their own figures — see ownFormsPage)
const peopleTabs = on => `<nav class="subtabs"><a href="#people"${!on ? ' class="on"' : ''}>Staff list</a><a href="#people/lines"${on === 'lines' || on === true ? ' class="on"' : ''}>Reporting lines</a><a href="#people/own"${on === 'own' ? ' class="on"' : ''}>Own figures forms</a></nav>`;
async function peoplePage(tab) {
  if (tab === 'lines') return linesPage();
  if (tab === 'own') return ownFormsPage();
  // from the Dashboard's "People with no JD": the list opens on them
  if (tab === 'norole') { peopleShow = 'none'; peopleQuery = ''; }
  const [list, roles] = await Promise.all([api('/api/people'), api('/api/roles')]);
  const depts = [...new Set(roles.map(r => r.dept))];
  const roleSelect = (sel, attrs) => `<select ${attrs}><option value="">— No KPI role —</option>${depts.map(d => `<optgroup label="${esc(d)}">${roles.filter(r => r.dept === d)
    .map(r => `<option value="${r.id}"${r.id === sel ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
  const noRole = list.filter(p => !p.role_id).length;
  $('#view').innerHTML = `
    ${pageHead('Staff &amp; reporting lines', 'Everyone who can be scored, the KPI role they are scored on, and who they report to. Import HR\'s staff list, then check each person\'s role and manager.')}
    ${peopleTabs()}
    <div class="card imp">
      <h2 class="step"><span>1</span> Import the staff list</h2>
      <p class="muted">An Excel or CSV file with the SFKL / payroll number, name, designation, department, <b>who each person reports to</b> (their manager's SFKL no.) and their <b>work email</b> (staff sign in with a code sent to it), such as HR's payroll export. Only those columns are read: anything else in the file, like ID numbers, is ignored and not saved. People already here are updated, not added twice.</p>
      <div class="row"><label class="btn small">Choose the staff list<input type="file" id="stFile" accept=".xlsx,.csv" hidden></label><a class="btn ghost small" href="/api/people/template">Download a template</a>
        <button class="ghost small" id="addOne" aria-controls="addOneBox">${ICON.plus}Add one person</button><span class="muted" id="addOneHint">e.g. a new joiner, without a file</span></div>
      <div class="add-one" id="addOneBox" hidden>
        <h3>Add one person</h3>
        <div class="row" style="align-items:end">
          <label class="field"><span>SFKL no. <span class="req">*</span></span><input name="staff_no" placeholder="e.g. SFKL0316"></label>
          <label class="field"><span>Full name <span class="req">*</span></span><input name="name" style="min-width:240px"></label>
          <label class="field">Designation<input name="designation" placeholder="their job title" style="min-width:200px"></label>
          <label class="field">Department<select name="department" style="min-width:200px"><option value="">— Pick a department —</option>${depts.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></label>
        </div>
        <div class="row" style="align-items:end">
          <label class="field">KPI role${roleSelect(null, 'name="role_id"')}</label>
          <label class="field">Reports to<input name="boss" list="bossList1" placeholder="Their manager — type a name" style="min-width:240px"></label>
          <datalist id="bossList1">${list.map(p => `<option value="${esc(bossLabel(p))}">`).join('')}</datalist>
          <label class="field">Work email<input name="email" type="email" placeholder="for signing in with a code" style="min-width:230px"></label>
        </div>
        <div class="row"><button class="small" id="addOneGo">Add person</button><button class="ghost small" id="addOneX">Cancel</button></div>
        <p class="muted">Only SFKL no. and name are needed now. The <b>KPI role</b> decides which KPIs they are scored on; <b>Reports to</b> is the manager who enters their figures. Next: they appear in the list below, where you can change anything with Edit.</p>
      </div>
      ${staffMsg}
      <div id="impPrev"></div>
    </div>
    <h2 class="step"><span>2</span> Check everyone's KPI role and manager <small class="muted">· ${plural(list.length, 'person', 'people')}${noRole ? ` · ${noRole} with no KPI role yet` : ''}</small></h2>
    ${list.length ? `<p class="muted">To put several people under one manager: tick them, type the manager's name in the bar that appears, then click <b>Move</b>. Everyone below them moves with them.</p>
      <div class="card movebar" id="moveBar" hidden></div>` : ''}
    ${list.length ? `<div class="card filters"><label class="field">Find<input id="pq" placeholder="Name or SFKL no." value="${esc(peopleQuery)}"></label>
      <label class="field">Show<select id="ps"><option value="">Everyone</option><option value="none"${peopleShow === 'none' ? ' selected' : ''}>No KPI role yet</option>
        <option value="noboss"${peopleShow === 'noboss' ? ' selected' : ''}>No manager yet</option>
        <option value="noemail"${peopleShow === 'noemail' ? ' selected' : ''}>No work email yet</option>
        ${depts.map(d => `<option value="${esc(d)}"${peopleShow === d ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label><span class="muted" id="pn"></span></div>
      <datalist id="bossList2">${list.map(p => `<option value="${esc(bossLabel(p))}">`).join('')}</datalist>
      <div class="wrap"><table><thead><tr><th><input type="checkbox" id="pAll" aria-label="Tick everyone shown"></th><th>SFKL no.</th><th>Name</th><th>Designation</th><th>Department (staff list)</th><th>KPI role</th><th>Reports to</th><th></th></tr></thead><tbody id="plist"></tbody></table></div>`
      : '<div class="card muted">Nobody yet. Import the staff list above, or add people one at a time on a role\'s page.</div>'}`;

  // the list, filtered as you type
  const draw = () => {
    if (!$('#plist')) return;
    const q = peopleQuery.toLowerCase();
    const shown = list.filter(p => (!q || `${p.name} ${p.staff_no || ''} ${p.email || ''}`.toLowerCase().includes(q))
      && (!peopleShow || (peopleShow === 'none' ? !p.role_id : peopleShow === 'noboss' ? !p.reports_to : peopleShow === 'noemail' ? !p.email : p.dept === peopleShow)));
    $('#pn').textContent = `${shown.length} shown`;
    $('#plist').innerHTML = shown.map(p => editingPerson && editingPerson.id === p.id ? personForm(p, p.role_id, 8) : `<tr${picked.has(p.id) ? ' class="picked"' : ''}><td><input type="checkbox" data-pick="${p.id}"${picked.has(p.id) ? ' checked' : ''} aria-label="Tick ${esc(p.name)}"></td><td>${esc(p.staff_no) || '<span class="muted">—</span>'}</td><td><b>${esc(p.name)}</b>${p.email ? `<div class="muted">${esc(p.email)}</div>` : ''}</td>
      <td>${esc(p.designation) || '<span class="muted">—</span>'}</td><td>${esc(p.department) || '<span class="muted">—</span>'}</td>
      <td>${p.role_id ? `<a href="#role/${p.role_id}">${esc(p.role)}</a> <span class="muted">· ${esc(p.dept)}</span>` : '<span class="pill warn">No KPI role yet</span>'}</td>
      <td>${p.boss ? esc(p.boss) : '<span class="muted">—</span>'}${p.direct ? `<div class="muted">${plural(p.direct, 'person reports', 'people report')} to them</div>` : ''}</td>
      <td class="num"><div class="row nowrap" style="justify-content:flex-end"><button class="ghost small" data-pedit="${p.id}">Edit</button><button class="ghost small danger" data-rm="${p.id}">Remove</button></div></td></tr>`).join('')
      || '<tr><td colspan="8" class="muted">Nobody matches.</td></tr>';
    bindPersonEdit(null);
    $('#plist').querySelectorAll('[data-pick]').forEach(c => c.onchange = () => { c.checked ? picked.add(+c.dataset.pick) : picked.delete(+c.dataset.pick); c.closest('tr').classList.toggle('picked', c.checked); drawBar(); });
    $('#pAll').checked = shown.length > 0 && shown.every(p => picked.has(p.id));
    $('#pAll').onchange = e => { shown.forEach(p => e.target.checked ? picked.add(p.id) : picked.delete(p.id)); draw(); };
    drawBar();
  };
  // the "move" bar: shows once someone is ticked (or a manager was picked on Reporting lines)
  const drawBar = () => {
    const bar = $('#moveBar'); if (!bar) return;
    bar.hidden = !picked.size && !moveTo;
    if (bar.hidden) return;
    const names = list.filter(p => picked.has(p.id)).map(p => p.name);
    bar.innerHTML = `<div><b>${picked.size ? `${plural(picked.size, 'person', 'people')} ticked` : 'Tick the people to move'}</b>${picked.size ? ` <span class="muted">${esc(names.slice(0, 5).join(', '))}${names.length > 5 ? ` and ${names.length - 5} more` : ''}</span>` : ''}</div>
      <div class="row" style="align-items:end"><label class="field">Put them under (their manager)<input id="mvTo" list="bossList2" value="${esc(moveTo)}" placeholder="Type the manager's name or SFKL no." style="min-width:280px"></label>
        <button class="small" id="mvGo"${picked.size ? '' : ' disabled'}>Move</button>
        <button class="ghost small" id="mvNone"${picked.size ? '' : ' disabled'} title="They will report to nobody (the top of a line)">Clear their manager</button>
        <button class="ghost small" id="mvX">Untick all</button></div>`;
    $('#mvTo').oninput = e => { moveTo = e.target.value; };
    const move = async boss => {
      try {
        const x = await api('/api/people/reports-to', { method: 'POST', body: { ids: [...picked], boss } });
        toast(boss ? `${plural(x.moved, 'person', 'people')} now report to ${x.boss}` : `${plural(x.moved, 'person', 'people')} now report to nobody`);
        picked = new Set(); moveTo = ''; route();
      } catch (e) { fail(e); }
    };
    $('#mvGo').onclick = () => {
      const t = moveTo.trim(), m = list.find(p => bossLabel(p) === t) || (list.filter(p => p.name.toLowerCase() === t.toLowerCase()).length === 1 ? list.find(p => p.name.toLowerCase() === t.toLowerCase()) : null);
      if (!m) return toast(t ? `"${t}" is not in the staff list — pick the manager from the list as you type.` : 'Type the manager\'s name first.', true);
      if (picked.has(m.id)) return toast(`${m.name} is ticked too — someone can't report to themselves. Untick them first.`, true);
      move(m.id);
    };
    $('#mvNone').onclick = async () => { if (await ask(`Clear the manager of ${plural(picked.size, 'person', 'people')}? They will report to nobody.`)) move(null); };
    $('#mvX').onclick = () => { picked = new Set(); moveTo = ''; draw(); };
  };
  if ($('#pq')) { $('#pq').oninput = e => { peopleQuery = e.target.value; draw(); }; $('#ps').onchange = e => { peopleShow = e.target.value; draw(); }; }
  draw();

  // one person, typed in: "Reports to" is picked as "Name (SFKL no.)", the same as on Edit
  const box = $('#addOneBox'), show = on => { box.hidden = !on; $('#addOne').hidden = $('#addOneHint').hidden = on; if (on) box.querySelector('[name="staff_no"]').focus(); };
  $('#addOne').onclick = () => show(true);
  $('#addOneX').onclick = () => show(false);
  // picking a KPI role fills in its department (the role's department is the only one that fits)
  box.querySelector('[name="role_id"]').onchange = e => { const r = roles.find(x => x.id === +e.target.value); if (r) box.querySelector('[name="department"]').value = r.dept; };
  $('#addOneGo').onclick = async () => {
    const body = {}; box.querySelectorAll('[name]').forEach(el => { body[el.name] = el.value.trim(); });
    const boss = body.boss; delete body.boss;
    if (boss) {
      const m = list.find(x => bossLabel(x) === boss) || (list.filter(x => x.name.toLowerCase() === boss.toLowerCase()).length === 1 ? list.find(x => x.name.toLowerCase() === boss.toLowerCase()) : null);
      if (!m) return toast(`"${boss}" is not in the staff list — pick their manager from the list as you type.`, true);
      body.reports_to = m.id;
    }
    try {
      const x = await api('/api/people/add', { method: 'POST', body });
      toast(`${x.name} added`); peopleQuery = x.staff_no; peopleShow = ''; route();
    } catch (e) { fail(e); }
  };

  // step 1: read the file, then HR checks departments and roles before anything is saved
  const preview = () => {
    const s = staffImport, box = $('#impPrev'); if (!s) { box.innerHTML = ''; return; }
    const keep = new Set(s.keep), inDepts = p => keep.has(p.department);
    const counts = new Map(); s.people.filter(inDepts).forEach(p => { const k = s.keyOf(p.designation); counts.set(k, (counts.get(k) || 0) + 1); });
    const ds = s.designations.filter(d => counts.get(d.key));
    const n = s.people.filter(inDepts).length, withRole = ds.filter(d => d.role_id).reduce((a, d) => a + counts.get(d.key), 0);
    const fieldWords = { reports_to: 'reports to', boss_name: 'manager name', staff_no: 'SFKL no.', name: 'name', first: 'first name', other: 'other names', last: 'surname', designation: 'designation', department: 'department', email: 'work email', email2: 'other email (for anyone with no work email)' };
    box.innerHTML = `<div class="imp-prev">
      <p><b>${esc(s.file)}: ${plural(s.people.length, 'person', 'people')} read.</b> Columns used: ${s.used.map(u => `${esc(u.heading)} → ${fieldWords[u.field]}`).join(', ')}.
        ${s.ignored.length ? `<br>Ignored and not saved: ${s.ignored.map(esc).join(', ')}.` : ''}${s.already ? `<br>${plural(s.already, 'person is', 'people are')} already in the system and will be updated.` : ''}</p>
      ${s.warnings.length ? `<div class="hint">${s.warnings.slice(0, 8).map(w => `<div>⚠ ${esc(w)}</div>`).join('')}${s.warnings.length > 8 ? `<div>… and ${s.warnings.length - 8} more</div>` : ''}</div>` : ''}
      <h3>a. Which departments to import <span class="muted">(as named in the staff list)</span></h3>
      <div class="deptpick">${s.departments.map(d => `<label><input type="checkbox" data-dk="${esc(d.name)}"${keep.has(d.name) ? ' checked' : ''}> ${esc(d.name || '(no department)')} <span class="muted">${d.count}${d.matched ? ` · ${d.matched} matched to a role` : ''}</span></label>`).join('')}</div>
      <h3>b. Check the KPI role for each designation</h3>
      <p class="muted">The KPI role decides which KPIs a person is scored on. Choose "No KPI role" where there is no JD yet: they are still imported, and can be given a role later. Your choices are remembered for the next import.</p>
      <label class="check"><input type="checkbox" id="stMove"${s.moveRoles ? ' checked' : ''}> Also move people already in the system to the KPI role chosen here</label>
      <p class="muted">Left unticked, people already in the system keep the KPI role they have now (their name, department, email and who they report to are still updated); only new people, and people with no KPI role yet, get the role chosen here.</p>
      <div class="wrap"><table><thead><tr><th>Designation</th><th class="num">People</th><th>KPI role</th><th></th></tr></thead><tbody>
        ${ds.map(d => `<tr${d.role_id ? '' : ' class="norole"'}><td><b>${esc(d.designation) || '<span class="muted">(none)</span>'}</b><div class="muted">${d.departments.map(esc).join(', ')}</div></td><td class="num">${counts.get(d.key)}</td>
          <td>${roleSelect(d.role_id, `data-dkey="${esc(d.key)}" aria-label="KPI role for ${esc(d.designation)}"`)}</td><td class="muted">${d.role_id ? HOW_WORDS[d.how] || 'chosen now' : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="row" style="margin-top:10px"><button id="stGo"${n ? '' : ' disabled'}>Import ${plural(n, 'person', 'people')}</button><button class="ghost" id="stX">Cancel</button>
        <span class="muted">${withRole} with a KPI role · ${n - withRole} without</span></div></div>`;
    $('#stMove').onchange = e => { s.moveRoles = e.target.checked; };
    box.querySelectorAll('[data-dk]').forEach(c => c.onchange = () => { s.keep = c.checked ? [...s.keep, c.dataset.dk] : s.keep.filter(x => x !== c.dataset.dk); preview(); });
    box.querySelectorAll('[data-dkey]').forEach(sel => sel.onchange = () => { const d = s.designations.find(x => x.key === sel.dataset.dkey); d.role_id = sel.value ? +sel.value : null; d.how = 'now'; preview(); });
    $('#stX').onclick = () => { staffImport = null; preview(); };
    $('#stGo').onclick = async () => {
      const map = Object.fromEntries(ds.map(d => [d.key, d.role_id || '']));
      try {
        const x = await api('/api/people/import', { method: 'POST', body: { people: s.people, map, departments: s.keep, moveRoles: !!s.moveRoles } });
        staffMsg = `<div class="hint good" role="status"><b>✓ Imported from ${esc(s.file)}:</b> ${plural(x.added, 'person', 'people')} added, ${x.updated} updated${x.unchanged ? `, ${x.unchanged} already up to date` : ''}. ${x.withRole} ${x.withRole === 1 ? 'has' : 'have'} a KPI role${x.noRole ? `, ${x.noRole} ${x.noRole === 1 ? 'has' : 'have'} none yet` : ''}. ${x.emails ? `${plural(x.emails, 'work email')} saved. ` : ''}${x.depts && x.depts.length ? `${plural(x.depts.length, 'department')} added (their JDs can now be imported on Departments &amp; roles): ${x.depts.map(esc).join(', ')}. ` : ''}${x.lines ? `${plural(x.lines, 'reporting line')} set.` : 'No reporting lines in the file — set who each person reports to below (Edit), or add a "Reports to" column with their manager\'s SFKL no.'}</div>${x.warnings?.length ? `<div class="hint">${x.warnings.slice(0, 10).map(w => `<div>⚠ ${esc(w)}</div>`).join('')}${x.warnings.length > 10 ? `<div>… and ${x.warnings.length - 10} more</div>` : ''}</div>` : ''}`;
        staffImport = null; route();
      } catch (e) { fail(e); }
    };
  };
  $('#stFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const r = await fetch('/api/people/read', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await f.arrayBuffer() }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      // start with the departments where at least one designation matched a role
      const keyOf = d => String(d || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
      staffImport = { ...r, file: f.name, keyOf, keep: r.departments.filter(d => d.matched).map(d => d.name) };
      staffMsg = ''; $('#impPrev').previousElementSibling?.classList.contains('hint') && $('#impPrev').previousElementSibling.remove();
      preview(); $('#impPrev').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) { fail(err); }
    e.target.value = '';
  };
  preview();
}

// the reporting lines as a tree: everyone under their manager, at every level. HR changes it here too:
// "Change" next to anyone opens a panel under them: who they report to (Move), and shared teams
// (another manager who looks after the same people). The Shared teams box at the top lists every shared team.
let linesQuery = '', lineEdit = null; // lineEdit: the person whose Change panel is open
async function linesPage() {
  const list = await api('/api/people');
  const byId = new Map(list.map(p => [p.id, p])), kids = new Map();
  for (const p of list) if (p.reports_to && byId.has(p.reports_to)) (kids.get(p.reports_to) || kids.set(p.reports_to, []).get(p.reports_to)).push(p);
  const below = id => (kids.get(id) || []).reduce((a, k) => a + 1 + below(k.id), 0);
  const tops = list.filter(p => (!p.reports_to || !byId.has(p.reports_to)) && kids.has(p.id)).sort((a, b) => below(b.id) - below(a.id));
  const loose = list.filter(p => (!p.reports_to || !byId.has(p.reports_to)) && !kids.has(p.id));
  const q = linesQuery.trim().toLowerCase(), hit = p => q && `${p.name} ${p.staff_no || ''}`.toLowerCase().includes(q);
  const hasHit = p => hit(p) || (kids.get(p.id) || []).some(hasHit);
  const editing = p => lineEdit === p.id || (kids.get(p.id) || []).some(editing);
  // the people under one manager: any set order first (employees.sort_order), then A–Z — the same order as the managers' team lists
  const placed = p => p.sort_order == null ? Infinity : p.sort_order;
  const siblingsOf = id => (kids.get(id) || []).sort((a, b) => placed(a) - placed(b) || a.name.localeCompare(b.name));
  // shared teams: the people with the same team_group
  const groups = new Map();
  for (const p of list) if (p.team_group) (groups.get(p.team_group) || groups.set(p.team_group, []).get(p.team_group)).push(p);
  const partners = p => p.team_group ? groups.get(p.team_group).filter(x => x.id !== p.id) : [];
  const names = xs => xs.map(x => x.name).join(', ').replace(/, ([^,]*)$/, ' and $1');
  // someone who looks after people but can't sign in as a manager
  const leads = p => kids.has(p.id) || !!p.team_group;
  const acctPill = p => !leads(p) || p.account === 'manager' || ['admin', 'hr', 'management'].includes(p.account) ? ''
    : p.account === 'employee' ? ' <span class="pill warn" title="Their account is an employee account, so they can\'t see or enter their team\'s figures. Use Change → Move or Share team once more and it becomes a manager account, or ask the administrator.">Employee account</span>'
    : ' <span class="pill warn" title="Ask the administrator to make them an account on Users &amp; access (Accounts for staff).">No sign-in account</span>';
  const who = p => `<span class="who${hit(p) ? ' hit' : ''}"><b>${esc(p.name)}</b> <span class="muted">${esc(p.staff_no || '')}${p.role ? ` · ${esc(p.role)}` : p.designation ? ` · ${esc(p.designation)}` : ''}</span></span>${acctPill(p)}${p.team_group ? ` <span class="pill info" title="${esc(p.name)} and ${esc(names(partners(p)))} each see, and enter figures for, everyone below any of them">Shares a team with ${esc(names(partners(p)))}</span>` : ''}`;
  const change = p => `<button class="ghost small" data-lchange="${p.id}" aria-expanded="${lineEdit === p.id}">${lineEdit === p.id ? 'Close' : 'Change'}</button>`;
  // the Change panel: who they report to, and the shared team
  const panel = p => {
    const n = below(p.id), boss = byId.get(p.reports_to), ps = partners(p);
    return `<div class="line-edit" role="group" aria-label="Change ${esc(p.name)}">
      <div class="le-part"><h4>Who ${esc(p.name)} reports to</h4>
        <div class="row"><label class="field">Reports to<input id="leBoss" list="bossList3" value="${esc(bossLabel(boss))}" placeholder="Type the manager's name or SFKL no."></label>
          <button class="small" id="leMove">Move</button>${p.reports_to ? '<button class="ghost small" id="leTop">Report to nobody</button>' : ''}</div>
        <p class="muted">${n ? `The ${plural(n, 'person', 'people')} below ${esc(p.name)} move with them.` : 'Nobody is below them.'}</p></div>      <div class="le-part"><h4>Shared team</h4>
        ${ps.length ? `<p>${esc(p.name)} looks after the same people as ${esc(names(ps))}. <button class="ghost small" id="leLeave">Take ${esc(p.name)} out of the shared team</button></p>` : ''}
        <div class="row"><label class="field">${ps.length ? 'Add someone else who' : `Someone else who`} looks after the same people as ${esc(p.name)}<input id="leWith" list="bossList3" placeholder="Type a manager's name or SFKL no."></label>
          <button class="small" id="leShare">Share the team</button></div>
        <p class="muted">For two or more managers side by side, e.g. two team leaders of the same agents. Each of them then sees, and enters figures for, everyone below any of them. Who each person reports to stays the same.</p></div>
    </div>`;
  };
  const node = (p, depth) => {
    const ks = siblingsOf(p.id);
    if (!ks.length) return `<li><div class="tree-row">${who(p)} ${change(p)}</div>${lineEdit === p.id ? panel(p) : ''}</li>`;
    const open = editing(p) || (q ? hasHit(p) : depth < 3);
    return `<li><details${open ? ' open' : ''}><summary>${who(p)} <span class="pill">${plural(below(p.id), 'person', 'people')} below</span>
      <button class="ghost small" data-under="${p.id}">+ Put people under them</button> ${change(p)}</summary>${lineEdit === p.id ? panel(p) : ''}<ul>${ks.map(k => node(k, depth + 1)).join('')}</ul></details></li>`;
  };
  const shared = [...groups.values()].filter(g => g.length > 1);
  $('#view').innerHTML = `${pageHead('Staff &amp; reporting lines', 'Who reports to whom. A manager sees their own scores and everyone below them; never anyone above or beside them, unless they share a team.')}
    ${peopleTabs('lines')}
    ${!list.length ? '<div class="card muted">Nobody yet. Import the staff list on the Staff list tab first.</div>' : `
    <datalist id="bossList3">${list.map(p => `<option value="${esc(bossLabel(p))}">`).join('')}</datalist>
    <section class="card shared-teams" aria-labelledby="stH"><h2 id="stH">Shared teams <small class="muted">· ${shared.length}</small></h2>
      <p class="muted">Managers who look after the same people. Each of them sees, and enters figures for, everyone below any of them. To make one, click <b>Change</b> next to a manager in the tree below.</p>
      ${shared.length ? `<ul class="st-list">${shared.map(g => `<li><span class="st-people">${g.sort((a, b) => a.name.localeCompare(b.name)).map(m => `<span class="fo-chip">${esc(m.name)}${acctPill(m)} <button type="button" class="link" data-lleave="${m.id}" aria-label="Take ${esc(m.name)} out of this shared team" title="Take them out of this shared team">✕</button></span>`).join('')}</span>
        <span class="muted">${plural(new Set(g.flatMap(m => { const all = [], walk = id => (kids.get(id) || []).forEach(k => { all.push(k.id); walk(k.id); }); walk(m.id); return all; })).size, 'person', 'people')} between them</span></li>`).join('')}</ul>` : ''}
    </section>
    <div class="card filters"><label class="field">Find someone<input id="lq" placeholder="Name or SFKL no." value="${esc(linesQuery)}"></label>
      <span class="muted">${plural(tops.length, 'line', 'lines')} · ${plural(list.length - loose.length, 'person', 'people')} in a line · ${plural(loose.length, 'person', 'people')} not in a line yet</span>
      <button class="ghost small" id="lOpen">Open all</button><button class="ghost small" id="lShut">Close all</button></div>
    ${tops.length ? `<ul class="tree">${tops.map(p => node(p, 0)).join('')}</ul>`
      : '<div class="card">No reporting lines yet. Add a "Reports to" column to the staff list and import it, or use <b>Change</b> / the Staff list tab to set them.</div>'}
    ${loose.length ? `<details class="add"${(q && loose.some(hit)) || loose.some(p => p.id === lineEdit) ? ' open' : ''}><summary>Not in a reporting line yet (${loose.length}) — nobody reports to them and they report to nobody</summary>
      <ul class="tree flat">${loose.sort((a, b) => a.name.localeCompare(b.name)).map(p => `<li><div class="tree-row">${who(p)} <button class="ghost small" data-under="${p.id}">+ Put people under them</button> ${change(p)}</div>${lineEdit === p.id ? panel(p) : ''}</li>`).join('')}</ul></details>` : ''}`}`;
  if ($('#lq')) $('#lq').onchange = e => { linesQuery = e.target.value; route(); };
  if ($('#lq')) $('#lq').onkeydown = e => { if (e.key === 'Enter') { linesQuery = e.target.value; route(); } };
  if ($('#lOpen')) $('#lOpen').onclick = () => document.querySelectorAll('.tree details').forEach(d => { d.open = true; });
  if ($('#lShut')) $('#lShut').onclick = () => document.querySelectorAll('.tree details').forEach(d => { d.open = false; });
  // "+ Put people under them": back to the staff list, with this manager already in the move bar
  document.querySelectorAll('[data-under]').forEach(b => b.onclick = e => {
    e.preventDefault();
    moveTo = bossLabel(byId.get(+b.dataset.under)); picked = new Set(); peopleShow = 'noboss'; location.hash = '#people';
    toast(`Tick the people who report to ${byId.get(+b.dataset.under).name}, then click Move`);
  });
  // Change: one panel at a time; the page is drawn again with it open under that person
  document.querySelectorAll('[data-lchange]').forEach(b => b.onclick = e => {
    e.preventDefault();
    lineEdit = lineEdit === +b.dataset.lchange ? null : +b.dataset.lchange;
    route().then(() => { const x = $('.line-edit'); if (x) { x.scrollIntoView({ block: 'nearest' }); ($('#leBoss') || x).focus(); } });
  });
  // a name typed (or picked from the list) → the person
  const typed = t => { t = t.trim(); const l = t.toLowerCase(), same = list.filter(p => p.name.toLowerCase() === l);
    return list.find(p => bossLabel(p) === t) || list.find(p => p.staff_no && p.staff_no.toLowerCase() === l) || (same.length === 1 ? same[0] : null); };
  const madeMgr = x => x.promoted && x.promoted.length ? ` ${names(x.promoted.map(name => ({ name })))} can now sign in as a manager.` : '';
  const done = msg => { lineEdit = null; toast(msg); route(); };
  const p = byId.get(lineEdit);
  if (p && $('#leMove')) {
    $('#leMove').onclick = async () => {
      const t = $('#leBoss').value, m = typed(t);
      if (!m) return toast(t.trim() ? `"${t.trim()}" is not in the staff list — pick the manager from the list as you type.` : 'Type the manager\'s name first.', true);
      if (m.id === p.reports_to) return toast(`${p.name} already reports to ${m.name}.`, true);
      try { const x = await api('/api/people/reports-to', { method: 'POST', body: { ids: [p.id], boss: m.id } }); done(`${p.name} now reports to ${x.boss}.${madeMgr(x)}`); } catch (e) { fail(e); }
    };
    if ($('#leTop')) $('#leTop').onclick = async () => {
      if (!await ask(`${p.name} will report to nobody: the top of a line${below(p.id) ? `, with the ${plural(below(p.id), 'person', 'people')} below them` : ''}. Their manager will no longer see them.`, { ok: 'Report to nobody' })) return;
      try { await api('/api/people/reports-to', { method: 'POST', body: { ids: [p.id], boss: null } }); done(`${p.name} now reports to nobody.`); } catch (e) { fail(e); }
    };
    $('#leShare').onclick = async () => {
      const t = $('#leWith').value, m = typed(t);
      if (!m) return toast(t.trim() ? `"${t.trim()}" is not in the staff list — pick them from the list as you type.` : 'Type the other manager\'s name first.', true);
      try { const x = await api('/api/people/share', { method: 'POST', body: { id: p.id, with: m.id } }); done(`Shared team: ${names(x.members.map(name => ({ name })))} now look after the same people.${madeMgr(x)}`); } catch (e) { fail(e); }
    };
    $('#leWith').onkeydown = e => { if (e.key === 'Enter') $('#leShare').click(); };    $('#leBoss').onkeydown = e => { if (e.key === 'Enter') $('#leMove').click(); };
  }
  // taking someone out of a shared team (in the panel, or ✕ in the Shared teams box)
  const leave = async id => {
    const m = byId.get(id), ps = partners(m);
    if (!await ask(`Take ${m.name} out of the shared team? They will see only the people below them again${ps.length === 1 ? `, and ${ps[0].name} only theirs` : ''}.`, { ok: 'Take them out' })) return;
    try { const x = await api('/api/people/share/' + id, { method: 'DELETE' }); done(`${x.name} is no longer in a shared team.`); } catch (e) { fail(e); }
  };
  if (p && $('#leLeave')) $('#leLeave').onclick = () => leave(p.id);
  document.querySelectorAll('[data-lleave]').forEach(b => b.onclick = () => leave(+b.dataset.lleave));
}

// ---------- manager view (#manager, #manager/DEPT): a department manager says where each KPI's figures come from ----------
// No login yet — the link is opened directly. Answers save the moment they are picked.
// a system or an Excel sheet shows as "coming later" until reading from them is built
const CHOICES = [
  ['system', 'From a work system', 'e.g. the IT Helpdesk, SavBill'],
  ['excel', 'From an Excel sheet', 'a tracker your team keeps'],
  ['manual', 'Entered manually', 'someone enters it each month'],
  ['unsure', 'Not sure yet', 'HR will follow up']
];
// what happens next, shown under the choice once it is picked
const AFTER = {
  manual: 'Each month you (or HR) enter each person\'s figure and a note of the evidence, under <b>2. Submit this month\'s figures</b>.',
  unsure: 'Saved. This KPI is now on HR\'s follow-up list — they will get in touch to find out where its figure comes from.'
};

// the departments whose "where figures come from" a manager answers: those HR gave them, and those their team's roles are in
const srcDeptsOf = () => ME.role === 'manager' ? [...new Set([...ME.depts, ...(ME.jdDepts || [])])] : ME.depts;
async function managerPick() {
  let depts = await api('/api/manager');
  // a manager: every department in their menu (the server's list has only the ones HR gave them; the others without counts)
  if (ME.role === 'manager') { const have = new Map(depts.map(d => [d.name, d])); depts = srcDeptsOf().sort().map(n => have.get(n) || { name: n }); }
  if (ME.role === 'manager' && depts.length === 1) return location.replace(`#manager/${encodeURIComponent(depts[0].name)}`);
  if (!depts.length) { $('#view').innerHTML = `<div class="card">${ME.role === 'manager' ? 'No department has been given to you yet, or it has no KPIs yet. Ask the administrator.' : 'No department has KPIs yet.'}</div>`; return; }
  $('#view').innerHTML = `
    <div class="mgr-intro">
      <h1>Choose your department</h1>
      <p class="lead">${ME.role === 'manager' ? 'These are the departments you look after.' : 'Pick a department to see its KPIs.'} You confirm where each KPI's figures come from, then submit the figures each month.</p></div>
    <div class="dept-grid">${depts.map(d => `<a class="dept-card" href="#manager/${encodeURIComponent(d.name)}"><b>${esc(d.name)}</b>
      ${d.kpis != null ? `<span class="muted">${d.answered} of ${d.kpis} KPIs answered</span>${bar(d.answered, d.kpis)}` : '<span class="muted">Your team\'s roles in it</span>'}<span class="go">Open →</span></a>`).join('')}</div>`;
  if (ME.role === 'manager') myNav('src:'); // the sidebar, with "Where figures come from" lit up
}

async function managerPage(deptName, tab, periodId, roleId = null) {
  const r = await api(`/api/manager?dept=${encodeURIComponent(deptName)}`); // ?dept=: a name with "/" in the path is refused online (see server.js)
  if (tab === 'figures') return managerFigures(r, periodId, roleId);
  if (tab === 'targets') return ME.role === 'manager' ? location.replace('#srcdocs') : srcDocsPage(r.dept);
  const kpis = new Map(r.kpis.map(k => [k.id, k]));
  const roles = [...new Set(r.kpis.map(k => k.role_id))].map(id => r.kpis.filter(k => k.role_id === id));
  const fixCount = r.kpis.reduce((a, k) => a + k.measures.filter(m => m.status === 'Not agreed').length, 0);
  const srcBase = `#manager/${encodeURIComponent(r.dept)}`, one = roleId ? roles.find(ks => ks[0].role_id === roleId) : null;
  const sourceSelect = (k, kind) => `<option value="">— choose —</option>${r.dataSources.filter(s => s.kind === kind).map(s => `<option value="${s.id}"${s.id === k.source_id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}
    <option value="other"${!k.source_id && k.source_other ? ' selected' : ''}>Something else — I'll type its name</option>`;
  // "An Excel sheet": the manager uploads the sheet they keep, from their own computer (or picks one the department already uploaded)
  const sheetBlock = k => {
    const cur = k.data_from === 'excel' ? r.dataSources.find(s => s.id === k.source_id && s.kind === 'excel') : null;
    const others = r.dataSources.filter(s => s.kind === 'excel' && s.file_name && s.dept === r.dept && s.id !== cur?.id);
    return `<div class="which sheet"${k.data_from === 'excel' ? '' : ' hidden'}>
      <span>${cur ? `✓ Your sheet: <b>${esc(cur.name)}</b>${cur.file_name ? ` <span class="muted">(${esc(cur.file_name)})</span>` : ''}` : '<b>Upload the Excel sheet your team keeps these figures in</b> <span class="muted">(.xlsx, .xls or .csv). Each month you then fill in a short figures sheet from it.</span>'}</span>
      <label class="btn ${cur ? 'ghost ' : ''}small">${cur ? 'Upload a newer or different sheet' : 'Upload from this computer'}<input type="file" data-w="file" accept=".xlsx,.xlsm,.xls,.csv" hidden></label>
      ${others.length ? `<label class="muted">or use one already uploaded <select data-w="pick"><option value="">— choose —</option>${others.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>` : ''}
    </div>`;
  };
  // calculations HR did not agree: what HR said, and a button to change it (the same questions HR answers)
  const fixBlock = k => {
    const bad = k.measures.filter(m => m.status === 'Not agreed'), back = k.measures.filter(m => m.status === 'Edited' && m.hr_comment);
    if (!bad.length && !back.length) return '';
    return `<div class="mk-fix">
      ${bad.map(m => `<div class="fix-item bad"><b>⚠ HR did not agree with how this KPI is worked out</b>
        <div>Now: ${esc(m.formula || m.name)} <span class="muted">· target ${targetOf(m)} · ${esc(m.rule)}</span></div>
        <div class="hr-said">HR says: “${esc(m.hr_comment)}”</div>
        <div class="fix-form" data-for="${m.id}" hidden></div>
        ${r.limited ? '<div class="muted">HR, or the manager HR gave this department to, changes it.</div>' : `<button class="small" data-fix="${m.id}">Change how it is worked out</button>`}</div>`).join('')}
      ${back.map(m => `<div class="fix-item sent"><b>✓ Sent back to HR</b> — you changed “${esc(m.formula || m.name)}” after HR's comment. HR will check it again.</div>`).join('')}
    </div>`;
  };
  const card = k => `<div class="mk${k.data_from ? ' answered' : ''}${k.measures.some(m => m.status === 'Not agreed') ? ' needsfix' : ''}" data-k="${k.id}">
      <div class="mk-head"><span class="kno">${k.no}</span><b>${esc(k.name)}</b><span class="muted">${k.weight == null ? '' : pct(k.weight)}</span><span class="saved" hidden>✓ Saved</span></div>
      ${k.target ? `<div class="muted mk-target">Target: ${esc(k.target)}</div>` : ''}
      ${fixBlock(k)}
      <div class="q">Where does the figure for this KPI come from each month?</div>
      <div class="choices">${CHOICES.map(([v, label, hint]) => isLive(v)
        ? `<button type="button" class="choice${k.data_from === v ? ' on' : ''}" data-from="${v}" aria-pressed="${k.data_from === v}">${label}<small>${hint}</small></button>`
        : `<button type="button" class="choice later" disabled title="Coming later — for now enter the figure manually">${label}<small>Coming later — enter it manually for now</small></button>`).join('')}</div>
      <div class="which sys"${k.data_from === 'system' ? '' : ' hidden'}><label>Which system?
        <select data-w="id">${k.data_from === 'system' ? sourceSelect(k, 'system') : ''}</select></label>
        <input data-w="other" placeholder="Type its name, then press Enter" value="${esc(k.source_other)}"${k.data_from === 'system' && !k.source_id && k.source_other ? '' : ' hidden'}></div>
      ${sheetBlock(k)}
      <div class="which after"${AFTER[k.data_from] ? '' : ' hidden'}>${AFTER[k.data_from] || ''}</div>
    </div>`;
  $('#view').innerHTML = `
    <div class="mgr-intro">
      <h1>${esc(r.dept)}</h1>${mgrTabs(r.dept, 'sources')}
      <p class="lead">For each KPI, pick where its figures come from each month. Your answer is saved as soon as you pick it. If you don't know, pick <b>Not sure yet</b> and HR will follow up.</p></div>
    ${fixCount ? `<div class="hint bad">⚠ <b>HR did not agree with how ${plural(fixCount, 'calculation')} ${fixCount === 1 ? 'is' : 'are'} worked out.</b> ${one ? 'Find the red card' + (fixCount === 1 ? '' : 's') + ' below' : 'Open the role marked in red'}, read what HR says, and click <b>Change how it is worked out</b>.</div>` : ''}
    <div class="card mgr-progress"><b id="mProg"></b><div id="mBar"></div>
      <label class="muted"><input type="checkbox" id="mOnly"> Only show the KPIs I haven't answered</label></div>
    <div id="mList">${one
      // one role: its KPI cards, as before
      ? `<div class="row fr-back"><a class="btn ghost small" href="${srcBase}">← All roles in ${esc(r.dept)}</a>
          <label class="field">Role<select id="srRole">${roles.map(ks => `<option value="${ks[0].role_id}"${ks[0].role_id === roleId ? ' selected' : ''}>${esc(ks[0].role)}</option>`).join('')}</select></label></div>
        <section class="mgr-role"><h2>${esc(one[0].role)} <span class="muted">· ${one.length} KPI${one.length === 1 ? '' : 's'}</span></h2>${one.map(card).join('')}</section>`
      // every role in one list: how many of its KPIs are answered, and click to open it
      : `<section class="panel"><div class="section-head"><h2>Roles <span class="count">${roles.length}</span></h2><span class="muted">Click a role to answer where each of its KPIs' figures come from</span></div>
        <div class="wrap"><table class="fr-roles"><tr><th>Role</th><th class="num">KPIs</th><th>Answered</th><th>Needs you</th><th></th></tr>
        ${roles.map(ks => { const n = ks.filter(k => k.data_from).length, bad = ks.reduce((a, k) => a + k.measures.filter(m => m.status === 'Not agreed').length, 0), unsure = ks.filter(k => k.data_from === 'unsure').length;
          return `<tr class="fr-row${n === ks.length && !bad ? ' done' : ''}" data-role="${ks[0].role_id}" tabindex="0" role="link" aria-label="Open ${esc(ks[0].role)}"><td><b>${esc(ks[0].role)}</b></td><td class="num">${ks.length}</td>
            <td>${bar(n, ks.length)}<span class="muted">${n} of ${ks.length}</span></td>
            <td>${bad ? `<span class="pill bad">HR did not agree with ${plural(bad, 'calculation')}</span> ` : ''}${n < ks.length ? `<span class="pill warn">${plural(ks.length - n, 'KPI')} to answer</span> ` : ''}${unsure ? `<span class="pill plain">${unsure} not sure yet</span>` : ''}${n === ks.length && !bad && !unsure ? '<span class="pill ok">✓ All answered</span>' : ''}</td>
            <td class="num"><a class="btn small" href="${srcBase}/role/${ks[0].role_id}">Open →</a></td></tr>`; }).join('')}</table></div></section>`}</div>
    <p class="muted mgr-foot">Questions? Ask HR.${r.limited ? ` Showing the ${esc(r.dept)} roles your team is in.` : ' <a href="#manager">Change department</a>'}</p>`;

  const progress = () => {
    const n = r.kpis.filter(k => k.data_from).length;
    $('#mProg').textContent = n === r.kpis.length ? `All ${n} KPIs answered — thank you!` : `${n} of ${r.kpis.length} KPIs answered`;
    $('#mBar').innerHTML = bar(n, r.kpis.length);
  };
  progress();
  $('#mOnly').onchange = e => $('#mList').classList.toggle('only-open', e.target.checked);
  if ($('#srRole')) $('#srRole').onchange = e => { location.hash = `${srcBase.slice(1)}/role/${e.target.value}`; };
  bindRoleRows(id => `${srcBase.slice(1)}/role/${id}`);

  const saved = el => {
    const k = kpis.get(+el.dataset.k);
    el.classList.toggle('answered', !!k.data_from);
    const s = el.querySelector('.saved'); s.hidden = false; clearTimeout(s._t); s._t = setTimeout(() => { s.hidden = true; }, 2500);
    progress();
  };
  const save = async (el, body) => {
    const k = kpis.get(+el.dataset.k);
    try {
      await api(`/api/kpi/${k.id}/source`, { method: 'PUT', body });
      Object.assign(k, { data_from: body.data_from, source_id: body.source_id || null, source_other: body.source_other || null });
      saved(el);
    } catch (e) { fail(e); }
  };
  const showSheet = (el, k) => { el.querySelector('.sheet').outerHTML = sheetBlock(k); };
  const uploadSheet = async (el, file) => {
    const k = kpis.get(+el.dataset.k);
    try {
      const src = await fetch(`/api/kpi/${k.id}/sheet?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer() }).then(x => x.json());
      if (src.error) throw new Error(src.error);
      r.dataSources = r.dataSources.filter(s => s.id !== src.id).concat({ id: src.id, name: src.name, kind: 'excel', file_name: src.file_name, uploaded_at: src.uploaded_at, dept: src.dept });
      Object.assign(k, { data_from: 'excel', source_id: src.id, source_other: null });
      showSheet(el, k); saved(el); toast(`Uploaded ${file.name}`);
    } catch (e) { fail(e); }
  };
  document.querySelectorAll('.mk').forEach(el => {
    const k = kpis.get(+el.dataset.k), which = el.querySelector('.which.sys'), sel = el.querySelector('[data-w="id"]'), other = el.querySelector('[data-w="other"]');
    el.querySelectorAll('.choice').forEach(b => b.onclick = () => {
      const v = b.dataset.from;
      el.querySelectorAll('.choice').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      which.hidden = v !== 'system';
      showSheet(el, { ...k, data_from: v === 'excel' ? 'excel' : null });
      const after = el.querySelector('.after'); after.innerHTML = AFTER[v] || ''; after.hidden = !AFTER[v];
      if (v === 'system') {
        // ask which system; saved once they pick it
        sel.innerHTML = sourceSelect(k.data_from === 'system' ? k : {}, 'system');
        other.hidden = sel.value !== 'other';
        sel.focus();
      } else if (v !== 'excel') save(el, { data_from: v });
      // an Excel sheet is saved once it is uploaded or picked
    });
    sel.onchange = () => {
      other.hidden = sel.value !== 'other';
      if (sel.value === 'other') return other.focus();
      if (sel.value) save(el, { data_from: 'system', source_id: +sel.value });
    };
    other.onchange = () => { if (other.value.trim()) save(el, { data_from: 'system', source_other: other.value.trim() }); };
    other.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); other.blur(); } };
    // the sheet part is redrawn after each upload, so listen on the card
    el.addEventListener('change', async e => {
      if (e.target.matches('[data-w="file"]') && e.target.files[0]) uploadSheet(el, e.target.files[0]);
      if (e.target.matches('[data-w="pick"]') && e.target.value) { await save(el, { data_from: 'excel', source_id: +e.target.value }); showSheet(el, k); }
    });
  });

  // "Change how it is worked out": the questions open in the card; saving sends it back to HR to check again
  document.querySelectorAll('[data-fix]').forEach(b => b.onclick = () => {
    const id = +b.dataset.fix, m = r.kpis.flatMap(k => k.measures).find(x => x.id === id), box = document.querySelector(`.fix-form[data-for="${id}"]`);
    box.innerHTML = `${measureForm(m)}<div class="row"><button class="small danger" data-send="${id}">Send back to HR</button><button class="ghost small" data-unfix="${id}">Cancel</button></div>`;
    box.hidden = false; b.hidden = true;
    bindMeasureForm(box.querySelector('.mform'));
    box.querySelector('.mform input').focus();
    box.querySelector('[data-unfix]').onclick = () => { box.hidden = true; box.innerHTML = ''; b.hidden = false; };
    box.querySelector('[data-send]').onclick = async () => {
      const body = {}; box.querySelectorAll('.mform [name]').forEach(el => { body[el.name] = el.value; });
      try {
        await api(`/api/measure/${id}`, { method: 'PUT', body });
        toast('Sent back to HR to check');
        const kId = b.closest('.mk').dataset.k;
        await managerPage(deptName, tab, periodId);
        document.querySelector(`.mk[data-k="${kId}"]`)?.scrollIntoView({ block: 'center' });
      } catch (e) { fail(e); }
    };
  });
}

// manager view, part 2: this month's figures for every role in the department (the same panel HR uses)
// a manager's or employee's own menu: the departments they set up KPIs for, their team's figures and scores, their own scorecard
// in the order of the month: overview, 1. figures and evidence, 2. scores and the comments B–D, their own scorecard, then the one-off set-up
const myNav = active => {
  const t = [];
  // in the order the work is done: set-up once, then each month 1. sources of target → figures → evidence, 2. scores and comments
  if (ME.role === 'manager') t.push(['#team', 'Overview', 'home']);
  if (ME.role === 'manager' && (ME.jdDepts || ME.depts).length) t.push(['#team/jds', 'Set-up: Team JDs', 'jds']);
  if (ME.role === 'manager' && ME.team.length) t.push(['#team/pickjd', 'Set-up: Pick a JD for my people', 'pickjd']);
  // where each KPI's figures come from (by hand, an Excel sheet, a system): the departments HR gave them, and those their team's roles are in
  const srcDepts = srcDeptsOf();
  // many departments (17 Dec 2026: the CEO had 14 menu items): one item, which opens the list of departments
  if (srcDepts.length > 3) t.push(['#manager', 'Set-up: where figures come from', 'src:']);
  else t.push(...srcDepts.map(d => [`#manager/${encodeURIComponent(d)}`, `Set-up: where figures come from${srcDepts.length > 1 ? ` · ${d}` : ''}`, `src:${d}`]));
  if (ME.team.length || ME.depts.length) t.push(['#srcdocs', 'Upload sources of target', 'srcdocs']);
  if (ME.team.length) t.push(['#team/figures', '1. Sources of target, figures & evidence', 'figures'], ['#team/scores', '2. Scores & comments (B–D)', 'scores']);
  if (ME.person) t.push(['#mine/figures', 'My figures & evidence', 'myfigs'], ['#mine', 'My scorecard & self-reflection (A)', 'mine']);
  if (ME.approver) t.push(['#revisions', 'KPI revisions to approve', 'revisions']); // Process Owner, HOD or CEO (lib/revisions.js)
  if (t.length) t.push(['#help', 'Help', 'help']); // always the last tab, so everyone can find the guide
  // drawn in the sidebar on the left (#mSide), not as tabs along the top
  mgrSide(t.length > 1 ? t : [], active);
  return '';
};
// the sidebar of a manager or employee: the same items, grouped — set-up once, every month, me — with the page you are on lit up
const SIDE_ICONS = { home: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z', pickjd: 'M9 7a3 3 0 1 0 0 .01M3 20a6 6 0 0 1 12 0M16 11l2 2 4-4', jds: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 13h6M9 17h6', src: 'M4 5h16M4 12h10M4 19h6M17 15l3 3-3 3',
  srcdocs: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 14l2 2 4-4', figures: 'M4 20V4h16v16zM8 9h8M8 13h8M8 17h4', scores: 'M3 21h18M5 11h3v7H5zM10.5 6h3v12h-3zM16 9h3v9h-3z',
  mine: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c.8-4 4-6 8-6s7.2 2 8 6', revisions: 'M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M8.5 15l2 2 4-4', myfigs: 'M4 20V4h16v16zM8 9h8M8 13h5M15 15l2 2 3-4', help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9a2.4 2.4 0 1 1 3.4 2.2c-.9.4-1.2.9-1.2 1.8M12 17h.01' };
function mgrSide(items, active) {
  const el = $('#mSide'); if (!el) return;
  document.body.classList.toggle('has-mside', items.length > 0);
  if (!items.length) { el.innerHTML = ''; return; }
  // the same groups as the admin menu: what is set up once, what is done every month, and their own scorecard
  const GROUPS = [['m-setup', '1 · Set-up (once)', k => ['jds', 'pickjd', 'srcdocs'].includes(k) || k.startsWith('src:')], ['m-month', '2 · Every month', k => ['figures', 'scores'].includes(k)], ['m-me', '3 · My own scorecard', k => k === 'mine' || k === 'myfigs']];
  const link = ([href, label, k]) => `<a href="${href}" data-mnav="${esc(k)}"${k === active || (k === 'src:' && String(active || '').startsWith('src:')) ? ' class="on" aria-current="page"' : ''}><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${SIDE_ICONS[k.startsWith('src:') ? 'src' : k] || SIDE_ICONS.home}"/></svg>${esc(label.replace(/^Set-up: /, '').replace(/^\d\. /, '').replace(/^./, c => c.toUpperCase()))}${k === 'revisions' && ME.approvals ? `<span class="side-badge bad" title="${plural(ME.approvals, 'revision')} waiting for your approval">${ME.approvals}</span>` : ''}</a>`;
  const closed = navClosed(), loose = items.filter(([, , k]) => !GROUPS.some(([, , f]) => f(k)));
  el.innerHTML = `<a class="brand" href="#"><img src="logo.png" alt="Savanna Fibre"><span><b>Savanna Fibre</b><small>KPI &amp; Performance · v1.1</small></span></a>
    <nav class="nav" aria-label="My menu">${loose.filter(([, , k]) => k === 'home').map(link).join('')}
      ${GROUPS.map(([g, title, f]) => { const its = items.filter(([, , k]) => f(k)); if (!its.length) return '';
        const shut = closed.includes(g) && !its.some(([, , k]) => k === active);
        return `<div class="nav-group${shut ? ' closed' : ''}" data-group="${g}"><button type="button" class="nav-gh" aria-expanded="${!shut}">${title}</button><div class="nav-items">${its.map(link).join('')}</div></div>`; }).join('')}
      ${loose.filter(([, , k]) => k !== 'home').map(link).join('')}</nav>`;
  // folding a group is remembered on this computer, like the admin menu
  followRefresh();
  el.querySelectorAll('.nav-group').forEach(g => { const b = g.querySelector('.nav-gh');
    b.onclick = () => { const shut = !g.classList.contains('closed'); g.classList.toggle('closed', shut); b.setAttribute('aria-expanded', String(!shut));
      const l = navClosed().filter(x => x !== g.dataset.group); navSave(shut ? [...l, g.dataset.group] : l); }; });
}
const myHead = (title, active, lead) => `<div class="mgr-intro"><h1>${title}</h1>${myNav(active)}${lead ? `<p class="lead">${lead}</p>` : ''}</div>`;
// the people below a manager, by role, for this month's figures (the server leaves out the manager themselves).
// A manager with people further down opens on the ones who report straight to them; "Everyone below you" shows the rest too.
async function teamFigures(periodId, who, roleId = null) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  const roles = await rolesFor(periodId);
  const direct = ME.direct || [], split = teamSplit(), all = !split || who === 'all';
  const mineOnly = r => ME.person && r.id === ME.person.role_id && r.people === 1; // only themselves in it: nothing for them to enter
  const rs = roles.filter(r => !mineOnly(r) && (all || r.direct));
  const base = `#team/figures/${periodId || ''}${all && split ? '/all' : ''}`;
  // Edit scorecard on the Overview: straight to that person's role
  if (figFocus && !roleId && rs.some(r => r.id === figFocus)) { const f = figFocus; figFocus = null; return location.replace(`${base}/role/${f}`); }
  const one = roleId ? rs.find(r => r.id === roleId) : null;
  const order = 'Click a role, then work down each KPI: <b>1</b> source of target → <b>2</b> figures → <b>3</b> evidence.';
  const lead = all ? `Each month, for the ${plural(ME.team.length, 'person', 'people')} below you in the reporting line. ${order} When someone sends their own figures (My figures &amp; evidence), approve, change or send them back on that KPI. Your own figures go to your manager.`
    : `The ${plural(direct.length, 'person', 'people')} who ${direct.length === 1 ? 'reports' : 'report'} straight to you. ${order} For the others below you, pick <b>Everyone below you</b>.`;
  const show = split ? whoSwitch(`#team/figures/${periodId || ''}${one ? `/role/${one.id}` : ''}`, `#team/figures/${periodId || ''}/all${one ? `/role/${one.id}` : ''}`, all, 'Whose figures to show') : '';
  // own figures people sent, still to answer: the box at the top (on the list of roles) and a pill on each role's row
  const openP = periods.find(p => p.id === periodId), appr = openP && !openP.closed && rs.length ? await api(`/api/team/approvals?period=${periodId}`).catch(() => []) : [];
  const apprRole = new Map(); for (const x of appr) if (all || x.direct) apprRole.set(x.roleId, (apprRole.get(x.roleId) || 0) + x.kpis.length);
  $('#view').innerHTML = `${myHead('Sources of target, figures &amp; evidence', 'figures', lead)}
    ${!periods.length ? '<div class="card">HR has not opened a month yet.</div>' : !rs.length ? `<div class="card">${all ? 'Nobody below you has a KPI role yet. Ask HR.' : 'Nobody who reports straight to you has a KPI role yet. Ask HR, or pick <b>Everyone below you</b>.'}</div>`
      : `<div class="card filters scope-bar"><label class="field">Month<select id="mP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('')}</select></label>${show}</div>
      ${closedNote(periods.find(p => p.id === periodId))}
      ${one ? '' : approvalsBox(appr, periodId)}
      <div class="fig-tabs" role="tablist" aria-label="Which KPIs to show">${FIG_TABS.map(([t, label, hint]) =>
        `<button type="button" class="link ftab" role="tab" data-ftab="${t}" aria-selected="${figTab === t}" title="${hint}">${label} <span class="n" data-fcount="${t}">…</span></button>`).join('')}</div>
      ${one ? `<div class="row fr-back"><a class="btn ghost small" href="${base}">← All roles</a>
          <label class="field">Role<select id="tfRole">${rs.map(r => `<option value="${r.id}"${r.id === one.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label></div>`
        : '<div class="tab-note-row"><p class="muted tab-note">Click a role to open its KPIs. The numbers on the tabs count KPIs, role by role: one KPI covers everyone in that role.</p></div>'}
      ${one ? '<div id="tfNext"></div>' : ''}
      <p class="tab-none" id="figNone" hidden></p>
      ${one ? '' : `<section class="panel"><div class="wrap"><table class="fr-roles"><tr><th>Role</th><th class="num">People</th><th>KPIs done</th><th>Still missing</th><th></th></tr>
        ${rs.map(r => `<tr class="fr-row" data-role="${r.id}" tabindex="0" role="link" aria-label="Open ${esc(r.name)}"><td><b>${esc(r.name)}</b> <span class="dept-tag">${esc(r.dept)}</span></td><td class="num">${r.people}</td>
          <td data-sum="${r.id}"><span class="muted">Loading…</span></td><td data-miss="${r.id}"></td><td class="num"><a class="btn small" href="${base}/role/${r.id}">Open →</a></td></tr>`).join('')}</table></div></section>`}
      <div class="figs show-${figTab}"${one ? '' : ' hidden'}>${(one ? [one] : rs).map(r => `<section class="mgr-role" data-role="${r.id}">${one ? `<h2>${esc(r.name)} <span class="dept-tag">${esc(r.dept)}</span></h2>` : ''}
        <div data-collect="${r.id}"><div class="muted">Loading…</div></div></section>`).join('')}</div>`}`;
  if (!periods.length || !rs.length) return;
  $('#mP').onchange = e => { location.hash = `team/figures/${e.target.value}${all && split ? '/all' : ''}${one ? `/role/${one.id}` : ''}`; };
  if ($('#tfRole')) $('#tfRole').onchange = e => { location.hash = `${base.slice(1)}/role/${e.target.value}`; };
  bindRoleRows(id => `${base.slice(1)}/role/${id}`);
  // Pending / Done: every KPI is drawn, the tab only hides the other kind, so saving never has to reload the page
  const panels = [...document.querySelectorAll('[data-collect]')];
  const total = t => panels.every(p => p.dataset[t] != null) ? panels.reduce((a, p) => a + +p.dataset[t], 0) : null;
  const recount = () => {
    for (const [t] of FIG_TABS) { const el = document.querySelector(`[data-fcount="${t}"]`); if (el) el.textContent = total(t) ?? '…'; }
    const none = $('#figNone'); if (none) { none.hidden = total(figTab) !== 0; none.textContent = FIG_NONE[figTab]; none.classList.toggle('neutral', figTab === 'done'); } // the whole tab is empty: say so
    // roles with nothing on this tab are hidden: the first one still showing loses its top line
    const roles = [...document.querySelectorAll('.figs > .mgr-role')];
    // (decided from the counts, not by measuring the page, which is slow on a long page)
    const shows = r => { const p = r.querySelector('[data-collect]'); return !p || p.dataset[figTab] == null || +p.dataset[figTab] > 0; };
    roles.forEach(r => r.classList.remove('first-shown')); roles.find(shows)?.classList.add('first-shown');
    // each role's row, while it is closed: how far it has got, and what is missing
    for (const el of panels) {
      const d = el.dataset, sum = document.querySelector(`[data-sum="${el.dataset.collect}"]`), kpis = +d.pending + +d.done;
      if (!sum || d.pending == null) continue;
      // the list: a role with nothing on this tab is left out
      const tr = sum.closest('tr'); if (tr) tr.hidden = +d[figTab] === 0;
      const miss = document.querySelector(`[data-miss="${el.dataset.collect}"]`);
      sum.innerHTML = !kpis ? '<span class="muted">Nothing to fill in</span>' : `<span class="rs-prog"><span><b>${d.done} of ${kpis}</b> KPIs done</span>${bar(+d.done, kpis)}</span>`;
      if (one && $('#tfNext')) $('#tfNext').innerHTML = kpis && !+d.pending ? `<div class="hint good cm-next">✓ All figures and evidence are in for ${esc(one.name)}. <b>Next: write your comments B and C</b> (read their self-reflection, A, if they have written it). <a class="btn small" href="#team/scores/${periodId}" data-stabgo="pending">Write comments →</a></div>` : '';
      const sent = apprRole.get(+el.dataset.collect) || 0; // KPIs their people sent themselves, waiting for an answer
      if (miss) miss.innerHTML = !kpis ? '' : d.locked ? '<span class="pill bad">🔒 Locked — the JD needs 3 to 5 KPIs adding up to 100%</span>' : `${sent ? `<span class="pill info">📝 ${plural(sent, 'KPI')} sent — waiting for your approval</span>` : ''}${+d.targets ? `<span class="pill bad">${plural(+d.targets, 'KPI')} — source of target missing</span>` : ''}${+d.figures ? `<span class="pill warn">${plural(+d.figures, 'KPI')} — figures missing</span>` : ''}${+d.evidence ? `<span class="pill ev-miss">${plural(+d.evidence, 'KPI')} — evidence missing</span>` : ''}${!+d.pending ? '<span class="pill ok">✓ All done</span>' : ''}`;
    }
  };
  document.querySelectorAll('[data-ftab]').forEach(b => b.onclick = () => {
    figTab = b.dataset.ftab;
    document.querySelectorAll('[data-ftab]').forEach(x => x.setAttribute('aria-selected', x === b));
    $('.figs').className = `figs show-${figTab}`;
    recount();
  });
  panels.forEach(el => collectPanel(el, periodId, +el.dataset.collect, { manager: true, only: all ? null : direct, onDraw: recount }).catch(e => { el.innerHTML = `<div class="card">${esc(e.message)}</div>`; Object.assign(el.dataset, { pending: 0, done: 0, figures: 0, evidence: 0 }); recount(); }));
}
let figTab = 'pending'; // My team's figures opens on what is still to do; the choice is kept while moving around the app
let figFocus = null;    // Edit scorecard: the role to show once the page has loaded (Pending if anything is left in it, else Done)
// the tabs: Pending = everything still to do; Figures missing and Evidence missing are the two parts of it
const FIG_TABS = [['pending', 'Pending', 'figures or evidence still missing'], ['figures', 'Figures missing', 'KPIs with figures still to fill in'],
  ['evidence', 'Evidence missing', 'figures are in, but the document they came from is not attached'], ['done', 'Done', 'figures and evidence in']];
const FIG_NONE = { pending: '✓ Nothing pending: every KPI is done for this month.', figures: '✓ No figures missing: every figure is in.',
  evidence: '✓ No evidence missing: every KPI with its figures in has its document attached.', done: 'No KPI is done yet this month.' };
// a manager's first page: the month at a glance for the people below them, the one thing to do next, and their own score
// The manager's month as steps, in the order the work is done. Each says what to do in plain words, how far it has got, and links to where it is done.
// Set-up (once, for the departments HR gave them): A. JDs, B. where each KPI's figures come from. Every month: 1. sources of target, 2. figures & evidence, 3. comments & scores.
// Follow up: everything that is wrong (errors) or still to do for the manager, one line per role or department, each with the button that fixes it
function mgrFollowItems(r) {
  const p = r.period, P = p ? p.id : '', open = p && !p.closed, bad = [], todo = [];
  // KPI revisions waiting for their approval (Process Owner, HOD or CEO)
  if (ME.approvals) todo.push({ where: 'KPI revisions', sub: 'Waiting for your approval', what: `<b>${plural(ME.approvals, 'KPI revision')}</b> waiting for you to approve or send back.`, go: ['#revisions', 'Approve →'] });
  // only HR uploads JDs: a line manager sees what is wrong in them and tells HR (the button opens the JD on Team JDs)
  const jdFix = () => null, ASK = 'Ask HR to upload a corrected JD';
  // the JDs of their departments
  for (const d of r.jds || []) for (const x of d.roles) {
    if (x.manual) { todo.push({ where: x.name, sub: d.dept, what: 'No JD uploaded yet for this role — HR uploads it.', go: ['#team/jds', 'Team JDs →'] }); continue; }
    if (x.problem) bad.push({ where: x.name, sub: d.dept, what: esc(x.problem), go: ['#team/jds', 'See the JD →'], note: ASK });
    // HR's rule: 3 to 5 KPIs adding up to 100% — until then the role's figures and scorecards are locked (from November 2026)
    const ruleBad = [x.kpis < 3 || x.kpis > 5 ? `has <b>${plural(x.kpis, 'KPI')}</b> — HR's JD template allows 3 to 5` : '', x.kpis && !sameAs100(x.total || 0) ? `its KPI weights add up to <b>${n1(x.total || 0)}%</b>, not 100%` : ''].filter(Boolean);
    if (ruleBad.length) bad.push({ where: x.name, sub: d.dept, what: r.rule && !r.rule.applies ? `⚠ The JD ${ruleBad.join(', and ')}. From <b>${monthName(r.rule.from)}</b> this role will be locked unless HR uploads a corrected JD before then.`
      : `🔒 The JD ${ruleBad.join(', and ')}. You can't fill in this role's figures or scorecards until HR uploads a corrected JD.`, go: ['#team/jds', 'See the JD →'], note: ASK });
    if (x.check && x.check.missing) bad.push({ where: x.name, sub: d.dept, what: `The JD is missing ${plural(x.check.missing, 'thing')} HR's JD template asks for: ${esc(x.check.items.filter(i => !i.ok && i.level === 'missing').map(i => i.text).slice(0, 4).join(', '))}${x.check.missing > 4 ? '…' : ''}.`, go: ['#team/jds', 'See the JD →'], note: ASK });
  }
  // people below them with no JD: the line manager or HOD picks one (Pick a JD for my people)
  if (r.noJd) todo.push({ where: 'Job descriptions', sub: plural(r.noJd, 'person', 'people'), what: `The system is not sure which JD <b>${plural(r.noJd, 'person', 'people')}</b> in your team ${r.noJd === 1 ? 'belongs' : 'belong'} to, so they have no KPIs and no scorecard. Pick their JD, or send them to HR.`, go: ['#team/pickjd', 'Pick their JD →'] });
  // people below them who have not yet read and agreed to their JD (asked when they sign in, and again when HR changes it)
  const notAgreed = (r.jdAcks || []).filter(x => x.state === 'not' || x.state === 'old');
  if (notAgreed.length) todo.push({ where: 'Job descriptions', sub: plural(notAgreed.length, 'person', 'people'),
    what: `Not yet read and agreed to their JD: ${esc(notAgreed.slice(0, 5).map(x => x.name).join(', '))}${notAgreed.length > 5 ? ` +${notAgreed.length - 5}` : ''}. They are asked when they next sign in.`, go: ['#team/jds', 'See who →'] });
  // set-up of their departments
  for (const d of r.depts) {
    if (d.notAgreed) bad.push({ where: d.name, sub: 'Where figures come from', what: `HR did not agree ${plural(d.notAgreed, 'calculation')}. Change ${d.notAgreed === 1 ? 'it' : 'them'} and send back.`, go: [`#manager/${encodeURIComponent(d.name)}`, 'Fix calculations →'] });
    if (d.unsourced) todo.push({ where: d.name, sub: 'Where figures come from', what: `Say how the figures come in for ${plural(d.unsourced, 'KPI')}.`, go: [`#manager/${encodeURIComponent(d.name)}`, 'Answer →'] });
  }
  // sources of target, role by role: the JD names none / the document is not uploaded / the section does not check out
  const byRole = new Map();
  for (const g of (r.sources && r.sources.gaps) || []) { if (!byRole.has(g.roleId)) byRole.set(g.roleId, []); byRole.get(g.roleId).push(g); }
  for (const [roleId, gs] of byRole) {
    const role = gs[0].role, dept = gs[0].dept, nos = list => list.map(g => g.no).join(', ');
    const empty = gs.filter(g => !g.jd && !g.monthly), upload = gs.filter(g => g.jd && g.docs.length), wrong = gs.filter(g => g.jd && !g.docs.length && g.level === 'bad'), other = gs.filter(g => !empty.includes(g) && !upload.includes(g) && !wrong.includes(g));
    if (empty.length) bad.push({ where: role, sub: dept, what: `The JD's <b>Source of target</b> column is empty for KPI ${nos(empty)}. The document and section (e.g. IT SOP v1.8, section 3.1.1) have to be added to the JD. Their figures stay locked until then.`, go: jdFix(dept) || [`#team/figures/${P}/role/${roleId}`, 'See the KPIs →'], note: ASK });
    for (const g of wrong) bad.push({ where: role, sub: dept, what: `KPI ${g.no} ${esc(g.name)}: ${esc(g.text || 'the source of target in the JD could not be confirmed')}`, go: jdFix(dept) || [`#team/figures/${P}/role/${roleId}`, 'See the KPI →'], note: ASK });
    if (upload.length) { const docs = [...new Set(upload.flatMap(g => g.docs))];
      todo.push({ where: role, sub: dept, what: `Upload ${docs.map(x => `<b>${esc(x)}</b>`).join(', ')} — named in the JD for KPI ${nos(upload)}.`, go: ['#srcdocs', 'Upload →'] }); }
    if (other.length) todo.push({ where: role, sub: dept, what: `Source of target still to give for KPI ${nos(other)}${other.some(g => g.monthly) ? ' (this month\'s target document)' : ''}.`, go: [`#team/figures/${P}/role/${roleId}`, 'Give it →', 'figures'] });
  }
  // KPIs their people filled in themselves (My figures & evidence), waiting for an answer: approve, change or send back
  const ow = r.ownWaiting || [];
  if (p && open && ow.length) {
    const who = [...new Set(ow.map(x => x.employee))].map(id => (r.people.find(x => x.id === id) || {}).name).filter(Boolean);
    todo.unshift({ where: 'Figures sent to you', sub: plural(who.length, 'person', 'people'), what: `${plural(ow.length, 'KPI')} with their own figures and evidence, waiting for you to approve, change or send back: ${esc(who.slice(0, 5).map(n => n.split(' ')[0]).join(', '))}${who.length > 5 ? ` +${who.length - 5}` : ''}.`, go: [`#team/figures/${P}/all`, 'Check them →', 'pending'] });
  }
  // this month: figures, evidence and comments, role by role (names listed)
  if (p) {
    const roles = new Map();
    for (const x of r.people.filter(x => x.of)) { if (!roles.has(x.roleId)) roles.set(x.roleId, []); roles.get(x.roleId).push(x); }
    const names = l => esc(l.slice(0, 4).map(x => x.name.split(' ')[0]).join(', ')) + (l.length > 4 ? ` +${l.length - 4}` : '');
    for (const [roleId, ps] of roles) {
      const role = ps[0].role, figs = ps.filter(x => x.filled < x.of && !x.srcGap), ev = ps.filter(x => x.filled === x.of && x.noEvidence);
      // B and C: after the employee's self-reflection (A); D: the HOD (the line manager's own manager) after the line manager has signed
      const ready = x => x.comments && x.comments.needed && !x.srcGap && x.filled === x.of && x.comments.signed;
      const mine = x => !(ME.direct && ME.direct.length) || ME.direct.includes(x.id); // B and C: their own line manager only
      const cm = ps.filter(x => ready(x) && mine(x) && !x.comments.manager && !x.comments.signed.manager);
      const sg = ps.filter(x => ready(x) && mine(x) && x.comments.manager && !x.comments.signed.manager);
      const hd = ps.filter(x => ready(x) && ME.person && x.comments.hodId === ME.person.id && x.comments.signed.manager && !x.comments.signed.hod);
      if (open && figs.length) todo.push({ where: role, sub: `${plural(figs.length, 'person', 'people')}`, what: `Figures still missing for ${names(figs)} (${plural(figs.reduce((a, x) => a + x.of - x.filled, 0), 'figure')}).`, go: [`#team/figures/${P}/role/${roleId}`, 'Enter figures →', 'figures'] });
      if (open && ev.length) todo.push({ where: role, sub: `${plural(ev.length, 'person', 'people')}`, what: `Evidence not attached for ${names(ev)}.`, go: [`#team/figures/${P}/role/${roleId}`, 'Attach evidence →', 'evidence'] });
      if (cm.length) todo.push({ where: role, sub: `${plural(cm.length, 'person', 'people')}`, what: `All figures are in for ${names(cm)} — write your comments B and C (you don't have to wait for their self-reflection, A).`, go: [`#team/scores/${P}`, 'Write comments →', null, 'pending'] });
      if (open && sg.length) todo.push({ where: role, sub: `${plural(sg.length, 'person', 'people')}`, what: `Comments B and C saved as a draft — submit them for ${names(sg)} (that is your signature).`, go: [`#team/scores/${P}`, 'Submit →', null, 'pending'] });
      if (open && hd.length) todo.push({ where: role, sub: `${plural(hd.length, 'person', 'people')}`, what: `As HOD, write D (your recommendation) for ${names(hd)}: their line manager has signed B and C.`, go: [`#team/scores/${P}/all`, 'Write D →', null, 'pending'] });
    }
  }
  return { bad, todo, n: bad.length + todo.length };
}
// the box itself, at the top of the Overview (as on HR's Overview)
const mgrFollow = r => followBox(mgrFollowItems(r), r.period ? esc(r.period.label) : '', 'you', { fold: teamSplit() });
// "Waiting for your approval" (17 Dec 2026, asked for the CEO): everyone below this manager who sent their own figures that
// nobody has answered yet, one line each. Their direct reports first (theirs to approve); people further down wait for their
// own line manager and are folded away (anyone above may approve them too). GET /api/team/approvals; list = its answer.
function approvalsBox(list, periodId) {
  if (!list || !list.length) return '';
  const mine = list.filter(x => x.direct), rest = list.filter(x => !x.direct);
  const day = at => at ? esc(fmtDay(at)) : '';
  const go = x => `#team/figures/${periodId}${teamSplit() && !x.direct ? '/all' : ''}/role/${x.roleId}`;
  const rows = (l, boss) => `<div class="wrap"><table class="appr-t"><tr><th>Person</th><th>KPI role</th><th>KPIs sent</th><th>Sent</th>${boss ? '<th>Line manager</th>' : ''}<th></th></tr>
    ${l.map(x => `<tr><td><b>${esc(x.name)}</b>${x.staff_no ? `<div class="muted">${esc(x.staff_no)}</div>` : ''}</td><td>${esc(x.role || '')}</td>
      <td><b>${x.kpis.length} of ${x.of}</b><div class="muted">${x.kpis.map(k => { const nm = String(k.name || '').split(/:\s/)[0], cut = nm.length > 70 ? nm.slice(0, 68).replace(/\s+\S*$/, '') + '…' : nm;
        return `<span title="${esc(k.name)}">KPI ${k.no} ${esc(cut)}</span>`; }).join('<br>')}</div></td><td class="muted">${day(x.sent)}</td>
      ${boss ? `<td>${esc(x.boss || '')}</td>` : ''}<td class="num"><a class="btn small${x.direct ? '' : ' ghost'}" href="${go(x)}" data-figtab="pending">${x.direct ? 'Check &amp; approve →' : 'Open →'}</a></td></tr>`).join('')}</table></div>`;
  return `<section class="card appr-box${mine.length ? ' has-mine' : ''}" aria-labelledby="apH"><div class="section-head"><h2 id="apH">📝 Waiting for your approval <span class="count">${mine.length}</span></h2></div>
    ${mine.length ? `<p class="muted">${plural(mine.length, 'person', 'people')} who ${mine.length === 1 ? 'reports' : 'report'} to you sent their own figures and evidence. Open each one, check the figures and the documents, then <b>approve</b>, <b>change &amp; approve</b> or <b>send back</b> with a reason. A figure counts on their scorecard only once it is approved.</p>${rows(mine)}`
      : '<p class="muted">✓ Nobody who reports straight to you is waiting for an answer.</p>'}
    ${rest.length ? `<details class="appr-more"><summary>Further down: ${plural(rest.length, 'person', 'people')} waiting for their own line manager <span class="count">${rest.reduce((a, x) => a + x.kpis.length, 0)} KPIs</span></summary>
      <p class="muted">Their line manager approves these. You can approve them too if you need to.</p>${rows(rest, true)}</details>` : ''}</section>`;
}
// HR and the administrator: the same Follow up as a line manager's, for every department — what is wrong in the JDs and in the
// sources of target (errors), and the source documents the JDs name that nobody has uploaded yet. This month's figures,
// evidence, comments and signatures are on the Dashboard's cards just below, so they are not repeated here.
// a role's notes from the JD check (warnings) — less the Job Title / Document Title one when the role is named after a placeholder
// such as "[Job Title]": that is already an error in the Follow up box
const placeholderName = n => /\[[^\]]*\]/.test(n || '') || /^\s*(job|document|position)\s+title\s*$/i.test(n || '');
const jdNotes = r => (r.issues || []).filter(i => i.level === 'warn' && !(placeholderName(r.name) && /^Job Title says/.test(i.text))).map(i => i.text);
function hrFollowItems(pre, acks, sum) {
  const bad = [], todo = [], docs = new Map();
  // KPI revisions (lib/revisions.js): waiting for this person's approval, then HR's own part in each open request
  if (ME.approvals) todo.push({ where: 'KPI revisions', sub: 'Waiting for your approval', what: `<b>${plural(ME.approvals, 'KPI revision')}</b> waiting for you to approve or send back.`, go: ['#revisions', 'Approve →'] });
  for (const x of (acks && acks.revisions) || []) {
    const what = x.status === 'returned' ? '↩ Sent back by an approver: upload a corrected JD, then send it again.' : x.status === 'draft' ? (x.file ? 'The revised JD is uploaded: send it for approval.' : 'Upload the revised JD.')
      : x.status === 'approved' ? (x.itSent ? 'Fully approved and sent to IT: put it into the system.' : `Fully approved: send it to IT.${x.itError ? ` ${esc(x.itError)}` : ''}`) : null;
    if (what) (x.status === 'returned' ? bad : todo).push({ where: x.role, sub: `KPI revision ${x.no} · ${x.dept}`, what, go: [`#revisions`, 'Open →'] });
  }
  // someone signed their scorecard but does NOT agree with the rating: escalated to HR, who follows it up and replies (lib/review.js)
  for (const x of (acks && acks.escalations) || []) bad.push({ where: x.name, sub: `${x.month} scorecard${x.role ? ` · ${x.role}` : ''}`,
    what: `✕ <b>Does not agree with their ${esc(x.month)} rating</b> (signed ${esc(fmtDay(x.at))}${x.appeal_by ? `; may appeal until ${esc(x.appeal_by)}` : ''}): “${esc(x.reason || '')}”. Follow it up and write HR's reply on the scorecard, or sign it as it is.`, go: [`#card/${x.period}/${x.roleId}/${x.employee}`, 'Follow up →'] });
  // someone does NOT agree with their JD: HR replies on the role page, or uploads a corrected JD (lib/jdack.js)
  for (const x of (acks && acks.disagreed) || []) bad.push({ where: x.name, sub: `Does not agree with the JD · ${x.role || ''}`,
    what: `✕ <b>Does not agree with their JD</b> (${esc(fmtDay(x.at))}): “${esc(x.reason || '')}”. Reply to them, or upload a corrected JD.`, go: [`#role/${x.roleId}`, 'Reply →'] });
  // people (with an account) who have not yet read and agreed to their role's JD — asked when they sign in (lib/jdack.js)
  for (const x of (acks && acks.roles) || []) todo.push({ where: x.name || 'Role', sub: 'Job description',
    what: `${plural(x.not + x.old + (x.replied || 0), 'person', 'people')} not yet read and agreed to this JD${x.old ? ` (${x.old} asked again because the JD changed)` : ''}${x.replied ? ` (${x.replied} reading it again after your reply)` : ''}. They are asked when they next sign in.`, go: [`#role/${x.roleId}`, 'See who →'] });
  // people on the staff list with no JD (no KPI role): their department's new JD is not uploaded yet, or it is in but did not
  // match their designation — then HR picks their role on Staff & reporting lines
  // people a HOD or line manager sent to HR (Pick a JD for my people): not in their department, or none of its JDs fits
  { const by = new Map(); for (const x of (acks && acks.sentToHr) || []) { const k = x.department || 'No department'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    for (const [d, l] of by) todo.push({ where: d, sub: 'Sent to HR by their HOD', what: `<b>${plural(l.length, 'person', 'people')}</b> sent to you: ${l.slice(0, 4).map(x => `${esc(x.name)} (${esc(x.designation || '—')}) — ${x.why === 'notmine' ? '<b>not in this department</b>' : 'no JD fits'}`).join('; ')}${l.length > 4 ? ` +${l.length - 4}` : ''}. Pick their JD or correct their department.`, go: ['#people', 'Staff list →'] }); }
  for (const g of (acks && acks.noJd) || []) todo.push({ where: g.dept, sub: 'People with no JD', what: `<b>${plural(g.n, 'person', 'people')}</b> with no JD yet: ${esc(g.designations.slice(0, 4).map(x => `${x.d}${x.c > 1 ? ` (${x.c})` : ''}`).join(', '))}${g.designations.length > 4 ? ` +${g.designations.length - 4} more designations` : ''}. Upload their JD, or pick their role on Staff &amp; reporting lines if it is already in.`, go: ['#people/norole', 'See who →'] });
  for (const r of pre) {
    const nos = l => l.map(k => k.no).join(', '), total = r.kpis.reduce((a, k) => a + (k.weight || 0), 0), ch = r.jd.check, out = [];
    // the JD's job title was left as the template's placeholder ("[Job Title]"): the role shows under that name (lib/issues.js)
    if (/\[[^\]]*\]/.test(r.name) || /^\s*(job|document|position)\s+title\s*$/i.test(r.name)) out.push(`The job title in the JD${r.jd.file ? ` <b>${esc(r.jd.file)}</b>` : ''} was left as the template placeholder "${esc(r.name)}" — fill in the real job title in the JD, then replace it`);
    // HR's rule: 3 to 5 KPIs adding up to 100% (lib/kpirules.js); a role that breaks it is locked for the open month
    if (r.rule && !r.rule.ok) out.push(`${r.rule.locked ? '🔒 ' : ''}It has <b>${plural(r.rule.kpis, 'KPI')}</b>${r.rule.kpis < r.rule.min || r.rule.kpis > r.rule.max ? ` — HR's JD template allows ${r.rule.min} to ${r.rule.max}` : ''}${!sameAs100(r.rule.total) ? `, and its weights add up to <b>${n1(r.rule.total)}%</b>, not 100%` : ''}${r.rule.locked ? ` — its figures and scorecards are locked for ${esc(r.period ? r.period.label : 'this month')} until a corrected JD is uploaded` : r.rule.from ? ` — from <b>${monthName(r.rule.from)}</b> it will be locked unless a corrected JD is uploaded` : ''}`);
    else if (r.kpis.length && !sameAs100(total)) out.push(`The KPI weights add up to <b>${n1(total)}%</b>, not 100% — nobody in this role can get a final score`);
    if (r.jd.file && ch && ch.missing) out.push(`The JD is missing ${plural(ch.missing, 'thing')} HR's JD template asks for: ${esc(ch.items.filter(i => !i.ok && i.level === 'missing').map(i => i.text).slice(0, 3).join(', '))}${ch.missing > 3 ? '…' : ''}`);
    // sources of target: only for roles with people in them, in months that need them (from November 2026)
    const need = r.people ? r.kpis.filter(k => k.tdoc && k.tdoc.needed && !k.tdoc.ok) : [];
    const empty = need.filter(k => !k.tdoc.jdSource && !k.tdoc.monthly);
    if (empty.length) out.push(`The JD's <b>Source of target</b> column is empty for KPI ${nos(empty)} — their figures stay locked until it names the document and section`);
    for (const k of need) {
      const c = k.tdoc.src; if (!k.tdoc.jdSource || !c) continue;
      const miss = (c.cites || []).filter(x => !x.doc).map(x => x.name);
      if (miss.length) { for (const d of miss) { if (!docs.has(d)) docs.set(d, []); docs.get(d).push(`${r.name} KPI ${k.no}`); } continue; }
      if (c.level === 'bad') out.push(`KPI ${k.no} ${esc(k.name)}: ${esc(c.text || 'the source of target in the JD could not be confirmed')}`);
    }
    if (out.length) bad.push({ where: r.name, sub: `${r.dept}${r.people ? ` · ${plural(r.people, 'person', 'people')}` : ' · nobody in it yet'}`, what: out.join('<br>'), go: [`#role/${r.id}`, 'Open the role →'] });
  }
  for (const [d, where] of docs) todo.push({ where: d, sub: 'Source document', what: `Named in the JD as the source of target for ${esc(where.slice(0, 4).join('; '))}${where.length > 4 ? ` and ${where.length - 4} more` : ''} — not uploaded yet, so those KPIs stay locked.`, go: ['#srcdocs', 'Upload →'] });
  // notes on the JDs (lib/check.js warnings: the same Document Reference in two JDs, a target changed after its calculation was
  // agreed…): they do not stop scores, but HR follows them up too — one row per role (sum = /api/summary)
  for (const d of (sum && sum.depts) || []) for (const r of d.roles || []) {
    const notes = jdNotes(r);
    if (notes.length) todo.push({ where: r.name, sub: `${d.name} · Notes on the JD`, what: notes.map(esc).join('<br>'), go: [`#role/${r.id}`, 'Open the role →'] });
  }
  return { bad, todo, n: bad.length + todo.length };
}
// the Follow up box (a line manager's Overview, HR's and the administrator's Dashboard): errors to fix, then what is still to do
// fold: a manager with people further down (17 Dec 2026: the CEO's Overview was 100+ lines long) — each list shows its first
// FOLD_AT lines, the rest behind "Show the other N"
const FOLD_AT = 5;
function followBox(f, lbl, who = 'you', { fold = false } = {}) {
  if (!f.n) return `<section class="follow-ok" aria-label="Follow up"><span class="pill ok">✓ Nothing to follow up</span> <span class="muted">Nothing is wrong and nothing is waiting for ${who}${lbl ? ` for ${lbl}` : ''}.</span></section>`;
  const row = x => `<tr><td><b>${esc(x.where)}</b>${x.sub ? `<div class="muted">${esc(x.sub)}</div>` : ''}</td><td>${x.what}${x.note ? ` <span class="muted">· ${x.note}</span>` : ''}</td>
    <td class="num">${x.go ? `<a class="btn ghost small" href="${x.go[0]}"${x.go[2] ? ` data-figtab="${x.go[2]}"` : ''}${x.go[3] ? ` data-stabgo="${x.go[3]}"` : ''}>${x.go[1]}</a>` : ''}</td></tr>`;
  const head0 = h => `<tr><th>${h}</th><th>What to do</th><th></th></tr>`;
  const table = (list, head) => fold && list.length > FOLD_AT + 1
    ? `<div class="wrap"><table>${head0(head)}${list.slice(0, FOLD_AT).map(row).join('')}</table></div>
      <details class="fu-more"><summary>Show the other ${list.length - FOLD_AT}</summary><div class="wrap"><table>${head0(head)}${list.slice(FOLD_AT).map(row).join('')}</table></div></details>`
    : `<div class="wrap"><table>${head0(head)}${list.map(row).join('')}</table></div>`;
  return `<section class="follow-urgent" id="mgrFollow" aria-labelledby="fuH">
    <div class="fu-head"><h2 id="fuH"><span class="fu-flag" aria-hidden="true">!</span>Follow up <span class="count">${f.n}</span></h2>${f.bad.length ? `<span class="pill bad">${plural(f.bad.length, 'error')} to fix</span>` : ''}${f.todo.length ? `<span class="pill warn">${f.todo.length} still to do</span>` : ''}</div>
    ${f.bad.length ? `<h3 class="follow-h">Errors to fix <span class="count">${f.bad.length}</span></h3><p class="muted">Something is wrong and has to be corrected — until then the KPIs it touches cannot be scored.</p>${table(f.bad, 'Role or department')}` : ''}
    ${f.todo.length ? `<h3 class="follow-h">Still to do${lbl ? ` · ${lbl}` : ''} <span class="count">${f.todo.length}</span></h3>${table(f.todo, 'Role or department')}` : ''}</section>`;
}
// the count on the sidebar's Overview, on every page: red when there is an error, amber when something is only still to do
let FOLLOW = null, followAt = 0;
function followBadge(f) {
  if (f) { FOLLOW = { n: f.n, bad: f.bad.length }; followAt = Date.now(); }
  const a = document.querySelector(ME?.role === 'manager' ? '#mSide a[data-mnav="home"]' : '.side:not(.mside) a[data-nav="home"]'); if (!a) return;
  a.querySelector('.side-badge')?.remove();
  if (FOLLOW && FOLLOW.n) a.insertAdjacentHTML('beforeend', `<span class="side-badge${FOLLOW.bad ? ' bad' : ''}" title="${FOLLOW.n} to follow up${FOLLOW.bad ? ` — ${FOLLOW.bad} error${FOLLOW.bad === 1 ? '' : 's'}` : ''}">${FOLLOW.n}</span>`);
}
// (a line manager: their own team and departments; HR and the administrator: every department's JDs and sources of target)
function followRefresh() {
  const mgr = ME?.role === 'manager';
  if (!(mgr || can.hr()) || Date.now() - followAt < 120000) return followBadge();
  followAt = Date.now();
  (mgr ? api('/api/team/summary').then(mgrFollowItems) : Promise.all([api('/api/cycle/pre'), api('/api/jdacks/outstanding').catch(() => null), api('/api/summary').catch(() => null)]).then(([pre, acks, sum]) => hrFollowItems(pre, acks, sum))).then(followBadge).catch(() => {});
}
function mgrSteps(r, { p, lbl, missing, k, c, setup, deptHash, src, cm }) {
  const steps = [], P = p ? p.id : '', open = p && !p.closed;
  const jdRoles = (r.jds || []).flatMap(d => d.roles), jdIn = jdRoles.filter(x => !x.manual).length;
  const jdBad = jdRoles.filter(x => !x.manual && ((x.check && x.check.missing) || !sameAs100(x.total || 0) || x.problem)).length;
  const acks = r.jdAcks || [], ackOk = acks.filter(x => x.state === 'agreed').length, ackOf = acks.filter(x => x.state !== 'nojd').length;
  if (jdRoles.length || (r.jds || []).length) steps.push({ tag: 'Set-up A', title: 'Your team\'s JDs',
    how: 'Check the JD of each role in your team. Each person reads their own JD and clicks <b>I agree</b> when they sign in. If a JD is wrong, tell HR.',
    state: jdRoles.length && jdIn === jdRoles.length && !jdBad && ackOk === ackOf ? 'done' : 'waiting',
    wait: jdBad || jdIn < jdRoles.length ? '⏳ Waiting for HR' : '⏳ Waiting for your team', // HR corrects JDs and people agree: nothing here holds up the next step
    facts: [`<b>${jdIn}</b> of ${plural(jdRoles.length, 'role')} have a JD`, jdBad ? `<span class="bad-t">${plural(jdBad, 'JD')} to correct</span> — tell HR` : jdIn ? '✓ all match the template' : '',
      ackOf ? `<b>${ackOk}</b> of ${plural(ackOf, 'person', 'people')} agreed to their JD` : ''],
    go: [['#team/jds', 'See the JDs']] });
  if (r.depts.length) steps.push({ tag: 'Set-up B', title: 'How each KPI\'s figures come in',
    how: 'Once only: for each KPI, choose how its figures come in — <b>typed in by hand</b>, an <b>Excel sheet</b>, or <b>counted by a system</b> (e.g. helpdesk tickets).',
    state: setup.notAgreed ? 'bad' : setup.unsourced ? 'todo' : 'done',
    facts: [setup.unsourced ? `<b>${setup.unsourced}</b> KPI${setup.unsourced === 1 ? '' : 's'} to answer` : '✓ every KPI answered', setup.notAgreed ? `<span class="bad-t">HR did not agree ${plural(setup.notAgreed, 'calculation')}</span>` : ''],
    go: [[deptHash, setup.notAgreed ? 'Fix calculations' : 'Answer']] });
  if (r.teamSize && p) {
    steps.push({ tag: 'Step 1', title: 'Sources of target',
      how: src.needed ? 'Upload the document each target comes from (SOP, SLA or policy), then on each KPI pick it and write the section, e.g. <b>IT SOP v1.8, section 3.1.1</b>. A KPI opens for figures once this is done.'
        : src.month ? `Nothing to do yet: no one in your team has a role with KPIs. Once HR links each person to their JD, every KPI will need its source of target here.`
        : `Not needed for ${lbl}: sources of target are needed from ${monthName(src.from)}.`,
      state: !src.needed ? (src.month ? 'wait' : 'na') : src.ok >= src.of ? 'done' : 'todo',
      facts: src.needed ? [`<b>${src.ok}</b> of ${plural(src.of, 'KPI')} have their source`] : [],
      go: src.needed && open ? [['#srcdocs', 'Upload documents', 1], [`#team/figures/${P}/all`, 'Pick the source on each KPI']] : [] });
    steps.push({ tag: 'Step 2', title: 'Figures & evidence',
      how: 'Fill in the figures for <b>everyone</b> in your team, then attach the <b>evidence</b> for each one — the report, email or screenshot the numbers came from.',
      state: !missing && !k.evidence ? 'done' : 'todo',
      facts: [`<b>${r.figures.in}</b> of ${plural(r.figures.expected, 'figure')} in`, k.evidence ? `<span class="bad-t">${plural(k.evidence, 'result')} missing evidence</span>` : r.figures.in ? '✓ evidence attached' : '',
        src.needed && src.ok < src.of ? '<span class="muted">KPIs without a source of target stay locked</span>' : ''],
      go: open ? [[`#team/figures/${P}/all`, 'Enter figures & evidence']] : [] });
    steps.push({ tag: 'Step 3', title: 'Comments & scores',
      how: `The scores are worked out for you. Each person is asked to write their self-reflection (A), but you don't wait for it. Open their scorecard and write <b>B</b> strengths and <b>C</b> areas to improve, and submit them. As head of the department, you write <b>D</b> (your recommendation as HOD) for the people in it after their line manager has signed.`,
      state: c.notFinal ? 'todo' : 'done',
      facts: [cm.needed ? `<b>${cm.manager}</b> of ${cm.of} with comments B and C` : '', cm.needed ? `${cm.employee} wrote their self-reflection (A)` : '', `<b>${c.final}</b> of ${plural(c.final + c.notFinal, 'scorecard')} final`],
      go: [[`#team/scores/${P}`, cm.needed && open ? 'Write comments & see scores' : 'See scores']] });
  }
  if (!steps.length) return { html: '', now: -1 };
  const now = steps.findIndex(s => s.state === 'todo' || s.state === 'bad');
  const word = { done: '✓ Done', todo: 'Comes next', bad: 'Needs you', na: 'Not needed', wait: 'Not yet', waiting: '⏳ Waiting' };
  const pill = (s, i) => i === now ? `<span class="pill ${s.state === 'bad' ? 'bad' : 'warn'}">${s.state === 'bad' ? '✕ Needs you — do this now' : '→ Do this now'}</span>`
    : `<span class="pill ${s.state === 'done' ? 'ok' : s.state === 'bad' ? 'bad' : s.state === 'waiting' ? 'warn' : 'plain'}">${s.state === 'waiting' && s.wait ? s.wait : word[s.state]}</span>`;
  const html = `<section class="mh-steps gs-guide" aria-label="Your steps">
    <div class="mh-section-head"><h2>Your steps${p ? ` · ${lbl}` : ''}</h2><span class="muted">Set-up once, then steps 1–3 every month. Go in order: when a step is finished it says <b>✓ Done</b> and the next one is yours.</span></div>
    <ol class="gs-list">${steps.map((s, i) => `<li class="gs gs-${s.state}${i === now ? ' gs-now' : ''}${now >= 0 && i > now && s.state !== 'done' ? ' gs-later' : ''}"${i === now ? ' aria-current="step"' : ''}>
      <span class="gs-num" aria-hidden="true">${s.state === 'done' ? '✓' : s.tag.replace(/^Set-up /, '').replace(/^Step /, '')}</span>
      <div class="gs-body">
        <div class="gs-top"><span class="ms-tag">${s.tag}</span><h3>${s.title}</h3>${pill(s, i)}</div>
        <p class="ms-how">${s.how}</p>
        ${s.facts.filter(Boolean).length ? `<ul class="ms-facts">${s.facts.filter(Boolean).map(f => `<li>${f}</li>`).join('')}</ul>` : ''}
        ${s.go.length ? `<div class="ms-go">${s.go.map(([h, t, ghost]) => `<a class="btn small${ghost || i !== now ? ' ghost' : ''}" href="${h}"${/figures/.test(h) ? ' data-figtab="figures"' : ''}${/^Write comments/.test(t) ? ' data-stabgo="pending"' : ''}>${t} →</a>`).join('')}</div>` : ''}
      </div></li>`).join('')}</ol>
    ${now < 0 && steps.some(s => s.state === 'done') ? `<p class="gs-all">✓ Every step is done${p ? ` for ${lbl}` : ''}.</p>` : ''}</section>`;
  return { html, now };
}
// ---------- My figures & evidence: a person fills in their own figures and attaches the evidence, any time while the month is open.
// Each KPI goes to their line manager, who approves it (as sent, or with their own figures) or sends it back with a reason (lib/own.js).
const OWN_STATE = { empty: ['plain', 'Not filled in'], waiting: ['warn', '⏳ With your manager'], approved: ['ok', '✓ Approved'], rejected: ['bad', '✕ Sent back — correct it'] };
async function myFiguresPage() {
  let r;
  try { r = await api('/api/myfigures'); }
  catch (e) { $('#view').innerHTML = `${myHead('My figures &amp; evidence', 'myfigs')}<div class="hint">${esc(e.message)}</div>`; return; }
  const lead = 'Type your own figure for each KPI and attach the document it comes from (the evidence) — <b>at any time</b> while the month is open. Each KPI you send goes to your line manager. They <b>approve</b> it (and may correct the figure), or <b>send it back</b> with a reason; then you correct it and send it again. A figure counts on your scorecard once it is approved.';
  $('#view').innerHTML = `${myHead('My figures &amp; evidence', 'myfigs', lead)}
    ${r.months.length ? r.months.map(m => {
      const done = m.approved === m.kpis.length && m.kpis.length;
      return `<section class="panel my-figs"><div class="section-head"><h2>${esc(m.label)}</h2>
          ${m.stopped ? '<span class="pill bad">HR stopped this form</span>' : `<button data-myfig="${m.id}">${m.empty === m.kpis.length ? 'Fill in my figures' : m.rejected ? 'Correct what was sent back' : done ? 'See my figures' : 'Open my figures'} →</button>`}</div>
        <div class="metrics small">${statCard(null, `${m.kpis.length - m.empty} <small>of ${m.kpis.length}</small>`, 'KPIs sent', m.empty ? `${m.empty} still to fill in` : 'all sent', !m.empty)}
          ${statCard(null, `${m.approved} <small>of ${m.kpis.length}</small>`, 'Approved by your manager', m.waiting ? `${m.waiting} waiting for them` : done ? 'all approved' : '', done)}
          ${m.rejected ? statCard(null, String(m.rejected), 'Sent back to you', 'correct and send again', false) : ''}</div>
        <div class="wrap"><table><tr><th>KPI</th><th>Where it is</th><th>Manager's note</th></tr>${m.kpis.map(k => { const [c, w] = OWN_STATE[k.state];
          return `<tr><td><b>${k.no}.</b> ${esc(k.name)}</td><td><span class="pill ${c}">${w}</span>${k.at ? ` <span class="muted">${esc(fmtDay(k.at))}${k.by ? ` · ${esc(k.by)}` : ''}</span>` : ''}</td><td>${k.note ? `“${esc(k.note)}”` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}</table></div></section>`; }).join('')
      : '<div class="hint">HR has not opened a month yet, so there is nothing to fill in for now.</div>'}`;
  // they told HR they don't agree with their JD: say it is with HR (HR's reply comes at their next sign-in)
  api('/api/myjd').then(j => { if (!j.disagreed || j.needed || location.hash !== '#mine/figures') return;
    $('.mgr-intro')?.insertAdjacentHTML('afterend', `<div class="hint warn">✕ On ${esc(fmtDay(j.disagreed.at))} you told HR you don't agree with your JD: <i>“${esc(j.disagreed.reason)}”</i>. HR will reply — you will see it when you next sign in. You can fill in your figures meanwhile.</div>`); }).catch(() => {});
  document.querySelectorAll('[data-myfig]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { const o = await api('/api/myfigures/open', { method: 'POST', body: { period: +b.dataset.myfig } }); location.href = `/own/${o.token}`; }
    catch (e) { b.disabled = false; fail(e); }
  });
}
// ---------- a line manager's Team JDs: read only (only HR uploads JDs, from 5 Dec 2026) — each role's JD, its check, and who has agreed to it ----------
const ACK_WORD = { agreed: ['ok', '✓ Agreed'], disagreed: ['bad', '✕ Does not agree — with HR'], replied: ['warn', 'HR replied — reading it again'], old: ['warn', 'Asked again — JD changed'], not: ['warn', 'Not yet'], nojd: ['plain', 'No JD yet'] };
const ackPill = x => { const [c, w] = ACK_WORD[x.state] || ACK_WORD.not; return `<span class="pill ${c}">${w}</span>${x.state === 'agreed' && x.at ? ` <span class="muted">${esc(fmtDay(x.at))}</span>` : x.state === 'old' && x.at ? ` <span class="muted">(agreed to the earlier one ${esc(fmtDay(x.at))})</span>` : ''}`; };
const fmtDay = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
// the role page (HR, management): who in the role has read and agreed to its current JD
function jdAcksBox(a) {
  if (!a.jd) return '';
  if (!a.of) return '<div class="hint"><b>Read &amp; agreed:</b> nobody is in this role yet. Everyone put in it is asked to read the JD and agree when they sign in.</div>';
  const waiting = a.people.filter(x => ['not', 'old', 'disagreed'].includes(x.state)), order = { disagreed: 0, replied: 1 };
  // a disagreement: their reason, and (HR) a box to reply — they read the reply and the JD again at their next sign-in
  const why = x => x.state === 'disagreed' || x.state === 'replied' ? `<div class="jd-why">“${esc(x.reason || '')}”${x.reply ? `<div class="muted">Your reply (${esc(x.replyBy || '')}, ${esc(fmtDay(x.replyAt))}): “${esc(x.reply)}”</div>` : ''}
      ${x.state === 'disagreed' && can.hr() && !ME.preview ? `<div class="jd-reply" data-jdreply="${x.ackId}"><textarea maxlength="2000" placeholder="Your reply to ${esc(x.name.split(' ')[0])} — e.g. what the KPI means, or that a corrected JD is coming" aria-label="Reply to ${esc(x.name)}"></textarea>
        <div class="row"><button class="small" data-jdsend="${x.ackId}">Send reply</button><span class="muted">They see your reply and read the JD again at their next sign-in. If the JD itself is wrong, upload a corrected JD instead (Replace the JD, above).</span></div></div>` : ''}</div>` : '';
  return `<details class="hint jd-acks${a.disagreed ? ' has-no' : ''}"${(waiting.length && waiting.length <= 12) || a.disagreed ? ' open' : ''}><summary><b>Read &amp; agreed to this JD:</b> <span class="pill ${a.agreed === a.of ? 'ok' : 'warn'}">${a.agreed} of ${plural(a.of, 'person', 'people')}</span>
      ${a.disagreed ? `<span class="pill bad">✕ ${a.disagreed} ${a.disagreed === 1 ? 'does' : 'do'} not agree</span>` : ''}
      <span class="muted">${a.agreed === a.of ? 'everyone has agreed to the current version' : 'the others are asked when they next sign in'}${a.jd.version ? ` · version ${esc(a.jd.version)}` : ''}</span></summary>
    <p class="muted">When you replace this JD, everyone in the role is asked to read the new version and agree again.</p>
    <div class="wrap"><table><tr><th>Person</th><th>This JD</th></tr>${a.people.slice().sort((x, y) => (order[x.state] ?? 2) - (order[y.state] ?? 2) || (x.state === 'agreed') - (y.state === 'agreed') || x.name.localeCompare(y.name)).map(x => `<tr><td><b>${esc(x.name)}</b>${x.staff_no ? ` <span class="muted">${esc(x.staff_no)}</span>` : ''}${x.account ? '' : ' <span class="pill plain" title="They can\'t sign in yet, so they haven\'t been asked">No account yet</span>'}</td><td>${ackPill(x)}${why(x)}</td></tr>`).join('')}</table></div></details>`;
}
// HR's reply to a disagreement (role page)
function bindJdReplies(el, redraw) {
  el.querySelectorAll('[data-jdsend]').forEach(b => b.onclick = async () => {
    const t = el.querySelector(`[data-jdreply="${b.dataset.jdsend}"] textarea`).value.trim();
    if (t.length < 5) { toast('Write your reply first.', true); return; }
    b.disabled = true;
    try { await api(`/api/jdacks/${b.dataset.jdsend}/reply`, { method: 'POST', body: { reply: t } }); toast('Reply sent — they read it and the JD again at their next sign-in'); redraw(); }
    catch (e) { b.disabled = false; fail(e); }
  });
}
// the HOD (or line manager) maps the JD of people in their team the system is unsure of (lib/jdpick.js): a JD in their own
// department comes close to their job title. Only that department's JDs can be picked; none fits → send them to HR.
// Also the Excel list of everything wrong in their departments, the same file HR and the administrator download.
async function pickJdPage() {
  if (ME.role !== 'manager' || !ME.team.length) { location.replace('#team'); return; }
  const r = await api('/api/team/jdpick'), todo = r.people.filter(p => !p.roleId && !p.sentToHr), toHr = r.people.filter(p => !p.roleId && p.sentToHr), picked = r.people.filter(p => p.roleId);
  const lead = 'The system is <b>not sure which JD</b> these people in your team belong to: their job title on HR\'s staff list is close to a JD in their department, but not the same. You know what they do: pick their JD, or send them to HR if none fits.';
  // every JD in their department, A to Z, in one list (16 Dec 2026: "put all roles in the dept in the dropdown"); the closest to their job title marked ★
  const opts = p => { const all = [...p.jds].sort((a, b) => a.name.localeCompare(b.name));
    const o = j => `<option value="${j.id}"${j.id === p.roleId ? ' selected' : ''}>${p.close.includes(j.id) ? '★ ' : ''}${esc(j.name)}${j.kpis ? '' : ' (no KPIs yet)'}${p.close.includes(j.id) ? ' — closest to their job title' : ''}</option>`;
    return `<option value=""${p.roleId || p.sentToHr ? '' : ' selected'} disabled>— Pick their JD (${all.length} in ${esc(p.dept)}) —</option>
      <optgroup label="All ${all.length} JDs in ${esc(p.dept)}">${all.map(o).join('')}</optgroup>
      <optgroup label="Send to HR"><option value="nofit"${!p.roleId && p.sentToHr && p.sentWhy !== 'notmine' ? ' selected' : ''}>No JD fits — send to HR</option><option value="notmine"${!p.roleId && p.sentWhy === 'notmine' ? ' selected' : ''}>Not in my department — send to HR</option></optgroup>`; };
  const now = p => p.roleId ? `<span class="pill ok">✓ ${esc(p.role)}</span><div class="muted">picked by ${esc(p.pickedBy || '')}${p.pickedAt ? `, ${esc(fmtDay(p.pickedAt))}` : ''}</div>`
    : p.sentToHr ? `<span class="pill plain">Sent to HR</span><div class="muted">${p.sentWhy === 'notmine' ? 'not in this department' : 'no JD fits'} · by ${esc(p.sentToHr)}</div>` : '<span class="pill warn">Not sure — pick</span>';
  const row = p => `<tr data-pick="${p.id}"><td><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}
      <div class="muted">${esc(p.designation || 'No job title on the staff list')}${p.boss ? ` · reports to ${esc(p.boss)}` : ''}</div></td>
    <td>${p.locked ? `<b>${esc(p.role)}</b><div class="muted">🔒 Figures are already in on this JD this month — ask HR to change it.</div>`
      : `<select aria-label="JD for ${esc(p.name)}">${opts(p)}</select>`}</td>
    <td>${now(p)}</td><td class="num">${p.locked ? '' : '<button class="small" data-save disabled>Save</button>'}</td></tr>`;
  const table = l => { const by = new Map(); l.forEach(p => { const k = p.dept || p.department || 'No department'; if (!by.has(k)) by.set(k, []); by.get(k).push(p); });
    return [...by].map(([d, ps]) => `<h3>${esc(d)} <span class="count">${ps.length}</span></h3><div class="wrap"><table class="pick-t"><tr><th>Person</th><th>Their JD</th><th>Now</th><th class="num"></th></tr>${ps.map(row).join('')}</table></div>`).join(''); };
  $('#view').innerHTML = `${myHead('Pick a JD for my people', 'pickjd', lead)}
    <section class="panel"><ol class="steps-plain">
      <li><b>Pick their JD</b> from their department's JDs. The list has every JD in their department, A to Z; ★ marks the one closest to their job title.</li>
      <li>Click <b>Save</b>. They get the JD's KPIs and scorecard straight away, and are asked to read the JD and agree when they sign in.</li>
      <li><b>None fits, or not in your department?</b> Pick <b>No JD fits — send to HR</b> or <b>Not in my department — send to HR</b>, and Save. It goes to HR's Follow up: HR picks or uploads their JD, or moves them to the right department.</li></ol>
      <p class="muted">People whose job title is not close to any JD in their department are not listed here: HR picks their JD${r.toHr ? ` (${plural(r.toHr, 'person', 'people')} in your team)` : ''}. You can change your pick until figures or evidence are entered on it; HR can always change it. Every pick is in the activity log.</p>
      <div class="row"><a class="btn ghost" href="${issuesHref('')}" title="Everything wrong in your departments' JDs and set-up, including people with no JD — the same file HR downloads">${ICON.download}Download my errors (Excel)</a></div></section>
    <section class="panel"><div class="section-head"><h2>Not sure — pick their JD <span class="count">${todo.length}</span></h2>${todo.length ? '<span class="pill warn">Next: pick their JD</span>' : '<span class="pill ok">✓ Nobody waiting for you</span>'}</div>
      ${todo.length ? table(todo) : '<p class="muted">Nobody in your team is waiting for you to pick a JD.</p>'}</section>
    ${toHr.length ? `<section class="panel"><div class="section-head"><h2>Sent to HR <span class="count">${toHr.length}</span></h2></div><p class="muted">HR picks or uploads their JD. You can still pick one here if you change your mind.</p>${table(toHr)}</section>` : ''}
    ${picked.length ? `<section class="panel"><div class="section-head"><h2>JDs picked by you or another manager <span class="count">${picked.length}</span></h2></div>${table(picked)}</section>` : ''}`;
  $('#view').querySelectorAll('tr[data-pick]').forEach(tr => { const sel = tr.querySelector('select'), b = tr.querySelector('[data-save]'); if (!sel || !b) return;
    const was = sel.value; sel.onchange = () => { b.disabled = !sel.value || sel.value === was; };
    b.onclick = async () => { b.disabled = true; const hr = sel.value === 'nofit' || sel.value === 'notmine';
      try { await api('/api/team/jdpick', { method: 'POST', body: { employee: +tr.dataset.pick, role: hr ? sel.value : +sel.value } });
        toast(hr ? 'Sent to HR — HR picks or uploads their JD' : 'Saved — they now have this JD, its KPIs and a scorecard'); pickJdPage(); }
      catch (e) { b.disabled = false; fail(e); } }; });
}
async function teamJds() {
  if (ME.role !== 'manager' || !(ME.jdDepts || ME.depts).length) { location.replace('#team'); return; }
  const r = await api('/api/team/summary'), acks = r.jdAcks || [];
  const lead = 'The JD of every role in your team, as HR uploaded it. <b>Only HR uploads and replaces JDs.</b> If a JD is wrong — a missing item from HR\'s JD template, KPIs that don\'t add up to 100%, or a wrong source of target — tell HR, who uploads the corrected one. Each person reads their JD and clicks <b>I agree</b> when they sign in, and again whenever HR uploads a new version.';
  const byRole = new Map(); for (const x of acks) { if (!byRole.has(x.roleId)) byRole.set(x.roleId, []); byRole.get(x.roleId).push(x); }
  const row = x => { const ps = (byRole.get(x.id) || []), ok = ps.filter(p => p.state === 'agreed').length;
    return `<tr><td><b>${esc(x.name)}</b>${x.manual ? '<div><span class="pill warn">No JD uploaded yet — HR uploads it</span></div>' : `<div class="muted">${esc(x.file.split('/').pop())}${x.version ? ` · v${esc(x.version)}` : ''}${x.effective ? ` · effective ${esc(x.effective)}` : ''}</div>`}
      ${x.problem ? `<div class="hint bad">⚠ ${esc(x.problem)}</div>` : ''}</td>
    <td class="num">${x.kpis}</td><td>${x.kpis ? `<span class="pill ${sameAs100(x.total || 0) ? 'ok' : 'bad'}">${sameAs100(x.total || 0) ? '✓ ' : ''}${n1(x.total || 0)}%</span>` : '<span class="muted">—</span>'}</td>
    <td>${x.manual ? '<span class="muted">—</span>' : jdTemplateLine(x.check) || '<span class="muted">not checked</span>'}</td>
    <td>${ps.length && !x.manual ? `<span class="pill ${ok === ps.length ? 'ok' : 'warn'}">${ok} of ${ps.length}</span>` : '<span class="muted">—</span>'}</td>
    <td class="num">${x.manual ? '' : `<a class="btn ghost small" href="/api/role/${x.id}/jd">${ICON.download || ''}Download</a>`}</td></tr>`; };
  const people = acks.slice().sort((a, b) => (a.state === 'agreed') - (b.state === 'agreed') || a.name.localeCompare(b.name));
  const roleName = new Map(r.jds.flatMap(d => d.roles).map(x => [x.id, x.name]));
  const waiting = acks.filter(x => x.state === 'not' || x.state === 'old').length;
  $('#view').innerHTML = `${myHead('Team JDs', 'jds', lead)}
    ${r.jds.map(d => { const rs = d.roles;
      const inn = rs.filter(x => !x.manual).length, tpl = rs.filter(x => !x.manual && x.check && !x.check.missing).length, w = rs.filter(x => x.kpis && sameAs100(x.total || 0)).length;
      return `<section class="panel"><div class="section-head"><h2>${esc(d.dept)} <span class="count">${plural(rs.length, 'role')}</span></h2></div>
        <div class="metrics small">${statCard(null, `${inn} <small>of ${rs.length}</small>`, 'Roles with a JD', inn < rs.length ? 'HR uploads the rest' : 'every role', inn === rs.length)}
          ${statCard(null, `${tpl} <small>of ${inn}</small>`, 'Match HR\'s JD template', tpl < inn ? 'tell HR what is missing' : 'nothing missing', tpl === inn)}
          ${statCard(null, `${w} <small>of ${rs.length}</small>`, 'Weights add up to 100%', w < rs.length ? 'tell HR to correct the JD' : 'all', w === rs.length)}</div>
        <div class="wrap"><table class="jd-t"><tr><th>Role &amp; JD file</th><th class="num">KPIs</th><th>Weights</th><th>Against HR's JD template</th><th>Read &amp; agreed</th><th class="num"></th></tr>
          ${rs.map(row).join('') || '<tr><td colspan="6" class="muted">No roles yet — HR uploads the JDs.</td></tr>'}</table></div></section>`; }).join('')}
    ${people.length ? `<section class="panel" id="jdAgreed"><div class="section-head"><h2>Your people: read &amp; agreed to their JD <span class="count">${people.length}</span></h2>
        ${waiting ? `<span class="pill warn">${waiting} still to agree</span>` : '<span class="pill ok">✓ Everyone has agreed</span>'}</div>
      <p class="muted">Each person is asked to read their JD and click <b>I agree</b> when they sign in. When HR uploads a new version of a JD, everyone in that role is asked again.${people.some(x => !x.account) ? ' People with no sign-in account yet are asked once HR gives them one.' : ''}</p>
      <div class="wrap"><table><tr><th>Person</th><th>Role</th><th>Their JD</th></tr>
        ${people.map(x => `<tr><td><b>${esc(x.name)}</b>${x.staff_no ? ` <span class="muted">${esc(x.staff_no)}</span>` : ''}${x.account ? '' : ' <span class="pill plain" title="They can\'t sign in yet, so they haven\'t been asked">No account yet</span>'}</td>
          <td>${esc(roleName.get(x.roleId) || '—')}</td><td>${ackPill(x)}</td></tr>`).join('')}</table></div></section>` : ''}`;
}
async function teamHome(periodId) {
  const r = await api(`/api/team/summary${periodId ? `?period=${periodId}` : ''}`), p = r.period, lbl = p ? esc(p.label) : '';
  // people below who sent their own figures, waiting for an answer (only while the month is open)
  const appr = p && !p.closed && r.teamSize ? await api(`/api/team/approvals?period=${p.id}`).catch(() => []) : [];
  const f = r.figures, k = r.kpis, c = r.cards, missing = f.expected - f.in, kpiCount = k.done + k.evidence + k.missing;
  const setup = r.depts.reduce((a, d) => ({ unsourced: a.unsourced + d.unsourced, notAgreed: a.notAgreed + d.notAgreed }), { unsourced: 0, notAgreed: 0 });
  const dept = r.depts.find(d => d.notAgreed) || r.depts.find(d => d.unsourced) || r.depts[0], deptHash = dept ? `#manager/${encodeURIComponent(dept.name)}` : '';
  const src = r.sources || { of: 0, ok: 0 }, cm = r.comments || { of: 0, manager: 0, employee: 0 };
  // the one thing to do next, most urgent first
  const next = setup.notAgreed ? [`HR did not agree ${plural(setup.notAgreed, 'calculation')} in ${esc(dept.name)}. Change ${setup.notAgreed === 1 ? 'it' : 'them'} and send ${setup.notAgreed === 1 ? 'it' : 'them'} back to HR.`, deptHash, 'Fix calculations']
    : !p ? ['HR has not opened a month yet, so there is nothing to enter for now.']
    : p.closed && r.teamSize ? [`${lbl} is closed, so nothing more can be entered for it. Your team's scores for it are final.`, `#team/scores/${p.id}`, 'See scores']
    : r.teamSize && src.needed && src.ok < src.of ? [`Give the source of target for ${plural(src.of - src.ok, 'KPI')}: upload the SOP, SLA or policy the target comes from, then pick it and the section on each KPI. Its figures open once it has one.`, `#team/figures/${p.id}/all`, 'Give the sources', 'figures']
    : r.teamSize && missing ? [`Enter the ${plural(missing, 'figure')} still missing for ${lbl}.`, `#team/figures/${p.id}/all`, 'Enter figures', 'figures']
    : r.teamSize && k.evidence ? [`Attach the evidence for ${plural(k.evidence, 'KPI result')}: the figures are in, but not the document they were taken from.`, `#team/figures/${p.id}/all`, 'Attach evidence', 'evidence']
    : r.teamSize && cm.needed && cm.manager < cm.of ? [`Comments B and C are still to be written on ${plural(cm.of - cm.manager, 'scorecard')} (you don't have to wait for the self-reflection, A): a scorecard is final only once they are written.`, `#team/scores/${p.id}`, 'Write comments']
    : setup.unsourced ? [`Say where the figures come from for ${plural(setup.unsourced, 'KPI')} in ${esc(dept.name)}.`, deptHash, 'Answer now']
    : r.teamSize ? [`Everything is in for ${lbl}. Check your team's scores.`, '#team/scores', 'See scores']
    : ['Nobody reports to you yet. HR sets who reports to whom.'];
  const done = next[2] === 'See scores';
  const guide = mgrSteps(r, { p, lbl, missing, k, c, setup, deptHash, src, cm }); // the guided steps, at the top of the Overview
  // how far each person's scorecard has got: completed (figures + evidence) > figures filled in > in progress > not started
  const stageOf = x => !x.of ? '' : x.filled === x.of ? (x.noEvidence ? 'filled' : 'done') : x.filled ? 'progress' : 'none';
  const stages = r.people.reduce((a, x) => { const st = stageOf(x); if (st) a[st]++; return a; }, { done: 0, filled: 0, progress: 0, none: 0 });
  // the reporting line as a tree: everyone sits under the person they report to; ▾ folds away the people below someone
  const anc = new Map();
  for (const x of r.people) anc.set(x.id, anc.has(x.reports_to) ? [...anc.get(x.reports_to), x.reports_to] : []);
  const direct = r.people.filter(x => x.level <= 1).length, deep = r.people.some(x => x.reports);
  // one person in the team table: name and place in the line, then figures, evidence, points, scorecard and the two actions
  const evTag = x => !x.of ? '<span class="muted">—</span>'
    : !x.evNeeded ? '<span class="ev-tag sys" title="Every KPI in this role is counted by the system, so no document is needed">Not needed</span>'
    : x.noEvidence ? `<span class="ev-tag miss" title="Figures are in for these KPIs, but the document they came from is not attached">${plural(x.noEvidence, 'KPI')} missing</span>`
    : x.evIn ? `<span class="ev-tag ok">✓ ${x.evIn === x.evNeeded ? 'All attached' : `${x.evIn} of ${x.evNeeded} attached`}</span>`
    : '<span class="ev-tag none">None yet</span>';
  const rows = r.people.map(x => `<tr data-final="${!x.of ? '' : x.rating ? 1 : 0}" data-stage="${stageOf(x)}" data-anc="${anc.get(x.id).join(' ')}"${x.level > 1 ? ' class="sub"' : ''}>
      <td class="tree-cell" style="--lvl:${Math.max(0, x.level - 1)}"><div class="tree-person">${x.reports
        ? `<button type="button" class="tree-tog" data-tree="${x.id}" aria-expanded="true" aria-label="Fold away the ${plural(x.below, 'person', 'people')} below ${esc(x.name)}">▾</button>`
        : '<span class="tree-leaf" aria-hidden="true"></span>'}<div class="pp"><b class="pp-name">${esc(x.name)}</b>
        <div class="pp-meta">${x.staff_no ? `<span>${esc(x.staff_no)}</span>` : ''}<span>${x.level <= 1 ? 'Reports to you' : `Reports to ${esc(x.boss)}`}</span></div>
        ${x.reports ? `<span class="mgr-chip">Manages ${plural(x.reports, 'person', 'people')}${x.below > x.reports ? ` · ${x.below} in all` : ''}</span>` : ''}</div></div></td>
      <td class="role-cell">${x.role ? esc(x.role) : '<span class="pill warn">No KPI role yet</span>'}</td>
      <td>${x.of ? `<div class="fig-in${x.filled === x.of ? ' full' : ''}"><span><b>${x.filled}</b> of ${x.of}</span>${bar(x.filled, x.of)}</div>` : '<span class="muted">—</span>'}</td>
      <td>${evTag(x)}</td>
      <td class="num pts">${!x.of ? '<span class="muted">—</span>' : x.rating ? `<b>${n1(x.earned)}</b><span class="of"> / 100</span>`
        : `<b>${n1(x.earned)}</b><span class="of"> / ${n1(x.withData)}</span><div class="prov">so far · provisional</div>`}</td>
      <td>${x.rating ? ratingPill(x.rating) : x.of ? ratingPill(null) : ''}</td>
      <td class="acts-col"><div class="row-acts">${x.of && p && !p.closed ? `<a class="btn ghost small accent" href="#team/figures/${p.id}/all" data-figrole="${x.roleId}" title="Enter or change ${esc(x.name)}'s figures and evidence">Edit scorecard</a>` : ''}
        ${x.of && p ? `<a class="btn ghost small" href="#card/${p.id}/${x.roleId}/${x.id}">Final scorecard</a>` : ''}</div></td></tr>`).join('');
  const scored = r.people.filter(x => x.of).length;
  $('#view').innerHTML = `<div class="mh">
    ${myHead('My team', 'home', '')}
    ${p ? `<section class="mh-bar" aria-label="Reporting month">
      <div class="mh-month"><span class="mh-lbl">Reporting month</span>${r.periods.length > 1
        ? `<select id="thP" aria-label="Reporting month">${r.periods.map(x => `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${esc(x.label)}${x.closed ? ' · closed' : ''}</option>`).join('')}</select>`
        : `<b class="mh-month-one">${lbl}</b>`}${p.closed ? '<span class="pill closed">🔒 Closed</span>' : ''}</div>
      ${r.teamSize ? `<div class="mh-facts"><span><b>${direct}</b> ${direct === 1 ? 'reports' : 'report'} to you directly</span>${r.teamSize > direct ? `<span><b>${r.teamSize}</b> below you in all</span>` : ''}</div>` : ''}
    </section>` : ''}
    ${closedNote(p)}
    ${r.noJd ? `<section class="mh-notice" role="status"><span class="mh-notice-ic" aria-hidden="true">!</span><div><b>${plural(r.noJd, 'person', 'people')} in your team ${r.noJd === 1 ? 'needs' : 'need'} their JD picked.</b> The system is not sure which JD they belong to, so they have no KPIs and no scorecard yet. Pick it, or send them to HR.</div><a class="btn" href="#team/pickjd">See &amp; correct →</a></section>` : ''}
    ${approvalsBox(appr, p && p.id)}
    ${guide.html}
    ${mgrFollow(r)}
    <div id="mgrIssues"></div>
    ${guide.now >= 0 ? '' : `<section class="mh-next${done ? ' done' : ''}" aria-label="Next step">
      <div class="mh-next-txt"><span class="mh-eyebrow">${p && p.closed ? '🔒 Month closed' : done ? '✓ All in' : 'Next step'}${p ? ` · ${lbl}` : ''}</span><p>${next[0]}</p></div>
      ${next[1] ? `<a class="btn mh-go" href="${next[1]}"${next[3] ? ` data-figtab="${next[3]}"` : ''}${next[2] === 'Write comments' ? ' data-stabgo="pending"' : ''}>${next[2]} →</a>` : ''}
    </section>`}
    <div class="metrics mh-cards">
      ${p && r.teamSize ? statCard({ href: `#team/figures/${p.id}/all`, tab: 'figures' }, missing, 'Figures still to enter', `${f.in} of ${f.expected} in for ${lbl}`, !missing) : ''}
      ${p && r.teamSize ? statCard({ href: `#team/figures/${p.id}/all`, tab: 'evidence' }, k.evidence, 'KPI results missing evidence', `${k.done} of ${kpiCount} complete (figures + evidence)`, !k.evidence) : ''}
      ${p && r.teamSize ? statCard({ filter: 'notfinal' }, c.notFinal, 'Scorecards not final', `${c.final} of ${c.final + c.notFinal} final · click to list them`, !c.notFinal) : ''}
      ${r.depts.length ? statCard(deptHash, setup.notAgreed, 'Calculations HR did not agree', setup.notAgreed ? 'change them and send back' : 'none waiting for you', !setup.notAgreed)
        + statCard(deptHash, setup.unsourced, 'KPIs without a data source', esc(r.depts.map(d => d.name).join(', ')), !setup.unsourced) : ''}
      ${r.me && p ? statCard(`#mine/${p.id}`, r.me.rating ? `L${r.me.rating.level}` : n1(r.me.earned), 'My score',
        r.me.rating ? `${esc(r.me.rating.label)} · ${n1(r.me.earned)} points` : `not final · ${r.me.filled} of ${r.me.of} figures in (your manager enters them)`, !!r.me.rating) : ''}
    </div>
    ${r.teamSize ? `<div class="mh-section-head"><h2 id="teamList">Your team</h2><span class="muted">${lbl} · ${plural(scored, 'person', 'people')} with a KPI role</span></div>
      ${r.self ? `<section class="mh-line" aria-label="Your reporting line">
        <div><span class="mh-lbl">Your reporting line</span>
        <ol class="chain">${[...(r.above || []).map(e => `<li class="chain-p"><b>${esc(e.name)}</b>${e.role ? `<small>${esc(e.role)}</small>` : ''}</li>`),
          `<li class="chain-p you"><b>You</b><small>${esc(r.self.role || r.self.name)}</small></li>`,
          `<li class="chain-p team"><b>${plural(direct, 'direct report')}</b><small>${r.teamSize > direct ? `${r.teamSize} people below you in all` : 'nobody further down'}</small></li>`].join('')}</ol>
        ${(r.sharesWith || []).length ? `<p class="mh-share">Shared team: you and ${esc(r.sharesWith.map(x => x.name).join(', ').replace(/, ([^,]*)$/, ' and $1'))} look after the same people. Any of you can enter their figures.</p>` : ''}</div>
        ${deep ? '<button type="button" class="ghost small" id="treeAll">Fold away everyone below your direct reports</button>' : ''}
      </section>` : ''}
      ${p ? `<div class="metrics small stage-cards" role="group" aria-label="Filter the team by how far each scorecard has got">
        ${statCard({ filter: 'done' }, stages.done, 'Completed', 'every figure and its evidence in', stages.done === scored)}
        ${statCard({ filter: 'filled' }, stages.filled, 'Filled in', 'all figures in, evidence still missing', !stages.filled)}
        ${statCard({ filter: 'progress' }, stages.progress, 'In progress', 'some figures in, some still missing', !stages.progress)}
        ${statCard({ filter: 'none' }, stages.none, 'Not started', 'no figures entered yet', !stages.none)}
      </div><p class="muted mh-tip">Click a card to list just those people; click it again for everyone.</p>` : ''}${filterNote}
      <div class="wrap mh-table"><table class="teamtab"><thead><tr><th>Person</th><th>KPI role</th><th>Figures in</th><th>Evidence</th><th class="num">Points</th><th>Scorecard</th><th class="acts-col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted mh-tip">Everyone is listed under the person they report to; click ▾ to fold away the people below someone. Points are out of the KPI weight that has figures so far; a scorecard is final when every KPI has a figure.</p>` : ''}
  </div>`;
  // folding: a row is out of sight while anyone above it is folded (separate from the card filters, which use hidden)
  // a big team (17 Dec 2026: the CEO had 309 rows) opens folded to the people who report straight to them
  const folded = new Set(deep && r.people.length > 40 ? r.people.filter(x => x.level <= 1 && x.reports).map(x => String(x.id)) : []);
  const refold = () => {
    document.querySelectorAll('tr[data-anc]').forEach(tr => tr.classList.toggle('tree-hidden', tr.dataset.anc.split(' ').some(id => folded.has(id))));
    document.querySelectorAll('[data-tree]').forEach(b => { const on = !folded.has(b.dataset.tree); b.setAttribute('aria-expanded', on); b.textContent = on ? '▾' : '▸'; });
    if ($('#treeAll')) $('#treeAll').textContent = folded.size ? 'Show everyone below you' : 'Fold away everyone below your direct reports';
  };
  document.querySelectorAll('[data-tree]').forEach(b => b.onclick = () => { folded.has(b.dataset.tree) ? folded.delete(b.dataset.tree) : folded.add(b.dataset.tree); refold(); });
  if ($('#treeAll')) $('#treeAll').onclick = () => {
    if (folded.size) folded.clear(); else r.people.filter(x => x.level <= 1 && x.reports).forEach(x => folded.add(String(x.id)));
    refold();
  };
  refold();
  if ($('#thP')) $('#thP').onchange = e => { location.hash = `team/${e.target.value}`; };
  followBadge(mgrFollowItems(r));
  bindCardFilter();
  deptErrors($('#mgrIssues')).catch(() => {});
}
// My team's scores. A manager with people further down opens on the ones who report straight to them, all on one page
// (a table per role); "Everyone below you" is the Monthly Scores page, a role at a time.
// the tabs on Scores & comments: Scores (the KPI tables, as always) · Pending comments · Final scorecards & comments
let scTab = 'scores'; // kept while moving around the app
let BACK = null; // the list page the person came from — the scorecard's back link returns there
// still to sign, in the order they sign: the line manager, the HOD, HR, then the employee
const unsignedBy = c => c && c.signed ? [!c.signed.manager && 'line manager', !c.signed.hod && 'HOD', !c.signed.hr && 'HR', !c.signed.employee && 'employee', c.iaNeeded && !c.verified && 'Internal Audit'].filter(Boolean) : [];
const waitWhy = c => !c || !c.needed ? '' : c.escalated ? 'the employee disagrees with the rating — HR follows it up' : !c.manager ? 'waiting for the line manager\'s comments (B and C)' : c.signed && c.signed.manager && !c.hod ? 'waiting for the HOD\'s recommendation (D)' : unsignedBy(c).length ? `waiting for the signature of the ${unsignedBy(c).join(', ').replace(/, ([^,]*)$/, ' and $1')}` : '';
document.addEventListener('click', e => { const a = e.target.closest('[data-stabgo]'); if (a) scTab = a.dataset.stabgo; });
// withHod: the same sets plus the people further down whose D this manager writes (direct view) — on Progress, Pending and Final only
function scTabs(sets, periodId, closed, withHod = sets) {
  const all = withHod.flatMap(s => s.people.map(p => ({ s, p })));
  // waiting for the line manager's comments: every figure in, every source of target given, comments B and C not written yet
  const pending = all.filter(({ s, p }) => p.comments && p.comments.needed && !p.comments.done && !p.srcGap && figsOf(s) === figsIn(s, p));
  const final = all.filter(({ p }) => p.rating);
  const waiting = all.filter(({ s, p }) => p.comments && p.comments.needed && !p.comments.manager && (p.srcGap || figsOf(s) > figsIn(s, p))).length;
  const tab = (k, label, n, cls) => `<button type="button" class="link ftab" role="tab" data-stab="${k}" aria-selected="${scTab === k}">${label} <span class="n ${cls}">${n}</span></button>`;
  const href = ({ s, p }) => `#card/${s.period.id}/${s.role.id}/${p.id}`;
  const scoreOf = p => `<b>${n1(p.earned)}</b><span class="muted"> / ${n1(p.complete ? 100 : p.withData)}</span>`;
  // one scorecard as a card: click it to open the scorecard
  const card = (x, act) => `<a class="sc-tile" href="${href(x)}"><span class="sc-tile-top"><b>${esc(x.p.name)}</b>${x.p.rating ? ratingPill(x.p.rating) : ''}</span>
      <span class="muted">${esc(x.s.role.name)}</span>
      <span class="sc-tile-score">Score ${scoreOf(x.p)}</span>
      <span class="sc-tile-a">${x.p.comments && x.p.comments.employee ? '✓ Self-reflection (A) written' : '<span class="muted">No self-reflection (A) yet — the employee is asked to write it</span>'}</span>
      ${x.p.comments && x.p.comments.signed ? `<span class="sc-tile-sig">${[['manager', 'Line manager'], ['hod', 'HOD'], ['hr', 'HR'], ['employee', 'Employee']].map(([k, l]) => `<span class="${x.p.comments.signed[k] ? 'sig-yes' : 'sig-no'}">${x.p.comments.signed[k] ? '✓' : '○'} ${l}</span>`).join('')}</span>` : ''}
      <span class="btn small${act ? '' : ' ghost'}">${act || 'View scorecard'} →</span></a>`;
  const body = scTab === 'pending'
    ? `<p class="muted tab-note">A scorecard appears here once all its figures are in. Click it. For your direct reports: read their self-reflection (A) if it is written, write B and C, then click <b>Submit B &amp; C</b> (that is your signature). As head of the department, once a person's line manager has signed you write <b>D</b> as HOD and submit it. Then HR signs, and the employee answers E and signs last; then it moves to <b>Final scorecards &amp; comments</b>.</p>
      ${pending.length ? `<div class="sc-tiles">${pending.map(x => card(x, closed ? 'Open scorecard'
          // someone further down: their own line manager writes B and C; this manager writes D when they are the HOD
          : teamSplit() && !ME.direct.includes(x.p.id) ? (ME.person && x.p.comments.hodId === ME.person.id && x.p.comments.signed.manager && !x.p.comments.signed.hod ? '✍ Write D (HOD)'
            : !x.p.comments.signed.manager ? 'Waiting for their line manager\'s comments' : `Waiting for ${unsignedBy(x.p.comments).join(' & ')}`)
          : x.p.comments.signed.manager && ME.person && x.p.comments.hodId === ME.person.id && !x.p.comments.signed.hod ? '✍ Write D'
          : !x.p.comments.signed.manager ? '✍ Write B &amp; C' : `Waiting for ${unsignedBy(x.p.comments).join(' & ')}`)).join('')}</div>`
        : `<p class="tab-none neutral">No scorecard is waiting for your comments${waiting ? ` — ${plural(waiting, 'person', 'people')} still ${waiting === 1 ? 'has' : 'have'} figures or sources of target missing. <a href="#team/figures/${periodId}" data-figtab="pending">Fill them in →</a>` : '.'}</p>`}`
    : scTab === 'progress'
    // everyone in this view, one line each: how far their scorecard has got, step by step
    ? `<p class="muted tab-note">How far each scorecard has got: figures, the employee's self-reflection (A), the line manager's comments (B and C), the HOD's recommendation (D), the four signatures, then final. Click a person to open their scorecard.</p>
      <div class="wrap"><table class="cy-table sc-prog"><tr><th>Person</th><th>KPI role</th><th>Figures in</th><th>A. Employee</th><th>B &amp; C. Line manager</th><th>D. HOD</th><th>Signatures</th><th>Status</th></tr>
      ${all.map(x => { const { s, p } = x, c = p.comments, n = figsIn(s, p), of = figsOf(s);
        return `<tr class="cy-row" data-href="${href(x)}" tabindex="0" role="link" aria-label="Open the scorecard of ${esc(p.name)}"><td><b>${esc(p.name)}</b>${p.reports_to && p.reports_to.name ? `<div class="muted">Reports to ${esc(p.reports_to.name)}</div>` : ''}</td><td>${esc(s.role.name)}</td>
          <td>${bar(n, of)}<span class="muted">${n} of ${of}</span>${p.srcGap ? '<div class="muted">source of target missing</div>' : ''}</td>
          <td>${c && c.employee ? '<span class="pill ok">✓ Written</span>' : '<span class="muted">—</span>'}</td>
          <td>${c && c.manager ? '<span class="pill ok">✓ Written</span>' : c && c.needed ? '<span class="pill warn">Not yet</span>' : '<span class="muted">—</span>'}</td>
          <td>${c && c.hod ? '<span class="pill ok">✓ Written</span>' : c && c.needed ? '<span class="pill warn">Not yet</span>' : '<span class="muted">—</span>'}</td>
          <td>${c && c.needed ? sigMarks(c) : '<span class="muted">—</span>'}</td>
          <td>${p.rating ? `<span class="pill ok">✓ Final</span> ${ratingPill(p.rating)}` : `<span class="pill warn">Not final</span><div class="muted">${p.locked ? '🔒 locked — the JD needs 3 to 5 KPIs at 100%' : p.srcGap ? 'source of target missing' : n < of ? `${of - n} ${of - n === 1 ? 'figure' : 'figures'} missing` : esc(waitWhy(c)) || 'not final yet'}</div>`}</td></tr>`; }).join('')}</table></div>`
    : scTab === 'final'
    ? `<p class="muted tab-note">Scorecards with every figure in, A to E written, and signed by the line manager, the HOD, HR and the employee. Click one to read or print it.</p>
      ${final.length ? `<div class="sc-tiles">${final.map(x => card(x, '')).join('')}</div>` : '<p class="tab-none neutral">No scorecard is final yet this month.</p>'}`
    : `<div class="muted" style="margin:10px 0 6px">Click a person (or press Enter on their row) to see how their score was worked out.</div>
      ${sets.map(s => `<section class="mgr-role"><h2 class="role-h"><span>${esc(s.role.name)}</span><span class="dept-tag">${esc(s.role.dept || '')}</span></h2>${summaryTable(s)}</section>`).join('')}`;
  return `<div class="fig-tabs sc-tabs" role="tablist" aria-label="Scores and comments">${tab('scores', 'Scores', sets.reduce((a, s) => a + s.people.length, 0), 'n-plain')}${tab('progress', 'Progress', all.filter(({ p }) => !p.rating).length + ' not final', 'n-plain')}${tab('pending', 'Pending comments &amp; signatures', pending.length, 'n-warn')}${tab('final', 'Final scorecards &amp; comments', final.length, 'n-ok')}</div>${body}`;
}
async function teamScores(periodId, who) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  const rs = await rolesFor(periodId);
  if (!rs.length) throw new Error('Nobody below you has a KPI role yet.');
  const firstRole = (rs.find(r => r.people > (ME.person && r.id === ME.person.role_id ? 1 : 0)) || rs[0]).id;
  if (!periods.length) return location.replace(`#month/${periodId || ''}/${firstRole}`);
  // "Reports to you directly" or "Everyone below you" (#team/scores/<month>/all): the same page and tabs, for more people.
  // A manager with nobody further down has everyone below them here.
  const split = teamSplit(), all = split && who === 'all', direct = split && !all ? ME.direct : ME.team;
  // the direct view also lists the people further down whose D this manager writes as HOD (on the comments tabs, not in the cards)
  const hodIds = split && !all ? rs.flatMap(r => r.hod || []) : [], mine = rs.filter(r => !split || all || r.direct || (r.hod || []).length);
  const both = (await Promise.all(mine.map(r => api(`/api/month?period=${periodId}&role=${r.id}`))));
  const sets = both.map(s => ({ ...s, people: s.people.filter(p => direct.includes(p.id)) })).filter(s => s.people.length);
  const withHod = !hodIds.length ? sets : both.map(s => ({ ...s, people: s.people.filter(p => direct.includes(p.id) || hodIds.includes(p.id)) })).filter(s => s.people.length);
  const ppl = sets.flatMap(s => s.people), final = ppl.filter(p => p.rating).length;
  const gaps = sets.reduce((a, s) => a + s.people.reduce((b, p) => b + s.kpis.reduce((c, k) => c + k.measures.filter(m => !p.results[m.id]).length, 0), 0), 0);
  const closed = (periods.find(p => p.id === periodId) || {}).closed;
  $('#view').innerHTML = `${myHead('Scores &amp; comments', 'scores', `The scores of the ${plural(direct.length, 'person', 'people')} ${split && !all ? (direct.length === 1 ? 'who reports straight to you' : 'who report straight to you') : 'below you'}, for the month. Click a person to see how their score was worked out. Once their figures are all in and they have written their self-reflection (A), open their scorecard from <b>Pending comments</b> and write B and C.${split && !all ? (hodIds.length ? ` The ${plural(hodIds.length, 'person', 'people')} further down whose D you write as HOD ${hodIds.length === 1 ? 'is' : 'are'} on the tabs below too.` : '') + ' To see everyone else below you, pick <b>Everyone below you</b>.' : all ? ' B and C are written by each person\'s own line manager; you write D for the people whose line manager reports to you.' : ''}`)}
    <div class="card filters scope-bar"><label class="field">Month<select id="tsP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('')}</select></label>
      ${split ? whoSwitch(`#team/scores/${periodId}`, `#team/scores/${periodId}/all`, all, 'Whose scores to show') : ''}</div>
    ${closedNote(periods.find(p => p.id === periodId))}
    ${!ppl.length && !hodIds.length ? '<div class="card">Nobody who reports straight to you has a KPI role yet. Ask HR, or pick <b>Everyone below you</b>.</div>' : !ppl.length ? scTabs(sets, periodId, closed, withHod) : `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(ppl.length, 'person', 'people')} · click to list them`, final === ppl.length)}
      ${statCard({ filter: 'notfinal' }, ppl.length - final, 'Not final', 'missing figures, weights or comments · click to list them', final === ppl.length)}
      ${statCard(gaps && !closed ? { href: `#team/figures/${periodId}`, tab: 'figures' } : null, gaps, 'Figures missing', !gaps ? 'all in' : closed ? 'month closed' : 'add them →', !gaps)}</div>${filterNote}
    ${scTabs(sets, periodId, closed, withHod)}`}`;
  $('#tsP').onchange = e => { location.hash = `team/scores/${e.target.value}${all ? '/all' : ''}`; };
  document.querySelectorAll('[data-stab]').forEach(b => b.onclick = () => { scTab = b.dataset.stab; route(); });
  // Progress tab: a row opens that person's scorecard
  document.querySelectorAll('tr[data-href]').forEach(tr => { const go = () => { location.hash = tr.dataset.href; };
    tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
  bindScoreRows(periodId);
  bindCardFilter();
}
// HR, admin and management: every role's scores for the month, KPI by KPI — the same tables a manager sees for their team,
// for the whole company (or one department). #scores/<month>/<department>
async function allScores(periodId, dept) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  if (!periodId) throw new Error('No month is open yet. Add one on This month.');
  const rs = (await rolesFor(periodId)).filter(r => r.people), depts = [...new Set(rs.map(r => r.dept))].sort();
  if (dept && !depts.includes(dept)) dept = '';
  const shown = rs.filter(r => !dept || r.dept === dept).sort((a, b) => a.dept.localeCompare(b.dept) || a.name.localeCompare(b.name));
  const sets = await Promise.all(shown.map(r => api(`/api/month?period=${periodId}&role=${r.id}`).then(s => ({ ...s, dept: r.dept }))));
  const ppl = sets.flatMap(s => s.people), final = ppl.filter(p => p.rating).length;
  const period = periods.find(p => p.id === periodId);
  const href = (p, d) => `#scores/${p}${d ? `/${encodeURIComponent(d)}` : ''}`;
  $('#view').innerHTML = `${pageHead('Scores', 'Everyone\'s score for the month, KPI by KPI. Pick a role to see just that role. Click a person to see how their score was worked out.',
      `<div class="head-actions"><a class="btn ghost" href="#todo/all/${periodId}">One line per person</a>${monthChip(period?.label)}</div>`)}
    <div class="card filters"><label class="field">Month<select id="asP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('')}</select></label>
      <label class="field">Department<select id="asD"><option value="">All departments</option>${depts.map(d => `<option${d === dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <label class="field">Role<select id="asR"><option value="">All roles</option>${shown.map(r => `<option value="${r.id}">${esc(r.name)}${dept ? '' : ` · ${esc(r.dept)}`}</option>`).join('')}</select></label></div>
    ${closedNote(period)}
    ${!ppl.length ? '<div class="card muted">Nobody is scored for this month yet.</div>' : `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(ppl.length, 'person', 'people')} · click to list them`, final === ppl.length)}
      ${statCard({ filter: 'notfinal' }, ppl.length - final, 'Not final', 'missing figures, weights or comments · click to list them', final === ppl.length)}</div>${filterNote}
    ${[...new Set(sets.map(s => s.dept))].map(d => `<h2 class="dept-h">${esc(d)}</h2>
      ${sets.filter(s => s.dept === d).map(s => `<section class="mgr-role"><h2 class="role-h"><span>${esc(s.role.name)}</span><span class="dept-tag">${plural(s.people.length, 'person', 'people')}</span></h2>${summaryTable(s)}</section>`).join('')}`).join('')}`}`;
  $('#asP').onchange = e => { location.hash = href(e.target.value, dept); };
  $('#asD').onchange = e => { location.hash = href(periodId, e.target.value); };
  $('#asR').onchange = e => { if (e.target.value) location.hash = `#month/${periodId}/${e.target.value}`; };
  bindScoreRows(periodId);
  bindCardFilter();
}
// ---------- Reports (HR, administrators, management): three reports for a month, each to view, download as Excel, or print / save as PDF ----------
const REPORT_TABS = [['averages', '1. Department averages', 'Each department and the average score of its people.'],
  ['people', '2. Department scores', 'Everyone in each department: their score, rating and whether it is final.'],
  ['detail', '3. Detailed scores by KPI', 'Everyone\'s points on each KPI, out of its weight, role by role.']];
// "Final scorecards only": hides the people whose scorecard is not complete yet (reports 2 and 3, and their Excel); kept while moving between reports
let repFinal = false;
// all three reports: leave out the departments that are not complete (not every scorecard final yet); report 1: leave out the
// "All departments" row. The choices sit under a small "Options" link, and neither a printout nor the Excel file says anything was left out
let repHideDepts = false, repHideTotal = false;
// the Options panel opens only when clicked; it stays open just for the redraw after ticking a box (not when moving to another report)
let repOptsKeep = false;
async function reportsPage(tab, periodId, dept) {
  tab = REPORT_TABS.some(t => t[0] === tab) ? tab : 'averages';
  const periods = await api('/api/periods');
  const period = periods.find(p => p.id === periodId) || periods[0];
  const href = (t, p = period?.id, d = dept) => `#reports/${t}/${p || ''}${d && t !== 'averages' ? `/${encodeURIComponent(d)}` : ''}`;
  const [, title, lead] = REPORT_TABS.find(t => t[0] === tab);
  const head = pageHead('Reports', 'Pick a report and a month. Each report can be downloaded as an Excel file, or printed / saved as a PDF.');
  if (!period) { $('#view').innerHTML = head + '<div class="card">No month is open yet, so there is nothing to report.</div>'; return; }
  const r = await api(`/api/reports?period=${period.id}`);
  // a department is complete once everyone in it has a final scorecard
  const complete = n => { const d = r.depts.find(x => x.name === n); return !!d && d.people > 0 && d.final === d.people; };
  const hideD = repHideDepts, undone = [...new Set([...r.setup.map(d => d.name), ...r.depts.map(d => d.name)])].filter(n => !complete(n));
  const showDepts = r.depts.filter(d => !hideD || complete(d.name));
  if (dept && !showDepts.some(d => d.name === dept)) dept = '';
  const depts = dept ? showDepts.filter(d => d.name === dept) : showDepts;
  const fin = repFinal, shown = ps => fin ? ps.filter(p => p.rating) : ps;
  const hidden = depts.reduce((a, d) => a + d.notFinal, 0);
  // all three reports in one Excel file, with the options as they are set (each report remembers its own)
  const xlsxAll = `/api/reports/xlsx?period=${period.id}&report=all${repFinal ? '&final=1' : ''}${hideD ? '&hide=1' : ''}${repHideTotal ? '&nototal=1' : ''}`;
  // every scorecard in a department with its evidence files, in one zip (final scorecards only when that option is ticked)
  const zipUrl = d => `/api/reports/cards?period=${period.id}&dept=${encodeURIComponent(d)}${fin ? '&final=1' : ''}`;
  const zipBtn = d => `<a class="btn ghost small noprint rep-zip" href="${zipUrl(d.name)}" title="Every scorecard in ${esc(d.name)} with its evidence, in one zip file">${ICON.download}Scorecards + evidence</a>`;
  const xlsx = `/api/reports/xlsx?period=${period.id}&report=${tab}${dept && tab !== 'averages' ? `&dept=${encodeURIComponent(dept)}` : ''}${fin ? '&final=1' : ''}${hideD ? '&hide=1' : ''}${repHideTotal && tab === 'averages' ? '&nototal=1' : ''}`;
  // with "Final scorecards only", the line counts just the people shown
  const deptLine = d => fin ? `${plural(d.final, 'person', 'people')}${d.average != null ? ` · average final score <b>${n1(d.average)}</b> / 100 ${ratingPill(d.rating)}` : ''}` : `${plural(d.people, 'person', 'people')} · <b>${d.final}</b> final${d.notFinal ? ` · ${d.notFinal} not final yet` : ''}${d.average != null ? ` · average final score <b>${n1(d.average)}</b> / 100 ${ratingPill(d.rating)}` : ''}`;
  const why = (p, role) => notFinalWhy(p, role.roleWeight);
  const card = (role, p) => `<a class="btn small ghost noprint" href="#card/${period.id}/${role.id}/${p.id}">View scorecard</a>`;
  const who = p => `<b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}`;
  let body;
  if (!r.depts.length) body = `<div class="card muted">Nobody is scored in ${esc(period.label)} yet.</div>`;
  else if (!showDepts.length) body = `<div class="card muted">No department is complete yet for ${esc(period.label)}.</div>`;
  else if (tab === 'averages') {
    // the Overview's Departments table for this month, with each department's average; the total row adds up only the departments shown
    // "Final scorecards only": every count is over the people with a final scorecard
    const asFinal = d => fin ? { ...d, people: d.final, notFinal: 0, figures: d.figuresFinal, expected: d.expectedFinal } : d;
    const keep = d => !hideD || !undone.includes(d.name), setup = r.setup.filter(keep), sd = r.depts.filter(keep).map(asFinal);
    const add = f => sd.reduce((a, d) => a + d[f], 0), fins = add('final');
    const avg = fins ? sd.reduce((a, d) => a + (d.average || 0) * d.final, 0) / fins : null;
    const level = v => { const rv = Math.round(v), l = r.levels.find(x => rv >= x.min) || r.levels[r.levels.length - 1]; return { level: l.level, label: l.label }; }; // rounded to a whole %, as the server does
    const mo = { label: period.label, byDept: Object.fromEntries(r.depts.map(d => [d.name, asFinal(d)])), people: add('people'), expected: add('expected'), figures: add('figures'), final: fins };
    body = deptTable(setup, mo, { byName: mo.byDept, total: { average: avg, rating: avg == null ? null : level(avg) }, people: n => href('people', period.id, n), noTotal: repHideTotal,
      cards: n => { const d = r.depts.find(x => x.name === n); return d && (fin ? d.final : d.people) ? zipUrl(n) : null; } }); // no button when there is no scorecard to put in it
  }
  else if (tab === 'people') body = depts.map(d => `<section class="rep-dept"><h2 class="role-h"><span>${esc(d.name)}</span><span class="dept-tag">${plural(fin ? d.final : d.people, 'person', 'people')}</span>${fin && !d.final ? '' : zipBtn(d)}</h2>
      <div class="wrap"><table class="rep-table"><caption><div class="dept-sum">${deptLine(d)}</div></caption>
      <tr><th>Person</th><th>Status</th><th class="num">Score</th><th>Rating</th><th class="noprint"></th></tr>
      ${d.roles.flatMap(role => shown(role.people).map(p => `<tr><td>${who(p)}<div class="muted">${esc(role.name)}</div></td>
        <td>${p.rating ? '<span class="pill ok">✓ Final</span>' : `<span class="pill warn">Not final</span><div class="muted">${why(p, role)}</div>`}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span>${p.rating ? '' : '<div class="muted">so far</div>'}</td>
        <td>${ratingPill(p.rating)}</td><td class="num noprint">${card(role, p)}</td></tr>`)).join('')}
      ${fin && !d.final ? '<tr><td colspan="5" class="muted">No final scorecards in this department yet.</td></tr>' : ''}
      </table></div></section>`).join('');
  else body = depts.map(d => `<section class="rep-dept"><h2 class="dept-h rep-dh"><span>${esc(d.name)}</span>${fin && !d.final ? '' : zipBtn(d)}</h2><div class="dept-sum rep-sum">${deptLine(d)}</div>
      ${(fin && !d.final ? '<div class="card muted">No final scorecards in this department yet.</div>' : '') + d.roles.filter(role => shown(role.people).length).map(role => `<section class="mgr-role rep-role"><h3 class="role-h"><span>${esc(role.name)}</span><span class="dept-tag">${plural(shown(role.people).length, 'person', 'people')}</span></h3>
        <div class="wrap"><table class="sum rep-table"><tr><th>Person</th>${role.kpis.map(k => `<th class="num">${k.no}. ${esc(k.name)}<div class="muted-h">weight ${n1(k.weight)}</div></th>`).join('')}
          <th class="num">Total</th><th>Status</th><th>Rating</th><th class="noprint"></th></tr>
        ${shown(role.people).map(p => `<tr><td>${who(p)}</td>
          ${role.kpis.map(k => { const x = p.kpis[k.id]; return `<td class="num">${x && x.points != null ? `<b>${n1(x.points)}</b> <span class="muted">/ ${n1(k.weight)}</span>` : '<span class="pill warn">no figure</span>'}</td>`; }).join('')}
          <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span>${p.rating ? '' : '<div class="muted">so far</div>'}</td>
          <td>${p.rating ? '<span class="pill ok">Final</span>' : `<span class="pill warn">Not final</span>`}</td><td>${ratingPill(p.rating)}</td>
          <td class="num noprint">${card(role, p)}</td></tr>`).join('')}</table></div></section>`).join('')}</section>`).join('');
  $('#view').innerHTML = `<div class="noprint">${head}</div>
    <nav class="fig-tabs rep-tabs noprint" aria-label="Reports">${REPORT_TABS.map(([t, label]) => `<a class="ftab" href="${href(t)}"${t === tab ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <div class="card filters noprint"><label class="field">Month<select id="rpP">${periods.map(p => `<option value="${p.id}"${p.id === period.id ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('')}</select></label>
      ${tab !== 'averages' ? `<label class="field">Department<select id="rpD"><option value="">All departments</option>${showDepts.map(d => `<option${d.name === dept ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>` : ''}
      <details class="rep-opts"${repOptsKeep ? ' open' : ''}><summary>Options</summary>
        <label><input type="checkbox" id="rpH"${repHideDepts ? ' checked' : ''}> Hide departments that are not complete</label>
        <label><input type="checkbox" id="rpF"${repFinal ? ' checked' : ''}> Final scorecards only (hide ones not complete yet)</label>
        ${tab === 'averages' ? `<label><input type="checkbox" id="rpT"${repHideTotal ? ' checked' : ''}> Hide the All departments row</label>` : ''}</details>
      <div class="row rep-acts">${r.depts.length ? `<a class="btn" href="${xlsx}">${ICON.download}Download Excel</a><a class="btn ghost" href="${xlsxAll}" title="Reports 1, 2 and 3 for every department, in one Excel file">${ICON.download}Download all 3 reports</a><button type="button" class="ghost" id="rpPrint">Print / save as PDF</button>` : ''}</div></div>
    <div class="rep-head"><h2>${esc(title.replace(/^\d\. /, ''))}${tab !== 'averages' && dept ? ` — ${esc(dept)}` : ''}</h2>
      <p class="muted">${esc(lead)} Reporting month <b>${esc(period.label)}</b>${period.closed ? ' (closed — final)' : ' (open — scores can still change until the month is closed)'}.
      ${tab === 'detail' ? 'Each KPI shows the points earned out of its weight.' : 'Averages count final scorecards only.'}
      ${fin && hidden ? `<span class="noprint rep-hidden">${plural(hidden, 'scorecard that is', 'scorecards that are')} not final yet ${hidden === 1 ? 'is' : 'are'} hidden.</span>` : ''}
      ${hideD && undone.length ? `<span class="noprint rep-hidden">Hidden: ${esc(undone.join(', '))} (not every scorecard is final yet).</span>` : ''}</p>
      <p class="muted print-only">Produced ${esc(new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }))} · Confidential — internal HR performance data</p></div>
    ${body}
    ${tab !== 'people' ? '<style>@page { size: A4 landscape; }</style>' : ''}`;
  $('#rpP').onchange = e => { location.hash = href(tab, e.target.value); };
  if ($('#rpD')) $('#rpD').onchange = e => { location.hash = href(tab, period.id, e.target.value); };
  if ($('#rpPrint')) $('#rpPrint').onclick = () => window.print();
  repOptsKeep = false; // moving to another report (or month) opens it closed
  const opt = set => e => { set(e.target.checked); repOptsKeep = true; route(); };
  if ($('#rpF')) $('#rpF').onchange = opt(v => { repFinal = v; });
  if ($('#rpH')) $('#rpH').onchange = opt(v => { repHideDepts = v; });
  if ($('#rpT')) $('#rpT').onchange = opt(v => { repHideTotal = v; });
}

// ---------- Scorecards (HR, administrators, management): the scorecard cycle in three tabs ----------
//   1. Targets and sources of target: what each role is scored on — KPIs and targets from the JD, what each target is based on, the figures to fill
//   2. Scorecard filling: the month's progress — each figure, who entered it and from where, its evidence, and the review comments
//   3. Final scorecards: the finished scorecards, with their evidence files by name and the comments
const CY_TABS = [['pre', '1. Targets and sources of target', 'What each role is scored on: every KPI and target from the uploaded JD, what each target is based on (an SLA, a policy, the period\'s target…), whether its source of target is attached (needed before the figures), and the figures to be filled each month with where they come from.'],
  ['fill', '2. Scorecard filling', 'How far the month has got for each person: each figure, who entered it and where it came from, the evidence file behind it, and the review comments.'],
  ['sign', '3. HR signatures', 'Sign the scorecards here. A scorecard is ready for HR once every figure is in, the employee has written A, the line manager has written and signed B and C, and the HOD has written and signed D. After HR, the employee answers E and signs; Internal Audit verifies the evidence and signs last; then it is final.'],
  ['post', '4. Final scorecards', 'The finished scorecards for the month, each with its evidence files (by name) and the review comments.'],
  ['audit', '5. Internal Audit sign-off', 'The last signature: once the employee has signed E, Internal Audit checks each person\'s evidence against their figures and signs on the scorecard with All KPIs verified or Sample verified. Then the scorecard is final.']];
// Internal Audit's evidence verification (lib/review.js IA): words, and the pill after a rating
const IA_WORDS = { all: 'All KPIs verified', sample: 'Sample verified', none: 'Not yet verified' };
const iaPill = g => g && g.verified ? ` <span class="pill ok" title="${esc(IA_WORDS[g.ia.status])} by ${esc(g.ia.by || '')}, ${esc(when(g.ia.at))}">✓ Evidence verified by Internal Audit</span>` : '';
// where a scorecard is for Internal Audit: ready (the employee has signed E, no disagreement waiting for HR) · waiting · done (signed)
const iaStage = p => !p.comments || !p.comments.iaNeeded ? 'none' : p.comments.verified ? 'done' : p.comments.signed && p.comments.signed.employee && !p.comments.escalated ? 'ready' : 'waiting';
let iaTab = 'ready'; // Internal Audit sign-off: ready · waiting · done (kept while the page redraws)
const cyOpen = new Set(); // people opened on tabs 2 and 3 (kept while the page redraws)
let hrTab = 'ready'; // HR signatures: ready · waiting · done (kept while the page redraws)
// a scorecard's four signatures as small ✓ / ○ marks, in the order they sign (line manager, HOD, HR, employee)
const sigMarks = c => c && c.signed ? `<span class="sc-tile-sig">${[['manager', 'Line manager'], ['hod', 'HOD'], ['hr', 'HR'], ['employee', 'Employee']].map(([k, l]) => `<span class="${c.signed[k] ? 'sig-yes' : 'sig-no'}">${c.signed[k] ? '✓' : '○'} ${l}</span>`).join('')}${c.iaNeeded ? `<span class="${c.verified ? 'sig-yes' : 'sig-no'}">${c.verified ? '✓' : '○'} Internal Audit</span>` : ''}</span>` : '<span class="muted">—</span>';
// where a scorecard is with its signatures: not needed (before November 2026) · waiting (employee or line manager still to sign) · ready (HR to sign) · done
// (HR signs after the line manager and the HOD; the employee signs last, and a disagreement comes back to HR)
const hrStage = p => !p.comments || !p.comments.needed || !p.comments.signed ? 'none' : p.comments.escalated ? 'escalated' : p.comments.signed.hr ? 'done' : p.comments.signed.manager && p.comments.signed.hod ? 'ready' : 'waiting';
const signedLine = s => s ? `<span class="pill ok">✓ Signed</span><div class="muted">${esc(s.by || '')}${s.at ? ` · ${esc(when(s.at))}` : ''}</div>` : '<span class="pill warn">Not yet</span>';
let cyBasisEdit = null;   // the KPI whose "target based on" HR is typing
// why a scorecard is not final yet, in words (the same order the server checks)
// a role on Scorecard filling whose KPIs still miss their source of target: nobody in it can be filled in yet
const srcLockRole = (role, period) => { const miss = role.kpis.filter(k => k.tdoc && k.tdoc.needed && !k.tdoc.ok);
  return miss.length && role.people.length ? `<div class="sc-lock slim">🔒 <b>Scorecards in this role can't be filled in yet</b> — upload the source of target for: ${miss.map(k => `<span class="pill bad">KPI ${k.no} · ${esc(k.name)}</span>`).join(' ')}${period && !period.closed ? ` <a class="btn small" href="${srcHref(role.dept, period.id)}">Upload →</a>` : ''}</div>` : ''; };
// where to upload a department's sources of target for a month: a line manager's own figures page, else the department's
const srcHref = (dept, P) => ME.role === 'manager' ? `#team/figures/${P || ''}/all` : `#manager/${encodeURIComponent(dept || '')}/figures/${P || ''}`;
const notFinalWhy = (p, roleWeight) => !sameAs100(roleWeight) ? `The role's KPI weights add up to ${pct(roleWeight)}, not 100%`
  : p.locked ? `🔒 Locked: the role's JD ${esc(p.locked.replace(/^it /, ''))} — nothing can be filled in until a corrected JD is uploaded`
    : p.srcGap ? `Source of target not uploaded for ${plural(p.srcGap, 'KPI')} — the scorecard can't be filled in until it is`
  : p.figures < p.expected ? `${p.expected - p.figures} of ${p.expected} ${p.expected === 1 ? 'figure' : 'figures'} missing`
  : waitWhy(p.comments) ? `All figures are in — ${esc(waitWhy(p.comments))}` : 'Not final yet';
const RECS_WORDS = { continue: 'Continue in role', development: 'Development / PIP plan', promotion: 'Promotion / bench succession', other: 'Other' };

async function cyclePage(tab, periodId, dept) {
  tab = CY_TABS.some(t => t[0] === tab) ? tab : 'pre';
  const periods = await api('/api/periods');
  const period = periods.find(p => p.id === periodId) || periods[0];
  const href = (t, p = period?.id, d = dept) => `#cycle/${t}/${p || ''}${d ? `/${encodeURIComponent(d)}` : ''}`;
  const i = CY_TABS.findIndex(t => t[0] === tab), [, label, lead] = CY_TABS[i];
  // each stage is its own menu item, so the page is named after the stage; one small line says where it sits and links on
  const head = pageHead(label.slice(3), lead);
  const tabs = '';
  if (tab === 'pre') return cyPre(head, tabs, lead, dept, href);
  if (!period) { $('#view').innerHTML = `${head}${tabs}<div class="card">No month is open yet. ${can.hr() ? 'Add one on <a href="#thismonth">This month</a>.' : ''}</div>`; return; }
  const r = await api(`/api/cycle/month/${period.id}`);
  const depts = [...new Set(r.roles.map(x => x.dept))];
  if (dept && !depts.includes(dept)) dept = '';
  const roles = r.roles.filter(x => !dept || x.dept === dept), ppl = roles.flatMap(x => x.people);
  const filters = `<div class="card filters"><label class="field">Month<select id="cyP">${periods.map(p => `<option value="${p.id}"${p.id === period.id ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('')}</select></label>
    <label class="field">Department<select id="cyD"><option value="">All departments</option>${depts.map(d => `<option${d === dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
    <label class="field cy-q">Find a person<input id="cyQ" type="search" placeholder="Name or staff no." autocomplete="off"></label></div>`;
  const commentsNote = r.needsComments ? `<div class="hint">From November 2026, in this order: <b>1.</b> the <b>source of target</b> of every KPI is uploaded — until then the scorecard can't be filled in; <b>2.</b> every figure is in; <b>3.</b> the employee writes their self-reflection <b>A</b>; <b>4.</b> the line manager writes <b>B and C</b> and submits them (their signature); <b>5.</b> the HOD (the head of the department) writes <b>D</b> and submits it (their signature); <b>6.</b> HR signs on <a href="${href('sign')}">HR signatures</a>; <b>7.</b> the employee answers <b>E</b> and signs last. Then it is <b>final</b>.</div>`
    : `<div class="hint">${esc(period.label)} does not need review comments to be final (they start with November 2026). Any comments written still show here and on the scorecard.</div>`;
  let body;
  if (tab === 'fill') {
    const figs = ppl.reduce((a, p) => a + p.figures, 0), exp = ppl.reduce((a, p) => a + p.expected, 0);
    const evN = roles.reduce((a, x) => a + x.people.reduce((b, p) => b + p.kpisWithEvidence, 0), 0), evOf = roles.reduce((a, x) => a + x.people.length * x.kpis.length, 0);
    const self = ppl.filter(p => p.comments.employee).length, mgr = ppl.filter(p => p.comments.manager).length, fin = ppl.filter(p => p.rating).length;
    const srcKs = roles.filter(x => x.people.length).flatMap(x => x.kpis.filter(k => k.tdoc && k.tdoc.needed)), srcIn = srcKs.filter(k => k.tdoc.ok).length;
    body = `${commentsNote}<div class="metrics small">
      ${srcKs.length ? statCard(null, `${srcIn} <small>of ${srcKs.length}</small>`, 'Sources of target', `${bar(srcIn, srcKs.length)}KPIs — needed before the scorecard is filled`, srcIn === srcKs.length) : ''}
      ${statCard(null, `${figs} <small>of ${exp}</small>`, 'Figures in', bar(figs, exp), figs === exp)}
      ${statCard(null, `${evN} <small>of ${evOf}</small>`, 'KPIs with evidence', bar(evN, evOf), evN === evOf)}
      ${statCard(null, `${self} <small>of ${ppl.length}</small>`, 'Self-reflection (A)', bar(self, ppl.length), self === ppl.length)}
      ${statCard(null, `${mgr} <small>of ${ppl.length}</small>`, 'Line manager comments (B &amp; C)', bar(mgr, ppl.length), mgr === ppl.length)}
      ${r.needsComments ? (() => { const sg = ppl.filter(p => p.comments.signed && p.comments.signed.manager && p.comments.signed.hod).length, hr = ppl.filter(p => p.comments.signed && p.comments.signed.hr).length, ready = ppl.filter(p => hrStage(p) === 'ready').length;
        return statCard(null, `${sg} <small>of ${ppl.length}</small>`, 'Signed by line manager &amp; HOD', bar(sg, ppl.length), sg === ppl.length)
          + statCard({ href: href('sign') }, `${hr} <small>of ${ppl.length}</small>`, 'Signed by HR', `${bar(hr, ppl.length)}${ready ? `${ready} ready for HR · open HR signatures` : 'open HR signatures'}`, hr === ppl.length); })() : ''}
      ${statCard(null, `${fin} <small>of ${ppl.length}</small>`, 'Scorecards final', bar(fin, ppl.length), fin === ppl.length)}</div>
      <p class="muted">Click a person to see each figure, who entered it, where it came from and its evidence, and their comments. Figures are entered on each department's monthly figures page; comments are written on the person's scorecard.</p>
      ${cyGroups(roles, period, (role, p) => `<td>${bar(p.figures, p.expected)}<span class="muted">${p.figures} of ${p.expected}</span></td>
        <td>${p.kpisWithEvidence === role.kpis.length ? '<span class="pill ok">✓ All KPIs</span>' : `<span class="pill ${p.kpisWithEvidence ? 'warn' : 'ev-miss'}">${p.kpisWithEvidence} of ${role.kpis.length} KPIs</span>`}</td>
        <td>${p.comments.employee ? '<span class="pill ok">✓ Written</span>' : '<span class="muted">—</span>'}</td>
        <td>${p.comments.manager ? '<span class="pill ok">✓ Written</span>' : `<span class="pill ${r.needsComments ? 'warn' : 'plain'}">Not yet</span>`}</td>
        <td>${p.comments.hod ? '<span class="pill ok">✓ Written</span>' : `<span class="pill ${r.needsComments ? 'warn' : 'plain'}">Not yet</span>`}</td>
        ${r.needsComments ? `<td>${sigMarks(p.comments)}</td>` : ''}
        <td>${p.rating ? `<span class="pill ok">✓ Final</span> ${ratingPill(p.rating)}` : `<span class="pill warn">Not final</span><div class="muted">${esc(notFinalWhy(p, role.roleWeight))}</div>`}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span></td>`,
        ['Figures', 'Evidence', 'A. Employee', 'B &amp; C. Line manager', 'D. HOD', ...(r.needsComments ? ['Signatures'] : []), 'Status', 'Score'],
        role => `${srcLockRole(role, period)}<details class="cy-kpis"><summary>KPI by KPI — the figures, then the evidence for each KPI (${plural(role.kpis.length, 'KPI')})</summary>${cyKpis(role)}</details>`)}`;
  } else if (tab === 'sign') {
    // ready = the line manager and the HOD have signed; waiting = not yet; done = HR has signed (the employee signs last); escalated = the employee disagrees
    if (!['escalated', 'ready', 'waiting', 'done'].includes(hrTab)) hrTab = 'ready';
    const n = k => ppl.filter(p => hrStage(p) === k).length, shown = roles.map(x => ({ ...x, people: x.people.filter(p => hrStage(p) === hrTab) })).filter(x => x.people.length);
    const mayHr = can.hr() && !ME.preview && !period.closed;
    const score = p => `<td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating || p.figures === p.expected ? 100 : n1(p.withData)}</span></td>`;
    const tabBtn = (k, label, cls) => `<button type="button" class="link ftab" role="tab" data-hrtab="${k}" aria-selected="${hrTab === k}">${label} <span class="n ${cls}">${n(k)}</span></button>`;
    const views = {
      escalated: ['The employee signed last but ticked <b>I disagree</b> with the rating. HR follows each one up (talks to them, the line manager and the HOD, checks the figures and evidence), then writes HR\'s reply on the scorecard: either the rating stands, and the scorecard is final, or it goes back to the line manager to change (every signature is taken back).',
        (role, p) => `${score(p)}<td class="cy-reason">“${esc((p.notes && p.notes.emp_view_text) || '')}”<div class="muted">signed ${p.signs && p.signs.employee ? esc(when(p.signs.employee.at)) : ''}</div></td><td>${p.notes && p.notes.appeal_by ? esc(p.notes.appeal_by) : '—'}</td>
          <td class="num"><a class="btn small" href="#card/${period.id}/${role.id}/${p.id}">Follow up →</a></td>`,
        ['Score', 'Their reasons', 'May appeal until', ''], 'Nobody has disagreed with their rating.'],
      ready: [`Scorecards the line manager (B and C) and the HOD (D) have both signed. Click a person to read their figures and comments, or <b>View scorecard</b> for the whole scorecard, then click <b>Calibrate &amp; sign as HR</b>: on the scorecard, fill in HR's part (any critical breach — that sets the level to L2 —, the verification status, the calibrated level and final score, the mandated HR action) and sign. Then the employee answers E and signs last, and the scorecard is final.`,
        (role, p) => `${score(p)}<td>${signedLine(p.signs && p.signs.manager)}</td><td>${signedLine(p.signs && p.signs.hod)}</td>
          <td class="num">${mayHr ? `<a class="btn small" href="#card/${period.id}/${role.id}/${p.id}">✍ Calibrate &amp; sign as HR →</a>` : `<span class="muted">${period.closed ? 'Month closed' : 'HR signs'}</span>`}</td>`,
        ['Score', 'Line manager', 'HOD', ''], `No scorecard is waiting for HR's signature${n('waiting') ? ` — ${plural(n('waiting'), 'scorecard')} ${n('waiting') === 1 ? 'is' : 'are'} not ready yet: see <b>Not ready yet</b> for what each is waiting for` : ''}.`],
      waiting: ['Not ready for HR yet: figures still missing, or the line manager (B and C) or the HOD (D) has not signed. The last column says what is still to happen.',
        (role, p) => `${score(p)}<td>${sigMarks(p.comments)}</td><td class="muted">${esc(notFinalWhy(p, role.roleWeight))}</td>`,
        ['Score', 'Signatures', 'Still to happen'], 'Nothing is waiting for the employee, the line manager or the HOD.'],
      done: ['Scorecards HR has signed. The employee then answers E and signs, and Internal Audit verifies the evidence and signs last; then the scorecard is final. Until the employee signs, HR can take its signature back (for example to let the HOD change D).',
        (role, p) => `${score(p)}<td>${p.rating ? ratingPill(p.rating) : '<span class="muted">—</span>'}</td><td>${signedLine(p.signs && p.signs.hr)}</td><td>${signedLine(p.signs && p.signs.employee)}</td>
          <td class="num">${mayHr && !(p.signs && p.signs.employee) ? `<button type="button" class="ghost small" data-hrunsign="${p.id}" data-name="${esc(p.name)}">Take back</button>` : ''}</td>`,
        ['Score', 'Rating', 'HR signature', 'Employee (last)', ''], 'HR has not signed any scorecard yet this month.']
    };
    const [note, cells, heads, none] = views[hrTab];
    body = !r.needsComments ? `<div class="card muted">${esc(period.label)} does not need signatures: they start with November 2026. See <a href="${href('post')}">4. Final scorecards</a>.</div>`
      : `<div class="metrics small">
          ${n('escalated') ? statCard(null, `${n('escalated')}`, 'Escalated to HR', 'they disagree with the rating — HR follows up', false) : ''}
          ${statCard(null, `${n('ready')}`, 'Ready for HR to sign', 'employee and line manager have signed', !n('ready'))}
          ${statCard(null, `${n('waiting')}`, 'Not ready yet', 'waiting for figures, comments or signatures', !n('waiting'))}
          ${statCard(null, `${n('done')} <small>of ${ppl.length}</small>`, 'Signed by HR', bar(n('done'), ppl.length), n('done') === ppl.length)}</div>
        <div class="fig-tabs sc-tabs" role="tablist" aria-label="HR signatures">${n('escalated') || hrTab === 'escalated' ? tabBtn('escalated', 'Escalated to HR', 'n-bad') : ''}${tabBtn('ready', 'Ready for HR to sign', 'n-warn')}${tabBtn('waiting', 'Not ready yet', 'n-plain')}${tabBtn('done', 'Signed by HR', 'n-ok')}</div>
        <p class="muted tab-note">${note}</p>
        ${shown.length ? cyGroups(shown, period, cells, heads) : `<p class="tab-none neutral">${none}</p>`}`;
  } else if (tab === 'audit') {
    // Internal Audit signs last: ready (the employee has signed E) · not ready yet · signed (All KPIs or Sample verified); the signing is on each scorecard
    if (!['ready', 'waiting', 'done'].includes(iaTab)) iaTab = 'ready';
    const n = k => ppl.filter(p => iaStage(p) === k).length, done = n('done');
    const shown = roles.map(x => ({ ...x, people: x.people.filter(p => iaStage(p) === iaTab) })).filter(x => x.people.length);
    const mayIa = ME.role === 'management' && !ME.preview && !period.closed;
    const TABW = { ready: 'Ready for Internal Audit', waiting: 'Not ready yet', done: 'Signed by Internal Audit' };
    const tabBtn = (k, cls) => `<button type="button" class="link ftab" role="tab" data-iatab="${k}" aria-selected="${iaTab === k}">${TABW[k]} <span class="n ${cls}">${n(k)}</span></button>`;
    const who = p => { const a = p.comments && p.comments.ia; return a ? `<b>${esc(IA_WORDS[a.status])}</b><div class="muted">${esc(a.by || '')} · ${esc(when(a.at))}</div>${p.notes && p.notes.ia_note ? `<div class="muted cy-reason">“${esc(p.notes.ia_note.slice(0, 140))}${p.notes.ia_note.length > 140 ? '…' : ''}”</div>` : ''}` : '<span class="muted">—</span>'; };
    const notes = { ready: `The line manager, the HOD, HR and the employee have signed: Internal Audit signs last. ${mayIa ? 'Click <b>Verify &amp; sign →</b>, check the evidence files against the figures, then tick <b>All KPIs verified</b> or <b>Sample verified</b> on the scorecard and save — that is your signature, and the scorecard is then final.' : 'An Auditor signs each one on the scorecard.'} Click a person to see each figure and its evidence here.`,
      waiting: 'Not ready for Internal Audit yet: figures, comments or an earlier signature (line manager, HOD, HR, employee) are still missing, or the employee disagrees and HR is following it up. Internal Audit can already look at the evidence and save a note.',
      done: 'Signed by Internal Audit (All KPIs verified, or a Sample — the note says which): these scorecards are final.' };
    body = !r.needsComments ? `<div class="card muted">${esc(period.label)} does not need signatures: they start with November 2026.</div>` : `<div class="metrics small">
        ${statCard(null, `${n('ready')}`, 'Ready for Internal Audit', 'the employee has signed E', !n('ready'))}
        ${statCard(null, `${n('waiting')}`, 'Not ready yet', 'earlier signatures still missing', !n('waiting'))}
        ${statCard(null, `${done} <small>of ${ppl.length}</small>`, 'Signed by Internal Audit', bar(done, ppl.length), done === ppl.length)}</div>
      <div class="fig-tabs sc-tabs" role="tablist" aria-label="Internal Audit sign-off">${tabBtn('ready', 'n-warn')}${tabBtn('waiting', 'n-plain')}${tabBtn('done', 'n-ok')}</div>
      <p class="muted tab-note">${notes[iaTab]}</p>
      ${shown.length ? cyGroups(shown, period, (role, p) => `<td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span></td>
          <td>${bar(p.figures, p.expected)}<span class="muted">${p.figures} of ${p.expected}</span></td>
          <td>${p.kpisWithEvidence === role.kpis.length ? '<span class="pill ok">✓ All KPIs</span>' : `<span class="pill ${p.kpisWithEvidence ? 'warn' : 'ev-miss'}">${p.kpisWithEvidence} of ${role.kpis.length} KPIs</span>`}<div class="muted">${plural(p.evidence.length, 'file')}</div></td>
          <td>${iaTab === 'waiting' ? `<span class="muted">${esc(notFinalWhy(p, role.roleWeight))}</span>` : sigMarks(p.comments)}</td>
          <td>${who(p)}</td>
          <td class="num">${mayIa && iaTab === 'ready' ? `<a class="btn small" href="#card/${period.id}/${role.id}/${p.id}">Verify &amp; sign →</a>` : ''}</td>`,
          ['Score', 'Figures', 'Evidence', iaTab === 'waiting' ? 'Still to happen' : 'Signatures', 'Internal Audit', ''])
        : `<p class="tab-none neutral">${iaTab === 'ready' ? `Nothing is waiting for Internal Audit${n('waiting') ? ` — ${plural(n('waiting'), 'scorecard')} ${n('waiting') === 1 ? 'is' : 'are'} not ready yet` : ''}.` : iaTab === 'waiting' ? 'Every scorecard is ready for, or signed by, Internal Audit.' : 'Internal Audit has not signed any scorecard yet this month.'}</p>`}`;
  } else {
    const fin = roles.map(x => ({ ...x, people: x.people.filter(p => p.rating) })).filter(x => x.people.length), n = fin.reduce((a, x) => a + x.people.length, 0);
    const finDepts = [...new Set(fin.map(x => x.dept))];
    const zip = d => `<a class="btn ghost small" href="/api/reports/cards?period=${period.id}&dept=${encodeURIComponent(d)}&final=1" title="Every final scorecard in ${esc(d)} with its evidence, in one zip file">${ICON.download}Scorecards + evidence (zip)</a>`;
    body = !n ? `<div class="card muted">No scorecard is final yet for ${esc(period.label)}${dept ? ` in ${esc(dept)}` : ''}. ${r.needsComments ? `A scorecard is final once every figure is in, A to D are written and the line manager, the HOD, HR and the employee have signed it, in that order (<a href="${href('sign')}">HR signatures</a>).` : 'A scorecard is final once every figure is in and the role\'s weights add up to 100%.'} See <a href="${href('fill')}">2. Scorecard filling</a>.</div>`
      : `<div class="metrics small">${statCard(null, n, 'Final scorecards', `of ${plural(ppl.length, 'person', 'people')}`, n === ppl.length)}
          ${(() => { const e = fin.reduce((a, x) => a + x.people.reduce((b, p) => b + p.evidence.length, 0), 0); return statCard(null, e, 'Evidence files', 'attached to these scorecards', e > 0); })()}</div>
        <div class="row cy-zips">${finDepts.map(zip).join('')}</div>
        <p class="muted">Click a person to see their figures, evidence files and comments. <b>View scorecard</b> opens the printable scorecard.</p>
        ${cyGroups(fin, period, (role, p) => `<td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ 100</span></td><td>${ratingPill(p.rating)}</td>
          <td>${p.evidence.length ? `${plural(p.evidence.length, 'file')}<div class="muted cy-evnames">${esc([...new Set(p.evidence.map(e => e.file_name))].slice(0, 3).join(', '))}${new Set(p.evidence.map(e => e.file_name)).size > 3 ? '…' : ''}</div>` : '<span class="pill ev-miss">No evidence</span>'}</td>
          <td>${p.notes && p.notes.rec ? esc(RECS_WORDS[p.notes.rec] || p.notes.rec) : '<span class="muted">—</span>'}</td>`,
          ['Score', 'Rating', 'Evidence', 'Recommendation (D)'])}`;
  }
  $('#view').innerHTML = `${head}${tabs}${filters}${closedNote(periods.find(p => p.id === period.id))}${body}`;
  $('#cyP').onchange = e => { location.hash = href(tab, e.target.value); };
  $('#cyD').onchange = e => { location.hash = href(tab, period.id, e.target.value); };
  // HR signatures: switch list, sign, take a signature back (the page redraws where it was)
  const again = () => { const y = window.scrollY; return route().then(() => window.scrollTo(0, y)); };
  document.querySelectorAll('[data-hrtab]').forEach(b => b.onclick = () => { hrTab = b.dataset.hrtab; again(); });
  document.querySelectorAll('[data-iatab]').forEach(b => b.onclick = () => { iaTab = b.dataset.iatab; again(); });
  document.querySelectorAll('[data-hrsign]').forEach(b => b.onclick = async () => { b.disabled = true;
    try { await api(`/api/signs/${period.id}/${b.dataset.hrsign}`, { method: 'POST', body: { part: 'hr' } }); toast(`Signed as HR — ${b.dataset.name} answers E and signs last`); await again(); }
    catch (err) { b.disabled = false; toast(err.message, true); } });
  document.querySelectorAll('[data-hrunsign]').forEach(b => b.onclick = async () => {
    if (!await ask(`Take back HR's signature on ${b.dataset.name}'s scorecard?\n\nThe employee can't sign until HR signs it again.`, { ok: 'Take back the signature', cancel: 'Keep it signed' })) return;
    b.disabled = true;
    try { await api(`/api/signs/${period.id}/${b.dataset.hrunsign}/hr`, { method: 'DELETE' }); toast('HR signature taken back'); await again(); }
    catch (err) { b.disabled = false; toast(err.message, true); } });
  bindCyRows(r, period);
}
// one table per role, grouped by department; each person's row opens their detail underneath
function cyGroups(roles, period, cells, heads, after = () => '') {
  return [...new Set(roles.map(x => x.dept))].map(d => `<h2 class="dept-h">${esc(d)}</h2>
    ${roles.filter(x => x.dept === d).map(role => `<section class="mgr-role"><h3 class="role-h"><span>${esc(role.name)}</span><span class="dept-tag">${plural(role.people.length, 'person', 'people')}</span></h3>
      <div class="wrap"><table class="cy-table"><tr><th>Person</th>${heads.map(h => `<th${/Score/.test(h) ? ' class="num"' : ''}>${h}</th>`).join('')}<th></th></tr>
      ${role.people.map(p => { const key = `${role.id}:${p.id}`, open = cyOpen.has(key);
        return `<tr class="cy-row${open ? ' open' : ''}" data-cy="${key}" tabindex="0" aria-expanded="${open}" data-q="${esc(`${p.name} ${p.staff_no || ''}`.toLowerCase())}">
          <td><span class="cy-tw" aria-hidden="true">${open ? '▾' : '▸'}</span> <b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}${p.reports_to ? `<div class="muted">Reports to ${esc(p.reports_to.name)}</div>` : ''}</td>
          ${cells(role, p)}<td class="num"><a class="btn small ghost" href="#card/${period.id}/${role.id}/${p.id}">View scorecard</a></td></tr>
          ${open ? `<tr class="cy-detail" data-for="${key}"><td colspan="${heads.length + 2}">${cyDetail(role, p)}</td></tr>` : ''}`; }).join('')}
      </table></div>${after(role)}</section>`).join('')}`).join('');
}
// an evidence file as the monthly figures page shows it: its type, its name (opens it), size, who added it and when
const cyFile = e => `<li><span class="ext" aria-hidden="true">${esc(((String(e.file_name).match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'file').toUpperCase())}</span>
  <div class="ev-file"><a href="/api/evidence/${e.id}/file" target="_blank" rel="noopener">${esc(e.file_name)}</a>${e.description ? `<span class="ev-desc">${esc(e.description)}</span>` : ''}
    <span class="muted">${e.size ? `${fileSize(e.size)} · ` : ''}added by ${esc(e.by || '')}${e.at ? `, ${new Date(e.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}${e.whole_role ? ' · <b>for everyone in this role</b>' : ''}</span></div></li>`;
// ---------- the source of a KPI's target, checked against the source documents (lib/srcdocs.js) ----------
// One line (what the check found) and, folded under it, each document the JD names: is it uploaded, the same version, is each
// section in it, and does the section state the target. A scanned document can't be read, so a person says (canConfirm).
const SRC_PILL = { ok: ['ok', '✓ Source checked'], info: ['info', 'Target set by the JD itself'], warn: ['warn', 'To look at'], bad: ['bad', 'Wrong or missing'], none: ['plain', 'No source named'] };
const srcPill = c => { const [cls, w] = SRC_PILL[c.level] || SRC_PILL.none; return `<span class="pill ${cls}">${w}</span>`; };
const srcDocLink = d => `<a href="/api/srcdocs/${d.id}/file" target="_blank" rel="noopener">${esc(d.title)}</a>${d.version ? ` <span class="muted">v${esc(d.version)}</span>` : ''}`;
const listWords = xs => xs.map(x => `<b>${esc(x)}</b>`).join(', ');
function srcCheck(c, { kpi, canConfirm = false, open = false } = {}) {
  if (!c) return '';
  const tg = c.targets.length ? listWords(c.targets) : 'the target';
  const cite = x => {
    const named = `${esc(x.name)}${x.ref ? ` <span class="muted">(${esc(x.ref)}${x.version ? ` v${esc(x.version)}` : ''})</span>` : x.version ? ` <span class="muted">v${esc(x.version)}</span>` : ''}${x.sections.length ? ` — section ${x.sections.map(esc).join(', ')}` : ''}`;
    if (!x.doc) return `<li class="src-c bad"><b>${named}</b><div>✕ Not in the source documents yet</div></li>`;
    const head = `<b>${x.attachedOnly ? 'Attached to this KPI' : named}</b><div class="muted">Document: ${srcDocLink(x.doc)}${x.doc.ref && x.doc.ref !== x.ref ? ` · ${esc(x.doc.ref)}` : ''}${x.linked && !x.attachedOnly ? ' · attached to this KPI' : ''}</div>`;
    if (x.state === 'version') return `<li class="src-c bad">${head}<div>✕ The JD names version ${esc(x.version)}; the uploaded one is version ${esc(x.doc.version)}</div></li>`;
    if (['unread', 'person-yes', 'person-no'].includes(x.state)) {
      const a = x.confirm;
      const said = a ? `<div>${a.answer === 'yes' ? '✓' : '✕'} <b>${esc(a.by)}</b> checked it: ${a.answer === 'yes' ? 'it states the target' : 'it does not state the target'}${a.page ? ` (page ${esc(a.page)})` : ''} <span class="muted">· ${esc(when(a.at))}</span></div>` : '';
      const ask = canConfirm ? `<div class="src-ask" data-kpi="${kpi}" data-doc="${x.doc.id}"><span>${a ? 'Check it again:' : 'Open it'}${x.sections.length ? ` — section ${x.sections.map(esc).join(', ')}` : ''}. Does it state ${tg}?</span>
        <label class="src-pg">Page <input name="page" size="4" maxlength="10" value="${esc(a?.page || '')}"></label><button type="button" class="small" data-srcans="yes">Yes, it does</button><button type="button" class="small ghost" data-srcans="no">No</button></div>` : '';
      return `<li class="src-c ${x.state === 'person-yes' ? 'ok' : x.state === 'person-no' ? 'bad' : 'warn'}">${head}${x.state === 'unread' ? '<div>⚠ Scanned: the system cannot read it, so a person checks it.</div>' : ''}${said}${ask}</li>`;
    }
    // per section: its heading in the document, whether the title written matches it, and — the main thing — whether it states the target
    const secs = (x.secs || []).map(s => s.found ? `<li class="${s.titleOk === false ? 'bad' : s.has.length ? 'ok' : ''}">${s.titleOk === false ? '✕' : s.has.length ? '✓' : '•'} Section <b>${esc(s.heading || s.no)}</b>${x.doc.kind === 'pdf' ? ` <span class="muted">(page ${s.page})</span>` : ''} — ${s.has.length ? `states the target ${listWords(s.has)}` : `does not state ${tg}`}
        ${s.titleOk === false ? `<div class="src-title">✕ Written as “${esc(s.title)}” — but section ${esc(s.no)} is “${esc(s.heading.replace(/^\S+\s+/, ''))}”.${s.titleAt ? ` “${esc(s.title)}” is section <b>${esc(s.titleAt.no)}</b> now: write that number instead.` : ''}</div>` : ''}
        <details class="src-ex"><summary>What it says</summary><div>${esc(s.excerpt)}${s.excerpt.length >= 600 ? '…' : ''}</div></details></li>`
      : `<li class="bad">✕ Section ${esc(s.no)}${s.title ? ` “${esc(s.title)}”` : ''} is not in this document${s.titleAt ? ` — “${esc(s.title)}” is section <b>${esc(s.titleAt.no)}</b>` : ''}</li>`).join('');
    const whole = !(x.secs || []).length ? `<div>${x.inDoc.length ? `✓ States ${listWords(x.inDoc)}` : `Does not state ${tg}`} <span class="muted">(no section was given, so the whole document was searched)</span></div>` : '';
    const where = x.state === 'elsewhere' ? x.where.map(w => `<div>It states <b>${esc(w.word)}</b> elsewhere${w.under ? ` — under <b>${esc(w.under)}</b>` : ''}${x.doc.kind === 'pdf' ? `, page ${w.page}` : ''}: “${esc(w.line)}”</div>`).join('') : '';
    return `<li class="src-c ${x.state === 'ok' ? 'ok' : ['nosection', 'wrongtitle'].includes(x.state) ? 'bad' : 'warn'}">${head}${secs ? `<ul class="src-secs">${secs}</ul>` : ''}${whole}${where}</li>`;
  };
  return `<div class="src-check lvl-${c.level}">${srcPill(c)} <span class="src-t">${esc(c.text)}</span>
    ${c.cites.length || c.notes.length ? `<details class="src-more"${open ? ' open' : ''}><summary>What was checked</summary><ul class="src-cites">${c.cites.map(cite).join('')}</ul>
      ${c.notes.map(n => `<div class="muted src-note">The JD's note: “${esc(n)}”</div>`).join('')}</details>` : ''}</div>`;
}
// A KPI's source of target is stated by REFERRING to a document already uploaded on Source documents (the one place where
// documents are uploaded): pick it, write the section — "IT SOP v1.8, section 3.1". It is then checked like the JD's column.
let SRC_NAMES = [];
const loadSrcNames = async () => { try { SRC_NAMES = await api('/api/srcdocs/names'); } catch { SRC_NAMES = []; } };
const srcName = d => `${d.title}${d.version && !d.title.toLowerCase().replace(/\s+/g, '').includes(`v${d.version}`) ? ` v${d.version}` : ''}${d.ref && !d.title.includes(d.ref) ? ` (${d.ref})` : ''}`;
function srcPick(kpiId, { picked = null, section = '', dept = '' } = {}) {
  const none = !SRC_NAMES.length, opt = d => `<option value="${d.id}"${picked === d.id ? ' selected' : ''}>${esc(srcName(d))}</option>`;
  // only the KPI's department's documents and company-wide ones (an IT KPI never lists an HR SOP); the section comes from the JD
  const groups = [[dept, SRC_NAMES.filter(d => dept && d.dept === dept)], ['Company-wide', SRC_NAMES.filter(d => !d.dept)]].filter(g => g[1].length);
  const empty = !groups.length;
  return `<form class="src-pick" data-kpi="${kpiId}">
    <label class="field"><span>Document</span><select name="doc" required${empty ? ' disabled' : ''}><option value="">${empty ? `Nothing uploaded for ${esc(dept || 'this department')} yet` : '— Pick an uploaded document —'}</option>
      ${groups.map(([g, ds]) => `<optgroup label="${esc(g)}">${ds.map(opt).join('')}</optgroup>`).join('')}</select></label>
    <button${empty ? ' disabled' : ''}>Check it</button>
    <span class="muted">The system reads the section from the JD's Source of target and checks the target is written there. Not in the list? Upload it first on <a href="#srcdocs">Upload sources of target</a> — once, for everyone.</span></form>`;
}
function bindSrcPick(root, again) {
  root.querySelectorAll('form.src-pick').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      const c = await api('/api/srcdocs/pick', { method: 'PUT', body: { kpi: +f.dataset.kpi, doc: +f.doc.value } });
      toast(c.uploaded ? `Saved — ${c.text}` : 'Saved'); const y = window.scrollY; await again(); window.scrollTo(0, y);
    } catch (err) { btn.disabled = false; fail(err); }
  });
}
// a person's answer for a scanned document; again() redraws the page
function bindSrcChecks(root, again) {
  root.querySelectorAll('.src-ask [data-srcans]').forEach(b => b.onclick = async () => {
    const box = b.closest('.src-ask');
    try { await api('/api/srcdocs/confirm', { method: 'POST', body: { kpi: +box.dataset.kpi, doc: +box.dataset.doc, answer: b.dataset.srcans, page: box.querySelector('[name=page]').value } });
      toast('Saved — your check is kept with your name'); const y = window.scrollY; await again(); window.scrollTo(0, y); } catch (e) { fail(e); }
  });
}
// the JD against HR's JD template (lib/jdcheck.js): one line, and what is missing folded under it
function jdTemplateLine(ch, { open = false } = {}) {
  if (!ch) return '';
  const bad = ch.items.filter(i => !i.ok), groups = [...new Set(bad.map(i => i.group))];
  if (!bad.length) return `<div class="jd-tpl ok"><span class="pill ok">✓ JD template complete</span> <span class="muted">it has all ${ch.of} things HR's JD template asks for</span></div>`;
  return `<details class="jd-tpl"${open ? ' open' : ''}><summary><span class="pill ${ch.missing ? 'bad' : 'warn'}">JD template: ${ch.missing ? `${ch.missing} missing` : ''}${ch.missing && ch.checks ? ', ' : ''}${ch.checks ? `${ch.checks} to check` : ''}</span> <span class="muted">against HR's JD template — see what</span></summary>
    ${groups.map(g => `<div class="jd-g"><b>${esc(g)}</b><ul>${bad.filter(i => i.group === g).map(i => `<li class="${i.level === 'missing' ? 'bad' : 'warn'}">${i.level === 'missing' ? '✕' : '⚠'} ${esc(i.text)}</li>`).join('')}</ul></div>`).join('')}</details>`;
}

// ---------- Source documents: the SOPs, SLAs and policies the JDs name — uploaded once, read, and every KPI checked against them ----------
let srcEdit = null; // the document whose name / reference / version HR is changing
async function srcDocsPage(dept = null) {
  const r = await api('/api/srcdocs'), again = () => srcDocsPage(dept);
  // on a department's tab: its own documents and the company-wide ones, and only its KPIs
  if (dept) {
    r.kpis = r.kpis.filter(k => k.dept === dept);
    r.docs = r.docs.filter(d => d.dept === dept || !d.dept || d.kpis.some(k => k.dept === dept));
    r.missing = r.missing.map(m => ({ ...m, kpis: m.kpis.filter(k => k.dept === dept) })).filter(m => m.kpis.length);
  }
  const ks = r.kpis, n = l => ks.filter(k => k.check.level === l).length, hr = can.hr(), up = hr || ME.role === 'manager';
  // a line manager's documents go under their own department unless they pick another
  const myDept = dept || (ME.role === 'manager' ? (ME.depts[0] || (r.depts || [])[0] || '') : '');
  const deptOpts = cur => `<option value="">Company-wide</option>${(r.depts || []).map(x => `<option${x === cur ? ' selected' : ''}>${esc(x)}</option>`).join('')}`;
  const kpiLine = k => `<li>${esc(k.role)} · KPI ${k.no} <span class="muted">${esc(k.name)}</span>${k.level ? ` ${srcPill({ level: k.level })}` : ''}</li>`;
  const named = list => list.length ? `<details><summary>${plural(list.length, 'KPI')} · ${plural(new Set(list.map(k => k.role)).size, 'role')}</summary><ul class="sd-kpis">${list.map(kpiLine).join('')}</ul></details>` : '<span class="muted">No JD names it yet</span>';
  // one department: its documents (named in its roles' JDs, or uploaded for it) — uploaded or not — then each role's state
  const deptPanel = name => {
    const mine = k => k.dept === name;
    const notUp = r.missing.map(m => ({ ...m, kpis: m.kpis.filter(mine) })).filter(m => m.kpis.length);
    const up = r.docs.map(d => ({ ...d, kpis: d.kpis.filter(mine) })).filter(d => d.kpis.length || d.dept === name);
    // a line manager HR did not give this department to: only the roles their team is in
    const limited = ME.role === 'manager' && !ME.depts.includes(name);
    const roles = (r.roles || []).filter(mine).filter(x => !limited || x.team);
    // per role: documents its JD names that are not uploaded, and KPIs whose JD names no document
    const roleChip = x => { const miss = notUp.filter(m => m.kpis.some(k => k.role === x.name)).length, none = x.kpis - x.named;
      const [cls, word] = !x.kpis ? ['plain', 'no KPIs'] : miss ? ['bad', `${plural(miss, 'document')} not uploaded`] : !x.named ? ['warn', 'JD names no document'] : none ? ['warn', `${none} of ${x.kpis} KPIs name no document`] : ['ok', '✓ all uploaded'];
      return `<li><b>${esc(x.name)}</b>${x.people ? ` <span class="muted">· ${plural(x.people, 'person', 'people')}</span>` : ''} <span class="pill ${cls}">${word}</span></li>`; };
    const all = notUp.length + up.length;
    return `<section class="panel sd-dept"><div class="section-head"><h2>${esc(name)} <span class="count">${plural(all, 'document')}</span></h2>
        <span class="sh-right">${notUp.length ? `<span class="pill bad">${notUp.length} not uploaded</span>` : all ? '<span class="pill ok">✓ All uploaded</span>' : ''}</span></div>
      ${all ? `<div class="wrap"><table class="sd-t"><tr><th>Document</th><th>Uploaded?</th><th>Version</th><th>Named in the JD by</th><th class="num">Added</th></tr>
        ${notUp.map(m => `<tr class="sd-miss"><td><b>${esc(m.name)}</b>${m.ref ? `<div class="muted">${esc(m.ref)}</div>` : ''}</td><td><span class="pill bad">✕ Not uploaded</span></td>
          <td>${m.versions.map(esc).join(', ') || '<span class="muted">—</span>'}</td><td>${named(m.kpis)}</td><td class="num"><span class="muted">—</span></td></tr>`).join('')}
        ${up.map(docRow).join('')}</table></div>` : '<p class="muted">No document named in this department\'s JDs yet, and none uploaded for it.</p>'}
      ${!roles.length ? '' : roles.every(x => x.kpis && !x.named)
        // every role says the same thing: once, in words, with the roles folded away
        ? `<div class="hint">⚠ <b>${roles.length === 1 ? `The ${esc(roles[0].name)} JD names` : `None of the ${roles.length} ${limited ? 'roles your team is in' : 'roles'} name`} a source document yet.</b>
            ${roles.length === 1 ? 'Its' : 'Their'} JD${roles.length === 1 ? ' was' : 's were'} written before HR's JD template added the <b>Source of target</b> column (the document and section each target comes from, e.g. IT SOP v1.8, section 3.1.1), so there is nothing to upload against yet. ${hr ? 'Upload the corrected JDs on the template' : 'HR uploads the corrected JDs'}; this list then shows which documents are needed.
            <details class="sd-roles"><summary>See the ${plural(roles.length, 'role')}</summary><ul class="sd-rolelist">${roles.map(x => `<li><b>${esc(x.name)}</b>${x.people ? ` <span class="muted">· ${plural(x.people, 'person', 'people')}</span>` : ''}</li>`).join('')}</ul></details></div>`
        : `<details class="sd-roles"><summary>${limited ? 'Your team\'s roles' : 'Roles'} <span class="count">${roles.length}</span> — ${roles.filter(x => x.kpis && x.named === x.kpis && !notUp.some(m => m.kpis.some(k => k.role === x.name))).length} with every document uploaded</summary>
        <ul class="sd-rolelist">${roles.map(roleChip).join('')}</ul>
        <p class="muted">A role whose JD names no document: its JD's <b>Source of target</b> column is empty — correct the JD (document and section, e.g. IT SOP v1.8, section 3.1.1) and upload it again.</p></details>`}</section>`;
  };
  // which departments: a line manager's own (the JDs they look after), else all; a department's own tab: that one
  // (for a line manager the server sends only their own departments: the ones HR gave them, their team's roles' and their team's on the staff list)
  const shown = dept ? [dept] : (r.depts || []);
  const spare = r.docs.filter(d => !d.dept && !d.kpis.length); // company-wide, and no JD names it yet
  const docRow = d => srcEdit === d.id ? `<tr class="sd-edit"><td colspan="5"><form class="row" id="sdForm" data-id="${d.id}">
      <label class="field">Name<input name="title" value="${esc(d.title)}" maxlength="200" required></label>
      <label class="field">Reference code<input name="ref" value="${esc(d.ref || '')}" maxlength="60" placeholder="e.g. SFKL-IT-SOP-001"></label>
      <label class="field">Version<input name="version" value="${esc(d.version || '')}" maxlength="20" size="6" placeholder="e.g. 1.8"></label>
      <label class="field">Department<select name="dept">${deptOpts(d.dept)}</select></label>
      <button>Save</button><button type="button" class="ghost" id="sdCancel">Cancel</button></form>
      <p class="muted">The reference code and version are what the JDs' "Source of target" column is matched against. They were read from the document${d.readable ? '' : '\'s file name (it is scanned)'} — correct them here if they are wrong.</p></td></tr>`
    : `<tr><td><span class="ext" aria-hidden="true">${esc(((d.file_name.match(/\.([a-z0-9]{1,5})$/i) || [])[1] || 'file').toUpperCase())}</span> ${srcDocLink({ ...d, version: null })}<div class="muted">${d.ref ? `${esc(d.ref)} · ` : ''}${d.dept ? '' : 'Company-wide · '}${esc(d.file_name)} · ${fileSize(d.size)}</div></td>
      <td><span class="pill ok">✓ Uploaded</span><div class="muted">${d.readable ? `read by the system${d.pages ? ` · ${plural(d.pages, 'page')}` : ''}` : 'scanned — a person checks it'}</div></td>
      <td>${d.version ? esc(d.version) : '<span class="muted">—</span>'}</td>
      <td>${named(d.kpis)}</td>
      <td class="num"><span class="muted">${esc(d.by || '')}<br>${esc(new Date(d.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))}</span>
        ${hr ? `<div class="row end"><button class="ghost small" data-sdedit="${d.id}">Edit</button><button class="ghost small danger" data-sddel="${d.id}">Remove</button></div>` : ''}</td></tr>`;
  const lead = 'The documents each department\'s targets come from — SOPs, SLAs, policies, the approved budget — and whether each one is uploaded. The JDs\' <b>Source of target</b> column names them (e.g. <b>IT SOP v1.8, section 3.1</b>). Upload each one <b>once</b>; the system reads it and checks that the section states the target.';
  $('#view').innerHTML = `${dept ? `<div class="mgr-intro"><h1>${esc(dept)}</h1>${mgrTabs(dept, 'targets')}<p class="lead">${lead}</p></div>`
      : ME.role === 'manager' ? myHead('Upload sources of target', 'srcdocs', lead) : pageHead('Upload sources of target', lead)}
    ${up ? `<div class="card sd-up"><div class="row"><label class="field">Department<select id="sdDept">${deptOpts(myDept)}</select></label><label class="btn">${ICON.upload}Upload documents<input type="file" id="sdFiles" multiple accept=".pdf,.docx,.xlsx,.csv,.txt,.jpg,.jpeg,.png" hidden></label>
      <span class="muted">PDF, Word or Excel — several at once. A scanned PDF can be uploaded too, but the system can't read it: a person then says whether it states the target.</span></div><div id="sdMsg" role="status"></div></div>` : ''}
    ${shown.length > 1 ? `<div class="card filters"><label class="search">${ICON.search}<input type="search" id="sdQ" placeholder="Search departments, roles or documents" aria-label="Search"></label>
      <span class="muted">${r.missing.length ? `<b>${plural(r.missing.length, 'document')}</b> named in the JDs ${r.missing.length === 1 ? 'is' : 'are'} not uploaded yet` : '✓ Every document the JDs name is uploaded'} · ${plural(r.docs.length, 'document')} uploaded</span></div>` : ''}
    ${shown.map(deptPanel).join('')}
    ${spare.length && !dept ? `<section class="panel sd-dept"><div class="section-head"><h2>Company-wide, not named in any JD yet <span class="count">${spare.length}</span></h2></div>
      <div class="wrap"><table class="sd-t"><tr><th>Document</th><th>Uploaded?</th><th>Version</th><th>Named in the JD by</th><th class="num">Added</th></tr>${spare.map(docRow).join('')}</table></div></section>` : ''}
    <p class="muted" id="sdNone" hidden>Nothing matches that search.</p>`;
  // search: hides the departments with no department name, role or document matching
  if ($('#sdQ')) $('#sdQ').oninput = e => { const q = e.target.value.trim().toLowerCase(); let n = 0;
    document.querySelectorAll('.sd-dept').forEach(s => { const hit = !q || s.textContent.toLowerCase().includes(q); s.hidden = !hit; if (hit) { n++; if (q) s.querySelector('.sd-roles')?.setAttribute('open', ''); } });
    $('#sdNone').hidden = n > 0; };
  if ($('#sdFiles')) $('#sdFiles').onchange = async e => {
    const files = [...e.target.files], msg = $('#sdMsg'), done = [];
    for (const f of files) {
      msg.innerHTML = `<div class="ev-up"><span>Uploading <b>${esc(f.name)}</b>…</span><progress></progress></div>`;
      try {
        if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB.`);
        let x = null;
        await sendWithProgress(`/api/srcdocs?name=${encodeURIComponent(f.name)}&dept=${encodeURIComponent($('#sdDept') ? $('#sdDept').value : '')}`, f, (sent, total) => { msg.querySelector('progress')?.setAttribute('value', String(Math.floor(100 * sent / total))); msg.querySelector('progress')?.setAttribute('max', '100'); }).then(v => { x = v; });
        done.push(`✓ ${esc(f.name)}${x && x.fresh === false ? ' <span class="muted">(already uploaded — same file)</span>' : ''}`);
      } catch (err) { done.push(`⚠ ${esc(f.name)}: ${esc(err.message)}`); }
    }
    await again();
    $('#sdMsg') && ($('#sdMsg').innerHTML = `<div class="hint good">${done.join('<br>')}</div>`);
  };
  document.querySelectorAll('[data-sdedit]').forEach(b => b.onclick = () => { srcEdit = +b.dataset.sdedit; again(); });
  if ($('#sdCancel')) $('#sdCancel').onclick = () => { srcEdit = null; again(); };
  if ($('#sdForm')) $('#sdForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    try { await api(`/api/srcdocs/${f.dataset.id}`, { method: 'PUT', body: { title: f.title.value, ref: f.ref.value, version: f.version.value, dept: f.dept.value } }); srcEdit = null; toast('Saved — every KPI is checked again against it'); again(); } catch (err) { fail(err); }
  };
  document.querySelectorAll('[data-sddel]').forEach(b => b.onclick = async () => {
    if (!await ask('Remove this source document? It is kept on record (with who removed it). KPIs that name it will show it as not uploaded, and their figures stay locked until it is uploaded again.')) return;
    try { await api(`/api/srcdocs/${b.dataset.sddel}`, { method: 'DELETE' }); toast('Removed'); again(); } catch (err) { fail(err); }
  });
}

// a role KPI by KPI, as the monthly figures page shows it (read only): each KPI, everyone's figure for it (who entered it, where it
// came from), then straight after it that KPI's evidence — each person's own document, then the one document for everyone in the role
function cyKpis(role) {
  const fig = (m, x) => !x ? '<span class="pill warn">Still to fill</span>' : x.denominator != null ? `<b>${n1(x.numerator)}</b> <span class="muted">out of</span> <b>${n1(x.denominator)}</b><div class="muted">= ${n1(x.value)}${m.unit === '%' ? '%' : ''}</div>`
    : m.scoring === 'met' ? `<b>${x.value ? 'Yes' : 'No'}</b>` : `<b>${n1(x.value)}</b>${m.unit && m.unit !== '%' ? ` <span class="muted">${esc(m.unit)}</span>` : m.unit === '%' ? '%' : ''}`;
  return role.kpis.map(k => {
    const of = k.measures.length * role.people.length, n = k.measures.reduce((a, m) => a + role.people.filter(p => p.results[m.id]).length, 0);
    const seen = new Set(), ev = role.people.flatMap(p => p.evidence).filter(e => e.kpi_id === k.id && !seen.has(e.id) && seen.add(e.id));
    const forAll = ev.filter(e => e.whole_role), ownOf = p => p.evidence.filter(e => e.kpi_id === k.id && !e.whole_role);
    const complete = n === of && ev.length > 0;
    const without = role.people.filter(p => !forAll.length && !ownOf(p).length).length;
    const plain = e => cyFile({ ...e, whole_role: false });
    return `<section class="todo-k ${complete ? 'ok' : n === of ? 'evwait' : 'warn'}">
      <div class="top"><span class="kno">${k.no}</span><h3 class="k-name">${esc(k.name)}</h3>${k.weight != null ? `<span class="k-w">weight ${n1(k.weight)}</span>` : ''}
        ${complete ? '<span class="pill ok">✓ Done</span>' : n === of ? '<span class="pill warn ev">Figures in — evidence missing</span>' : `<span class="pill warn">${of - n} of ${of} still to fill</span>`}</div>
      <dl class="kv"><dt>Figures come from</dt><dd>${esc(k.from || 'Not answered yet')}${k.source ? ` — ${esc(k.source)}` : ''}</dd></dl>
      ${k.tdoc ? `<div class="tdoc evid ${k.tdoc.ok ? 'has' : 'none'}"><div class="ev-top"><span class="step-n">1</span><span class="ev-title">Source of target</span><span class="ev-why">The document the target${k.tdoc.target ? ` <b>${esc(k.tdoc.target)}</b>` : ''} comes from.</span></div>
        ${!k.tdoc.monthly && k.tdoc.src && (k.tdoc.fromSources || !k.tdoc.doc) ? srcCheck(k.tdoc.src, { kpi: k.id })
          : k.tdoc.ok ? `<ul class="ev-list">${cyFile({ id: k.tdoc.doc.id, file_name: k.tdoc.doc.file_name, size: k.tdoc.doc.size, by: k.tdoc.doc.by, at: k.tdoc.doc.at }).replace(`/api/evidence/${k.tdoc.doc.id}/file`, `/api/targets/${k.tdoc.doc.id}/file`)}</ul>`
          : `<div class="ev-none">⚠ ${k.tdoc.stale ? `The JD or the target changed after ${esc(k.tdoc.stale.file_name)} was attached — a new one is needed.` : 'Not attached yet.'}${k.tdoc.needed ? ' Figures for this KPI stay locked until it is.' : ''}</div>`}</div>
        <div class="step-h"><span class="step-n">2</span><b>Figures</b></div>` : ''}
      ${k.measures.map(m => `<div class="entry"><div class="entry-head"><span class="m-name">${esc(m.name)}</span><span class="tgt"><span class="tgt-l">Target</span> <b>${esc(m.target)}</b></span></div>
        <div class="wrap"><table class="tt fig-table cy-fig"><thead><tr><th>Person</th><th>Figure</th><th>Where it came from</th><th>Entered by</th></tr></thead><tbody>
        ${role.people.map(p => { const x = p.results[m.id]; return `<tr><td class="who"><b>${esc(p.name)}</b>${p.staff_no ? `<span class="sno">${esc(p.staff_no)}</span>` : ''}</td>
          <td>${fig(m, x)}</td><td>${x && x.note ? esc(x.note) : '<span class="muted">—</span>'}</td>
          <td>${x ? `${x.by ? `<b>${esc(x.by)}</b>` : '<span class="muted">(not in the activity log)</span>'}<div class="muted">${x.at ? new Date(x.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</div>` : '<span class="muted">—</span>'}</td></tr>`; }).join('')}
        </tbody></table></div></div>`).join('')}
      <div class="evid${ev.length ? ' has' : ' none'}">
        <div class="ev-top">${k.tdoc ? '<span class="step-n">3</span>' : ''}<span class="ev-title">Evidence</span><span class="ev-why">The document each person's figures were taken from.</span>
          ${!ev.length ? '' : without ? `<span class="pill ev-miss">${without} of ${role.people.length} without a document</span>` : '<span class="pill ok">✓ Everyone has a document</span>'}</div>
        ${ev.length ? '' : '<div class="ev-none">⚠ Nothing attached yet.</div>'}
        <ul class="ev-people">${role.people.map(p => { const own = ownOf(p);
          return `<li class="ev-p${own.length || forAll.length ? ' ok' : ''}"><div class="ev-who"><b>${esc(p.name)}</b>${p.staff_no ? `<span class="sno">${esc(p.staff_no)}</span>` : ''}</div>
            <div class="ev-has">${own.length ? `<ul class="ev-list">${own.map(plain).join('')}</ul>` : forAll.length ? '<span class="ev-cover">✓ Covered by the document for everyone below</span>' : '<span class="ev-nothing">No document yet</span>'}</div></li>`; }).join('')}</ul>
        <div class="ev-all"><div class="ev-all-h"><b>One document for everyone in this role</b> <span class="muted">— e.g. a team report that has all their figures</span></div>
          ${forAll.length ? `<ul class="ev-list">${forAll.map(plain).join('')}</ul>` : '<span class="muted">None</span>'}</div>
      </div></section>`;
  }).join('');
}
// one person: every figure (who entered it, when, where it came from), the evidence for each KPI, and the review comments
function cyDetail(role, p) {
  const kpiRows = role.kpis.map(k => {
    const ev = p.evidence.filter(e => e.kpi_id === k.id);
    return k.measures.map((m, i) => { const x = p.results[m.id];
      return `<tr>${i === 0 ? `<td rowspan="${k.measures.length}"><b>${k.no}. ${esc(k.name)}</b><div class="muted">weight ${n1(k.weight)}% · ${p.points[k.id] != null ? `<b>${n1(p.points[k.id])}</b> points` : 'no points yet'}</div></td>` : ''}
        <td>${esc(m.name)}<div class="muted">target ${esc(m.target)}</div></td>
        <td class="num">${x ? `${x.denominator != null ? `${n1(x.numerator)} of ${n1(x.denominator)}<div class="muted">= ${n1(x.value)}${m.unit === '%' ? '%' : ''}</div>` : m.scoring === 'met' ? (x.value ? 'Yes' : 'No') : n1(x.value)}` : '<span class="pill warn">not in</span>'}</td>
        <td>${x ? `${x.by ? `<b>${esc(x.by)}</b>` : '<span class="muted">(not in the activity log)</span>'}<div class="muted">${esc(x.how || '')}${x.at ? ` · ${esc(when(x.at))}` : ''}</div>` : '<span class="muted">—</span>'}</td>
        <td>${x && x.note ? esc(x.note) : '<span class="muted">—</span>'}${i === 0 ? `<div class="muted">${esc(k.from || 'Source not answered yet')}${k.source ? ` · ${esc(k.source)}` : ''}</div>` : ''}</td>
        ${i === 0 ? `<td rowspan="${k.measures.length}" class="cy-ev">${ev.length ? `<ul class="ev-list">${ev.map(cyFile).join('')}</ul>` : '<span class="ev-none">✕ No evidence</span>'}</td>` : ''}</tr>`; }).join('');
  }).join('');
  const c = p.notes || {};
  const box = (t, v, by, at) => `<div class="cy-note"><b>${t}</b>${v ? `<div class="cy-text">${esc(v)}</div>${by ? `<div class="muted">— ${esc(by)}${at ? `, ${esc(when(at))}` : ''}</div>` : ''}` : '<div class="muted">Not written yet</div>'}</div>`;
  return `<div class="wrap"><table class="cy-figs"><tr><th>KPI</th><th>Measure</th><th class="num">Figure</th><th>Entered by</th><th>Where it came from</th><th>Evidence</th></tr>${kpiRows}</table></div>
    <div class="cy-notes">${box('A. Employee self-reflection &amp; achievements', c.self_text, c.self_by, c.self_at)}
      ${box('B. Manager appraisal summary &amp; strengths', c.strengths)}${box('C. Areas for improvement &amp; action plan', c.improve)}
      ${box('D. HOD final recommendation', c.rec ? `${RECS_WORDS[c.rec] || c.rec}${c.rec_why ? ` — ${c.rec_why}` : ''}` : '', c.hod_by, c.hod_at)}
      ${box('E. Employee response to the rating', c.emp_view ? `${c.emp_view === 'agree' ? 'Agrees with the rating' : `Disagrees${c.appeal_by ? ` (may appeal by ${c.appeal_by})` : ''}`}${c.emp_view_text ? ` — ${c.emp_view_text}` : ''}` : '', c.emp_view ? p.name : '', c.emp_view_at)}
      ${c.hr_reply ? box("HR's follow-up", `${c.hr_outcome === 'back' ? 'Sent back to the line manager to change' : 'The rating stands'} — ${c.hr_reply}`, c.hr_reply_by, c.hr_reply_at) : ''}</div>`;
}
function bindCyRows(r, period) {
  document.querySelectorAll('tr.cy-row').forEach(tr => {
    const flip = e => { if (e.target.closest('a,button')) return; const k = tr.dataset.cy; cyOpen.has(k) ? cyOpen.delete(k) : cyOpen.add(k); const y = window.scrollY; route().then(() => window.scrollTo(0, y)); };
    tr.onclick = flip; tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(e); } };
  });
  const q = $('#cyQ');
  if (q) q.oninput = () => { const v = q.value.trim().toLowerCase();
    document.querySelectorAll('tr.cy-row').forEach(tr => { const hit = !v || tr.dataset.q.includes(v); tr.hidden = !hit; const d = tr.nextElementSibling; if (d && d.classList.contains('cy-detail')) d.hidden = !hit; });
    document.querySelectorAll('#view section.mgr-role').forEach(s => { s.hidden = !!v && !s.querySelector('tr.cy-row:not([hidden])'); }); };
}
// tab 1: every role's KPIs as the JD has them, what each target is based on, and the figures to fill each month
async function cyPre(head, tabs, lead, dept, href) {
  const [roles] = await Promise.all([api('/api/cycle/pre'), loadSrcNames()]), depts = [...new Set(roles.map(r => r.dept))];
  if (dept && !depts.includes(dept)) dept = '';
  const shown = roles.filter(r => !dept || r.dept === dept), ks = shown.flatMap(r => r.kpis);
  const named = ks.filter(k => k.basis_jd || k.basis_hr || k.basis.length).length, sourced = ks.filter(k => k.from).length;
  const openP = (roles.find(r => r.period) || {}).period;
  const lv = l => ks.filter(k => k.tdoc && k.tdoc.src && k.tdoc.src.level === l).length, checkedOk = lv('ok') + lv('info');
  const upl = ks.filter(k => k.tdoc && k.tdoc.ok).length;
  // the source of the target, and its check: what the JD's "Source of target" column names (or, for an older JD, what HR noted
  // or its wording names), then the check against the source documents; a target set each period needs that month's document too
  const srcCell = (r, k) => {
    const t = k.tdoc;
    if (can.hr() && cyBasisEdit === k.id) return `<form class="cy-basis" data-kpi="${k.id}"><input name="basis" value="${esc(k.basis_hr || '')}" maxlength="300" placeholder="e.g. Service Delivery SLA 17 Sep 2026, Policy 4, the month's sales target"><div class="row"><button class="small">Save</button><button type="button" class="ghost small" data-cybx>Cancel</button></div></form>`;
    const auto = k.basis.map(b => `<div class="cy-b"><b>${esc(b.label)}</b><div class="muted">found in the JD's ${esc(b.col)} column: “${esc(b.text)}”</div></div>`).join('');
    const said = k.basis_jd ? `<div class="cy-b cy-jdsrc">${esc(k.basis_jd)}</div>`
      : `${k.basis_hr ? `<div class="cy-b"><b>${esc(k.basis_hr)}</b><div class="muted">noted by HR</div></div>` : ''}${auto}
        ${!k.basis_hr && !k.basis.length ? '<div class="muted">The JD has no "Source of target" column and its wording names none.</div>' : ''}
        ${can.hr() ? `<button type="button" class="linkish small" data-cyb="${k.id}">${k.basis_hr ? 'Change' : 'Add what it is based on'}</button>` : ''}`;
    // a target set each month: that month's document is attached HERE, before anyone fills in the month's figures
    // (the figures stay locked until it is in); HR attaches it, line managers can also do it from their figures page
    const monUp = can.hr() && t && t.monthly && openP && !t.ok
      ? `<label class="btn small ghost cy-up">📎 Attach ${esc(openP.label)}'s source of target<input type="file" data-cymon="${k.id}" data-role="${r.id}" accept=".pdf,.docx,.xlsx,.xlsm,.xls,.csv,.txt,.msg,.eml,.jpg,.jpeg,.png,.zip" hidden aria-label="Attach this month's source of target, KPI ${k.no}"></label>` : '';
    const go = !openP ? '<div class="muted">Open the month first; then attach its source of target here.</div>'
      : t && t.ok ? '' : can.hr() ? monUp : '<div class="muted">HR or the line manager attaches it before the figures are filled in.</div>';
    // a standing target: it refers to a document uploaded on Source documents — HR picks it here with its section
    const upHere = ''; // the JD's Source of target column names the document and section: nothing to pick here
    // the JD's wording mentions an SLA / policy but not which one: say exactly that, not "no source named"
    const vague = t && t.src && t.src.state === 'none' && !k.basis_jd && (k.basis_hr || k.basis.length)
      ? `<div class="src-check lvl-warn"><span class="pill warn">Which document?</span> <span class="src-t">The JD says “${esc(k.basis_hr || k.basis[0].text)}” but not which document — upload it so the target can be checked against it.</span></div>` : '';
    const month = t && t.monthly ? `<div class="cy-tdoc">${t.ok ? `<span class="pill ok">✓ ${esc(openP ? openP.label : '')} source of target</span> <a href="/api/targets/${t.doc.id}/file" target="_blank" rel="noopener">${esc(t.doc.file_name)}</a>`
      : `<span class="pill warn">${esc(openP ? openP.label : 'This month')}'s source of target not attached</span>`}<div class="muted">Set each period: a source of target is needed every month, before its figures are filled in</div>${go}</div>` : '';
    const legacy = t && !t.monthly && t.doc ? `<div class="muted">Also attached on the figures page: <a href="/api/targets/${t.doc.id}/file" target="_blank" rel="noopener">${esc(t.doc.file_name)}</a></div>` : '';
    // first, in one word: is the document uploaded? (a target set each month says so in its own box below)
    const missDocs = t && t.src ? (t.src.cites || []).filter(x => !x.doc).map(x => x.name) : [];
    const upState = !t || t.monthly ? '' : t.ok ? '<div class="cy-up"><span class="pill ok">✓ Document uploaded</span></div>'
      : missDocs.length ? `<div class="cy-up"><span class="pill bad">✕ Not uploaded</span> <span class="muted">${missDocs.map(esc).join(', ')}</span> <a href="#srcdocs">Upload →</a></div>`
      : !k.basis_jd ? '<div class="cy-up"><span class="pill bad">✕ No document named in the JD</span></div>' : '<div class="cy-up"><span class="pill warn">Not confirmed yet</span></div>';
    return `${upState}${said}${vague || (t && t.src ? srcCheck(t.src, { kpi: k.id, canConfirm: can.hr() }) : '')}${legacy}${month}${upHere}`;
  };
  // the role's KPI set against HR's JD template: 3 to 5 KPIs adding up to 100% — a role that breaks it is locked for the month
  const ruleLine = r => { const u = r.rule; if (!u) return '';
    const cnt = u.kpis >= u.min && u.kpis <= u.max, w = Math.abs(u.total - 100) < 0.001;
    return `<div class="cy-rule${u.locked ? ' rule-lock hint bad' : ''}"><span class="pill ${cnt ? 'ok' : 'bad'}">${cnt ? '✓' : '✕'} ${plural(u.kpis, 'KPI')}${cnt ? '' : ` — must be ${u.min} to ${u.max}`}</span>
      <span class="pill ${w ? 'ok' : 'bad'}">${w ? '✓' : '✕'} weights ${n1(u.total)}%${w ? '' : ' — must be 100%'}</span>
      ${u.locked ? `<span>🔒 <b>Locked for ${esc(openP ? openP.label : 'this month')}:</b> nobody can fill in this role's figures or scorecards until a corrected JD is uploaded.</span>`
        : !u.ok ? `<span>⚠ From <b>${monthName(u.from)}</b> this role will be locked unless a corrected JD is uploaded.</span>` : ''}</div>`; };
  const ruleOk = shown.filter(r => r.rule && r.rule.ok).length;
  $('#view').innerHTML = `${head}${tabs}
    <div class="card filters"><label class="field">Department<select id="cyD"><option value="">All departments</option>${depts.map(d => `<option${d === dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
      <label class="field">Role<select id="cyR"><option value="">Jump to a role…</option>${shown.map(r => `<option value="${r.id}">${esc(r.name)}${dept ? '' : ` — ${esc(r.dept)}`}</option>`).join('')}</select></label></div>
    <div class="metrics small">${statCard(null, `${ruleOk} <small>of ${shown.length}</small>`, 'Roles with 3–5 KPIs at 100%', ruleOk < shown.length ? (shown.some(r => r.rule && r.rule.locked) ? `${shown.length - ruleOk} locked until the JD is fixed` : `${shown.length - ruleOk} to fix before ${monthName((shown.find(r => r.rule) || {}).rule?.from)}`) : 'every role follows the JD template', ruleOk === shown.length)}
      ${statCard(null, `${named} <small>of ${ks.length}</small>`, 'Targets with a named source', 'an SLA, policy, standard or the period\'s target', named === ks.length)}
      ${statCard('#srcdocs', `${upl} <small>of ${ks.length}</small>`, 'Source documents in', 'needed before the figures are typed in', upl === ks.length)}
      ${statCard(null, `${checkedOk} <small>of ${ks.length}</small>`, 'Sources checked', `${lv('ok')} state the target · ${lv('info')} set by the JD itself`, checkedOk === ks.length)}
      ${statCard(null, `${sourced} <small>of ${ks.length}</small>`, 'KPIs: where figures come from', 'answered by the manager', sourced === ks.length)}</div>
    <p class="muted">The SOPs, SLAs and policies the JDs name are uploaded once on <a href="#srcdocs">Source documents</a>; every KPI that names one is checked against it. A target set each period needs its own document every month, attached here. <b>All of this comes before the month's figures:</b> a KPI's figure boxes stay locked — for managers, for staff on their own figures forms, and for figures from a system — until the source of its target is in.</p>
    ${[...new Set(shown.map(r => r.dept))].map(d => `<h2 class="dept-h">${esc(d)}</h2>${shown.filter(r => r.dept === d).map(r => `<section class="mgr-role" id="cyrole-${r.id}">
      <h3 class="role-h"><span><a href="#role/${r.id}">${esc(r.name)}</a></span><span class="dept-tag">${plural(r.people, 'person', 'people')}</span></h3>
      <p class="muted cy-jd">${r.jd.file ? `From the JD <b>${esc(r.jd.file)}</b>${r.jd.doc_ref ? ` · ${esc(r.jd.doc_ref)}` : ''}${r.jd.version ? ` · version ${esc(r.jd.version)}` : ''}${r.jd.effective && !/^\[/.test(r.jd.effective) ? ` · effective ${esc(r.jd.effective)}` : ''} · section 3, the KPI table` : 'Typed into the system (no JD file yet)'}</p>
      ${jdTemplateLine(r.jd.check)}
      ${ruleLine(r)}
      <div class="wrap"><table class="cy-pre"><tr><th>#</th><th>KPI</th><th class="num">Weight</th><th>Target (as in the JD)</th><th>Source of target — checked</th><th>Figures to fill each month</th><th>Where the figures come from</th></tr>
      ${r.kpis.map(k => `<tr><td>${k.no}</td><td><b>${esc(k.name)}</b>${k.frequency ? `<div class="muted">${esc(k.frequency)}</div>` : ''}</td><td class="num">${n1(k.weight)}%</td>
        <td>${esc(k.target || '—')}${k.measurement ? `<div class="muted">Measured: ${esc(k.measurement)}</div>` : ''}</td>
        <td class="cy-src">${srcCell(r, k)}</td>
        <td>${k.measures.map(m => `<div class="cy-m"><b>${esc(m.name)}</b><div class="muted">type: ${esc(m.fill)}${m.target ? ` · goal ${esc(m.target)}` : ''}${m.status !== 'Agreed' ? ` · <span class="pill warn">${esc(m.status === 'Suggested' ? 'calculation to agree' : m.status)}</span>` : ''}</div></div>`).join('') || '<span class="muted">No calculation yet</span>'}</td>
        <td>${k.from ? `${esc(k.from)}${k.source ? `<div class="muted">${esc(k.source)}</div>` : ''}` : '<span class="pill warn">Not answered yet</span>'}
          ${k.sheet ? `<div class="cy-file">📊 <a href="/api/sources/${k.sheet.id}/file">${esc(k.sheet.file_name)}</a> <span class="muted">the Excel sheet</span></div>` : ''}
          ${openP ? (k.files && k.files.length ? `<div class="cy-files"><b>Files uploaded for ${esc(openP.label)}</b><ul>${k.files.map(f => `<li>📎 <a href="/api/evidence/${f.id}/file" target="_blank" rel="noopener">${esc(f.file_name)}</a>${f.description ? ` <span class="muted">(${esc(f.description)})</span>` : ''}
              <span class="muted">${f.person ? esc(f.person) : 'everyone in the role'} · ${fileSize(f.size)} · ${esc(f.by || '')}</span></li>`).join('')}</ul></div>`
            : `<div class="muted cy-files">No file uploaded yet for ${esc(openP.label)}</div>`) : ''}
          ${k.evidence ? `<div class="muted">Evidence the JD asks for: ${esc(k.evidence)}</div>` : ''}</td></tr>`).join('')}
      </table></div></section>`).join('')}`).join('')}`;
  bindSrcChecks($('#view'), route);
  bindSrcPick($('#view'), route); // a KPI's source of target: an uploaded document + section
  // upload a KPI's source document from here: it goes into the source documents (attached to this KPI) and is checked at once
  document.querySelectorAll('[data-cyup]').forEach(inp => inp.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const label = inp.closest('label'); label.classList.add('busy'); label.firstChild.textContent = `Uploading ${f.name}…`;
    try {
      if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and upload that.`);
      const x = await sendWithProgress(`/api/srcdocs?kpi=${inp.dataset.cyup}&name=${encodeURIComponent(f.name)}`, f, () => {});
      toast(x.check ? `Uploaded and checked: ${x.check.text}` : 'Uploaded'); const y = window.scrollY; await route(); window.scrollTo(0, y);
    } catch (err) { fail(err); const y = window.scrollY; await route(); window.scrollTo(0, y); }
  });
  // attach a month's source of target from here (a target set each period): it counts for the month still open
  document.querySelectorAll('[data-cymon]').forEach(inp => inp.onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    const label = inp.closest('label'); label.classList.add('busy'); label.firstChild.textContent = `Attaching ${f.name}…`;
    try {
      if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
      await sendWithProgress(`/api/targets?period=${openP.id}&role=${inp.dataset.role}&kpi=${inp.dataset.cymon}&name=${encodeURIComponent(f.name)}`, f, () => {});
      toast(`Attached: ${openP.label}'s source of target — this KPI's figures are open now`); const y = window.scrollY; await route(); window.scrollTo(0, y);
    } catch (err) { fail(err); const y = window.scrollY; await route(); window.scrollTo(0, y); }
  });
  // a link to a KPI on the figures page: remember the KPI, so that page opens at it (see route)
  document.querySelectorAll('[data-jump]').forEach(a => a.onclick = () => { try { sessionStorage.setItem('kpiJump', a.dataset.jump); } catch { /* opens at the top */ } });
  $('#cyD').onchange = e => { location.hash = href('pre', '', e.target.value); };
  $('#cyR').onchange = e => { const el = $(`#cyrole-${e.target.value}`); if (el) el.scrollIntoView({ behavior: 'smooth' }); };
  document.querySelectorAll('[data-cyb]').forEach(b => b.onclick = () => { cyBasisEdit = +b.dataset.cyb; const y = window.scrollY; route().then(() => { window.scrollTo(0, y); $('.cy-basis input')?.focus(); }); });
  document.querySelectorAll('[data-cybx]').forEach(b => b.onclick = () => { cyBasisEdit = null; const y = window.scrollY; route().then(() => window.scrollTo(0, y)); });
  document.querySelectorAll('form.cy-basis').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    try { await api(`/api/kpi/${f.dataset.kpi}/basis`, { method: 'PUT', body: { basis: f.basis.value } }); cyBasisEdit = null; toast('Saved'); const y = window.scrollY; await route(); window.scrollTo(0, y); } catch (err) { fail(err); }
  });
}

// ---------- Monthly performance: the month's progress in 10 steps (This month and the Dashboard), and the departments' figures pages ----------
// Everything here is counted from what the system already has (the summary and the month's scorecards); nothing new is worked out.
// one month added up: figures, evidence, comments and final scorecards — overall and per department (r = /api/cycle/month)
function monthTotals(r) {
  const add = roles => { const ppl = roles.flatMap(x => x.people);
    return { people: ppl.length, figures: ppl.reduce((a, p) => a + p.figures, 0), expected: ppl.reduce((a, p) => a + p.expected, 0),
      evidence: roles.reduce((a, x) => a + x.people.reduce((b, p) => b + p.kpisWithEvidence, 0), 0), evidenceOf: roles.reduce((a, x) => a + x.people.length * x.kpis.length, 0),
      self: ppl.filter(p => p.comments.employee).length, manager: ppl.filter(p => p.comments.manager).length, final: ppl.filter(p => p.rating).length,
      // signatures, in order: line manager, HOD, HR, employee; signedEM = all four in (the employee signs last); HR ready to sign; HR signed
      mgrSigned: ppl.filter(p => p.comments.signed && p.comments.signed.manager).length, hodSigned: ppl.filter(p => p.comments.signed && p.comments.signed.hod).length,
      empSigned: ppl.filter(p => p.comments.signed && p.comments.signed.employee).length, escalated: ppl.filter(p => p.comments.escalated).length, iaDone: ppl.filter(p => p.comments.verified).length, iaReady: ppl.filter(p => iaStage(p) === 'ready').length,
      signedEM: ppl.filter(p => p.comments.signed && ['manager', 'hod', 'hr', 'employee'].every(k => p.comments.signed[k])).length, hrReady: ppl.filter(p => hrStage(p) === 'ready').length, hrDone: ppl.filter(p => p.comments.signed && p.comments.signed.hr).length,
      // sources of target: KPIs of roles with people that need one this month, and how many have it
      tdocsOf: roles.reduce((a, x) => a + x.kpis.filter(k => k.tdoc && k.tdoc.needed).length, 0), tdocs: roles.reduce((a, x) => a + x.kpis.filter(k => k.tdoc && k.tdoc.needed && k.tdoc.ok).length, 0) }; };
  const depts = [...new Set(r.roles.map(x => x.dept))].sort().map(name => ({ name, ...add(r.roles.filter(x => x.dept === name)) }));
  return { ...add(r.roles), depts };
}
// the steps of the month (10); the first one not done yet is "now"
function monthTracker(period, r, s, compact = false) {
  if (!period) return `<ol class="track"><li class="tk now"><span class="tk-n">1</span><div><b>HR prepares the reporting month</b><span class="muted">No month has been added yet.</span>${can.hr() ? '<a href="#thismonth">Add a month →</a>' : ''}</div></li></ol>`;
  const t = monthTotals(r), c = s.counts, P = period.id, needs = r.needsComments;
  const setupIssues = (c.roles - c.ok) + (c.measures - c.agreed);
  // roles locked by HR's rule (3 to 5 KPIs adding up to 100%): nothing in them can be filled in until a corrected JD is uploaded
  const locked = r.roles.filter(x => x.people.some(p => p.locked)).length;
  // the roles scored this month whose JD is uploaded, on HR's template, with 3 to 5 KPIs at 100%
  const jdN = r.roles.length, jdOk = r.roles.filter(x => x.jd && x.jd.ok).length;
  const steps = [
    { title: 'HR prepares the month and confirms the KPIs', who: 'HR', done: true,
      line: `${esc(period.label)} is open${locked ? ` · <span class="pill bad">🔒 ${plural(locked, 'role')} locked — JD needs 3 to 5 KPIs at 100%</span>` : ''}${setupIssues ? ` · <span class="pill warn">${plural(setupIssues, 'KPI set-up item')} to check</span>` : locked ? '' : ' · KPIs confirmed'}`,
      href: locked ? '#cycle/pre' : setupIssues ? (c.ok < c.roles ? '#todo/weights' : '#todo/calcs') : '#cycle/pre', go: locked ? 'See the locked roles' : setupIssues ? 'Check the set-up' : 'Targets and sources of target' },
    // the JDs come first: each role's JD names its KPIs, weights, targets and sources of target (and must have 3 to 5 KPIs at 100%)
    { title: 'HR uploads the JDs; staff read and agree to them', who: 'HR', done: jdN > 0 && jdOk === jdN,
      line: `${jdOk} of ${plural(jdN, 'role')} have a JD on HR's template with 3–5 KPIs at 100%${jdN - jdOk ? ` · <span class="pill warn">${jdN - jdOk} to upload or correct</span>` : ''}`,
      href: '#cycle/pre', go: 'See each role\'s JD' },
    { title: 'Line managers attach each KPI\'s source of target', who: 'Line managers', skip: !t.tdocsOf, done: t.tdocsOf > 0 && t.tdocs === t.tdocsOf,
      line: t.tdocsOf ? `${t.tdocs} of ${t.tdocsOf} KPIs have their source of target · figures stay locked until it is attached` : `Not needed for ${esc(period.label)}`, href: `#figures/${P}`, go: 'Monthly figures' },
    { title: 'Line managers enter figures and attach evidence', who: 'Line managers', done: t.expected > 0 && t.figures === t.expected && t.evidence === t.evidenceOf,
      line: `${t.figures} of ${t.expected} figures · ${t.evidence} of ${t.evidenceOf} KPIs with evidence`, href: `#figures/${P}`, go: 'Monthly figures' },
    { title: 'Employees write their self-reflection (A)', who: 'Employees', skip: !needs, done: needs && t.people > 0 && t.self === t.people,
      line: needs ? `${t.self} of ${t.people} written · asked for, but nobody waits for it` : `${t.self} of ${t.people} written · optional for ${esc(period.label)}`, href: `#cycle/fill/${P}`, go: 'Scorecard filling' },
    // HR's signing order: line manager (B, C) → HOD (D) → HR → the employee (E) last
    { title: 'Line managers write comments B and C and submit them', who: 'Line managers', skip: !needs, done: needs && t.people > 0 && t.mgrSigned === t.people,
      line: needs ? `${t.manager} of ${t.people} written · ${t.mgrSigned} submitted (signed) by the line manager` : `Not needed for ${esc(period.label)} (from November 2026)`, href: `#todo/comments/${P}`, go: 'Comments missing' },
    { title: 'HODs write D (recommendation) and submit it', who: 'HODs', skip: !needs, done: needs && t.people > 0 && t.hodSigned === t.people,
      line: needs ? `${t.hodSigned} of ${t.people} submitted (signed) by the HOD · the head of the department` : `Not needed for ${esc(period.label)} (from November 2026)`, href: `#cycle/fill/${P}`, go: 'Scorecard filling' },
    { title: 'HR signs', who: 'HR', skip: !needs, done: needs && t.people > 0 && t.hrDone === t.people,
      line: needs ? `${t.hrDone} of ${t.people} signed by HR${t.hrReady ? ` · <b>${t.hrReady} ready for HR</b>` : ''}` : `Not needed for ${esc(period.label)} (from November 2026)`, href: `#cycle/sign/${P}`, go: 'HR signatures' },
    { title: 'Employees answer E and sign', who: 'Employees', skip: !needs, done: needs && t.people > 0 && t.empSigned === t.people,
      line: needs ? `${t.empSigned} of ${t.people} signed by the employee · they sign after HR${t.escalated ? ` · <b>${t.escalated} disagree — HR follows up</b>` : ''}` : `Not needed for ${esc(period.label)} (from November 2026)`, href: `#cycle/sign/${P}`, go: 'Who has signed' },
    { title: 'Internal Audit verifies the evidence and signs last', who: 'Internal Audit', skip: !needs, done: needs && t.people > 0 && t.iaDone === t.people,
      line: needs ? `${t.iaDone} of ${t.people} signed by Internal Audit (All KPIs or Sample verified)${t.iaReady ? ` · <b>${t.iaReady} ready for Internal Audit</b>` : ''}` : `Not needed for ${esc(period.label)} (from November 2026)`, href: `#cycle/audit/${P}`, go: 'Internal Audit sign-off' },
    { title: 'Scorecards become final', who: 'System', done: t.people > 0 && t.final === t.people,
      line: `${t.final} of ${t.people} final`, href: `#cycle/post/${P}`, go: 'Final scorecards' },
    { title: 'HR closes the month', who: 'HR', done: !!period.closed,
      line: period.closed ? `Closed ${esc(when(period.closed_at))}` : 'Open — figures and comments can still change', href: `#thismonth/${P}`, go: period.closed ? 'This month' : 'Close the month' }
  ];
  const now = period.closed ? -1 : steps.findIndex(x => !x.done && !x.optional && !x.skip);
  // the Dashboard shows only where the month is now (the steps themselves are on This month), with a dot per step
  if (compact) {
    const x = steps[now], dots = steps.map((y, i) => `<span class="nd ${y.skip ? 'skip' : y.done ? 'done' : i === now ? 'now' : ''}" title="${i + 1}. ${esc(y.title)}">${y.done ? '✓' : i + 1}</span>`).join('');
    return `<section class="card month-now"><div class="mn-dots" aria-hidden="true">${dots}</div>
      ${x ? `<div class="mn-body"><span class="muted">Step ${now + 1} of ${steps.length} · ${x.who}</span><b>${x.title}</b><span class="muted">${x.line}</span></div>
        <div class="mn-acts"><a class="btn" href="${x.href}">${x.go} →</a><a class="btn ghost" href="#thismonth/${P}">All ${steps.length} steps</a></div>`
      : `<div class="mn-body"><b>${period.closed ? `${esc(period.label)} is closed` : `${esc(period.label)}: every step is done`}</b></div><div class="mn-acts"><a class="btn ghost" href="#thismonth/${P}">All ${steps.length} steps</a></div>`}</section>`;
  }
  return `<ol class="track" aria-label="${esc(period.label)}: the month's steps">${steps.map((x, i) => {
    const st = x.skip ? 'skip' : x.optional ? 'opt' : x.done ? 'done' : i === now ? 'now' : 'wait';
    return `<li class="tk ${st}"${i === now ? ' aria-current="step"' : ''}><span class="tk-n">${x.done ? '✓' : i + 1}</span><div><b>${x.title}</b>
      <span class="tk-who">${x.who}${i === now ? ' · <b>current step</b>' : ''}</span><span class="muted">${x.line}</span>${x.skip ? '' : `<a href="${x.href}">${x.go} →</a>`}</div></li>`; }).join('')}</ol>`;
}
// Add a month, Close this month, Delete this month, Reopen (administrator) — the same actions as before, now on This month
// Adding a month (SFKL monthly setup): continue last month's KPIs, or request a revision for some roles (lib/revisions.js)
const monthActs = cur => `<details class="inline hr-only np-box"><summary>+ Add a month</summary><div class="np-form">
    <label class="field">Month<input type="month" id="newP"></label>
    <fieldset class="np-how"><legend>This month's KPIs</legend>
      <label><input type="radio" name="npHow" value="continue" checked> <b>Continue last month's KPIs</b> <span class="muted">every role keeps its KPIs, weights and targets</span></label>
      <label><input type="radio" name="npHow" value="revise"> <b>Request a revision</b> <span class="muted">for roles whose KPIs should change. Each one is approved (Process Owner, HOD, Auditor, CEO) before it is put in; until then the role keeps its KPIs.</span></label></fieldset>
    <div id="npRev" hidden><label class="field">Role(s) to revise<select id="npRoles" multiple size="7"></select><small class="muted">Hold Ctrl to pick more than one.</small></label>
      <label class="field">What should change, and why<textarea id="npWhy" rows="3" maxlength="2000"></textarea></label></div>
    <button class="small" id="addP">Add the month</button></div></details>
  ${cur && cur.setup ? `<span class="muted np-was">KPIs: ${cur.setup === 'revise' ? '<a href="#revisions">revision requested</a>' : 'continued from last month'} (${esc(cur.setup_by || '')})</span>` : ''}
  ${!cur ? '' : cur.closed ? `<span class="pill closed" title="Closed ${esc(when(cur.closed_at))}">🔒 Closed</span><span class="muted"> Kept for good: scorecards, KPIs, figures, evidence and JDs as they were when it was closed.</span>`
    : '<span class="month-acts hr-only"><button class="small" id="closeP" title="Save everyone\'s scorecard for this month as it is now">🔒 Close this month</button><button class="ghost small danger" id="delP">Delete this month</button></span>'}`;
function bindMonthActs(periods, periodId, to) {
  if ($('#delP')) $('#delP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    if (!await ask(`Delete ${p.label}?\n\n${p.figures ? `Its ${plural(p.figures, 'figure')} (all departments) will be deleted too, and the scores worked out from them.` : 'No figures have been entered for it.'}`)) return;
    try { await api(`/api/periods/${periodId}`, { method: 'DELETE' }); toast(`${p.label} deleted`); location.hash = to(''); } catch (e) { fail(e); }
  };
  // closing saves every scorecard as it is now; the dialog says how far the month has got first
  if ($('#closeP')) $('#closeP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    try {
      const g = await api(`/api/periods/${periodId}/progress`), missing = g.expected - g.figures;
      const state = g.people ? `${g.final} of ${plural(g.people, 'scorecard')} ${g.final === 1 ? 'is' : 'are'} final.${g.notFinal ? ` ${g.notFinal} ${g.notFinal === 1 ? 'is' : 'are'} not final (${plural(missing, 'figure')} still missing) and will be saved as they are.` : ''}`
        : 'Nobody has been scored for this month yet.';
      if (!await ask(`Close ${p.label}?\n\n${state}\n\nClosing saves everyone's scorecard as it is now:\n• figures, evidence, comments and signatures for ${p.label} can no longer be changed\n• a copy of each role's JD is kept with ${p.label}; a new JD, new weights or someone moving role later will not change ${p.label}'s scores\n• everyone can still look back at their ${p.label} scorecard\n\nThis is for good: a closed month can't be reopened.`)) return;
      const r = await api(`/api/periods/${periodId}/close`, { method: 'POST' });
      toast(`${r.label} closed — ${plural(r.people, 'scorecard')} saved`); route();
    } catch (e) { fail(e); }
  };
  if ($('#reopenP')) $('#reopenP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    if (!await ask(`Reopen ${p.label}?\n\nThe scorecards saved when it was closed are thrown away. Its scores are worked out again from today's JDs, weights and people, and figures and evidence can be changed again.\n\nClose it again when the changes are done.`)) return;
    try { await api(`/api/periods/${periodId}/reopen`, { method: 'POST' }); toast(`${p.label} reopened`); route(); } catch (e) { fail(e); }
  };
  document.querySelectorAll('[name=npHow]').forEach(r => r.onchange = async () => {
    const rev = $('[name=npHow]:checked').value === 'revise'; $('#npRev').hidden = !rev;
    if (rev && !$('#npRoles').options.length) try {
      const roles = ((await api('/api/revisions')).roles || []).filter(x => x.kpis), depts = [...new Set(roles.map(x => x.dept))];
      $('#npRoles').innerHTML = roles.length ? depts.map(dp => `<optgroup label="${esc(dp)}">${roles.filter(x => x.dept === dp).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</optgroup>`).join('') : '<option disabled>No role has KPIs yet</option>';
    } catch (e) { fail(e); }
  });
  if ($('#addP')) $('#addP').onclick = async () => {
    const setup = ($('[name=npHow]:checked') || {}).value || 'continue';
    const body = { month: $('#newP').value, setup, ...(setup === 'revise' ? { roles: [...$('#npRoles').selectedOptions].map(o => +o.value), reason: $('#npWhy').value } : {}) };
    try { const p = await api('/api/periods', { method: 'POST', body });
      toast(p.requested ? `${p.label} added. ${plural(p.requested, 'revision request')} made: upload the revised JD on KPI revisions.` : `${p.label} added, continuing last month's KPIs`);
      location.hash = to(p.id); } catch (e) { fail(e); }
  };
}
const monthSelect = (id, periods, periodId) => `<label class="field">Month<select id="${id}">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('') || '<option value="">— no month yet —</option>'}</select></label>`;
// This month: each department from start to finish — in the order of the steps — and the one thing to do next
const cell = (n, of) => `${n} of ${of}${bar(n, of)}`;
const deptNext = (d, P, needs) => {
  const fig = `#manager/${encodeURIComponent(d.name)}/figures/${P}`, fill = `#cycle/fill/${P}/${encodeURIComponent(d.name)}`;
  return d.tdocs < d.tdocsOf ? ['Upload sources of target', fig] : d.figures < d.expected ? ['Fill in figures', fig] : d.evidence < d.evidenceOf ? ['Attach evidence', fig]
    : needs && d.manager < d.people ? ['Comments B & C missing', fill] : d.final < d.people ? ['See what is missing', fill] : ['✓ Done — see scorecards', `#cycle/post/${P}/${encodeURIComponent(d.name)}`];
};
const deptMonthRow = (d, P, needs) => { const [word, href] = deptNext(d, P, needs), done = word.startsWith('✓');
  const left = done ? '' : word === 'Upload sources of target' ? plural(d.tdocsOf - d.tdocs, 'KPI') + ' without one' : word === 'Fill in figures' ? plural(d.expected - d.figures, 'figure') + ' missing'
    : word === 'Attach evidence' ? plural(d.evidenceOf - d.evidence, 'KPI') + ' without evidence' : word === 'Comments B & C missing' ? plural(d.people - d.manager, 'scorecard') + ' without them' : plural(d.people - d.final, 'scorecard') + ' not final';
  return `<tr><td><b>${esc(d.name)}</b><div class="muted">${plural(d.people, 'person', 'people')}</div></td>
  <td>${done ? '<span class="pill ok">✓ Every scorecard final</span>' : `<b>${word.replace(' missing', '')}</b><div class="muted">${left}</div>`}</td>
  <td class="num"><a class="btn small${done ? ' ghost' : ''}" href="${href}">${done ? 'See scorecards' : 'Go'} →</a></td></tr>`; };
const deptMonthHead = '<tr><th>Department</th><th>Where it is now</th><th></th></tr>';
// Monthly figures: each department's work for the month in order — sources of target → figures → evidence → the comments (A to D) — and where to do the next bit
const deptFigRow = (d, P, needs) => {
  const figLeft = (d.tdocsOf - d.tdocs) + (d.expected - d.figures) + (d.evidenceOf - d.evidence), comLeft = needs ? d.people - d.manager : 0;
  const now = d.tdocs < d.tdocsOf ? `Next: upload the source of target for ${plural(d.tdocsOf - d.tdocs, 'KPI')}` : d.figures < d.expected ? `Next: ${plural(d.expected - d.figures, 'figure')} to fill in`
    : d.evidence < d.evidenceOf ? `Next: evidence for ${plural(d.evidenceOf - d.evidence, 'KPI')}` : comLeft ? `Next: comments A to D for ${plural(comLeft, 'person', 'people')}` : '✓ All done for the month';
  // comments are written on each person's scorecard, so once the figure work is done the card opens Scorecard filling
  const href = !figLeft && comLeft ? `#cycle/fill/${P}/${encodeURIComponent(d.name)}` : `#manager/${encodeURIComponent(d.name)}/figures/${P}`;
  return `<a class="fig-dept${figLeft || comLeft ? '' : ' done'}" href="${href}">
    <div class="fd-name"><b>${esc(d.name)}</b><span class="muted">${plural(d.people, 'person', 'people')}</span></div>
    <div class="fd-steps">${d.tdocsOf ? `<span><i>1</i> Sources of target <b>${d.tdocs} of ${d.tdocsOf}</b>${bar(d.tdocs, d.tdocsOf)}</span>` : ''}
      <span><i>2</i> Figures <b>${d.figures} of ${d.expected}</b>${bar(d.figures, d.expected)}</span><span><i>3</i> Evidence <b>${d.evidence} of ${d.evidenceOf}</b>${bar(d.evidence, d.evidenceOf)}</span>
      ${needs ? `<span title="On each person's scorecard: A by the employee, B and C by the line manager, D by the HOD."><i>4</i> Comments B &amp; C <b>${d.manager} of ${d.people}</b>${bar(d.manager, d.people)}<small class="muted fd-sub">A (employee): ${d.self} of ${d.people} · D (HOD): ${d.hodSigned || 0} of ${d.people}</small></span>` : ''}</div>
    <div class="fd-next"><span class="${figLeft || comLeft ? 'pill warn' : 'pill ok'}">${now}</span><span class="btn small">Open →</span></div></a>`;
};

// This month: pick the month, see its 10 steps and each department's progress; add, close or delete a month
async function thisMonthPage(periodId) {
  const [periods, s] = await Promise.all([api('/api/periods'), api('/api/summary')]);
  const period = periods.find(p => p.id === periodId) || periods[0];
  const r = period ? await api(`/api/cycle/month/${period.id}`) : null, t = r && monthTotals(r);
  $('#view').innerHTML = `${pageHead('This month', 'The 10 steps of the month, where each department is now, and adding or closing a month.')}
    <div class="card filters">${monthSelect('tmP', periods, period?.id)}${monthActs(period)}</div>
    ${closedNote(period)}
    ${monthTracker(period, r, s)}
    ${!period ? '' : `<h2>Departments</h2>${!t.people ? '<div class="card muted">Nobody is scored in this month yet.</div>'
      : `<div class="wrap"><table class="month-depts">${deptMonthHead}${t.depts.map(d => deptMonthRow(d, period.id, r.needsComments)).join('')}</table></div>`}`}`;
  if ($('#tmP')) $('#tmP').onchange = e => { location.hash = `thismonth/${e.target.value}`; };
  bindMonthActs(periods, period?.id, id => `thismonth/${id}`);
}
// Monthly figures: each department's figures page for the month (the same page its line managers use)
async function figuresPage(periodId) {
  const periods = await api('/api/periods'), period = periods.find(p => p.id === periodId) || periods[0];
  const head = pageHead('Monthly figures', 'Each department\'s work for the month, in order: sources of target, figures, evidence, then the comments on each scorecard (A by the employee, B and C by the line manager, D by the HOD). Open a department to do the next step — the same page its line managers use.');
  if (!period) { $('#view').innerHTML = `${head}<div class="card">No month has been added yet. ${can.hr() ? 'Add one on <a href="#thismonth">This month</a>.' : ''}</div>`; return; }
  const r = await api(`/api/cycle/month/${period.id}`), t = monthTotals(r);
  $('#view').innerHTML = `${head}<div class="card filters">${monthSelect('fgP', periods, period.id)}</div>${closedNote(period)}
    ${!t.people ? '<div class="card muted">Nobody is scored in this month yet.</div>' : `<div class="fig-depts">${t.depts.map(d => deptFigRow(d, period.id, r.needsComments)).join('')}</div>`}`;
  $('#fgP').onchange = e => { location.hash = `figures/${e.target.value}`; };
}

// ---------- the review comments on a scorecard: A by the employee, B and C by their line manager, D by the HOD, E by the employee last ----------
async function cardNotes(el, s, p) {
  const { comments: c0, may: may0, mayAs, hr: hrSigns, hodName, sourcesMissing: gap = [], statuses: STS = {}, actions: ACTS = {}, breachLevel = 2, worked = null, bands = [], ia: IAS = IA_WORDS, mayVerify = false } = await api(`/api/comments/${s.period.id}/${p.id}`), c = c0 || {};
  const may = ME.preview && mayAs ? mayAs : may0; // a preview shows the previewed person's forms (greyed out, not saved)
  // HR's order (16 Dec 2026): A by the employee → B and C by the line manager (submitting them is their signature) → D by the HOD,
  // the line manager's own manager (submitting D is their signature) → HR signs → E by the employee, who signs last. The server checks each step.
  const open = !s.period.closed && !ME.preview;
  // the source of target comes first: until every KPI's is uploaded, the scorecard is not filled in (the server refuses too)
  // and the role's KPIs must follow HR's JD template (3 to 5, adding up to 100%): a role that breaks it is locked (the server refuses too)
  const ruleLock = !s.period.closed && p.locked ? p.locked : null;
  const shut = open && (gap.length > 0 || !!ruleLock);
  // previewing someone (HR / admin): their forms are shown as they would see them, greyed out — nothing can be saved in a preview
  const pv = !!ME.preview && !s.period.closed;
  const ok = (open || pv) && !gap.length && !ruleLock;
  const canSelf = ok && may.self, canMgr = ok && may.manager, canHod = ok && may.hod;
  const first = esc(p.name.split(' ')[0]), hodWho = hodName ? `the HOD (${esc(hodName)})` : 'the HOD';
  const pvNote = who => pv ? `<div class="hint pv-note">👁 <b>Preview:</b> this is the form ${esc(who)} fills in. It is greyed out because nothing can be saved while you preview — signed in as ${esc(who)}, they type here and click Save.</div>` : '';
  const lockBox = shut && ruleLock ? `<div class="sc-lock noprint" id="scLock"><b>🔒 This scorecard is locked — the role's JD has to be corrected first</b>
      <div>The role's JD ${esc(ruleLock.replace(/^it /, ''))}. HR's JD template asks for 3 to 5 KPIs, adding up to 100%.</div>
      <div class="muted">Until a corrected JD is uploaded, nobody can fill in the figures, the comments or the signatures.</div>
      ${personal() ? '<div class="muted">HR uploads the corrected JD.</div>' : `<a class="btn small" href="#role/${s.role.id}">Upload the corrected JD →</a>`}</div>`
    : shut ? `<div class="sc-lock noprint" id="scLock"><b>🔒 Upload the source of target first</b>
      <div>This scorecard can't be filled in yet. The source of target is not uploaded for: ${gap.map(k => `<span class="pill bad">KPI ${k.no} · ${esc(k.name)}</span>`).join(' ')}</div>
      <div class="muted">The source of target is the SOP, SLA, policy or target sheet each KPI's target comes from. Once it is uploaded, the figures and the comments open.</div>
      ${ME.role === 'employee' ? '<div class="muted">Your line manager or HR gives it.</div>' : `<a class="btn small" href="${srcHref(s.role.dept, s.period.id)}">Give the source of target →</a>`}</div>` : '';
  const need = p.comments && p.comments.needed;
  const byLine = (by, at) => by ? `<div class="muted">— ${esc(by)}${at ? `, ${esc(when(at))}` : ''}</div>` : '';
  const show = (title, v, by, at) => `<div class="sc-box"><b>${title}</b>${v ? `<div class="sc-text">${esc(v)}</div>${byLine(by, at)}` : '<div class="muted noprint">Not written yet.</div><div class="lines"></div>'}</div>`;
  const recLine = Object.entries(RECS_WORDS).map(([k, v]) => `${k === c.rec ? '☒' : '☐'} ${esc(v)}`).join('&nbsp;&nbsp; ');
  // the printed (and read-only) version
  const T = { H: 'Human Resources calibration &amp; governance verification', A: 'A. Employee self-reflection &amp; achievements', B: 'B. Manager appraisal summary &amp; strengths', C: 'C. Areas for performance improvement &amp; action plan', D: 'D. HOD final recommendation' };
  const showA = show(T.A, c.self_text, c.self_by, c.self_at);
  const showBC = `${show(T.B, c.strengths)}${show(T.C, c.improve, c.mgr_by, c.mgr_at)}`;
  const showD = `<div class="sc-box"><b>${T.D}</b><div>${recLine}</div>${c.rec_why ? `<div class="sc-text"><span class="muted">Justification:</span> ${esc(c.rec_why)}</div>${byLine(c.hod_by, c.hod_at)}` : '<div class="lines" style="height:36px"></div>'}</div>`;
  const lvWord = lv => { const b = bands.find(x => x.level === +lv); return b ? `L${b.level} — ${esc(b.label)}` : `L${esc(lv)}`; };
  const hrActs = (() => { try { return JSON.parse(c.hr_actions || '[]'); } catch { return []; } })();
  const showHR = (() => { const H = c.hr_signed_at || hrSigns ? c : {}, acts = H === c ? hrActs : [], tk = on => on ? '☒' : '☐';
    return `<div class="sc-box sc-hrbox"><b>${T.H}</b>${!c.hr_signed_at ? '<div class="muted noprint">HR fills this in after the HOD has signed D.</div>' : ''}
      <div>Is there any critical breach? ${tk(H.hr_breach === 'yes')} Yes&nbsp;&nbsp; ${tk(H.hr_breach === 'no')} No</div>
      <div>HR verification status: ${Object.entries(STS).map(([k, v]) => `${tk(H.hr_status === k)} ${esc(v)}`).join('&nbsp;&nbsp; ')}</div>
      <div>Calibrated level: <b>${H.cal_level != null ? lvWord(H.cal_level) : '__________'}</b>&nbsp;&nbsp; Final score: <b>${H.cal_score != null ? `${n1(H.cal_score)}%` : '_____%'}</b>${H.hr_breach === 'yes' ? ' <span class="pill bad">Critical breach</span>' : ''}</div>
      <div>Mandated HR action: ${Object.entries(ACTS).map(([k, v]) => `${tk(acts.includes(k))} ${esc(v)}`).join('&nbsp;&nbsp; ')}</div>
      ${H.hr_notes ? `<div class="sc-text"><span class="muted">HR Manager observations &amp; compliance notes:</span> ${esc(H.hr_notes)}</div>` : '<div>HR Manager observations &amp; compliance notes:</div><div class="lines" style="height:36px"></div>'}
      ${byLine(H.hr_by, H.hr_at)}</div>`; })();
  // Internal Audit's evidence verification (HR's template: after the critical breach, before the final level): an Auditor ticks it
  const iaOn = need || !!c.ia_status, iaTk = on => on ? '☒' : '☐', iaSt = c.ia_status || 'none';
  const initials = n => String(n || '').split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join('');
  const iaDay = at => at ? new Date(at).toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  const showIA = !iaOn ? '' : `<div class="sc-box sc-iabox"><b>Internal Audit evidence verification</b>
    <div>${Object.entries(IAS).map(([k, v]) => `${iaTk(iaSt === k)} ${esc(v)}`).join('&nbsp;&nbsp; ')}&nbsp;&nbsp;&nbsp; Verified by (initials and date): <b>${c.ia_by && iaSt !== 'none' ? `${esc(initials(c.ia_by))} · ${esc(iaDay(c.ia_at))}` : '______________'}</b></div>
    ${c.ia_note ? `<div class="sc-text"><span class="muted">Internal Audit's note:</span> ${esc(c.ia_note)}</div>` : ''}${byLine(c.ia_by, c.ia_at)}</div>`;
  const vTick = k => c.emp_view === k ? '☒' : '☐', appealWords = `appeal within 5 working days${c.appeal_by ? `, by ${esc(c.appeal_by)}` : ''}`;
  const hrReply = c.hr_reply ? `<div class="sc-text sc-hrr"><b>HR's follow-up:</b> ${c.hr_outcome === 'back' ? 'Sent back to the line manager to change' : 'The rating stands'} — ${esc(c.hr_reply)}<div class="muted">— ${esc(c.hr_reply_by || 'HR')}${c.hr_reply_at ? `, ${esc(when(c.hr_reply_at))}` : ''}</div></div>` : '';
  const showE = `<div class="sc-box"><b>E. Employee response to the rating</b><div>${vTick('agree')} I agree with the rating&nbsp;&nbsp;&nbsp; ${vTick('disagree')} I disagree (give reasons below; ${appealWords})</div>
    ${c.emp_view_text ? `<div class="sc-text"><span class="muted">Comments:</span> ${esc(c.emp_view_text)}</div>` : c.emp_view ? '' : '<div class="muted noprint">Not answered yet — the employee answers E last, after the line manager, the HOD and HR have signed.</div><div class="lines" style="height:36px"></div>'}${hrReply}</div>`;
  const ta = (name, label, hint, v) => `<label class="sc-field"><b>${label}</b><span class="muted">${hint}</span><textarea name="${name}" rows="4" maxlength="4000">${esc(v || '')}</textarea></label>`;
  const printed = showA + showBC + showD + showHR + showE + showIA;
  // escalated to HR: the employee signed with "I disagree" and HR has not replied since (lib/review.js)
  const escNow = !!c.emp_signed_at && c.emp_view === 'disagree' && !(c.hr_reply_at && c.hr_reply_at > c.emp_signed_at);
  const escForm = hrSigns && open && !pv && escNow ? `<form class="sc-form sc-esc noprint" id="scEsc"><div class="sc-form-h">⚠ Escalated to HR — ${esc(p.name)} does not agree with the rating</div>
      <div class="sc-text"><span class="muted">Their reasons:</span> ${esc(c.emp_view_text || '')}</div>${c.appeal_by ? `<div class="muted">They may appeal until ${esc(c.appeal_by)} (5 working days after HR signed).</div>` : ''}
      <p class="muted">Follow it up (talk to ${first}, the line manager and the HOD, check the figures and the evidence), then write what you found and pick the outcome. The scorecard is final only once HR has replied.</p>
      ${ta('reply', "HR's reply", `What you found when you followed it up, and what was agreed. ${first} and the line manager read it on the scorecard and by email.`, '')}
      <fieldset class="sc-rec"><legend><b>Outcome</b></legend><label><input type="radio" name="outcome" value="stands"> The rating stands — the scorecard is final</label>
        <label><input type="radio" name="outcome" value="back"> Send it back to the line manager to change — every signature is taken back; the line manager changes B and C (or the figures) and signs again, then the HOD, HR, and ${first} answers E again</label></fieldset>
      <div class="row"><button class="accent">Save HR's reply</button></div></form>` : '';
  // signatures, in order: the line manager (with B and C), the HOD (with D), HR, then the employee (with E)
  const SG = { manager: 'mgr', hod: 'hod', hr: 'hr', employee: 'emp' }, ORD = Object.keys(SG), WHO = { manager: 'The line manager', hod: 'The HOD', hr: 'HR', employee: first };
  const signedAt = k => c[`${SG[k]}_signed_at`];
  const stamp = (by, at) => `<span class="sig-stamp">✓ Signed by <b>${esc(by)}</b>, ${esc(when(at))}</span>`;
  const canSignNow = !gap.length && !ruleLock && p.complete; // every figure in (and every source of target): then a scorecard can be signed
  const signHint = canSignNow ? '' : '<span class="muted">You can submit once all of this month\'s figures are in.</span>';
  // a signature can be taken back until the next person has signed
  const takeBack = part => { const next = ORD.slice(ORD.indexOf(part) + 1).find(signedAt);
    return !open ? '' : next ? `<span class="muted">${WHO[next]} has signed after you — ask ${next === 'employee' ? 'them' : WHO[next].replace(/^The/, 'the')} to take that signature back first to change this.</span>`
      : `<button type="button" class="ghost small" data-unsign="${part}">Take my signature back</button>`; };
  const waitBox = (id, title, text) => `<div class="sc-box sc-wait noprint" id="${id}"><b>${title}</b><div class="muted">⏳ ${text}</div></div>`;
  // A. the employee: needed, before B and C; locked once the line manager has read it and signed B and C
  const selfForm = !canSelf ? '' : c.emp_signed_at ? `<div class="sc-box sc-signed noprint" id="scSelf"><b>${T.A}</b>${c.self_text ? `<div class="sc-text">${esc(c.self_text)}</div>` : '<div class="muted">No self-reflection written.</div>'}
      <div class="muted">✓ You have signed your scorecard, so it can no longer be changed.</div></div>`
    : `<form class="sc-form noprint" id="scSelf">${pvNote(p.name)}<fieldset class="pv-wrap"${pv ? ' disabled' : ''}><div class="sc-form-h">Your self-reflection${need ? c.self_text ? ' <span class="pill ok">✓ done</span>' : ' <span class="pill warn">needed</span>' : ''}</div>
      ${ta('self_text', T.A, 'Your main achievements this month, milestones delivered, challenges you met, and any tools or support you need.', c.self_text)}
      <div class="row"><button>Save my self-reflection</button>${c.self_at ? `<span class="muted">Last saved ${esc(when(c.self_at))}</span>` : ''}<span class="muted">Your line manager, the HOD and HR read it. They don't wait for it, so write it as soon as you can. You can change it until you sign your scorecard.</span></div></fieldset></form>`;
  // B and C. the line manager, after A; submitting them is the line manager's signature
  const mgrForm = !canMgr ? '' : c.mgr_signed_at ? `<div class="sc-box sc-signed noprint" id="scMgr"><b>Line manager's comments</b>
      <div class="sc-text"><b>B.</b> ${esc(c.strengths || '')}</div><div class="sc-text"><b>C.</b> ${esc(c.improve || '')}</div>
      <div class="sig-row">${stamp(c.mgr_signed_by, c.mgr_signed_at)}${takeBack('manager')}</div></div>`
    : `<form class="sc-form noprint" id="scMgr">${pvNote(ME.name)}<fieldset class="pv-wrap"${pv ? ' disabled' : ''}><div class="sc-form-h">Line manager's comments — B and C${need ? ' <span class="pill warn">needed</span>' : ''}</div>${need && !c.self_text ? `<div class="hint noprint">${first} has not written their self-reflection (A) yet. You don't have to wait for it: when you submit B and C, ${first} is asked by email to write it.</div>` : ''}
      ${ta('strengths', T.B, 'Summary of their performance, the skills they showed, and where they did especially well.', c.strengths)}
      ${ta('improve', T.C, 'Skill gaps, coaching needed, ways of working to correct, and the development targets agreed.', c.improve)}
      <div class="row">${canSignNow ? '<button class="accent" data-sign="1">Submit B &amp; C — this is my signature</button>' : ''}<button class="ghost">Save draft</button>${signHint}${c.mgr_at ? `<span class="muted">Last saved by ${esc(c.mgr_by || '')}, ${esc(when(c.mgr_at))}</span>` : ''}</div>
      <p class="muted sig-note">Submitting stamps your name and the date on the Line manager line and locks B and C. Then ${hodWho} writes D.</p></fieldset></form>`;
  // D. the HOD (the line manager's own manager), after the line manager has signed; submitting D is the HOD's signature
  const hodForm = !canHod ? '' : c.hod_signed_at ? `<div class="sc-box sc-signed noprint" id="scHod"><b>${T.D}</b><div>${recLine}</div>
      <div class="sc-text"><span class="muted">Justification:</span> ${esc(c.rec_why || '')}</div>
      <div class="sig-row">${stamp(c.hod_signed_by, c.hod_signed_at)}${takeBack('hod')}</div></div>`
    : !c.mgr_signed_at ? waitBox('scHod', T.D, 'Waiting for the line manager to write and submit B and C. Then you write D.')
    : `<form class="sc-form noprint" id="scHod">${pvNote(ME.name)}<fieldset class="pv-wrap"${pv ? ' disabled' : ''}><div class="sc-form-h">HOD — D. Final recommendation${need ? ' <span class="pill warn">needed</span>' : ''}</div>
      <p class="muted">Check the figures, the evidence, ${first}'s self-reflection (A) and the line manager's comments (B and C) above, then give your recommendation.</p>
      <fieldset class="sc-rec"><legend><b>${T.D}</b></legend>${Object.entries(RECS_WORDS).map(([k, v]) => `<label><input type="radio" name="rec" value="${k}"${c.rec === k ? ' checked' : ''}> ${esc(v)}</label>`).join('')}</fieldset>
      ${ta('rec_why', 'Justification', 'Why you recommend this.', c.rec_why)}
      <div class="row">${canSignNow ? '<button class="accent" data-sign="1">Submit D — this is my signature</button>' : ''}<button class="ghost">Save draft</button>${signHint}${c.hod_at ? `<span class="muted">Last saved by ${esc(c.hod_by || '')}, ${esc(when(c.hod_at))}</span>` : ''}</div>
      <p class="muted sig-note">Submitting stamps your name and the date on the HOD line and locks D. Then HR signs, and ${first} answers E last.</p></fieldset></form>`;
  // HR's calibration & governance verification: after the HOD has signed; signing it is HR's signature (lib/review.js)
  const tkIn = (type, name, k, on, label) => `<label><input type="${type}" name="${name}" value="${k}"${on ? ' checked' : ''}> ${label}</label>`;
  const hrForm = !(hrSigns && open && !shut) ? '' : c.hr_signed_at ? `<div class="sc-signed noprint" id="scHr">${showHR}<div class="sig-row">${stamp(c.hr_signed_by, c.hr_signed_at)}${takeBack('hr')}</div></div>`
    : !c.hod_signed_at ? waitBox('scHr', T.H, 'HR fills this in after the line manager (B and C) and the HOD (D) have signed.')
    : `<form class="sc-form noprint" id="scHr"><div class="sc-form-h">${T.H} ${need ? '<span class="pill warn">needed to sign</span>' : ''}</div>
      <p class="muted">From the figures: <b>${worked ? `${n1(worked.score)}% — ${lvWord(worked.level)}` : 'not every figure is in yet'}</b>. A critical breach sets the level to L${breachLevel} automatically.</p>
      <fieldset class="sc-rec"><legend><b>Is there any critical breach?</b></legend>${tkIn('radio', 'breach', 'yes', c.hr_breach === 'yes', `Yes — set to L${breachLevel} (${esc((bands.find(b => b.level === breachLevel) || {}).label || '')}) automatically`)}${tkIn('radio', 'breach', 'no', c.hr_breach === 'no', 'No')}</fieldset>
      <fieldset class="sc-rec"><legend><b>HR verification status</b></legend>${Object.entries(STS).map(([k, v]) => tkIn('radio', 'status', k, c.hr_status === k, esc(v))).join('')}</fieldset>
      <div class="row sc-cal"><label class="field">Calibrated level<select name="level"><option value="">—</option>${bands.map(b => `<option value="${b.level}"${+c.cal_level === b.level ? ' selected' : ''}>L${b.level} — ${esc(b.label)} (${esc(b.range)})</option>`).join('')}</select></label>
        <label class="field">Final score (%)<input name="score" type="number" min="0" max="100" step="0.1" value="${c.cal_score != null ? c.cal_score : ''}"></label><span class="muted" id="scCalWhy"></span></div>
      <fieldset class="sc-rec sc-acts"><legend><b>Mandated HR action</b> <span class="muted">— tick all that apply (suggested from the level)</span></legend>${Object.entries(ACTS).map(([k, v]) => tkIn('checkbox', 'actions', k, hrActs.includes(k), esc(v))).join('')}</fieldset>
      ${ta('notes', 'HR Manager observations &amp; compliance notes', 'What HR checked, and anything to note for compliance.', c.hr_notes)}
      <div class="row">${canSignNow ? '<button class="accent" data-sign="1">Save &amp; sign as HR</button>' : ''}<button class="ghost">Save draft</button>${signHint}${c.hr_at ? `<span class="muted">Last saved by ${esc(c.hr_by || '')}, ${esc(when(c.hr_at))}</span>` : ''}</div>
      <p class="muted sig-note">Signing stamps your name and the date on the HR line and locks HR's part. Then ${first} answers E and signs last.</p></form>`;
  // Internal Audit (an Auditor) signs LAST: after the employee has signed E. All KPIs / Sample verified is the signature; then it is final.
  const iaSigned = c.ia_status === 'all' || c.ia_status === 'sample', iaReady = !!c.emp_signed_at && !escNow;
  const iaForm = !mayVerify || !open ? '' : iaSigned ? `<div class="sc-box sc-signed noprint" id="scIa">${showIA.replace('<div class="sc-box sc-iabox">', '<div>')}
      <div class="sig-row">${stamp(c.ia_by, c.ia_at)}<button type="button" class="ghost small ia-act" data-iaback>Take my signature back</button></div></div>`
    : `<form class="sc-form noprint" id="scIa"><div class="sc-form-h">Internal Audit evidence verification — the last signature ${iaReady ? '<span class="pill warn">ready for you</span>' : '<span class="pill plain">not ready yet</span>'}</div>
      <p class="muted">${iaReady ? `The line manager, the HOD, HR and ${first} have signed. Check the evidence files against the figures in the table above (each KPI's files are under it), then tick <b>All KPIs verified</b> or <b>Sample verified</b> and save: that is your signature, and the scorecard is then final.`
        : `Internal Audit signs last, after ${escNow ? `HR has followed up ${first}'s disagreement with the rating` : `${unsignedBy(p.comments).filter(x => x !== 'Internal Audit').join(', ').replace(/, ([^,]*)$/, ' and $1') || 'everyone else'} ${unsignedBy(p.comments).filter(x => x !== 'Internal Audit').length > 1 ? 'have' : 'has'} signed`}. You can look at the evidence now and save a note with <b>Not yet verified</b>.`}</p>
      <fieldset class="sc-rec"><legend><b>Evidence verification</b></legend>${Object.entries(IAS).map(([k, v]) => tkIn('radio', 'status', k, iaSt === k, esc(v))).join('')}</fieldset>
      ${ta('note', 'Note', 'What you checked — for Sample verified, which KPIs or files — and anything missing or not matching the figures.', c.ia_note)}
      <div class="row"><button class="accent ia-act">Save</button>${c.ia_at ? `<span class="muted">Last saved by ${esc(c.ia_by || '')}, ${esc(when(c.ia_at))}</span>` : ''}</div>
      <p class="muted sig-note">Saving <b>All KPIs verified</b> or <b>Sample verified</b> stamps your initials and the date on the "Verified by" line and makes the scorecard final.</p></form>`;
  // E. the employee's response to the rating: last, after HR has signed; signing it makes the scorecard final (unless they disagree)
  const respForm = !canSelf ? '' : c.emp_signed_at ? `<div class="sc-box sc-signed noprint" id="scResp"><b>E. Your response to the rating</b><div>${vTick('agree')} I agree with the rating&nbsp;&nbsp;&nbsp; ${vTick('disagree')} I disagree</div>
      ${c.emp_view_text ? `<div class="sc-text"><span class="muted">Comments:</span> ${esc(c.emp_view_text)}</div>` : ''}${hrReply}<div class="sig-row">${stamp(c.emp_signed_by, c.emp_signed_at)}${takeBack('employee')}</div></div>`
    : !c.hr_signed_at ? waitBox('scResp', 'E. Your response to the rating', `You answer this last: after your line manager has signed B and C, ${hodWho} has signed D, and HR has signed. Then you tick whether you agree with the rating and sign.`)
    : `<form class="sc-form noprint" id="scResp">${pvNote(p.name)}<fieldset class="pv-wrap"${pv ? ' disabled' : ''}><div class="sc-form-h">E. Your response to the rating <span class="pill warn">needed to sign</span></div>${hrReply}
      <fieldset class="sc-rec"><legend class="muted">Having read A to D and HR's part:</legend><label><input type="radio" name="view" value="agree"${c.emp_view === 'agree' ? ' checked' : ''}> I agree with the rating</label><label><input type="radio" name="view" value="disagree"${c.emp_view === 'disagree' ? ' checked' : ''}> I disagree (give reasons below; ${appealWords})</label></fieldset>
      ${ta('view_text', 'Comments', 'Optional if you agree. If you disagree, say what you disagree with and why — HR is told.', c.emp_view_text)}
      <div class="row">${canSignNow ? '<button class="accent" data-sign="1">Save &amp; sign my scorecard</button>' : signHint}<button class="ghost">Save</button>${c.emp_view_at ? `<span class="muted">Last saved ${esc(when(c.emp_view_at))}</span>` : ''}</div>
      <p class="muted sig-note">Signing stamps your name and the date on the Employee line. If you agree, Internal Audit then checks the evidence and signs last, and the scorecard is final; if you disagree, HR follows it up first.</p></fieldset></form>`;
  const steps = `the line manager writes <b>B and C</b> and submits them → ${hodWho} writes <b>D</b> and submits it → <b>HR</b> fills in its calibration and signs → the employee answers <b>E</b> and signs → <b>Internal Audit</b> verifies the evidence and signs last (the employee's self-reflection <b>A</b> is asked for, but nobody waits for it)`;
  el.innerHTML = `<h3 class="sc-ch">Employee &amp; managerial review comments</h3>
    ${shut ? lockBox : need && !p.comments.done ? `<div class="hint noprint">This scorecard becomes <b>final</b> once every figure is in and, in this order: ${steps}.${unsignedBy(p.comments).length ? ` Still to sign: <b>${esc(unsignedBy(p.comments).join(', '))}</b>.` : ''}</div>` : ''}
    ${selfForm || mgrForm || hodForm || hrForm || iaForm ? `<div class="noprint">${selfForm || showA}${mgrForm || showBC}${hodForm || showD}${hrForm || showHR}${respForm || showE}${iaForm || showIA}</div><div class="print-only">${printed}</div>` : printed}${escForm}`;
  const send = (form, part) => form.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(form)); b.part = part;
    const signIt = !!(e.submitter && e.submitter.dataset.sign);
    const btn = e.submitter || form.querySelector('button'); btn.disabled = true;
    try { await api(`/api/comments/${s.period.id}/${p.id}`, { method: 'PUT', body: b });
      if (signIt) await api(`/api/signs/${s.period.id}/${p.id}`, { method: 'POST', body: { part } });
      toast(signIt ? 'Submitted and signed' : 'Saved'); const y = window.scrollY; await route(); window.scrollTo(0, y); }
    catch (err) { btn.disabled = false; fail(err); }
  };
  if ($('#scSelf') && $('#scSelf').tagName === 'FORM') send($('#scSelf'), 'employee');
  if ($('#scMgr') && $('#scMgr').tagName === 'FORM') send($('#scMgr'), 'manager');
  if ($('#scHod') && $('#scHod').tagName === 'FORM') send($('#scHod'), 'hod');
  if ($('#scResp') && $('#scResp').tagName === 'FORM') send($('#scResp'), 'employee');
  const hf = $('#scHr');
  if (hf && hf.tagName === 'FORM') {
    const E = n => hf.elements[n], SUG = { 5: ['merit', 'bonus'], 4: ['merit', 'bonus'], 3: ['merit', 'continue'], 2: ['dev90'], 1: ['pip60'] };
    const topOf = lv => lv === 5 ? 100 : ((bands.find(x => x.level === lv + 1) || {}).min || 101) - 1;
    let touched = hrActs.length > 0;
    hf.querySelectorAll('[name=actions]').forEach(x => x.addEventListener('change', () => { touched = true; }));
    const upd = () => {
      const br = E('breach').value, st = E('status').value; let auto = null;
      if (br === 'yes' && worked) auto = worked.level > breachLevel ? { level: breachLevel, score: Math.min(worked.score, topOf(breachLevel)), why: `Critical breach: set to L${breachLevel} (the figures gave L${worked.level}, ${n1(worked.score)}%).` } : { ...worked, why: `Critical breach: already at L${worked.level}, so it stays there.` };
      else if (br !== 'yes' && st === 'confirmed' && worked) auto = { ...worked, why: 'As worked out from the figures.' };
      E('level').disabled = E('score').disabled = !!auto || st !== 'adjusted';
      if (auto) { E('level').value = auto.level; E('score').value = auto.score; }
      $('#scCalWhy').textContent = auto ? auto.why : st === 'adjusted' ? 'Pick the level and type the score agreed by the Joint Calibration Committee.' : 'Answer the two questions above first.';
      const lv = +E('level').value; if (!touched && lv) hf.querySelectorAll('[name=actions]').forEach(x => { x.checked = (SUG[lv] || []).includes(x.value); });
    };
    hf.addEventListener('change', e => { if (e.target.name !== 'actions') upd(); });
    hf.addEventListener('input', e => { if (e.target.name === 'level') upd(); });
    upd();
    hf.onsubmit = async e => {
      e.preventDefault();
      const signIt = !!(e.submitter && e.submitter.dataset.sign), btn = e.submitter || hf.querySelector('button'); btn.disabled = true;
      const b = { part: 'hr', breach: E('breach').value, status: E('status').value, level: E('level').value, score: E('score').value, actions: new FormData(hf).getAll('actions'), notes: E('notes').value };
      try { await api(`/api/comments/${s.period.id}/${p.id}`, { method: 'PUT', body: b });
        if (signIt) await api(`/api/signs/${s.period.id}/${p.id}`, { method: 'POST', body: { part: 'hr' } });
        toast(signIt ? `Signed as HR — ${p.name.split(' ')[0]} answers E and signs last` : 'Saved'); const y = window.scrollY; await route(); window.scrollTo(0, y); }
      catch (err) { btn.disabled = false; fail(err); }
    };
  }
  if ($('[data-iaback]')) $('[data-iaback]').onclick = async e => { e.target.disabled = true;
    try { await api(`/api/verify/${s.period.id}/${p.id}`, { method: 'PUT', body: { status: 'none', note: c.ia_note || '' } }); toast('Internal Audit signature taken back'); const y = window.scrollY; await route(); window.scrollTo(0, y); }
    catch (err) { e.target.disabled = false; fail(err); } };
  if ($('#scIa') && $('#scIa').tagName === 'FORM') $('#scIa').onsubmit = async e => {
    e.preventDefault(); const f = e.target, btn = f.querySelector('button'); btn.disabled = true;
    try { await api(`/api/verify/${s.period.id}/${p.id}`, { method: 'PUT', body: { status: f.elements.status.value, note: f.elements.note.value } });
      toast(f.elements.status.value === 'none' ? 'Saved' : 'Signed by Internal Audit — the scorecard is final'); const y = window.scrollY; await route(); window.scrollTo(0, y); }
    catch (err) { btn.disabled = false; fail(err); } };
  if ($('#scEsc')) $('#scEsc').onsubmit = async e => {
    e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)), btn = e.target.querySelector('button');
    if (b.outcome === 'back' && !await ask(`Send ${p.name}'s scorecard back to the line manager?\n\nEvery signature is taken back. The line manager changes B and C (or the figures) and signs again, then the HOD, HR, and ${p.name.split(' ')[0]} answers E again.`, { ok: 'Send it back', cancel: 'Not yet' })) return;
    btn.disabled = true;
    try { await api(`/api/escalation/${s.period.id}/${p.id}`, { method: 'POST', body: b }); toast(b.outcome === 'back' ? 'Reply saved — sent back to the line manager' : 'Reply saved — the rating stands'); const y = window.scrollY; await route(); window.scrollTo(0, y); }
    catch (err) { btn.disabled = false; fail(err); } };
  const line = (label, by, at, extra = '') => `<div class="sig-line${at ? ' signed' : ''}">${label}${at ? `<em class="sig-name">✓ ${esc(by)}</em>` : '<span></span>'}${at ? `<small>Signed ${esc(when(at))}</small>` : 'Date'}${extra}</div>`;
  const hrBtn = !hrSigns || !open ? '' : c.hr_signed_at ? (c.emp_signed_at ? '' : '<button type="button" class="ghost small noprint" data-unsign="hr">Take HR\'s signature back</button>')
    : c.hod_signed_at ? '<button type="button" class="small noprint" data-signhr>Fill in HR\'s part &amp; sign ↑</button>' : '<span class="muted noprint">HR signs after the line manager and the HOD</span>';
  // in the order they sign: line manager, HOD, HR, employee
  if ($('#scSign')) $('#scSign').innerHTML = line('1. Line manager', c.mgr_signed_by, c.mgr_signed_at) + line('2. HOD', c.hod_signed_by, c.hod_signed_at) + line('3. HR', c.hr_signed_by, c.hr_signed_at, hrBtn) + line('4. Employee', c.emp_signed_by, c.emp_signed_at) + (p.comments && p.comments.iaNeeded ? line('5. Internal Audit', c.ia_by, iaSigned ? c.ia_at : null) : '');
  const again = async () => { const y = window.scrollY; await route(); window.scrollTo(0, y); };
  document.querySelectorAll('[data-unsign]').forEach(b => b.onclick = async () => {
    try { await api(`/api/signs/${s.period.id}/${p.id}/${b.dataset.unsign}`, { method: 'DELETE' }); toast('Signature taken back'); await again(); } catch (err) { fail(err); } });
  if ($('[data-signhr]')) $('[data-signhr]').onclick = () => { const f = $('#scHr'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  // at the top of the scorecard: what the person looking at it has to do next, with a link down to the box
  const call = $('#scCall');
  if (call) {
    const go = (id, label) => `<button type="button" class="small" data-go="${id}">${label} ↓</button>`;
    const hint = (cls, html) => `<div class="hint${cls ? ` ${cls}` : ''} sc-call">${html}</div>`;
    call.innerHTML = shut && ruleLock ? hint('warn', `🔒 <b>This scorecard is locked</b> — the role's JD ${esc(ruleLock.replace(/^it /, ''))}. See below.`)
      : shut ? hint('warn', `🔒 <b>This scorecard can't be filled in yet</b> — the source of target is not uploaded for ${gap.length === 1 ? `KPI ${gap[0].no}` : `KPIs ${gap.map(k => k.no).join(', ')}`}. ${go('scLock', 'See what is missing')}`)
      : mayVerify && open && iaSigned ? hint('good', `✓ Signed by Internal Audit: ${esc(IA_WORDS[c.ia_status])} — ${esc(c.ia_by || '')}, ${esc(when(c.ia_at))}. The scorecard is final.`)
      : mayVerify && open && iaReady ? hint('', `🔎 <b>Ready for Internal Audit — the last signature.</b> Check the evidence files against the figures, then tick All KPIs verified or Sample verified and save. ${go('scIa', 'Verify &amp; sign').replace('class="small"', 'class="small ia-act"')}`)
      : mayVerify && open ? hint('', `⏳ Internal Audit signs last — not ready yet (${esc(waitWhy(p.comments) || 'earlier signatures missing')}). You can look at the evidence and save a note meanwhile. ${go('scIa', 'Open it').replace('class="small"', 'class="small ia-act"')}`)
      : escForm ? hint('warn', `⚠ <b>Escalated to HR:</b> ${esc(p.name)} signed but does not agree with the rating. Follow it up and write HR's reply. ${go('scEsc', 'Follow it up')}`)
      : hrSigns && open && c.hod_signed_at && !c.hr_signed_at ? hint('', `✍ <b>As HR, fill in the calibration &amp; governance verification</b> — any critical breach, the verification status, the calibrated level and final score, and the mandated HR action — then sign. ${go('scHr', 'Fill it in')}`)
      : canSelf && !c.emp_signed_at && c.hr_signed_at ? hint('', `✍ <b>Your line manager, ${hodWho} and HR have signed.</b> Read A to D and HR's part, answer E (do you agree with the rating?), then sign your scorecard.${c.self_text ? '' : ' You can still add your self-reflection (A) first.'} ${go('scResp', 'Read and sign')}`)
      : canSelf && c.emp_signed_at ? hint('good', `✓ You have signed your ${esc(s.period.label)} scorecard.${p.comments && p.comments.iaNeeded && !p.comments.verified ? ' Internal Audit checks the evidence and signs last; then it is final.' : ''}`)
      : canSelf && !c.self_text ? hint('', `✍ <b>Write your self-reflection (A) for ${esc(s.period.label)}</b> — your main achievements, the challenges you met, and any tools or support you need. Your line manager, the HOD and HR read it; they carry on without it, so write it as soon as you can. ${go('scSelf', 'Write it now')}`)
      : canSelf && !c.mgr_signed_at ? hint('good', `✓ Your self-reflection (A) for ${esc(s.period.label)} is saved. Your line manager writes B and C next. ${go('scSelf', 'Open it')}`)
      : canSelf ? hint('', `⏳ Your scorecard is with ${!c.hod_signed_at ? hodWho : 'HR'}. You answer E and sign last — you will get an email.`)
      : canMgr && !c.mgr_signed_at ? hint('', `✍ <b>As ${first}'s line manager, write B and C</b>${c.self_text ? ` — read ${first}'s self-reflection (A) first` : ` — ${first} has not written their self-reflection (A) yet; you don't have to wait for it`}, then submit them (that is your signature). ${go('scMgr', 'Write them now')}`)
      : canHod && c.mgr_signed_at && !c.hod_signed_at ? hint('', `✍ <b>As HOD, write D for ${esc(p.name)}</b> — check the figures, the evidence, A, B and C, then give your recommendation and submit it (that is your signature). ${go('scHod', 'Write D now')}`)
      : canHod && !c.hod_signed_at ? hint('', `⏳ Waiting for the line manager to write and submit B and C. Then you write D.`)
      : canMgr || canHod ? hint('good', `✓ ${canHod && c.hod_signed_at ? 'You have submitted D.' : 'You have submitted B and C.'} ${!c.hod_signed_at ? `${hodWho[0].toUpperCase()}${hodWho.slice(1)} writes D next.` : !c.hr_signed_at ? 'HR signs next.' : !c.emp_signed_at ? `${first} answers E and signs last.` : ''}`) : '';
    call.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { const f = $(`#${b.dataset.go}`); f.scrollIntoView({ behavior: 'smooth', block: 'start' }); f.querySelector('textarea')?.focus({ preventScroll: true }); });
  }
}

// a manager with people further down than their direct reports gets "Reports to you directly / Everyone below you"
const teamSplit = () => ME.role === 'manager' && (ME.direct || []).length > 0 && ME.direct.length < ME.team.length;
const whoSwitch = (directHref, allHref, all, label) => `<div class="field"><span>Show</span><div class="seg" role="group" aria-label="${label}">
    <a class="btn${all ? ' ghost' : ''} small" href="${directHref}"${all ? '' : ' aria-current="true"'}>Reports to you directly · ${ME.direct.length}</a>
    <a class="btn${all ? '' : ' ghost'} small" href="${allHref}"${all ? ' aria-current="true"' : ''}>Everyone below you · ${ME.team.length}</a></div></div>`;
// a person's own scorecard, by month
async function myCard(periodId) {
  if (!ME.person) throw new Error('Your account is not linked to your staff record yet. Ask the administrator.');
  const periods = await api('/api/periods');
  if (!periods.length) { $('#view').innerHTML = `${myHead('My scorecard', 'mine')}<div class="card">HR has not opened a month yet.</div>`; return; }
  // a closed month: the role they were scored in then (they may have moved role since)
  const p = periods.find(x => x.id === +periodId) || periods[0], roleId = p.closed ? p.my_role : ME.person.role_id;
  if (!roleId) {
    $('#view').innerHTML = `${myHead('My scorecard', 'mine')}
      <div class="card filters"><label class="field">Month<select id="myP">${periods.map(x => `<option value="${x.id}"${x.id === p.id ? ' selected' : ''}>${esc(x.label)}${x.closed ? ' · closed' : ''}</option>`).join('')}</select></label></div>
      <div class="card">${p.closed ? `You were not scored in ${esc(p.label)}.` : 'You don\'t have a KPI role yet, so there is no scorecard. Ask HR.'}</div>`;
    $('#myP').onchange = e => { location.hash = `mine/${e.target.value}`; };
    return;
  }
  await cardPage(p.id, roleId, ME.person.id, { periods });
  // an open month: where their own figures are (My figures & evidence), at the top of the scorecard
  if (!p.closed && !ME.preview) api('/api/myfigures').then(r => { const m = r.months.find(x => x.id === p.id); if (!m || !m.kpis.length) return;
    const v = $('#view'); if (!v || location.hash !== `#mine${periodId ? `/${periodId}` : ''}`) return;
    v.insertAdjacentHTML('afterbegin', `<div class="hint my-figs-call noprint">📝 <b>Your own figures for ${esc(m.label)}:</b> ${m.kpis.length - m.empty} of ${plural(m.kpis.length, 'KPI')} sent · ${m.approved} approved${m.waiting ? ` · ${m.waiting} with your manager` : ''}${m.rejected ? ` · <b class="bad-t">${m.rejected} sent back to correct</b>` : ''}. <a class="btn small" href="#mine/figures">${m.empty === m.kpis.length ? 'Fill in my figures' : 'My figures &amp; evidence'} →</a></div>`); }).catch(() => {});
}
const mgrTabs = (dept, active) => ME.role === 'manager' ? myNav(active === 'sources' ? `src:${dept}` : active) : `<nav class="subtabs"><a href="#manager/${encodeURIComponent(dept)}"${active === 'sources' ? ' class="on"' : ''}>1. Confirm where figures come from</a>
  <a href="#manager/${encodeURIComponent(dept)}/targets"${active === 'targets' ? ' class="on"' : ''}>2. Upload sources of target</a>
  <a href="#manager/${encodeURIComponent(dept)}/figures"${active === 'figures' ? ' class="on"' : ''}>3. Submit this month's figures</a>
  <a href="#manager/${encodeURIComponent(dept)}/scores"${active === 'scores' ? ' class="on"' : ''}>4. Scores</a></nav>`;
// tab 3 opens Monthly Scores at the department's first role that has people
async function managerScores(dept) {
  const rs = (await api('/api/roles')).filter(r => r.dept === dept);
  if (!rs.length) throw new Error(`${dept} has no roles yet.`);
  location.replace(`#month//${(rs.find(r => r.people) || rs[0]).id}`);
}

// a list of roles where the whole row opens the role (click, or Enter on the keyboard)
function bindRoleRows(hashOf) {
  document.querySelectorAll('.fr-row').forEach(tr => { const go = () => { location.hash = hashOf(tr.dataset.role); };
    tr.onclick = e => { if (!e.target.closest('a')) go(); }; tr.onkeydown = e => { if (e.key === 'Enter') go(); }; });
}
async function managerFigures(r, periodId, roleId = null) {
  if (ME.role === 'manager') return location.replace('#team/figures'); // a manager enters figures for the people below them
  const [periods, all] = await Promise.all([api('/api/periods'), api('/api/roles')]);
  if (!periodId && periods.length) periodId = periods[0].id;
  const base = `#manager/${encodeURIComponent(r.dept)}/figures/${periodId || ''}`;
  // roles with people get a figures panel; roles with nobody listed are named in one line, not a box each
  const counts = new Map(all.map(x => [x.id, x.people]));
  const roles = [...new Map(r.kpis.map(k => [k.role_id, k.role])).entries()].filter(([id]) => counts.get(id));
  const empty = [...new Map(r.kpis.map(k => [k.role_id, k.role])).entries()].filter(([id]) => !counts.get(id)).map(([, name]) => name);
  $('#view').innerHTML = `
    <div class="mgr-intro"><h1>${esc(r.dept)}</h1>${mgrTabs(r.dept, 'figures')}
      <p class="lead">Each month, go down the list for each role and do what each KPI says under <b>What to do</b>. When every KPI shows <b>✓ Done</b>, the month is ready to be scored.</p></div>
    ${periods.length ? `<div class="card filters"><label class="field">Month<select id="mP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('')}</select></label></div>
      ${closedNote(periods.find(p => p.id === periodId))}
      ${roles.length ? '' : '<div class="card">Nobody in this department is listed in a role yet, so there are no figures to enter. HR adds people on the People page.</div>'}
      ${roleId && roles.some(([id]) => id === roleId)
        // one role, as the page has always shown it
        ? (([id, name]) => `<div class="row fr-back"><a class="btn ghost small" href="${base}">← All roles in ${esc(r.dept)}</a>
            <label class="field">Role<select id="frRole">${roles.map(([x, n]) => `<option value="${x}"${x === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div>
          <section class="mgr-role"><h2>${esc(name)} <span class="muted">· ${plural(counts.get(id), 'person', 'people')}</span></h2><div data-collect="${id}"><div class="muted">Loading…</div></div></section>`)(roles.find(([id]) => id === roleId))
        // every role in one list: where each one is, and click to open it
        : roles.length ? `<section class="panel"><div class="section-head"><h2>Roles <span class="count">${roles.length}</span></h2><span class="muted">Click a role to fill in its sources of target, figures and evidence</span></div>
            <div class="wrap"><table class="fr-roles"><tr><th>Role</th><th class="num">People</th><th>1. Sources of target</th><th>2. Figures</th><th>3. Evidence</th><th>Where it is now</th><th></th></tr>
            ${roles.map(([id, name]) => `<tr class="fr-row" data-role="${id}" tabindex="0" role="link" aria-label="Open ${esc(name)}"><td><b>${esc(name)}</b></td><td class="num">${counts.get(id)}</td>
              <td class="fr-c" data-c="src"><span class="muted">…</span></td><td class="fr-c" data-c="fig"></td><td class="fr-c" data-c="ev"></td><td class="fr-c" data-c="now"></td>
              <td class="num"><a class="btn small" href="${base}/role/${id}">Open →</a></td></tr>`).join('')}</table></div></section>` : ''}
      ${empty.length ? `<p class="muted">No figures needed yet for ${plural(empty.length, 'role')} with nobody listed: ${empty.map(esc).join(', ')}.</p>` : ''}`
      : '<div class="card">HR has not opened a month yet.</div>'}
    <p class="muted mgr-foot">Questions? Ask HR.${r.limited ? ` Showing the ${esc(r.dept)} roles your team is in.` : ' <a href="#manager">Change department</a>'}</p>`;
  if (!periods.length) return;
  $('#mP').onchange = e => { location.hash = `manager/${encodeURIComponent(r.dept)}/figures/${e.target.value}${roleId ? `/role/${roleId}` : ''}`; };
  if ($('#frRole')) $('#frRole').onchange = e => { location.hash = `${base.slice(1)}/role/${e.target.value}`; };
  document.querySelectorAll('[data-collect]').forEach(el => collectPanel(el, periodId, +el.dataset.collect, { manager: true }).catch(e => { el.innerHTML = `<div class="card">${esc(e.message)}</div>`; }));
  // the list: each role's progress for the month (the same counts as Scorecard filling), filled in once it arrives
  const rows = document.querySelectorAll('.fr-row');
  bindRoleRows(id => `${base.slice(1)}/role/${id}`);
  if (!rows.length) return;
  const m = await api(`/api/cycle/month/${periodId}`).catch(() => null);
  rows.forEach(tr => {
    const x = m && m.roles.find(y => y.id === +tr.dataset.role), cell = c => tr.querySelector(`[data-c="${c}"]`);
    if (!x) { cell('src').innerHTML = '<span class="muted">—</span>'; return; }
    const ks = x.kpis.filter(k => k.tdoc && k.tdoc.needed), src = ks.filter(k => k.tdoc.ok).length;
    const fig = x.people.reduce((a, p) => a + p.figures, 0), exp = x.people.reduce((a, p) => a + p.expected, 0);
    const ev = x.people.reduce((a, p) => a + p.kpisWithEvidence, 0), evOf = x.people.length * x.kpis.length;
    const of = (n, t, unit) => `${bar(n, t)}<span class="muted">${n} of ${t}${unit ? ` ${unit}` : ''}</span>`;
    cell('src').innerHTML = ks.length ? of(src, ks.length, 'KPIs') : '<span class="muted">not needed</span>';
    cell('fig').innerHTML = of(fig, exp);
    cell('ev').innerHTML = of(ev, evOf);
    cell('now').innerHTML = ks.length && src < ks.length ? '<span class="pill bad">Give the sources of target</span>'
      : fig < exp ? '<span class="pill warn">Fill in figures</span>' : ev < evOf ? '<span class="pill ev-miss">Attach evidence</span>' : '<span class="pill ok">✓ Figures &amp; evidence done</span>';
  });
}

// ---------- signing in, and what each role sees ----------
// The server checks every request (lib/auth.js); hiding things here only keeps the screens tidy.
let ME = null;
const can = {
  hr: () => ['admin', 'hr'].includes(ME?.role),
  view: () => ['admin', 'hr', 'management'].includes(ME?.role),
  admin: () => ME?.role === 'admin'
};
// ---------- the sign-in, first-administrator and password screens: one two-panel layout ----------
const PW_MIN = 8; // the shortest password allowed; the server checks the same (MIN_LEN in lib/auth.js)
// Left: the SFKL brand panel (dark chocolate). Right: the form on cream. On small screens the brand panel shrinks to a header.
// Errors sit under the box they are about (and are read out); a problem with the whole form shows above the button.
const authLayout = (title, lead, form, foot = '') => `<div class="auth-wrap">
  <section class="auth-brand" aria-hidden="false">
    <div class="ab-top"><img src="logo.png" alt="Savanna Fibre"><span><b>Savanna Fibre</b><small>SFKL KPI &amp; Performance · v1.1</small></span></div>
    <div class="ab-mid"><h2>Performance.<br>Clarity.<br>Accountability.</h2>
      <p>Monthly KPI tracking, evidence-based scorecards and clear reporting lines for every role at Savanna Fibre.</p>
      <ul class="ab-points"><li>KPIs read straight from each job description</li><li>Every figure backed by its evidence</li><li>Managers see their team; employees see their own scorecard</li></ul></div>
    <div class="ab-foot">Savanna Fibre (Kenya) Limited · Internal system</div>
  </section>
  <section class="auth-panel"><div class="auth-box">
    <h1>${title}</h1>${lead ? `<p class="auth-lead">${lead}</p>` : ''}${form}
    <p class="auth-note"><span class="conf">Confidential</span> For authorised SFKL users only. Sign-ins and changes are recorded.${foot}</p>
  </div></section></div>`;
// one labelled box, with an error line under it; type=password gets a Show / Hide button
const authField = (label, name, type, attrs = '', hint = '') => `<div class="af"><label for="af-${name}">${label}</label>
  <div class="af-in"><input id="af-${name}" name="${name}" type="${type}" ${attrs} aria-describedby="af-${name}-err${hint ? ` af-${name}-hint` : ''}">
    ${type === 'password' ? `<button type="button" class="af-eye" data-eye="af-${name}" aria-label="Show password" aria-pressed="false">Show</button>` : ''}</div>
  ${hint ? `<div class="af-hint" id="af-${name}-hint">${hint}</div>` : ''}<div class="af-err" id="af-${name}-err" role="alert"></div></div>`;
const formErr = '<div class="auth-alert" id="authErr" role="alert" hidden></div>';
// showing an error: under a box (name) or for the whole form (no name); clears the others
function authError(form, msg, name) {
  form.querySelectorAll('.af-err').forEach(e => { e.textContent = ''; }); form.querySelectorAll('input').forEach(i => i.removeAttribute('aria-invalid'));
  const top = form.querySelector('#authErr'); top.hidden = true;
  if (!msg) return;
  if (name) { const i = form.querySelector(`[name="${name}"]`); i.setAttribute('aria-invalid', 'true'); form.querySelector(`#af-${name}-err`).textContent = msg; i.focus(); }
  else { top.textContent = msg; top.hidden = false; }
}
// the button says what is happening while the request is on its way
const busy = (btn, on, text) => { btn.disabled = on; if (on) { btn.dataset.label = btn.innerHTML; btn.textContent = text; } else if (btn.dataset.label) btn.innerHTML = btn.dataset.label; };
function bindEyes(root) {
  // an error under a box goes as soon as that box is being corrected
  root.querySelectorAll('.af input').forEach(i => i.addEventListener('input', () => {
    if (!i.hasAttribute('aria-invalid')) return;
    i.removeAttribute('aria-invalid'); const err = root.querySelector(`#${i.id}-err`); if (err) err.textContent = '';
  }));
  root.querySelectorAll('[data-eye]').forEach(b => b.onclick = () => {
    const i = root.querySelector(`#${b.dataset.eye}`), show = i.type === 'password';
    i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', show); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); i.focus();
  });
}
// which box a message from the server is about, so it can sit under that box
const errField = (msg, names) => /\bcode\b/i.test(msg) && names.includes('code') ? 'code'
  : /email/i.test(msg) && !/emailed/i.test(msg) && names.includes('email') ? 'email'
  : /current password|temporary password/i.test(msg) && names.includes('current') ? 'current'
  : /username/i.test(msg) && !/don't match/i.test(msg) && names.includes('username') ? 'username'
  : /characters|too easy|username in your password|different from/i.test(msg) && names.includes('password') ? 'password'
  : /your name/i.test(msg) && names.includes('name') ? 'name' : null;

// CODES: staff may sign in with a code emailed to their work email (the administrator switched it on, and email is set up)
let CODES = false;
let FIRST_OPEN = false; // managers who haven't chosen a password yet may sign in with only their username (the administrator's switch)
const signInWay = () => { try { return localStorage.getItem('sfkl-signin') || 'code'; } catch { return 'code'; } }; // the way this computer used last time
function signInPage(setup) {
  ME = null;
  document.body.className = 'auth';
  const way = CODES ? signInWay() : 'password';
  const tabs = CODES ? `<div class="auth-tabs" role="tablist" aria-label="How to sign in">
      <button type="button" role="tab" data-way="code" aria-selected="${way === 'code'}">Email code</button>
      <button type="button" role="tab" data-way="password" aria-selected="${way === 'password'}">Username &amp; password</button></div>` : '';
  $('#view').innerHTML = setup
    ? authLayout('Set up the first administrator', 'Nobody has an account yet. Create yours: you will be the administrator, and you then add everyone else on <b>Users &amp; access</b>. This screen only shows once.',
      `<form id="authF" class="auth-form" novalidate>${authField('Your name', 'name', 'text', 'autocomplete="name"')}${authField('Username', 'username', 'text', 'autocomplete="username" placeholder="e.g. jane.wanjiru"', 'Letters, digits, dots or dashes — no spaces.')}
        ${authField('Password', 'password', 'password', 'autocomplete="new-password"', `At least ${PW_MIN} characters. A short sentence works well.`)}${authField('Type the password again', 'again', 'password', 'autocomplete="new-password"')}
        ${formErr}<button class="auth-go">Create my account</button></form>`)
    : way === 'code'
    ? authLayout('Welcome back', 'Type your work email and we\'ll email you a 6-digit code. No password needed.',
      `${tabs}<form id="codeF" class="auth-form" novalidate>${authField('Work email', 'email', 'email', 'autocomplete="email" autocapitalize="none" spellcheck="false" autofocus placeholder="e.g. jane.wanjiru@savannafibre.co.ke"')}
        ${formErr}<button class="auth-go">Email me a code</button></form>`,
      ' Staff and managers with a Savanna work email: sign in here — your SFKL no. and password don\'t work any more. Administrators, HR and auditors: use <b>Username &amp; password</b>. No Savanna work email? Use <b>Username &amp; password</b> with your SFKL no.; no password yet? Raise a ticket with IT at it.savannafibre.co.ke.')
    : authLayout('Welcome back', 'Sign in to access your performance workspace.',
      `${tabs}<form id="authF" class="auth-form" novalidate>${authField('Username', 'username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" autofocus')}
        ${authField('Password', 'password', 'password', 'autocomplete="current-password"', FIRST_OPEN ? 'Manager signing in for the first time? Leave the password empty and click <b>Sign in</b>, then choose your own password.' : '')}
        ${formErr}<button class="auth-go">Sign in</button></form>`,
      `${CODES ? ' Staff and managers with a Savanna work email: use <b>Email code</b> instead.' : ''} Forgotten your password? Raise a ticket with IT at it.savannafibre.co.ke.`);
  document.querySelectorAll('.auth-tabs [data-way]').forEach(t => t.onclick = () => {
    try { localStorage.setItem('sfkl-signin', t.dataset.way); } catch { /* remembered for this visit only */ }
    signInPage(false); $('.auth-form input')?.focus();
  });
  if ($('#codeF')) return bindCodeAsk($('#codeF'));
  const f = $('#authF'); bindEyes(f);
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f)), names = Object.keys(b), btn = f.querySelector('.auth-go');
    // empty boxes are pointed out before anything is sent
    // an empty password, while managers' first sign-in is open: the server says whether this account may
    const empty = names.find(n => !String(b[n]).trim() && !(n === 'password' && !setup && FIRST_OPEN));
    if (empty) return authError(f, empty === 'password' || empty === 'again' ? 'Enter the password.' : empty === 'name' ? 'Enter your name.' : 'Enter your username.', empty);
    if (setup && b.password !== b.again) return authError(f, 'The two passwords are not the same.', 'again');
    authError(f, null); busy(btn, true, setup ? 'Creating your account…' : 'Signing in…');
    try {
      const out = await api(setup ? '/api/auth/setup' : '/api/auth/login', { method: 'POST', body: b });
      // the password was right; a code was emailed as the second step
      if (out.needCode) return codePage({ ticket: out.ticket, sentTo: out.sentTo, second: true });
      ME = out.user;
      btn.textContent = '✓ Signed in';
      if (ME.mustChange) passwordPage(true); else { enter(); toast(`Welcome, ${ME.name.split(' ')[0]}`); }
    } catch (err) {
      busy(btn, false);
      if (err.quiet) return;
      // a wrong username or password gets one message for both, so it never says which usernames exist
      authError(f, /Failed to fetch|NetworkError/.test(err.message) ? 'The KPI system is not responding. Check your connection, then try again.' : err.message, errField(err.message, names));
      if (!setup && /don't match/.test(err.message)) { f.querySelector('[name=password]').value = ''; f.querySelector('[name=password]').focus(); }
    }
  };
}
// staff: "email me a code"
function bindCodeAsk(f) {
  f.onsubmit = async e => {
    e.preventDefault();
    const email = f.querySelector('[name=email]').value.trim(), btn = f.querySelector('.auth-go');
    if (!email) return authError(f, 'Enter your work email.', 'email');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return authError(f, 'That email address doesn\'t look right, e.g. jane.wanjiru@savannafibre.co.ke', 'email');
    authError(f, null); busy(btn, true, 'Sending…');
    try { const out = await api('/api/auth/code', { method: 'POST', body: { email } }); codePage({ ticket: out.ticket, sentTo: email }); }
    catch (err) { busy(btn, false); if (!err.quiet) authError(f, err.message, errField(err.message, ['email'])); }
  };
}
// the 6 digits from the email. The ticket stays in this page only (never stored); a new code can be asked for after 30 seconds
function codePage({ ticket, sentTo, second }) {
  document.body.className = 'auth';
  $('#view').innerHTML = authLayout('Check your email',
    second ? `Your password is right. We emailed a 6-digit code to <b>${esc(sentTo)}</b>. Type it below — it works for 10 minutes.`
      : `If <b>${esc(sentTo)}</b> is on SFKL's staff list, a 6-digit code is on its way. Type it below — it works for 10 minutes.`,
    `<form id="otpF" class="auth-form" novalidate>${authField('6-digit code', 'code', 'text', 'inputmode="numeric" autocomplete="one-time-code" maxlength="7" class="otp-in" autofocus', 'Not there after a minute? Check the Junk or Spam folder.')}
      ${formErr}<button class="auth-go">Sign in</button>
      <div class="auth-links"><button type="button" class="linkish" id="otpAgain" disabled>Send a new code</button><button type="button" class="linkish" id="otpBack">Start again</button></div></form>`);
  const f = $('#otpF'), box = f.querySelector('[name=code]'), again = $('#otpAgain'); bindEyes(f);
  let wait = 30, timer;
  const count = () => { clearInterval(timer); wait = 30; again.disabled = true; again.textContent = `Send a new code (in ${wait}s)`;
    timer = setInterval(() => { if (!document.body.contains(again)) return clearInterval(timer); if (--wait > 0) again.textContent = `Send a new code (in ${wait}s)`; else { clearInterval(timer); again.disabled = false; again.textContent = 'Send a new code'; } }, 1000); };
  count();
  box.oninput = () => { box.value = box.value.replace(/[^\d ]/g, ''); if (box.value.replace(/\s/g, '').length === 6) f.requestSubmit(); }; // the 6th digit signs in
  f.onsubmit = async e => {
    e.preventDefault();
    const code = box.value.replace(/\s/g, ''), btn = f.querySelector('.auth-go');
    if (btn.disabled) return;
    if (!/^\d{6}$/.test(code)) return authError(f, 'Enter the 6-digit code from the email.', 'code');
    authError(f, null); busy(btn, true, 'Checking…');
    try {
      ME = (await api('/api/auth/code/check', { method: 'POST', body: { ticket, code } })).user;
      btn.textContent = '✓ Signed in'; clearInterval(timer);
      enter(); toast(`Welcome, ${ME.name.split(' ')[0]}`);
    } catch (err) {
      busy(btn, false); if (err.quiet) return;
      box.value = '';
      authError(f, err.message, /expired|ask for a new|start again/i.test(err.message) ? null : 'code');
      if (/expired|ask for a new/i.test(err.message) && wait <= 0) again.focus();
    }
  };
  again.onclick = async () => {
    authError(f, null); again.disabled = true;
    try { await api('/api/auth/code/again', { method: 'POST', body: { ticket } }); toast('A new code was emailed'); box.value = ''; box.focus(); count(); }
    catch (err) { if (!err.quiet) authError(f, err.message); again.disabled = false; }
  };
  $('#otpBack').onclick = () => { clearInterval(timer); signInPage(false); };
}
// a temporary password from the administrator is changed at the first sign-in; anyone can change theirs from the menu
function passwordPage(forced) {
  document.body.className = 'auth';
  $('#view').innerHTML = authLayout(forced ? 'Choose your own password' : 'Change your password',
    forced ? `Welcome${ME ? `, ${esc(ME.name.split(' ')[0])}` : ''}. ${ME && ME.noTemp ? 'Choose your own password now: you will use it with your username every time you sign in.' : 'You signed in with a temporary password — choose your own now.'} Nobody else, including the administrator, will know it.`
      : 'You stay signed in here; you are signed out on any other computer.',
    `<form id="pwF" class="auth-form" novalidate>${forced && ME && ME.noTemp ? '' : authField(forced ? 'Temporary password' : 'Current password', 'current', 'password', 'autocomplete="current-password"')}
      ${authField('New password', 'password', 'password', 'autocomplete="new-password"', `At least ${PW_MIN} characters. A short sentence is easy to remember, e.g. <i>mangoes ripen in march</i>. Not your name or username.`)}
      ${authField('Type the new password again', 'again', 'password', 'autocomplete="new-password"')}
      <ul class="pw-checks" aria-live="polite"><li data-ck="len">At least ${PW_MIN} characters</li><li data-ck="same">Both new passwords match</li></ul>
      ${formErr}<div class="auth-actions"><button class="auth-go">Save my password</button>${forced ? '<button type="button" class="ghost" id="pwOut">Sign out</button>' : '<a class="btn ghost" href="#" id="pwX">Cancel</a>'}</div></form>`);
  const f = $('#pwF'), pw = f.querySelector('[name=password]'), again = f.querySelector('[name=again]'); bindEyes(f);
  // the two checks tick as you type
  const tick = () => { f.querySelector('[data-ck=len]').classList.toggle('ok', pw.value.length >= PW_MIN); f.querySelector('[data-ck=same]').classList.toggle('ok', !!pw.value && pw.value === again.value); };
  pw.oninput = again.oninput = tick;
  f.onsubmit = async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(f)), btn = f.querySelector('.auth-go');
    if (!b.current && !(forced && ME && ME.noTemp)) return authError(f,`Enter your ${forced ? 'temporary' : 'current'} password.`, 'current');
    if (b.password.length < PW_MIN) return authError(f, `Use at least ${PW_MIN} characters for the new password.`, 'password');
    if (b.password !== b.again) return authError(f, 'The two new passwords are not the same.', 'again');
    authError(f, null); busy(btn, true, 'Saving…');
    try {
      ME = (await api('/api/auth/password', { method: 'POST', body: b })).user; toast('Password saved');
      if (location.hash === '#password') location.hash = ''; else enter();
    } catch (err) { busy(btn, false); if (!err.quiet) authError(f, err.message, errField(err.message, ['current', 'password'])); }
  };
  if ($('#pwOut')) $('#pwOut').onclick = signOut;
  if ($('#pwX')) $('#pwX').onclick = e => { e.preventDefault(); history.length > 1 ? history.back() : (location.hash = ''); };
}
async function signOut() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* signed out anyway */ }
  signInPage(false);
}
// after signing in: the menus for this person's role, then the page they asked for
function enter() {
  // came from an own figures form link (public/own.html) to sign in: go straight back to the form
  let next = null; try { next = sessionStorage.getItem('kpiNext'); sessionStorage.removeItem('kpiNext'); } catch { /* no storage: they open the link again */ }
  if (next && /^\/own\/[A-Za-z0-9_-]{20,}$/.test(next) && !ME.preview) { location.replace(next); return; }
  const b = document.body;
  // what each rating level means, for the hover text on every rating pill (loaded once; a page drawn before it arrives just has no hover)
  if (!RATING_INFO.length) loadLevels().catch(() => {});
  // clear whatever was in the middle (e.g. the sign-in form) before the frame shows, so it never flashes inside the app
  if (b.classList.contains('auth')) $('#view').innerHTML = '';
  b.className = '';
  b.classList.toggle('can-hr', can.hr()); b.classList.toggle('can-admin', can.admin());
  b.classList.toggle('ro', ME.role === 'management');      // management: everything visible, nothing to change
  b.classList.toggle('is-mgr', ME.role === 'manager');     // a department manager: their own department only
  b.classList.toggle('preview', !!ME.preview);
  $('#pvBar').hidden = !ME.preview;
  if (ME.preview) {
    $('#pvBar').innerHTML = `<span>👁 <b>Preview:</b> this is what <b>${ME.person ? `${esc(ME.person.name)} (${esc(ME.roleLabel)})` : ME.role === 'manager' ? `the ${esc(ME.depts[0] || '')} manager` : esc(ME.roleLabel.replace(' (view only)', ''))}</b> sees. Nothing can be changed while you preview.</span>
      <span class="row nowrap"><span class="pv-switch">${PREVIEWS().map(([v, d, label]) => `<button class="ghost small" data-pv="${v}" data-pd="${esc(d)}">${esc(label)}</button>`).join('')}</span><button class="small" id="pvStop">${ICON.x}Stop preview</button></span>`;
    $('#pvStop').onclick = stopPreview;
    document.querySelectorAll('#pvBar [data-pv]').forEach(x => x.onclick = () => startPreview(x.dataset.pv, x.dataset.pd));
  }
  const who = `<b>${esc(ME.name)}</b><span>${esc(ME.roleLabel)}${ME.role === 'manager' && ME.team.length ? ` · ${plural(ME.team.length, 'person', 'people')} below` : ''}${ME.role === 'manager' && ME.depts.length ? ` · ${esc(ME.depts.join(', '))}` : ''}</span>`;
  const initials = ME.name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  $('#me').innerHTML = `<span class="avatar" aria-hidden="true">${esc(initials)}</span><span class="who">${who}</span>
    <span class="acts">${canPreview() && !ME.preview ? `<a class="btn ghost small" href="#users" data-pvopen>${ICON.eye}Preview as…</a>` : ''}<a class="btn small help-btn" href="#help" title="What each page is for">${ICON.help}Help</a>${pwLink()}<a class="btn ghost small" href="" data-out>${ICON.out}Sign out</a></span>`;
  $('#meTop').innerHTML = `<span class="avatar" aria-hidden="true">${esc(initials)}</span><span class="who">${who}</span>
    <span class="acts">${personal() ? '' : `<a class="btn ghost small" href="#data">${ICON.back}HR screens</a>`}<a class="btn small help-btn" href="#help" title="What each page is for">${ICON.help}Help</a>${pwLink()}<a class="btn ghost small" href="" data-out>${ICON.out}Sign out</a></span>`;
  document.querySelectorAll('[data-out]').forEach(a => a.onclick = e => { e.preventDefault(); signOut(); });
  // Preview as…: the panel is at the bottom of Users & access, so go there (if needed) and jump straight to it
  document.querySelectorAll('[data-pvopen]').forEach(a => a.onclick = e => { e.preventDefault(); if (location.hash === '#users/preview') showPreviewBox(); else { pvJump = true; location.hash = '#users/preview'; } });
  route();
}
// staff who sign in with an email code have no password to change
const pwLink = () => ME.codeOnly ? '' : `<a class="btn ghost small" href="#password">${ICON.key}Change password</a>`;
// which pages each role may open; anything else goes to their start page
// managers and employees have their own screens: their team and themselves (the reporting line), no HR menu
const personal = () => ['manager', 'employee'].includes(ME?.role);
const startPage = () => ME.role === 'employee' ? '#mine' : ME.role === 'manager' ? '#team' : '';
function allowed(h) {
  if (h === 'help') return true; // the guide is open to everyone
  if (h === 'password' && ME.codeOnly) return false;
  if (ME.role === 'employee') return h === 'password' || /^mine(\/|$)/.test(h);
  if (h === 'password' || can.admin()) return true;
  if (/^users/.test(h)) return can.hr(); // HR manages accounts too (not administrators, not the sign-in settings)
  if (can.hr()) return true;
  if (ME.role === 'management') return !/^people(\/|$)/.test(h);
  if (h === 'revisions') return !!ME.approver; // a manager named as an approver of KPI revisions (Process Owner, HOD, CEO)
  return /^(manager|month|card|data\/month|team|mine|srcdocs)(\/|$)/.test(h); // manager (Source documents: the one place to upload them)
}

// ---------- Preview as (administrator and HR): see the screens exactly as another role does, with changes switched off ----------
let deptNames = [];
// the administrator and HR can preview (HR not as HR); during a preview ME.by is who is really signed in
const canPreview = () => ['admin', 'hr'].includes(ME?.preview ? ME.by : ME?.role);
const PREVIEWS = () => [...((ME?.preview ? ME.by : ME?.role) === 'admin' ? [['hr', '', 'HR']] : []), ['management', '', 'Auditor']];
async function startPreview(role, employee) {
  try { ME = (await api('/api/auth/preview', { method: 'POST', body: { role, employee } })).user; location.hash = ''; enter(); window.scrollTo(0, 0); } catch (e) { fail(e); }
}
async function stopPreview() {
  try { ME = (await api('/api/auth/preview', { method: 'DELETE' })).user; location.hash = '#users/preview'; enter(); } catch (e) { fail(e); }
}

// ---------- Users & access (administrator only) ----------
let editingUser = null, newPass = null, addingUser = false, userQ = ''; // newPass: { name, temp } — a temporary password, shown once
// a role as a small badge: the same words everywhere, a quiet colour per role
const roleBadge = (role, label) => `<span class="role-badge rb-${role}">${esc(label)}</span>`;
// the permissions matrix: ✓, — (no), or the scope in words
const canCell = c => c === '✓' ? '<span class="can yes" aria-label="Yes">✓</span>' : c === '—' ? '<span class="can no" aria-label="No">—</span>' : `<span class="can scope">${esc(c)}</span>`;
const CAN_TABLE = [
  ['See the Overview and every department', '✓', '✓', '✓', '—', '—'],
  ['See people\'s scores', 'Everyone', 'Everyone', 'Everyone', 'Their own + everyone below them', 'Their own only'],
  ['Enter monthly figures and attach evidence', 'Everyone', 'Everyone', '—', 'Everyone below them (not their own)', '—'],
  ['Send their own figures and evidence (counted once approved)', 'If linked to a staff record', 'If linked to a staff record', 'If linked to a staff record', '✓', '✓'],
  ['Approve, change or send back figures people sent', 'Everyone', 'Everyone', '—', 'Everyone below them', '—'],
  ['See everyone\'s progress: figures, comments, signatures (Scorecard filling, HR signatures)', '✓', '✓', '✓', 'People below them (Progress tab)', '—'],
  ['Verify the evidence and sign scorecards last: All KPIs or Sample verified (Internal Audit)', '—', '—', '✓ (not their own)', '—', '—'],
  ['Read JDs, add and change KPIs, agree calculations', '✓', '✓', '—', '—', '—'],
  ['Upload, replace or change JDs (wording, KPIs, targets)', '✓', '✓', '—', '— (see their team\'s JDs only)', '—'],
  ['Reply to someone who does not agree with their JD', '✓', '✓', '—', '—', '—'],
  ['Read their own JD and agree — or disagree with a reason, sent to HR (at sign-in, and again when HR changes it)', 'If linked to a staff record', 'If linked to a staff record', 'If linked to a staff record', '✓', '✓'],
  ['Upload source documents (SOPs, SLAs, policies)', '✓ (and edit, remove)', '✓ (and edit, remove)', '—', 'Upload only', '—'],
  ['Say where KPI figures come from; fix calculations HR did not agree', '✓', '✓', '—', 'Departments ticked for them', '—'],
  ['Write the self-reflection (A)', 'Their own', 'Their own', 'Their own', 'Their own', 'Their own'],
  ['Write comments B and C (only the line manager — not HR)', 'People who report straight to them', 'People who report straight to them', 'People who report straight to them', 'People who report straight to them', '—'],
  ['Write D as HOD (head of the department)', 'Everyone in their department (not their own direct reports when they are the head)', 'Everyone in their department (not their own direct reports when they are the head)', 'Everyone in their department (not their own direct reports when they are the head)', 'Everyone in their department (not their own direct reports when they are the head)', '—'],
  ['Sign scorecards (line manager, HOD, HR, then the employee last)', 'As HR; their own; as line manager or HOD', 'As HR; their own; as line manager or HOD', 'Their own; as line manager or HOD', 'Their own; as line manager or HOD', 'Their own'],
  ['People, reporting lines, staff list import, months', '✓', '✓', '—', '—', '—'],
  ['Scoring rules: the rating bands, the cap on one KPI, and what each level means', '✓', '✓', '—', '—', '—'],
  ['Users & access (add accounts, reset passwords, turn access off), activity log', '✓', '✓', '—', '—', '—'],
  ['Preview as: see the screens as someone else would (read-only)', '✓', '✓ (not as HR)', '—', '—', '—'],
  ['Administrator accounts, sign-in settings, database copy', '✓', '—', '—', '—', '—']
];
// Users & access → Scoring rules (lib/scoring.js): the rating bands (lowest whole % of each level) and the cap on one KPI.
// Internal Audit's brief: "Bands and cap are settings, not hard-coded." A change counts for months still open.
async function scoringTab(head, tabs) {
  const [sc, li] = await Promise.all([api('/api/scoring'), api('/api/levels/info')]), edit = can.hr();
  const rows = sc.levels.map((l, i) => `<tr><td><span class="rate r${l.level}">L${l.level}</span></td>
    <td>${edit ? `<input name="label${l.level}" value="${esc(l.label)}" maxlength="40" aria-label="Level ${l.level} name">` : esc(l.label)}</td>
    <td class="num">${edit && l.level !== 1 ? `<input name="min${l.level}" type="number" min="1" max="100" step="1" value="${l.min}" class="sr-min" aria-label="Level ${l.level} lowest score"> %` : `${l.min} %`}</td>
    <td class="sr-range" data-l="${l.level}">${esc(l.range)}</td></tr>`).join('');
  $('#view').innerHTML = `${head}${tabs}
    <p class="muted">How a scorecard's points become a level. <b>A change counts for months still open</b>; a closed month keeps the levels it was closed with.</p>
    <form class="panel sr-form" id="srF">
      <h2>1. Rating bands</h2>
      <p class="muted">The total is <b>rounded to the nearest whole %</b> first, then read against these bands (70.6 → 71% → Level 3 with the bands below). Level 1 always starts at 0%.</p>
      <div class="wrap"><table class="sr-bands"><tr><th>Level</th><th>Name</th><th class="num">From (lowest whole %)</th><th>Range</th></tr>${rows}</table></div>
      <h2>2. Cap on one KPI</h2>
      <p class="muted">The most one KPI can score, as a % of its weight. <b>100%</b> = reaching the target earns the full weight and no more (75% against an 85% target, weight 15 → 13.2 points; 92% → 15 points). Above 100% lets beating the target earn extra.</p>
      <label class="field">Cap ${edit ? `<span class="sr-cap"><input name="cap" type="number" min="${sc.capMin}" max="${sc.capMax}" step="1" value="${sc.cap}" style="width:90px"> %</span>` : `<b>${sc.cap}%</b>`}</label>
      ${edit ? `<div class="row"><button>Save scoring rules</button><button type="button" class="ghost" id="srReset">Put back the SFKL defaults</button>
        <span class="muted">Defaults: ${sc.defaults.levels.map(l => `L${l.level} ${l.min}+`).join(' · ')}, cap ${sc.defaults.cap}%</span></div>` : '<p class="muted">Only HR and administrators change these.</p>'}
    </form>
    ${levelWordsForm(sc, li, edit)}`;
  bindLevelWords(li, edit);
  if (!edit) return;
  const f = $('#srF'), val = n => f.elements.namedItem(n);
  const read = () => ({ cap: +val('cap').value, levels: sc.levels.map(l => ({ level: l.level, label: val(`label${l.level}`).value, min: l.level === 1 ? 0 : +val(`min${l.level}`).value })) });
  // the Range column follows the boxes as they are typed in
  const ranges = () => { const ls = read().levels; ls.forEach((l, i) => { const td = f.querySelector(`.sr-range[data-l="${l.level}"]`); if (td) td.textContent = i === 0 ? `${l.min}% – 100%` : `${l.min}% – ${ls[i - 1].min - 1}%`; }); };
  f.querySelectorAll('.sr-min').forEach(i => i.oninput = ranges);
  f.onsubmit = async e => { e.preventDefault(); try { await api('/api/scoring', { method: 'PUT', body: read() }); SCORE_CAP = +val('cap').value; RATING_INFO = []; toast('Scoring rules saved — they count for months still open'); route(); } catch (err) { fail(err); } };
  $('#srReset').onclick = async () => {
    if (!await ask(`Put back the SFKL default bands (${sc.defaults.levels.map(l => `L${l.level} ${l.min}+`).join(', ')}) and a ${sc.defaults.cap}% cap?`, { ok: 'Put back the defaults', danger: false })) return;
    try { await api('/api/scoring', { method: 'PUT', body: { cap: sc.defaults.cap, levels: sc.defaults.levels } }); SCORE_CAP = sc.defaults.cap; RATING_INFO = []; toast('Defaults put back'); route(); } catch (err) { fail(err); }
  };
}
// 3. What each level means: the rating & reward matrix on every scorecard and in Help, a row per level plus Not Rated,
// in the columns of HR's scorecard template. It is only wording: which score gives which level is the bands above.
const LW_FIELDS = [['title', 'Classification', 2], ['meaning', 'Performance definition and standards', 4], ['merit', 'Merit eligibility', 2], ['action', 'Mandatory governance and career action', 4]];
function levelWordsForm(sc, li, edit) {
  const rowOf = k => { const l = sc.levels.find(x => String(x.level) === k), w = li.info[k];
    const head = k === 'nr' ? '<span class="rate r0">NR</span><div class="muted">Not Rated</div>' : `<span class="rate r${k}">L${k}</span><div class="muted">${esc(l ? l.range : '')}</div>`;
    return `<tr><td>${head}</td>${LW_FIELDS.map(([f, label, rows]) => `<td>${edit ? `<textarea name="lw_${k}_${f}" rows="${rows}" maxlength="${li.fields[f]}" aria-label="${k === 'nr' ? 'Not Rated' : `Level ${k}`}: ${label}">${esc(w[f])}</textarea>` : esc(w[f])}</td>`).join('')}</tr>`; };
  return `<form class="panel sr-form lw-form" id="lwF">
      <h2>3. What each level means</h2>
      <p class="muted">The rating &amp; reward matrix everyone sees on their scorecard and in Help. This is the wording only; the score that gives each level is set in 1. Rating bands. A change shows on every scorecard straight away, closed months included.</p>
      <div class="wrap"><table class="lw-table"><tr><th>Level and score</th>${LW_FIELDS.map(([, label]) => `<th>${label}</th>`).join('')}</tr>${['5', '4', '3', '2', '1', 'nr'].map(rowOf).join('')}</table></div>
      ${edit ? `<div class="row"><button>Save the wording</button><button type="button" class="ghost" id="lwReset">Put back HR's template wording</button></div>` : '<p class="muted">Only HR and administrators change this.</p>'}
    </form>`;
}
function bindLevelWords(li, edit) {
  const f = $('#lwF'); if (!f || !edit) return;
  const read = () => Object.fromEntries(['5', '4', '3', '2', '1', 'nr'].map(k => [k, Object.fromEntries(LW_FIELDS.map(([x]) => [x, f.elements.namedItem(`lw_${k}_${x}`).value]))]));
  const save = async (info, msg) => { await api('/api/levels/info', { method: 'PUT', body: { info } }); RATING_INFO = []; RATING_NR = null; await loadLevels().catch(() => {}); toast(msg); route(); };
  f.onsubmit = async e => { e.preventDefault(); try { await save(read(), 'Saved: the new wording shows on every scorecard'); } catch (err) { fail(err); } };
  $('#lwReset').onclick = async () => {
    if (!await ask('Put back HR\'s template wording?\n\nThe classification, definition, merit eligibility and governance action of every level (and Not Rated) go back to the wording in HR\'s scorecard template. The bands do not change.', { ok: 'Put back the template wording', danger: false })) return;
    try { await save(li.defaults, 'HR\'s template wording put back'); } catch (err) { fail(err); }
  };
}
const ago = iso => iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
// the Preview as panel, brought into view (from the top bar's "Preview as…") with the cursor in its name box
let pvJump = false;
function showPreviewBox() {
  const p = $('#pvBox'); if (!p) return;
  p.scrollIntoView({ behavior: 'smooth', block: 'start' });
  p.classList.remove('flash'); void p.offsetWidth; p.classList.add('flash');
  $('#pvWho')?.focus({ preventScroll: true });
}
async function usersPage(tab) {
  // one job per tab, so the page is short and each thing is easy to find
  const U_TABS = [['', 'People who can sign in'], ['settings', 'Sign-in settings'], ...(canPreview() ? [['preview', 'Preview as']] : []), ['roles', 'What each role can do'], ['scoring', 'Scoring rules'], ['activity', 'Activity']];
  if (!U_TABS.some(([k]) => k === (tab || ''))) tab = '';
  const tabs = `<nav class="subtabs">${U_TABS.map(([k, label]) => `<a href="#users${k ? `/${k}` : ''}"${(tab || '') === k ? ' class="on"' : ''}>${label}</a>`).join('')}</nav>`;
  const head = pageHead('Users &amp; access', 'Who can sign in, and what each person can see and change. Only people listed here can sign in — there is no sign-up.',
    tab ? '' : '<button id="uAdd">+ Add user</button>');
  if (tab === 'activity') {
    const rows = await api('/api/activity');
    $('#view').innerHTML = `${head}${tabs}<p class="muted">Every sign-in and every change, newest first (the last ${rows.length}).</p>
      <div class="wrap"><table><tr><th>When</th><th>Who</th><th>What</th><th>About</th></tr>
      ${rows.map(a => `<tr${a.action === 'Sign-in failed' || /locked/.test(a.action) ? ' class="norole"' : ''}><td class="nowrap">${ago(a.at)}</td><td>${esc(a.who || '—')}</td><td>${esc(a.action)}</td><td class="muted">${esc(a.detail || '')}</td></tr>`).join('')
        || '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>'}</table></div>`;
    return;
  }
  if (tab === 'scoring') return scoringTab(head, tabs);
  const r = await api('/api/users');
  deptNames = r.departments.map(d => d.name);
  const roleOpts = sel => Object.entries(r.roles).filter(([k]) => k !== 'admin' || can.admin()).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const deptBoxes = ids => `<fieldset class="deptpick ud"><legend>Also sets up KPIs for these departments (optional): says where figures come from, and fixes calculations HR did not agree</legend>${r.departments.map(d => `<label><input type="checkbox" name="dept" value="${d.id}"${ids.includes(d.id) ? ' checked' : ''}> ${esc(d.name)}</label>`).join('') || '<span class="muted">No departments yet.</span>'}</fieldset>`;
  // the staff record an account belongs to, picked by typing a name or SFKL no.
  const personField = u => `<label class="field up">Which person is this? <span class="muted">(their staff record — a manager then sees everyone below them)</span>
      <input name="person" list="uPeople" value="${esc(bossLabel(u.person))}" placeholder="${r.people.length ? 'Type a name or SFKL no.' : 'Import the staff list on People first'}" style="min-width:300px"></label>`;
  // one list of people for every "person" box on the page (the user forms and Preview as)
  const peopleList = `<datalist id="uPeople">${r.people.map(p => `<option value="${esc(bossLabel(p))}">${esc(p.role || '')}${p.direct ? ` · ${p.direct} report to them` : ''}</option>`).join('')}</datalist>`;
  const personId = label => { const t = String(label || '').trim(); if (!t) return ''; const p = r.people.find(x => bossLabel(x) === t); if (!p) throw new Error(`"${t}" is not in the staff list — pick the person from the list as you type.`); return p.id; };
  const form = u => `<form class="card uform" id="uF" data-id="${u.id || ''}">
      <div class="row" style="align-items:end">
        <label class="field">Name<input name="name" value="${esc(u.name)}" required style="min-width:220px"></label>
        <label class="field">Username${u.id ? ` <span class="muted">(can't be changed)</span>` : ' (they sign in with this)'}<input name="username" value="${esc(u.username)}" ${u.id ? 'disabled' : 'required placeholder="e.g. jane.wanjiru"'}></label>
        <label class="field">What they can do<select name="role">${roleOpts(u.role || 'manager')}</select></label></div>
      <div class="row" style="align-items:end;margin-top:8px"><label class="field">Work email <span class="muted">(${r.email.on ? 'their sign-in code is sent here' : 'for sign-in codes, once email is set up'}; optional if their staff record has one)</span>
        <input name="email" type="email" value="${esc(u.email || '')}" placeholder="e.g. jane.wanjiru@savannafibre.co.ke" style="min-width:320px"></label></div>
      <div class="row" style="align-items:end;margin-top:8px">${personField(u)}</div>
      ${deptBoxes(u.deptIds || [])}
      <div class="row"><button>${u.id ? 'Save' : 'Add user'}</button>${u.id ? '<button type="button" class="ghost" id="uX">Cancel</button>' : ''}
        ${u.id ? '' : '<span class="muted">They get a temporary password, shown to you once. At their first sign-in they choose their own.</span>'}</div></form>`;
  const state = u => !u.active ? '<span class="pill">Access off</span>' : u.locked ? '<span class="pill bad">Locked (15 min)</span>'
    : u.mustChange ? '<span class="pill warn">Waiting for first sign-in</span>' : '<span class="pill ok">Active</span>';
  // how they sign in, in words
  const how = u => u.codeOnly ? `Email code${u.signInEmail ? ` · ${esc(u.signInEmail)}` : ''}`
    : u.signInEmail ? `Password${r.email.on ? ' + email code' : ''} · ${esc(u.signInEmail)}` : `Password${r.email.on ? ' only <span class="warn-text">· ⚠ no email for the code</span>' : ''}`;
  const uKey = u => [u.name, u.username, u.signInEmail, u.roleLabel, u.person && bossLabel(u.person), u.person?.staff_no].filter(Boolean).join(' ').toLowerCase();
  const row = u => editingUser === u.id ? `<tr class="editing" data-uq="*"><td colspan="5">${form(u)}</td></tr>` : `<tr data-uq="${esc(uKey(u))}"${u.active ? '' : ' class="off"'}>
      <td><b>${esc(u.name)}</b>${u.id === ME.id ? ' <span class="you">You</span>' : ''}<div class="muted">${esc(u.username)}</div><div class="muted">${how(u)}</div></td>
      <td>${roleBadge(u.role, u.roleLabel.replace(' (view only)', ''))}${u.role === 'management' ? ' <span class="muted">views; signs Internal Audit</span>' : ''}${u.person ? `<div class="muted">${esc(bossLabel(u.person))}</div>` : ['manager', 'employee'].includes(u.role) ? '<div class="muted warn-text">⚠ Not linked to a person yet</div>' : ''}
        ${u.role === 'manager' ? `<div class="muted">${plural(u.teamSize, 'person', 'people')} below them${u.depts.length ? ` · sets up KPIs for ${esc(u.depts.join(', '))}` : ''}</div>` : ''}</td>
      <td>${state(u)}</td><td class="muted">${u.lastLogin ? ago(u.lastLogin) : 'never'}</td>
      <td class="num">${u.role === 'admin' && !can.admin() ? '<span class="muted">Only an administrator can change this account</span>' : `<div class="actions">
        <button class="ghost small" data-uedit="${u.id}">Edit</button>
        ${u.emailOnly ? '<span class="muted" title="They have a Savanna work email, so they sign in only with a code sent to it">No password</span>' : `<button class="ghost small" data-ureset="${u.id}"${u.codeOnly ? ' title="For someone who can\'t get codes by email: they then sign in with their username (SFKL no.) and this password"' : ''}>${u.codeOnly ? 'Give a password' : 'Reset password'}</button>`}
        ${u.id === ME.id ? '<span class="act-gap" aria-hidden="true"></span>' : `<span class="act-sep" aria-hidden="true"></span><button class="ghost small${u.active ? ' danger' : ''}" data-uactive="${u.id}">${u.active ? 'Turn off access' : 'Turn access back on'}</button>
          <button class="ghost small danger" data-udel="${u.id}">Delete</button>`}</div>`}</td></tr>`;
  $('#view').innerHTML = `${head}${tabs}
    ${addingUser && !editingUser ? `<section class="panel"><div class="panel-head"><h2>Add a user</h2><button class="ghost small" id="uAddX">Cancel</button></div>${form({ name: '', username: '' })}</section>` : ''}
    ${newPass ? `<div class="hint good passbox" role="status"><b>Temporary password for ${esc(newPass.name)}:</b> <code id="tmpPw">${esc(newPass.temp)}</code>
      <button class="small" id="cpPw">Copy</button><button class="ghost small" id="hidePw">Done — hide it</button>
      <div>Give it to them in person or by phone, not by email. It works once: at their first sign-in they choose their own password. It is not shown again.</div></div>` : ''}
    ${tab === 'settings' ? `<p class="muted">How people sign in: accounts for the whole staff list${can.admin() ? ', the first sign-in without a password, and sign-in codes by email' : ''}.</p>
      ${staffPanel(r.staffAccounts)}${can.admin() ? firstPanel(r.firstOpen, r.users, r.email) + emailPanel(r.email) : ''}` : ''}
    ${tab === 'preview' ? `<section class="panel pv-panel" id="pvBox" aria-labelledby="pvH">
      <div class="panel-head"><div><h2 id="pvH">Preview as</h2><p class="muted">See the screens exactly as someone else would. It is read-only: nothing can be changed while you preview, and <b>Stop preview</b> at the top brings you back.</p></div></div>
      <div class="pv-grid">
        <div class="pv-col"><span class="lbl">A role</span><div class="seg">${PREVIEWS().map(([v, d, label]) => `<button class="ghost" data-pv="${v}" data-pd="${esc(d)}">${esc(label)}</button>`).join('')}</div></div>
        <div class="pv-or" aria-hidden="true">or</div>
        <div class="pv-col grow"><span class="lbl">A person</span>
          <div class="pv-person"><input id="pvWho" list="uPeople" aria-label="Person to preview as" placeholder="${r.people.length ? 'Type a name or SFKL no.' : 'Import the staff list on People first'}">
            <select id="pvAs" aria-label="Preview them as"><option value="manager">as Manager — sees everyone below them</option><option value="employee">as Employee — sees only themselves</option></select>
            <button id="pvGo">Preview</button></div></div>
      </div>
    </section>` : ''}
    ${tab === 'roles' ? `<div class="section-head"><h2>What each role can do</h2><span class="muted">Checked on the server for every request, not just hidden on screen.</span></div>
    <div class="wrap"><table class="cantable"><tr><th>Can…</th>${Object.entries(r.roles).map(([k, v]) => `<th>${roleBadge(k, v.replace(' (view only)', ''))}${k === 'management' ? '<div class="th-sub">views; signs Internal Audit</div>' : ''}</th>`).join('')}</tr>
      ${CAN_TABLE.map(([what, ...cols]) => `<tr><td>${esc(what)}</td>${cols.map(c => `<td>${canCell(c)}</td>`).join('')}</tr>`).join('')}</table></div>` : ''}
    ${tab ? peopleList : `
    ${r.staffAccounts && r.staffAccounts.create ? `<div class="hint">Next: <b>${plural(r.staffAccounts.create, 'person', 'people')}</b> on the staff list ${r.staffAccounts.create === 1 ? 'has' : 'have'} no account yet. <a href="#users/settings">Create their accounts →</a></div>` : ''}
    <div class="section-head" id="uList"><span class="muted">${plural(r.users.length, 'account')}</span>
      <span class="sh-right"><span class="muted" id="uqN"></span><label class="search">${ICON.search}<input type="search" id="uq" value="${esc(userQ)}" placeholder="Search by name, SFKL no. or username" aria-label="Search people who can sign in" style="min-width:280px"></label></span></div>
    <div class="wrap"><table class="users"><tr><th>Person</th><th>Role</th><th>Status</th><th>Last signed in</th><th class="num">Actions</th></tr>${r.users.map(row).join('')}
      <tr id="uqNone" hidden><td colspan="5" class="muted">Nobody matches that search.</td></tr></table></div>
    <p class="muted foot-note">Turning off someone's access signs them out straight away and keeps their history in the activity log. Changing someone's role signs them out, so they sign in again with what they can do now.</p>
    ${peopleList}`}`;
  // search the list by name, username, SFKL no., email or role; kept while the page redraws (e.g. after Edit or Reset password)
  const findUsers = () => {
    const q = userQ.trim().toLowerCase(); let n = 0;
    document.querySelectorAll('table.users tr[data-uq]').forEach(tr => { const hit = !q || tr.dataset.uq === '*' || tr.dataset.uq.includes(q); tr.hidden = !hit; n += hit; });
    $('#uqNone').hidden = n > 0;
    $('#uqN').textContent = q ? `${n} of ${r.users.length} shown` : '';
  };
  if ($('#uq')) { $('#uq').oninput = e => { userQ = e.target.value; findUsers(); }; findUsers(); }
  const f = $('#uF'), el = n => f.elements.namedItem(n);
  if (f) {
    const showDepts = () => { f.querySelector('.ud').hidden = el('role').value !== 'manager'; f.querySelector('.up').hidden = !['manager', 'employee'].includes(el('role').value); };
    el('role').onchange = showDepts; showDepts();
    f.onsubmit = async e => {
      e.preventDefault();
      const id = +f.dataset.id, body = { name: el('name').value, username: el('username').value, email: el('email').value, role: el('role').value, depts: [...f.querySelectorAll('[name=dept]:checked')].map(x => +x.value) };
      try {
        body.employee_id = ['manager', 'employee'].includes(body.role) ? personId(el('person').value) : '';
        const out = await api(id ? `/api/users/${id}` : '/api/users', { method: id ? 'PUT' : 'POST', body });
        editingUser = null; addingUser = false; if (out.temp) newPass = { name: body.name, temp: out.temp };
        toast(id ? 'Saved' : 'User added'); route();
      } catch (err) { fail(err); }
    };
  }
  if ($('#uX')) $('#uX').onclick = () => { editingUser = null; route(); };
  if ($('#foSwitch')) $('#foSwitch').onclick = async () => {
    const on = !r.firstOpen.on;
    if (on && !await ask(`Let managers sign in the first time without a password?\n\nA manager who hasn't chosen a password yet types only their username, then chooses their own password.\n\nWhile this is on, anyone who knows or guesses such a manager's username (their SFKL no.) could set the password first and see that manager's team. Switch it off as soon as training is done.`, { ok: 'Switch on', danger: false })) return;
    try { await api('/api/settings/first-login', { method: 'PUT', body: { on } }); toast(on ? 'Managers can sign in the first time without a password' : 'Managers need a password again'); route(); } catch (e) { fail(e); }
  };
  const saveKeep = async (keep, msg) => { try { await api('/api/settings/first-login', { method: 'PUT', body: { keep } }); toast(msg); route(); } catch (e) { fail(e); } };
  if ($('#foKeepAdd')) $('#foKeepAdd').onchange = e => { const id = +e.target.value; if (id) saveKeep([...r.firstOpen.keep, id], 'Added: this account always needs its password'); };
  document.querySelectorAll('[data-fokeep-rm]').forEach(b => b.onclick = () => saveKeep(r.firstOpen.keep.filter(id => id !== +b.dataset.fokeepRm), 'Taken off the list'));
  if ($('#emSwitch')) $('#emSwitch').onclick = async () => {
    const on = !r.email.staff;
    if (on && !await ask(`Let staff sign in with an email code?\n\nAnyone on People with a work email can then sign in and see their own scorecard (nothing else). ${r.email.withEmail} of ${r.email.people} people have an email now.`, { ok: 'Switch on', danger: false })) return;
    try { await api('/api/settings/email-signin', { method: 'PUT', body: { on } }); toast(on ? 'Staff can now sign in with an email code' : 'Staff sign-in with an email code is off'); route(); } catch (e) { fail(e); }
  };
  if ($('#ntSwitch')) $('#ntSwitch').onclick = async () => {
    const on = !r.email.notify;
    try { await api('/api/settings/email-notify', { method: 'PUT', body: { on } }); toast(on ? 'Email notifications are on' : 'Email notifications are off'); route(); } catch (e) { fail(e); }
  };
  if ($('#saGo')) $('#saGo').onclick = async () => {
    const a = r.staffAccounts, label = `Create ${plural(a.create, 'account')}`;
    if (!await ask(`${label} for the staff list?\n\nEach username is the person's SFKL no., with its own temporary password. A list with all the passwords downloads once: keep it private.`, { ok: label, danger: false })) return;
    const b = $('#saGo'); b.disabled = true; b.textContent = 'Creating… this can take a minute';
    try {
      const res = await fetch('/api/users/staff-accounts', { method: 'POST' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not create the accounts. Reload the page and try again.');
      const file = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'SFKL KPI sign-in list.xlsx';
      // the list is kept in this page (never on the server) so it can be saved again if the browser didn't save it, until the page is left
      if (staffMade?.url) URL.revokeObjectURL(staffMade.url);
      staffMade = { n: +res.headers.get('X-Created') || a.create, file, url: URL.createObjectURL(await res.blob()) };
      const link = document.createElement('a'); link.href = staffMade.url; link.download = file;
      document.body.appendChild(link); link.click(); link.remove();
      toast('Accounts created'); route();
    } catch (e) { fail(e); b.disabled = false; b.textContent = label; }
  };
  if ($('#cpPw')) $('#cpPw').onclick = () => navigator.clipboard.writeText(newPass.temp).then(() => toast('Copied')).catch(() => toast('Select it and copy it by hand', true));
  if ($('#hidePw')) $('#hidePw').onclick = () => { newPass = null; route(); };
  document.querySelectorAll('.pv-panel [data-pv]').forEach(x => x.onclick = () => startPreview(x.dataset.pv));
  if ($('#uAdd')) $('#uAdd').onclick = () => { addingUser = true; editingUser = null; route().then(() => { $('#uF input')?.focus(); }); };
  if ($('#uAddX')) $('#uAddX').onclick = () => { addingUser = false; route(); };
  if (pvJump) { pvJump = false; showPreviewBox(); }
  if ($('#pvGo')) $('#pvGo').onclick = () => { try { const id = personId($('#pvWho').value); if (!id) return toast('Type the person\'s name, then pick them from the list.', true); startPreview($('#pvAs').value, id); } catch (e) { fail(e); } };
  const user = id => r.users.find(u => u.id === id);
  document.querySelectorAll('[data-uedit]').forEach(b => b.onclick = () => { editingUser = +b.dataset.uedit; route(); });
  document.querySelectorAll('[data-ureset]').forEach(b => b.onclick = async () => {
    const u = user(+b.dataset.ureset);
    if (!await ask(u.codeOnly
      ? `Give ${u.name} a temporary password?\n\nFor someone who can't get sign-in codes by email. They sign in on "Username & password" with ${u.username} and this password, then choose their own.\n\nIf they have an email on People, a code is still sent to it after the password: correct or remove that email first (People → Edit).`
      : `Give ${u.name} a new temporary password?\n\nTheir old password stops working and they are signed out.`)) return;
    try { const out = await api(`/api/users/${u.id}/reset`, { method: 'POST' }); newPass = { name: u.name, temp: out.temp }; route(); } catch (e) { fail(e); }
  });
  document.querySelectorAll('[data-uactive]').forEach(b => b.onclick = async () => {
    const u = user(+b.dataset.uactive);
    if (u.active && !await ask(`Turn off ${u.name}'s access?\n\nThey are signed out straight away and can't sign in again until you turn it back on.`)) return;
    try { await api(`/api/users/${u.id}`, { method: 'PUT', body: { name: u.name, role: u.role, depts: u.deptIds, employee_id: u.person ? u.person.id : '', active: !u.active } }); toast(u.active ? 'Access turned off' : 'Access turned back on'); route(); } catch (e) { fail(e); }
  });
  // deleting an account (e.g. one made by mistake); turning access off is the undoable choice
  document.querySelectorAll('[data-udel]').forEach(b => b.onclick = async () => {
    const u = user(+b.dataset.udel);
    if (!await ask(`Delete ${u.name}'s account (${u.username})?\n\nThey can no longer sign in, and this can't be undone. Their staff record, scores and the activity log are not affected.\n\nTo stop them signing in for a while instead, use Turn off access.`)) return;
    try { await api(`/api/users/${u.id}`, { method: 'DELETE' }); toast('Account deleted'); route(); } catch (e) { fail(e); }
  });
}

// accounts for the whole staff list in one go: the SFKL no. as the username and a temporary password each, in a list that downloads once
let staffMade = null; // { n, file } after creating them, until the page is left
function staffPanel(a) {
  if (!a) return '';
  return `<section class="panel sa-panel" aria-labelledby="saH"><div class="panel-head"><div><h2 id="saH">Accounts for staff</h2>
      <p class="muted">${a.create ? `<b>${plural(a.create, 'person', 'people')}</b> on the staff list ${a.create === 1 ? 'has' : 'have'} no account yet${a.managers ? `, ${plural(a.managers, 'manager')} among them (someone reports to them)` : ''}.` : 'Everyone on the staff list has an account.'}
        Each username is the person's SFKL no. with its own temporary password; at the first sign-in they choose their own. Staff with a Savanna work email don't use it: they sign in with a code sent to their email. Run this again after importing new staff.</p></div>
      ${a.create ? `<button id="saGo">Create ${plural(a.create, 'account')}</button>` : ''}</div>
    ${a.clash.length ? `<div class="hint">⚠ Not possible for ${a.clash.map(esc).join(', ')}: that username is already used by another account. Add them by hand with <b>+ Add user</b>.</div>` : ''}
    ${staffMade ? `<div class="hint good" role="status"><b>✓ ${plural(staffMade.n, 'account')} created.</b> The sign-in list is <b>${esc(staffMade.file)}</b>, in your Downloads.
      <a class="btn small" href="${staffMade.url}" download="${esc(staffMade.file)}">Download the sign-in list</a>
      <div>Not there? Use this button: it works until you reload or close the page, and the passwords are not kept anywhere else.
      Keep the list private, give each person only their own line (in person or by phone, not by email), and delete it once everyone has signed in.
      If someone loses theirs, use <b>Reset password</b> next to their name below.</div></div>` : ''}
  </section>`;
}
// managers' first sign-in without a password: quicker for training, but anyone who knows such a manager's username could set the password first
function firstPanel(x, users, em) {
  if (!x) return '';
  // managers with a Savanna work email sign in only with an email code, so this only reaches the ones without one
  const onlyNoEmail = em && em.on && em.staff ? ' <b>Managers with a Savanna work email sign in with an email code instead, so this only affects managers without one.</b>' : '';
  const waiting = `<b>${x.waiting}</b> manager ${x.waiting === 1 ? 'account is' : 'accounts are'} still waiting for a first sign-in.`;
  // accounts left out: they always sign in with their password (e.g. the ones used for training)
  const kept = users.filter(u => x.keep.includes(u.id)), canAdd = users.filter(u => u.active && u.role === 'manager' && !x.keep.includes(u.id));
  const keepRow = `<div class="fo-keep"><b>Always need their password</b> <span class="muted">— left out of this, e.g. the accounts you train with</span>
      <div class="fo-chips">${kept.map(u => `<span class="fo-chip">${esc(u.name)} <span class="muted">${esc(u.username)}</span><button type="button" class="link" data-fokeep-rm="${u.id}" aria-label="Take ${esc(u.name)} off this list">✕</button></span>`).join('') || '<span class="muted">Nobody yet.</span>'}
        ${canAdd.length ? `<select id="foKeepAdd" aria-label="Add a manager account that always needs its password"><option value="">+ Add a manager account…</option>${canAdd.map(u => `<option value="${u.id}">${esc(u.name)} (${esc(u.username)})</option>`).join('')}</select>` : ''}</div></div>`;
  return `<section class="panel fo-panel${x.on ? ' on' : ''}"><div class="em-row"><div><h2>Managers' first sign-in without a password <span class="pill ${x.on ? 'warn' : ''}">${x.on ? 'On' : 'Off'}</span></h2>
      <div class="muted">${x.on
        ? `A manager who hasn't chosen a password yet types only their username, clicks Sign in, then chooses their own password. <b>While this is on, anyone who knows or guesses such a manager's username could do that first</b>, so switch it off when training is done. ${waiting}`
        : `When on, managers who haven't chosen a password yet sign in with only their username, then choose their own password: no temporary password to type. Only manager accounts; HR, auditors and administrators always need a password. ${waiting}`}${onlyNoEmail}</div></div>
    <button class="${x.on ? '' : 'ghost'}" id="foSwitch">${x.on ? 'Switch off' : 'Switch on'}</button></div>${keepRow}</section>`;
}
// sign-in codes by email: whether email is set up on the server, and the switch for staff signing in with only a code
function emailPanel(m) {
  const setup = `<details class="em-help"><summary>How to set up email</summary><ol>
      <li>cPanel → <b>Email Accounts</b> → create a mailbox for the system, e.g. <code>kpi@savannafibre.net</code>, with a strong password.</li>
      <li>cPanel → <b>Setup Node.js App</b> → the KPI app → <b>Environment variables</b> → add <code>SMTP_HOST</code> = <code>mail.savannafibre.net</code>, <code>SMTP_PORT</code> = <code>465</code>, <code>SMTP_USER</code> = the mailbox, <code>SMTP_PASS</code> = its password.</li>
      <li><b>Save</b>, then <b>Restart</b>. Reload this page: it says email is set up.</li>
      <li>Sign out and in again: a code should arrive in your email. If email ever stops working, delete <code>SMTP_HOST</code> there and restart — sign-in goes back to passwords only.</li></ol></details>`;
  if (!m.on) return `<section class="panel em-panel"><div class="panel-head"><div><h2>Sign-in codes by email <span class="pill">Off</span></h2>
    <p class="muted">Email isn't set up on the server, so everyone signs in with a username and password and no emails are sent. Once it is set up: staff can sign in with only a code sent to their work email (no password), everyone with a password also gets a code after it, and people are emailed when their figures are checked and their scorecard is ready to sign or final.</p></div></div>${setup}</section>`;
  return `<section class="panel em-panel"><div class="panel-head"><div><h2>Sign-in codes by email <span class="pill ok">Email set up</span></h2>
    <p class="muted">Accounts with a password and an email get a 6-digit code by email after their password.</p></div></div>
    <div class="em-row"><div><b>Staff and managers sign in with only an email code</b> <span class="pill ${m.staff ? 'ok' : ''}">${m.staff ? 'On' : 'Off'}</span>
      <div class="muted">${m.staff ? 'Anyone on People with an email can sign in and see their own scorecard; managers also see their team, as before. A staff account is made at their first sign-in and shows below; <b>Turn off access</b> stops one person. Administrators, HR and auditors still use their username and password.' : 'When on, anyone on People with an email can sign in and see their own scorecard, and managers their team — no account to add, no password to hand out. Administrators, HR and auditors still use their username and password.'}
        <b>${m.withEmail} of ${m.people}</b> people have a work email${m.withEmail < m.people ? ' (add the rest with an Email column in the staff list, or Edit on People)' : ''}.</div></div>
      <button class="${m.staff ? 'ghost' : ''}" id="emSwitch">${m.staff ? 'Switch off' : 'Switch on'}</button></div>
    <div class="em-row"><div><b>Email notifications</b> <span class="pill ${m.notify ? 'ok' : ''}">${m.notify ? 'On' : 'Off'}</span>
      <div class="muted">To the work email on People: a line manager when someone sends figures to check; the employee when their figures are approved, changed or sent back, when their scorecard is ready to read and sign, and when it is final (with the score and level); and a line manager and the HOD when one of their people does not agree with their JD or their rating (for information). Several at once go out as one email.</div></div>
      <button class="${m.notify ? 'ghost' : ''}" id="ntSwitch">${m.notify ? 'Switch off' : 'Switch on'}</button></div>${setup}</section>`;
}

// management sees every page but cannot change anything: boxes are locked as pages draw (some parts load after the page)
new MutationObserver(() => {
  if (!document.body.classList.contains('ro')) return;
  document.querySelectorAll('#view input, #view select, #view textarea, #view button.choice').forEach(el => { if (!el.disabled && !el.closest('.filters') && !el.closest('#scIa') && el.id !== 'mOnly') el.disabled = true; });
}).observe($('#view'), { childList: true, subtree: true });

// ---------- Pick-or-type boxes (department, reports to, preview as…) ----------
// The browser's own suggestion pop-up for <input list> is dark and drawn off to one side; this replaces it with a list in the app's style.
// Pages still write <input list="x"> + <datalist id="x">; each box is switched over as it appears.
const combo = { input: null, items: [], at: -1, pop: null };
function comboPrep(root) {
  root.querySelectorAll?.('input[list]').forEach(el => {
    el.dataset.list = el.getAttribute('list'); el.removeAttribute('list');
    el.classList.add('combo-in'); el.autocomplete = 'off';
    el.setAttribute('role', 'combobox'); el.setAttribute('aria-autocomplete', 'list'); el.setAttribute('aria-expanded', 'false');
  });
}
function comboPopEl() {
  if (!combo.pop) {
    combo.pop = document.createElement('ul');
    combo.pop.className = 'combo-pop'; combo.pop.id = 'comboPop'; combo.pop.setAttribute('role', 'listbox'); combo.pop.hidden = true;
    combo.pop.addEventListener('mousedown', e => { e.preventDefault(); const li = e.target.closest('li[data-i]'); if (li) comboPick(+li.dataset.i); }); // keep the focus in the box
    document.body.append(combo.pop);
  }
  return combo.pop;
}
function comboClose() {
  if (combo.pop) combo.pop.hidden = true;
  combo.input?.setAttribute('aria-expanded', 'false');
  combo.input = null; combo.items = []; combo.at = -1;
}
function comboPlace() {
  const r = combo.input.getBoundingClientRect(), pop = combo.pop;
  pop.style.minWidth = `${Math.max(r.width, 200)}px`; pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`;
  const below = innerHeight - r.bottom - 8, above = r.top - 8;
  if (below < 120 && above > below) { pop.style.top = ''; pop.style.bottom = `${innerHeight - r.top + 4}px`; pop.style.maxHeight = `${Math.min(280, above)}px`; }
  else { pop.style.bottom = ''; pop.style.top = `${r.bottom + 4}px`; pop.style.maxHeight = `${Math.min(280, below)}px`; }
}
function comboOpen(input, all) {
  const dl = document.getElementById(input.dataset.list);
  const opts = dl ? [...dl.options].map(o => ({ value: o.value, note: o.textContent.trim() !== o.value ? o.textContent.trim() : '' })) : [];
  const q = all ? '' : input.value.trim().toLowerCase();
  combo.input = input; combo.at = -1;
  combo.items = (q ? opts.filter(o => `${o.value} ${o.note}`.toLowerCase().includes(q)) : opts).slice(0, 300);
  const pop = comboPopEl();
  if (!combo.items.length) { pop.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
  const mark = s => { const i = q ? s.toLowerCase().indexOf(q) : -1; return i < 0 ? esc(s) : `${esc(s.slice(0, i))}<b>${esc(s.slice(i, i + q.length))}</b>${esc(s.slice(i + q.length))}`; };
  const cur = input.value.trim().toLowerCase();
  pop.innerHTML = combo.items.map((o, i) => `<li role="option" id="comboOpt${i}" data-i="${i}"${o.value.toLowerCase() === cur ? ' class="is-cur" aria-selected="true"' : ''}>${mark(o.value)}${o.note ? `<small>${esc(o.note)}</small>` : ''}</li>`).join('');
  pop.hidden = false; input.setAttribute('aria-expanded', 'true'); input.setAttribute('aria-controls', 'comboPop');
  comboPlace();
  pop.querySelector('.is-cur')?.scrollIntoView({ block: 'nearest' });
}
function comboMove(step) {
  const lis = combo.pop.querySelectorAll('li');
  combo.at = (combo.at + step + lis.length) % lis.length;
  lis.forEach((li, i) => li.classList.toggle('is-at', i === combo.at));
  lis[combo.at].scrollIntoView({ block: 'nearest' });
  combo.input.setAttribute('aria-activedescendant', lis[combo.at].id);
}
function comboPick(i) {
  const input = combo.input, o = combo.items[i];
  if (!input || !o) return;
  input.value = o.value;
  comboClose();
  input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
}
comboPrep(document);
new MutationObserver(muts => {
  for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('input[list]')) comboPrep(n.parentNode); else comboPrep(n); } });
  if (combo.input && !combo.input.isConnected) comboClose(); // the page was redrawn under it
}).observe(document.body, { childList: true, subtree: true });
document.addEventListener('focusin', e => { if (e.target.classList?.contains('combo-in')) comboOpen(e.target, true); else if (combo.input) comboClose(); });
document.addEventListener('focusout', e => { if (e.target === combo.input) comboClose(); });
document.addEventListener('click', e => { if (e.target.classList?.contains('combo-in') && e.target !== combo.input) comboOpen(e.target, true); else if (e.target === combo.input && combo.pop.hidden) comboOpen(e.target, true); });
document.addEventListener('input', e => { if (e.isTrusted && e.target.classList?.contains('combo-in')) comboOpen(e.target, false); });
// capture: runs before a box's own Enter handler, so Enter on a highlighted name fills the box instead of e.g. clicking Move
document.addEventListener('keydown', e => {
  const el = e.target;
  if (!el.classList?.contains('combo-in')) return;
  const open = combo.input === el && !combo.pop.hidden;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) comboOpen(el, true); if (combo.items.length) comboMove(e.key === 'ArrowDown' ? 1 : -1); }
  else if (e.key === 'Enter' && open && combo.at >= 0) { e.preventDefault(); e.stopPropagation(); comboPick(combo.at); }
  else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); comboClose(); }
  else if (e.key === 'Tab') comboClose();
}, true);
addEventListener('scroll', e => { if (combo.input && !combo.pop.hidden && e.target !== combo.pop) comboPlace(); }, true);
addEventListener('resize', () => { if (combo.input && !combo.pop.hidden) comboPlace(); });

let routeNo = 0; // the latest page asked for: only it may take the loading bar away
let routeHash = null; // the page last drawn: redrawing the same page keeps its card filter
// ---------- Help & guide: what the system is and what each part does (role-aware) ----------
function helpPage() {
  const role = ME.role;
  const item = (ic, name, desc) => `<div class="help-item"><span class="help-ic">${ic}</span><div><b>${name}</b><p class="muted">${desc}</p></div></div>`;
  const section = (title, items) => `<section class="card"><h2>${esc(title)}</h2><div class="help-grid">${items.join('')}</div></section>`;
  const note = html => `<div class="hint">${html}</div>`;
  let body, lead;
  if (role === 'employee') {
    lead = 'What this page is and how your score works.';
    body = section('Each month, in order', [
      item(ICON.scale, '1. Your manager enters your figures', 'First they attach the document each target comes from (the SLA, the policy, the target sheet), then your figures, then the evidence behind them.'),
      item(ICON.people, '2. You write your self-reflection (A)', 'Open <b>My scorecard &amp; self-reflection (A)</b> and write your main achievements, the challenges you met, and any tools or support you need. Your line manager, the HOD and HR read it. They do not wait for it, so write it as soon as you can. A yellow box at the top of your scorecard takes you to it. You can change it until you sign your scorecard.'),
      item(ICON.check, '3. Your line manager writes B and C', 'Their appraisal &amp; your strengths, and areas to improve with an action plan. Submitting them is their signature.'),
      item(ICON.check, '4. The HOD writes D', 'The HOD (the head of your department) checks everything and writes their final recommendation (D). Submitting it is their signature. Then HR signs.'),
      item(ICON.check, '5. You answer E and sign last', 'Once HR has signed you get an email. Open your scorecard, read A to D, tick whether you agree with the rating (E) and click <b>Save &amp; sign my scorecard</b>. Then it is final. If you disagree, HR follows it up first.'),
    ]) + note('If something looks wrong, talk to your manager or HR. Your rating is one of the five SFKL levels below; hover over a level on your scorecard, or open “What each level means”, to read it.');
  } else if (personal()) { // a department manager
    lead = 'What each of your pages is for, in the order you use them.';
    body = section('Once: set-up', [
      item(ICON.db, 'Set-up: where figures come from', "Confirm where each of your department's KPI figures come from. You do this once."),
    ]) + section('Each month, in order', [
      item(ICON.check, 'Overview', 'Your team at a glance for the month. <b>Your steps</b> at the top guide you in order — Set-up A and B once, then steps 1 to 3 every month: a finished step says <b>✓ Done</b>, and the step to do now is marked <b>Do this now</b> with its button. <b>Follow up</b> below it lists anything wrong — e.g. a JD with fewer than 3 or more than 5 KPIs, or weights not adding up to 100%. In November you only see a warning; <b>from December 2026</b> such a role is <b>locked</b>: you can\'t fill in its figures or scorecards until HR uploads a corrected JD on HR\'s JD template.'),
      item(ICON.check, 'Pick a JD for my people', 'People in your team the system is <b>not sure</b> about: their job title is close to a JD in their department, but not the same. Pick their JD from their department\'s JDs and click <b>Save</b>: they get its KPIs and scorecard straight away. None fits? Pick <b>No JD fits — send to HR</b>. People not close to any JD in their department go to HR, not to you. You can change your pick until figures are entered on it; HR can always change it. <b>Download my errors (Excel)</b> there gives you everything wrong in your departments, the same file HR has.'),
      item(ICON.check, 'Team JDs', 'The JD of every role in your team, as HR uploaded it (only HR uploads JDs — tell HR if one is wrong), and who in your team has read and agreed to their JD. Everyone — you too — reads their own JD and clicks <b>I agree</b> when they sign in, and again whenever HR uploads a new version of it.'),
      item(ICON.check, 'Figures your people send you', 'Your people can send their own figures and evidence for each KPI (My figures &amp; evidence), at any time in the month. On <b>1. Sources of target, figures &amp; evidence</b> each such KPI shows what they sent: <b>✓ Approve</b> (their figures then count), <b>✎ Change &amp; approve</b> (type your own figures; they see what you changed) or <b>✕ Send back</b> with what to correct. <b>Follow up</b> on your Overview lists what is waiting for you.'),
      item(ICON.scale, '1. Sources of target, figures &amp; evidence', 'For each KPI, in order: <b>1.</b> the <b>source of the target</b> — the SOP, SLA or policy the JD names. If HR has not uploaded it yet, upload it there; it is read and checked (right version, the section, does it state the target), and every KPI that names it uses it. A scanned document can\'t be read: open it and say whether it states the target. The figure boxes stay locked until the source is in. A target set each period (e.g. the month\'s sales target) needs that month\'s source of target instead. <b>2.</b> type each person\'s figures. <b>3.</b> attach the evidence you took the figures from.'),
      item(ICON.check, '2. Scores &amp; comments (B–D)', "See each person's score and open their scorecard. The order is: the <b>employee</b> is asked to write their self-reflection (A) — you don't wait for it; <b>you</b>, their line manager, write <b>B</b> appraisal &amp; strengths and <b>C</b> areas to improve &amp; action plan and click <b>Submit B &amp; C</b> (your signature); the <b>HOD</b> — the head of the department (or, for your own direct reports when you are the head, your own manager) — writes <b>D</b>, the final recommendation, and submits it (their signature); <b>HR</b> signs; then the <b>employee</b> answers E and signs last. For people two levels below you, <b>you</b> are the HOD and write D. The <b>Progress</b> tab shows how far each scorecard has got."),
      item(ICON.check, 'My figures &amp; evidence', 'Type your own figure for each KPI and attach the document it comes from — at any time while the month is open. Each KPI you send goes to your line manager, who <b>approves</b> it (and may correct the figure) or <b>sends it back</b> with a reason; then you correct it and send it again. A figure counts on your scorecard once it is approved, and can\'t be changed by you after that.'),
      item(ICON.people, 'My scorecard &amp; self-reflection (A)', 'Your own score — from the figures your manager approved or entered — and your own self-reflection (A).'),
    ]) + note('Do everything before the month is closed; after it closes the scores are final. Performance data is confidential.');
  } else { // HR, admin, management
    lead = 'What this system is and what each part of the menu does.';
    // the menu in the order the cycle happens: set-up → before the month → during the month → after the month
    const mods = [
      item(ICON.check, 'Dashboard', role === 'management' ? 'Where the month has got (the current step), how far each department is — figures in, comments B and C, scorecards signed by the line manager, HOD, HR and employee — and how it did: the company average, final scorecards and each department\'s average.'
        : '<b>Follow up</b> at the top: every error to fix across all departments — a JD missing what HR\'s JD template asks for, KPI weights not at 100%, an empty <b>Source of target</b> column, a section that does not state the target — and the source documents the JDs name that are not uploaded yet. The number on the menu\'s Dashboard counts them (red when there is an error). Below: where the month is now (the current step) and what needs attention — sources of target, figures, evidence, comments, signatures. Click a number to see the list behind it.'),
      item(ICON.building, '1 · Set-up', `<b>Departments &amp; roles</b>: every department, its roles, KPIs, weights, targets and calculations from the JDs (import, replace and refresh JDs, export to Excel). Each JD is checked against HR's JD template (v1.2), and each KPI is worked out by the formula in the JD's Measurement column; if an agreed calculation differs, the KPI says so and HR can switch it to the JD formula. Line managers can also upload and replace the JDs of their own departments — theirs must follow the template. <b>Every role needs 3 to 5 KPIs adding up to 100%</b>. In November 2026 a role that breaks this only shows a warning; <b>from December 2026</b> it is locked — nobody can fill in its figures, comments or signatures until a corrected JD is uploaded. Its line manager is told on their Overview. <b>Figure sources</b>: where each KPI's monthly figure comes from, as its manager said.${role !== 'management' ? " <b>Staff &amp; reporting lines</b>: the staff list, each person's KPI role, who they report to, and the own figures forms." : ''}`),
      item(ICON.check, '2 · Before the month', '<b>Targets &amp; sources of target</b>: every role\'s KPIs and targets from the JD, each JD checked against HR\'s JD template (what is missing), and each KPI\'s <b>Source of target</b> checked. <b>Source documents</b>: upload each SOP, SLA or policy the JDs name <b>once</b> — the system reads it and checks, for every KPI that names it, that it is the same version, that each section the JD names is in it, and whether that section states the target (e.g. 85%). A scanned document can\'t be read, so a person opens it and says. A KPI\'s figures open once the documents its JD names are uploaded; a target set each period needs that month\'s source of target instead, attached here (or by the line manager on the monthly figures page). This all comes <b>before</b> anyone fills in figures: until a KPI\'s source is in, its figures stay locked everywhere — the figures page, staff\'s own figures forms and figures from a system.'),
      item(ICON.scale, '3 · During the month', '<b>This month</b>: the 10 steps — from HR uploading the JDs to HR closing the month — where each department is now and what it does next; add, close or delete a month. <b>Monthly figures</b>: each department\'s page — for each KPI, 1. the source of target, 2. the figures, 3. the evidence. <b>Scorecard filling</b>: everyone\'s progress — each person\'s figures (who entered each one and where it came from), the evidence for each KPI, the review comments (A by the employee, B–D by the line manager) and the signatures (employee, line manager, HR).'),
      item(ICON.download, '4 · After the month', '<b>HR signatures</b>: the scorecards the line manager and the HOD have both signed, ready for HR to sign (then the employee answers E and signs last, and the scorecard is final), the ones not ready yet and what each is waiting for, and the ones HR has signed. <b>Final scorecards</b>: the finished scorecards with their evidence files, and a zip of each department\'s. <b>Scores</b>: everyone\'s score KPI by KPI (all roles, or pick one), and how each was worked out. <b>Reports</b>: 1. each department\'s average score, 2. everyone\'s score in a department, 3. everyone\'s points KPI by KPI — as Excel or print / PDF.'),
    ];
    if (can.hr()) mods.push(item(ICON.key, 'Administration · Users &amp; access', can.admin()
      ? 'Tabs for: who can sign in, the sign-in settings, Preview as, what each role can do, and the activity log.'
      : 'Add sign-in accounts (one by one or for the whole staff list), reset forgotten passwords, turn access off, <b>Preview as</b> someone else (read-only), and see the activity log. Administrator accounts can only be changed by an administrator.'));
    const tools = [];
    if (can.hr()) tools.push(item(ICON.refresh, 'Refresh JDs', 'On Departments &amp; roles: read the job-description folder again after you add or change a JD.'));
    tools.push(item(ICON.download, 'Export to Excel', 'On Departments &amp; roles: download every role, KPI and calculation in one spreadsheet.'));
    body = section('The menu', mods) + section('Tools', tools)
      + note("Performance data is confidential — only HR, admins and each person's own manager can see it. Scores use the five SFKL performance levels, always shown with their words.");
  }
  // the rating levels, for everyone (the rating & reward matrix)
  const levels = () => RATING_INFO.length ? `<section class="card"><h2>The rating levels (L1 – L5)</h2><p class="muted">Every final scorecard gets one of these five levels from its total score.${can.hr() && !personal() ? ' <a href="#users/scoring">Change the wording or the bands →</a>' : ''}</p>${levelsKey(RATING_INFO, null).replace('<details class="sc-levels noprint">', '<details class="sc-levels noprint" open>')}</section>` : '';
  const draw = () => { $('#view').innerHTML = (personal() ? myHead('Help &amp; guide', 'help', lead) : pageHead('Help &amp; guide', lead)) + body + levels(); };
  if (!RATING_INFO.length) return loadLevels().then(draw).catch(draw);
  draw();
  return Promise.resolve();
}

// only HR uploads JDs: a line manager or employee is told to ask HR; HR and the administrator get the link
const jdUpWords = (href, words, cls = '') => personal() ? '<span class="muted">Ask HR to upload the corrected JD.</span>' : `<a${cls ? ` class="${cls}"` : ''} href="${href}">${words}</a>`;
// ---------- "I have read and understood my JD" (lib/jdack.js) ----------
// Everyone signed in with a staff record reads their role's JD and agrees to it before anything else opens — the first time,
// and again whenever HR uploads a new or changed JD for their role. Checked on every page (asked the server at most every 2 minutes).
let JDST = null; // { s: what the server said, at }
const jdGateOn = () => !!(ME && ME.person && !ME.preview && !ME.mustChange);
function jdState() {
  if (JDST && Date.now() - JDST.at < 120000) return Promise.resolve(JDST.s);
  return api('/api/myjd').then(s => { JDST = { s, at: Date.now() }; return s; });
}
const JD_WHY = {
  first: s => `Before you start, please read the job description (JD) for your role, <b>${esc(s.jd.role)}</b>. It sets out your duties and the KPIs, targets and weights your monthly scorecard is worked out from.`,
  changed: s => `HR has uploaded a <b>new version</b> of the JD for your role, <b>${esc(s.jd.role)}</b>.${s.before ? ` You agreed to the earlier version on ${esc(fmtDay(s.before.at))}.` : ''} Please read the new one — your duties, KPIs, targets or weights may have changed.`,
  newrole: s => `Your role is now <b>${esc(s.jd.role)}</b>. Please read the JD for this role — it sets out your duties and the KPIs, targets and weights your scorecard is worked out from.`,
  reply: s => `On ${esc(fmtDay(s.disagreed.at))} you told HR you did not agree with your JD: <i>“${esc(s.disagreed.reason)}”</i>
    <span class="jdg-reply"><b>HR replied</b> (${esc(s.reply.by || 'HR')}, ${esc(fmtDay(s.reply.at))}): “${esc(s.reply.text)}”</span>Please read your JD again, then agree — or tell HR again what you disagree with.`
};
async function jdGatePage() {
  const s = await api('/api/myjd?text=1');
  JDST = { s, at: Date.now() };
  if (!s.needed) return routeIn();
  document.body.className = 'auth jdgate';
  const meta = [['Role', s.jd.role], ['Department', s.jd.dept], ['Version', s.jd.version], ['Reference', s.jd.docRef], ['Effective', s.jd.effective]].filter(x => x[1]);
  const doc = s.blocks.map(b => b.rows ? `<div class="wrap"><table>${b.rows.map(r => `<tr>${r.map(c => `<td>${esc(c).replace(/ \/ /g, '<br>')}</td>`).join('')}</tr>`).join('')}</table></div>`
    : `<p>${esc(b.p)}</p>`).join('');
  $('#view').innerHTML = `<div class="jdg">
    <header class="jdg-top"><meta charset="utf-8"><span class="jdg-brand"><img src="logo.png" alt="Savanna Fibre"><span><b>Savanna Fibre</b><small>KPI &amp; Performance</small></span></span>
      <span class="jdg-who"><b>${esc(ME.name)}</b><a class="btn ghost small" href="" data-out>Sign out</a></span></header>
    <section class="jdg-box" aria-labelledby="jdgH">
      <div class="jdg-step">${s.why === 'changed' ? 'Your JD has changed' : s.why === 'reply' ? 'HR has replied' : 'One step before you start'}</div>
      <h1 id="jdgH">${s.why === 'changed' ? 'Please read your updated job description' : s.why === 'reply' ? 'Please read your job description again' : 'Please read your job description'}</h1>
      <p class="lead">${(JD_WHY[s.why] || JD_WHY.first)(s)}</p>
      <dl class="jdg-meta">${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="jdg-doc" id="jdgDoc" tabindex="0" aria-label="Your job description">${doc || '<p class="muted">The JD file has no text the system could read — download it below to read it in Word.</p>'}</div>
      <div class="jdg-file"><a class="btn ghost small" href="/api/myjd/file">${ICON.download || ''}Download the JD (Word)</a><span class="muted" id="jdgScroll">Scroll to the end of the JD to agree.</span></div>
      <label class="jdg-ok" id="jdgOkRow"><input type="checkbox" id="jdgChk" disabled> <span>I have read and understood my job description${s.jd.version ? ` (version ${esc(s.jd.version)})` : ''}, including my duties and my KPIs, targets and weights.</span></label>
      <div class="jdg-act"><button id="jdgAgree" disabled>I agree</button><button class="ghost" id="jdgNo" disabled>I don't agree</button>
        <span class="muted">Your answer is recorded with the date and time. You are asked again only when HR uploads a new version of your JD.</span></div>
      <div class="jdg-no" id="jdgNoBox" hidden>
        <label class="field" for="jdgWhy"><b>What do you disagree with in your JD, and why?</b> <span class="muted">HR is told straight away and replies to you.</span></label>
        <textarea id="jdgWhy" maxlength="2000" placeholder="e.g. KPI 3's target of 95% is not possible with one vehicle for the whole zone — the SLA says 90%"></textarea>
        <div class="row"><button class="danger" id="jdgSend">Send to HR</button><button class="ghost" id="jdgNoX">Cancel</button></div>
        <p class="muted">You can use the KPI system in the meantime. HR either replies — you then read the JD again when you next sign in — or uploads a corrected JD.</p></div>
    </section></div>`;
  document.querySelectorAll('[data-out]').forEach(a => a.onclick = e => { e.preventDefault(); signOut(); });
  const box = $('#jdgDoc'), chk = $('#jdgChk'), btn = $('#jdgAgree');
  // the tick opens once they have scrolled to the end of the JD (straight away if it all fits on the screen)
  const seen = () => { if (box.scrollTop + box.clientHeight < box.scrollHeight - 24) return;
    chk.disabled = false; $('#jdgNo').disabled = false; $('#jdgScroll').textContent = '✓ You have reached the end of the JD.'; $('#jdgOkRow').classList.add('on'); box.removeEventListener('scroll', seen); };
  box.addEventListener('scroll', seen); seen();
  chk.onchange = () => { btn.disabled = !chk.checked; };
  // I don't agree: their reason goes to HR (Dashboard Follow up, and email when it is set up); they carry on into the system
  $('#jdgNo').onclick = () => { $('#jdgNoBox').hidden = false; $('#jdgWhy').focus(); $('#jdgNoBox').scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  $('#jdgNoX').onclick = () => { $('#jdgNoBox').hidden = true; };
  $('#jdgSend').onclick = async e => {
    const why = $('#jdgWhy').value.trim();
    if (why.length < 10) { toast('Say what you disagree with, and why, so HR can look at it.', true); $('#jdgWhy').focus(); return; }
    busy(e.target, true, 'Sending…');
    try {
      await api('/api/myjd/agree', { method: 'POST', body: { hash: s.jd.hash, answer: 'disagree', reason: why } });
      JDST = { s: { needed: false }, at: Date.now() };
      toast('Sent to HR — they will reply to you');
      enter();
    } catch (err) { busy(e.target, false); fail(err); JDST = null; if (/newer version/.test(err.message)) jdGatePage(); }
  };
  btn.onclick = async () => {
    busy(btn, true, 'Saving…');
    try {
      await api('/api/myjd/agree', { method: 'POST', body: { hash: s.jd.hash } });
      JDST = { s: { needed: false }, at: Date.now() };
      toast('Thank you — your agreement to your JD is recorded');
      enter();
    } catch (e) { busy(btn, false); fail(e); JDST = null; if (/newer version/.test(e.message)) jdGatePage(); }
  };
}

// ---------- KPI revisions (lib/revisions.js): SFKL's Revision Governance policy ----------
// HR requests a revision and uploads the revised JD; the Process Owner, HOD, Auditor and CEO approve it in turn (each with
// their name and the time recorded); the approved JD and the approval record go to IT; then it is put into the system.
const RV_STATUS = { draft: ['Revised JD to upload', 'warn'], returned: ['Sent back: correct the JD', 'bad'], pending: ['With the approvers', 'info'],
  approved: ['Approved', 'ok'], applied: ['✓ Put into the system', 'ok'], withdrawn: ['Withdrawn', 'plain'] };
let rvNewOpen = false, rvSetupOpen = null;
// the count of revisions waiting for this person, on the menu item (HR's menu and a manager's own menu)
function rvBadge() {
  document.querySelectorAll('a[data-nav="revisions"], a[data-mnav="revisions"]').forEach(a => { a.querySelector('.side-badge')?.remove();
    if (ME.approvals) a.insertAdjacentHTML('beforeend', `<span class="side-badge bad" title="${plural(ME.approvals, 'revision')} waiting for your approval">${ME.approvals}</span>`); });
}
const rvSteps = steps => {
  const back = steps.some(s => s.decision === 'returned'), now = back ? -1 : steps.findIndex(s => !s.decision);
  return `<ol class="rv-steps">${steps.map((s, i) => { const st = s.decision === 'approved' ? 'done' : s.decision === 'n/a' ? 'na' : s.decision === 'returned' ? 'back' : i === now ? 'now' : 'wait';
    return `<li class="rv-st ${st}"><span class="rv-n">${st === 'done' ? '✓' : st === 'back' ? '↩' : i + 1}</span><div><b>${esc(s.label)}</b>
      <span>${st === 'done' ? `Approved by <b>${esc(s.by)}</b>` : st === 'na' ? 'Does not apply' : st === 'back' ? `Sent back by <b>${esc(s.by)}</b>` : st === 'now' ? `Waiting for ${esc(s.names || 'nobody named')}` : back ? 'Not reached' : esc(s.names || '—')}</span>
      ${s.at && st !== 'na' ? `<small class="muted">${esc(when(s.at))}</small>` : ''}${s.note && st !== 'na' ? `<q>${esc(s.note)}</q>` : ''}</div></li>`; }).join('')}</ol>`;
};
const rvChanges = c => !c ? '' : `<div class="wrap"><table class="rv-ch"><tr><th>KPI in the revised JD</th><th class="num">Weight</th><th>Compared with the JD now</th></tr>
  ${(c.kpis || []).map(k => `<tr><td>${k.no}. ${esc(k.name)}</td><td class="num">${wOf(k)}</td><td>${k.state === 'new' ? '<span class="pill info">New KPI</span>' : k.state === 'changed' ? `<span class="pill warn">Changed</span> ${esc((k.what || []).join(', '))}` : '<span class="muted">No change</span>'}</td></tr>`).join('')}
  ${(c.gone || []).map(k => `<tr><td><s>${esc(k.name)}</s></td><td class="num">${wOf(k)}</td><td><span class="pill bad">Taken out</span></td></tr>`).join('')}
  <tr><td><b>Total</b></td><td class="num"><b>${c.total != null ? pct(c.total) : '—'}</b></td><td>${c.total != null && !sameAs100(c.total) ? '<span class="pill bad">Not 100%: correct the JD</span>' : ''}</td></tr></table></div>
  ${c.check && c.check.missing ? `<div class="hint">The revised JD is missing ${plural(c.check.missing, 'thing')} HR's JD template asks for: ${esc((c.check.items || []).slice(0, 5).join(', '))}.</div>` : ''}`;
function rvCard(x, d) {
  const H = can.hr(), last = x.rounds[x.rounds.length - 1], open = !['applied', 'withdrawn'].includes(x.status);
  const [word, tone] = x.status === 'approved' ? (x.it.at ? ['Approved: ready to put in', 'ok'] : ['Approved: send it to IT', 'warn']) : RV_STATUS[x.status];
  const next = x.mine ? `<b>Your turn:</b> read the revised JD and what changes, then approve it as ${esc(x.waiting.label)}, or send it back to HR with a reason.`
    : x.status === 'draft' ? (x.file ? 'Next: check what changes below, then send it for approval.' : 'Next: HR uploads the revised JD (Word).')
    : x.status === 'returned' ? 'Next: HR uploads a corrected JD, then sends it again.'
    : x.status === 'pending' ? `Next: the ${esc(x.waiting.label)} approves (${esc(x.waiting.names || 'nobody named')}).`
    : x.status === 'approved' ? (x.it.at ? 'Next: put the approved JD into the system.' : 'Next: send the approved JD and the approval record to IT.') : '';
  const acts = [];
  if (x.mine) acts.push(`<button data-rv-ok="${x.id}">${ICON.check}Approve as ${esc(x.waiting.label)}</button><button class="ghost danger" data-rv-back="${x.id}">Send back</button>`);
  if (H && ['draft', 'returned'].includes(x.status)) {
    acts.push(`<label class="btn${x.file && x.status === 'draft' ? ' ghost' : ''}">${ICON.upload}${x.file ? 'Upload a corrected JD' : 'Upload the revised JD'}<input type="file" accept=".docx" data-rv-file="${x.id}" hidden></label>`);
    if (x.file && x.status === 'draft') acts.push(`<span class="rv-skip">${[['owner', 'Process Owner'], ['hod', 'HOD']].map(([k, l]) => `<label><input type="checkbox" data-rv-skip="${k}"> ${l} does not apply</label>`).join('')}</span><button data-rv-send="${x.id}">Send for approval</button>`);
  }
  if (H && x.status === 'approved' && !x.it.at) acts.push(`${d.emailOn && d.itEmail ? `<button data-rv-it="email" data-id="${x.id}">Email IT now</button>` : ''}<a class="btn ghost" href="/api/revisions/${x.id}/jd">${ICON.download}Approved JD</a><a class="btn ghost" href="/api/revisions/${x.id}/record">${ICON.download}Approval record</a><button class="ghost" data-rv-it="hand" data-id="${x.id}">Sent to IT by hand</button>`);
  if (H && x.status === 'approved' && x.it.at) acts.push(`<button data-rv-apply="${x.id}">Put it into the system</button>`);
  if (H && open) acts.push(`<button class="ghost small danger" data-rv-drop="${x.id}">Withdraw</button>`);
  const it = ['approved', 'applied'].includes(x.status) ? (x.it.at ? `<p class="rv-it">✓ Sent to IT: ${x.it.how === 'email' ? `emailed to ${esc(x.it.to)}` : `by hand (marked by ${esc(x.it.by)})`}, ${esc(when(x.it.at))}</p>`
    : x.it.error ? `<div class="hint">${esc(x.it.error)} ${H ? 'Download the approved JD and the approval record, send them to IT, then click <b>Sent to IT by hand</b>.' : ''}</div>` : '') : '';
  return `<article class="card rv-card${x.mine ? ' rv-mine' : ''}" id="rv${x.id}">
    <div class="rv-head"><div><span class="muted">${esc(x.no)} · ${esc(x.dept)}</span><h3>${esc(x.role)}</h3></div><span class="pill ${tone}">${word}</span></div>
    <p class="rv-meta">For <b>${x.period ? esc(x.period.label) : 'no month given'}</b> · requested by ${esc(x.requestedBy)}, ${esc(when(x.requestedAt))}</p>
    <p class="rv-why"><b>What should change, and why:</b> ${esc(x.reason)}</p>
    ${x.file ? `<p>Revised JD: <a href="/api/revisions/${x.id}/jd">${esc(x.file.name)}</a> <span class="muted">· uploaded by ${esc(x.file.by)}, ${esc(when(x.file.at))}</span></p>` : '<p class="muted">No revised JD uploaded yet.</p>'}
    ${x.changes ? `<details class="rv-what"${x.mine || ['draft', 'returned'].includes(x.status) ? ' open' : ''}><summary>What changes in the KPIs</summary>${rvChanges(x.changes)}</details>` : ''}
    ${last ? `<h4 class="rv-h">Approvals${x.round > 1 ? ` · round ${x.round}` : ''}</h4>${rvSteps(last.steps)}` : ''}
    ${x.rounds.length > 1 ? `<details><summary>Earlier rounds (${x.rounds.length - 1})</summary>${x.rounds.slice(0, -1).map(r => `<h5>Round ${r.round}</h5>${rvSteps(r.steps)}`).join('')}</details>` : ''}
    ${it}${x.status === 'applied' ? `<p class="rv-it">✓ Put into the system by ${esc(x.appliedBy)}, ${esc(when(x.appliedAt))}.</p>` : ''}${x.status === 'withdrawn' ? `<p class="muted">Withdrawn by ${esc(x.withdrawnBy)}, ${esc(when(x.withdrawnAt))}.</p>` : ''}
    ${open && next ? `<p class="rv-next">${next}</p>` : ''}
    <div class="rv-acts">${acts.join('')}${x.round ? `<a class="btn ghost small" href="/api/revisions/${x.id}/record">${ICON.download}Approval record</a>` : ''}</div></article>`;
}
const rvRequestBox = (d, periods) => {
  const months = periods.filter(p => !p.closed), roles = (d.roles || []).filter(r => r.kpis), depts = [...new Set(roles.map(r => r.dept))];
  return `<details class="panel rv-new" id="rvNew"${rvNewOpen ? ' open' : ''}><summary><b>${ICON.plus}Request a revision</b> <span class="muted">for a role whose KPIs, weights or targets should change</span></summary>
    ${roles.length ? `<div class="rv-form">
      <label class="field">Role(s)<select id="rvRoles" multiple size="8">${depts.map(dp => `<optgroup label="${esc(dp)}">${roles.filter(r => r.dept === dp).map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}</select><small class="muted">Hold Ctrl to pick more than one.</small></label>
      <div class="rv-col"><label class="field">For the month<select id="rvMonth">${months.map(p => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}<option value="">Not set yet</option></select></label>
        <label class="field">What should change, and why <span class="req">*</span><textarea id="rvWhy" rows="4" maxlength="2000" placeholder="e.g. KPI 2's target goes from 95% to 97% from January, as agreed in the SLA review."></textarea></label>
        <button id="rvGo">Request the revision</button></div></div>`
    : '<p class="muted">No role has KPIs yet. A JD for a role with no KPIs (a new role, or one taken off for new JDs) is not a revision: import it on Departments &amp; roles as usual.</p>'}</details>`;
};
const rvSetupBox = s => {
  const A = can.admin(), H = can.hr();
  const opts = sel => `<option value="">Nobody</option>${s.users.map(u => `<option value="${u.id}"${sel === u.id ? ' selected' : ''}>${esc(u.name)} (${esc(u.username)})</option>`).join('')}`;
  const open = rvSetupOpen ?? (A && !s.on);
  return `<details class="panel" id="rvSetup"${open ? ' open' : ''}><summary><b>Approvers and the approval rule</b> <span class="muted">who approves, IT's email, and whether revisions need approval</span></summary>
    <div class="rv-set">
      <div class="rv-row"><b>Approval rule</b> <span class="pill ${s.on ? 'ok' : 'warn'}">${s.on ? 'On' : 'Off'}</span>${A ? `<button class="small${s.on ? ' ghost' : ''}" id="rvRule">${s.on ? 'Switch off' : 'Switch on'}</button>` : ''}
        <p class="muted">${s.on ? 'A role\'s JD and KPIs can only be changed through an approved revision request.' : 'Off: HR can still replace a JD straight away. Switch it on once every role has its new JD.'}${A ? '' : ' Only the administrator switches it.'}</p></div>
      <div class="rv-row"><label class="field">IT's email: it gets the approved JD and the approval record<input id="rvIt" type="email" value="${esc(s.itEmail)}"${A ? '' : ' disabled'} placeholder="e.g. it@savannafibre.co.ke"></label>${A ? '<button class="small" id="rvItGo">Save</button>' : ''}
        ${s.emailOn ? '' : '<p class="muted">Email is not set up on the server yet, so HR downloads the approved JD and the approval record and sends them to IT by hand.</p>'}</div>
      <div class="rv-row"><label class="field">CEO's account<select id="rvCeo"${A ? '' : ' disabled'}>${opts(s.ceo && s.ceo.chosen ? s.ceo.id : null)}</select></label>${s.ceo && !s.ceo.chosen ? `<span class="muted">Not picked, so the person at the top of the reporting line is used: <b>${esc(s.ceo.name)}</b>.</span>` : !s.ceo ? '<span class="pill bad">No CEO account</span>' : ''}</div>
      <div class="rv-row"><b>Auditor</b> ${s.auditors.length ? `${esc(s.auditors.map(a => a.name).join(', '))} <span class="muted">(any one of them approves)</span>` : '<span class="pill bad">No Auditor account</span> <span class="muted">The administrator adds one on Users &amp; access (role: Auditor).</span>'}</div>
      <h4>Each department's Process Owner and HOD</h4>
      <p class="muted">The HOD is the manager account that looks after the department (set on Users &amp; access). If a step does not apply to a role, HR ticks "does not apply" when sending the request.</p>
      <div class="wrap"><table><tr><th>Department</th><th>Process Owner</th><th>HOD</th></tr>
        ${s.depts.map(d => `<tr><td>${esc(d.name)}</td><td>${H ? `<select data-rv-owner="${esc(d.name)}" aria-label="Process Owner of ${esc(d.name)}">${opts(d.owner && d.owner.id)}</select>` : esc(d.owner ? d.owner.name : '—')}</td>
          <td>${d.hod.length ? esc(d.hod.map(h => h.name).join(', ')) : '<span class="muted">None set</span>'}</td></tr>`).join('')}</table></div>
    </div></details>`;
};
// Disagreements: everyone who did not agree with their JD or with their rating, all months, open and answered (lib/jdack.js disagreements)
let dgTab = 'jd';
async function disagreePage() {
  const d = await api('/api/disagreements');
  const JDS = { waiting: ['warn', 'Waiting for HR\'s reply'], replied: ['plain', 'HR replied — they read the JD again at sign-in'], agreed: ['ok', 'Agreed after HR\'s reply'], again: ['plain', 'Disagreed again (see the newer line)'] };
  const RTS = { waiting: ['warn', 'Waiting for HR\'s reply'], stands: ['ok', 'HR replied — the rating stands'], back: ['warn', 'Sent back to the line manager to change'], 'back-signed': ['ok', 'Sent back, changed and signed again'] };
  const pill = ([c, t]) => `<span class="pill ${c}">${esc(t)}</span>`;
  const openJd = d.jd.filter(x => x.state === 'waiting').length, openR = d.rating.filter(x => x.state === 'waiting' || x.state === 'back').length;
  const who = x => `<b>${esc(x.name)}</b><div class="muted">${esc([x.staff_no, x.role, x.dept].filter(Boolean).join(' · '))}</div>`;
  const said = (t, by, at) => t ? `<div class="cy-reason">“${esc(t)}”</div>${by || at ? `<div class="muted">${esc([by, at && when(at)].filter(Boolean).join(', '))}</div>` : ''}` : '<span class="muted">—</span>';
  const jdRows = d.jd.map(x => `<tr><td>${who(x)}</td><td>${esc(when(x.at))}${x.version ? `<div class="muted">JD version ${esc(x.version)}</div>` : ''}</td>
      <td>${said(x.reason)}</td><td>${said(x.reply, x.replyBy, x.replyAt)}</td><td>${pill(JDS[x.state])}${x.laterAt ? `<div class="muted">${esc(when(x.laterAt))}</div>` : ''}</td></tr>`).join('');
  const rRows = d.rating.map(x => `<tr><td>${who(x)}</td><td>${esc(x.month)}${x.at ? `<div class="muted">signed ${esc(when(x.at))}</div>` : ''}</td>
      <td>${said(x.reason)}</td><td>${said(x.reply, x.replyBy, x.replyAt)}</td><td>${pill(RTS[x.state])}</td>
      <td class="num"><a class="btn small ghost" href="#card/${x.period}/${x.roleId}/${x.employee}">Scorecard →</a></td></tr>`).join('');
  const tab = (k, label, n, open) => `<button type="button" class="link ftab" role="tab" data-dgtab="${k}" aria-selected="${dgTab === k}">${label} <span class="n ${open ? 'n-warn' : 'n-ok'}">${n}</span></button>`;
  $('#view').innerHTML = `${pageHead('Disagreements', 'Everyone who did not agree with their JD (when asked to read it at sign-in) or with their rating (E on their scorecard), in every month: their reason, HR\'s reply and where it stands now. Open ones are at the top of each list.')}
    <div class="metrics small">${statCard(null, openJd, 'JD — waiting for HR', `of ${plural(d.jd.length, 'JD disagreement')}`, !openJd)}
      ${statCard(null, openR, 'Rating — still open', `of ${plural(d.rating.length, 'rating disagreement')} (waiting for HR, or back with the line manager)`, !openR)}</div>
    <div class="fig-tabs sc-tabs" role="tablist" aria-label="Disagreements">${tab('jd', 'Did not agree with their JD', d.jd.length, openJd)}${tab('rating', 'Did not agree with their rating', d.rating.length, openR)}</div>
    ${dgTab === 'jd' ? (d.jd.length ? `<p class="muted tab-note">HR replies on the Dashboard (Follow up); the person is then asked to read their JD again, and agrees or disagrees again.</p>
        <div class="wrap"><table><thead><tr><th>Person</th><th>When</th><th>Their reason</th><th>HR's reply</th><th>Where it stands</th></tr></thead><tbody>${rowsOpenFirst(jdRows, d.jd, x => x.state === 'waiting')}</tbody></table></div>`
        : '<p class="tab-none neutral">Nobody has disagreed with their JD.</p>')
      : (d.rating.length ? `<p class="muted tab-note">HR follows each one up and replies on the scorecard: the rating stands, or it goes back to the line manager to change (every signature is taken back and they all sign again).</p>
        <div class="wrap"><table><thead><tr><th>Person</th><th>Month</th><th>Their reason</th><th>HR's reply</th><th>Where it stands</th><th></th></tr></thead><tbody>${rowsOpenFirst(rRows, d.rating, x => x.state === 'waiting' || x.state === 'back')}</tbody></table></div>`
        : '<p class="tab-none neutral">Nobody has disagreed with their rating.</p>')}`;
  document.querySelectorAll('[data-dgtab]').forEach(b => b.onclick = () => { dgTab = b.dataset.dgtab; disagreePage(); });
}
// table rows (one per item, in the items' order) with the open ones moved to the top, the rest after in the same order
function rowsOpenFirst(html, items, isOpen) {
  const rows = html.split('</tr>').filter(Boolean).map(r => r + '</tr>');
  return [...rows.filter((r, i) => isOpen(items[i])), ...rows.filter((r, i) => !isOpen(items[i]))].join('');
}

async function revisionsPage() {
  const H = can.hr();
  const [d, setup, periods] = await Promise.all([api('/api/revisions'), can.view() ? api('/api/revisions/setup') : null, H ? api('/api/periods') : []]);
  const active = ['draft', 'returned', 'pending', 'approved'];
  const mine = d.items.filter(x => x.mine), open = d.items.filter(x => !x.mine && active.includes(x.status)), done = d.items.filter(x => !active.includes(x.status));
  ME.approvals = mine.length; rvBadge(); followAt = 0; // the counts on the menu follow what was just approved
  $('#view').innerHTML = `${pageHead('KPI revisions', 'Any change to a role\'s KPIs, weights or targets needs written approval first, from the Process Owner, HOD, Auditor and CEO (as applicable). The approved copy is emailed to IT, then put into the system. Closed months are never changed.')}
    <ol class="rv-flow" aria-label="How a revision goes"><li><b>1</b>HR requests it and uploads the revised JD</li><li><b>2</b>Process Owner → HOD → Auditor → CEO approve, in turn</li><li><b>3</b>The approved JD and the approval record go to IT</li><li><b>4</b>It is put into the system</li></ol>
    ${d.on ? '' : `<div class="hint">The approval rule is <b>off</b>: HR can still replace a JD straight away.${can.admin() ? ' Switch it on under <b>Approvers and the approval rule</b> once every role has its new JD.' : ''}</div>`}
    ${mine.length ? `<h2>Waiting for you <span class="count">${mine.length}</span></h2>${mine.map(x => rvCard(x, d)).join('')}` : !H ? '<section class="follow-ok"><span class="pill ok">✓ Nothing waiting for you</span> <span class="muted">You are told here (and by email, once email is set up) when a revision needs your approval.</span></section>' : ''}
    ${H ? rvRequestBox(d, periods) : ''}
    <h2>${H || ME.role === 'management' ? 'Open requests' : 'Other requests you approve'} <span class="count">${open.length}</span></h2>
    ${open.length ? open.map(x => rvCard(x, d)).join('') : '<p class="muted">None open.</p>'}
    ${done.length ? `<details class="rv-done"><summary>Finished: put in or withdrawn (${done.length})</summary>${done.map(x => rvCard(x, d)).join('')}</details>` : ''}
    ${setup ? rvSetupBox(setup) : ''}`;
  bindRevisions(d);
}
function bindRevisions(d) {
  const item = id => d.items.find(x => x.id === +id), post = (url, body) => api(url, { method: 'POST', body: body || {} });
  $('#rvNew')?.addEventListener('toggle', e => { rvNewOpen = e.target.open; });
  $('#rvSetup')?.addEventListener('toggle', e => { rvSetupOpen = e.target.open; });
  document.querySelectorAll('[data-rv-ok]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.rvOk);
    const note = await ask(`Approve ${x.no} as ${x.waiting.label}?\n\nYou approve the revised JD for ${x.role} (${x.dept})${x.period ? ` for ${x.period.label}` : ''}. Your name and the time go into the approval record that is sent to IT.\n\nA note with your approval (optional):`, { ok: 'Approve', danger: false, input: '' });
    if (note === null) return;
    try { const r = await post(`/api/revisions/${x.id}/approve`, { note }); toast(r.status === 'approved' ? 'Approved. Every approval is in.' : `Approved. Now with the ${r.waiting.label}.`); route(); } catch (e) { fail(e); }
  });
  document.querySelectorAll('[data-rv-back]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.rvBack);
    const note = await ask(`Send ${x.no} back to HR?\n\nSay what has to be corrected in the revised JD for ${x.role}. HR uploads a corrected JD and sends it again, and the approvals start again.`, { ok: 'Send back', danger: true, input: '' });
    if (note === null) return;
    if (!note.trim()) return toast('Say why you are sending it back.', true);
    try { await post(`/api/revisions/${x.id}/return`, { note }); toast('Sent back to HR'); route(); } catch (e) { fail(e); }
  });
  document.querySelectorAll('[data-rv-file]').forEach(inp => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try { await postFile(`/api/revisions/${inp.dataset.rvFile}/file?name=${encodeURIComponent(f.name)}`, f); toast('Revised JD uploaded. Check what changes, then send it for approval.'); route(); } catch (e) { fail(e); inp.value = ''; }
  });
  document.querySelectorAll('[data-rv-send]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.rvSend), card = b.closest('.rv-card'), skip = [...card.querySelectorAll('[data-rv-skip]:checked')].map(c => c.dataset.rvSkip);
    const who = [['owner', 'Process Owner'], ['hod', 'HOD'], ['auditor', 'Auditor'], ['ceo', 'CEO']].filter(([k]) => !skip.includes(k)).map(([, l]) => l).join(' → ');
    if (!await ask(`Send ${x.no} for approval?\n\n${x.role}: ${x.file.name}\n\nIt goes to ${who}, one after the other. Each is told when it is their turn.`, { ok: 'Send for approval', danger: false })) return;
    try { await post(`/api/revisions/${x.id}/submit`, { skip }); toast('Sent for approval'); route(); } catch (e) { fail(e); }
  });
  document.querySelectorAll('[data-rv-it]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.id), how = b.dataset.rvIt;
    if (how === 'hand' && !await ask(`Mark ${x.no} as sent to IT?\n\nDo this once you have sent IT the approved JD and the approval record (download both here). The approval record notes it, with your name.`, { ok: 'Sent to IT', danger: false })) return;
    try { const r = await post(`/api/revisions/${x.id}/it`, { how }); toast(how === 'hand' ? 'Marked as sent to IT' : r.it.error ? r.it.error : 'Emailing IT…'); setTimeout(route, how === 'hand' ? 0 : 2500); } catch (e) { fail(e); }
  });
  document.querySelectorAll('[data-rv-apply]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.rvApply);
    if (!await ask(`Put ${x.no} into the system?\n\n${x.role}'s JD is replaced with exactly the approved file (${x.file.name}), and its KPIs are read again. The old JD is kept, and closed months keep their own copy.`, { ok: 'Put it in', danger: false })) return;
    busy(b, true, 'Putting it in…');
    try { const r = await post(`/api/revisions/${x.id}/apply`); toast(`${x.role}: the approved JD is in${r.scan && r.scan.error ? `, but the JDs could not be read again: ${r.scan.error}` : ''}`); route(); } catch (e) { busy(b, false); fail(e); }
  });
  document.querySelectorAll('[data-rv-drop]').forEach(b => b.onclick = async () => {
    const x = item(b.dataset.rvDrop);
    if (!await ask(`Withdraw ${x.no}?\n\nThe request for ${x.role} is closed and nothing is changed. It stays in the list under Finished.`, { ok: 'Withdraw', danger: true })) return;
    try { await post(`/api/revisions/${x.id}/withdraw`); toast('Withdrawn'); route(); } catch (e) { fail(e); }
  });
  if ($('#rvGo')) $('#rvGo').onclick = async () => {
    const roles = [...$('#rvRoles').selectedOptions].map(o => +o.value), reason = $('#rvWhy').value, period = $('#rvMonth').value;
    try { const r = await post('/api/revisions', { roles, reason, period: period ? +period : null }); rvNewOpen = false; toast(`${plural(r.made, 'revision request')} made. Upload the revised JD on ${r.made === 1 ? 'it' : 'each'}.`); route(); } catch (e) { fail(e); }
  };
  const saveSetup = async (body, msg) => { try { await api('/api/revisions/setup', { method: 'PUT', body }); toast(msg); route(); } catch (e) { fail(e); route(); } };
  if ($('#rvRule')) $('#rvRule').onclick = async () => {
    const on = !d.on;
    if (on && !await ask('Switch on the approval rule?\n\nFrom now on a role\'s JD and KPIs can only be changed through an approved revision request: replacing a JD, changing typed-in KPIs and taking roles off are refused.\n\nA JD for a role with no KPIs yet (a new role) still goes in as usual.', { ok: 'Switch on', danger: false })) return;
    saveSetup({ on }, on ? 'KPI revisions now need approval' : 'The approval rule is off');
  };
  if ($('#rvItGo')) $('#rvItGo').onclick = () => saveSetup({ itEmail: $('#rvIt').value }, 'IT\'s email saved');
  if ($('#rvCeo')) $('#rvCeo').onchange = e => saveSetup({ ceo: e.target.value ? +e.target.value : null }, 'CEO\'s account saved');
  document.querySelectorAll('[data-rv-owner]').forEach(s => s.onchange = async () => {
    try { await api('/api/revisions/owner', { method: 'PUT', body: { dept: s.dataset.rvOwner, user: s.value ? +s.value : null } }); toast(`Process Owner of ${s.dataset.rvOwner} saved`); } catch (e) { fail(e); route(); }
  });
}
// the route: the JD comes first; then the page asked for
function route() {
  if (!ME) return Promise.resolve(); // the sign-in screen is showing
  if (location.hash.slice(1) !== 'password' && jdGateOn())
    return jdState().then(s => s && s.needed ? jdGatePage() : routeIn(), () => routeIn());
  return routeIn();
}
function routeIn() {
  if (!ME) return Promise.resolve();
  const h = location.hash.slice(1);
  if (h !== routeHash) { cardFilter = null; lineEdit = null; routeHash = h; }
  if (!allowed(h)) { if (h) toast('You don\'t have access to that page.', true); location.replace(startPage() || '#'); return Promise.resolve(); }
  if (h === 'password') { passwordPage(false); return Promise.resolve(); }
  if (document.body.classList.contains('auth')) return Promise.resolve(enter()); // coming back from the password screen
  if (personal() && !h) { location.replace(startPage()); return Promise.resolve(); }
  // a manager's team pages, opened by someone who is not a manager (an old link or bookmark): their own start page instead of an error
  if (/^team(\/|$)/.test(h) && ME.role !== 'manager') { location.replace(startPage() || '#'); return Promise.resolve(); }
  if (/^(team\/(scores|figures)|month|figures|todo|manager|scores|thismonth|mine|cycle)(\/|$)/.test(h)) BACK = '#' + h; // where a scorecard's back link returns
  const m = h.match(/^role\/(\d+)$/), mo = h.match(/^month\/?(\d*)\/?(\d*)$/), c = h.match(/^card\/(\d+)\/(\d+)\/(\d+)$/), d = h.match(/^dept\/(.+)$/), u = h.match(/^users(?:\/(activity|settings|preview|roles|scoring))?$/);
  const mg = h.match(/^manager(?:\/([^/]+))?(?:\/(figures|scores|targets))?(?:\/(\d+))?(?:\/role\/(\d+))?$/), dt = h.match(/^data(?:\/(month))?(?:\/(\d*))?(?:\/(\d*))?$/), sy = !!dt || h === 'systems';
  // a department manager opening another department's link goes to their own
  if (mg && mg[1] && ME.role === 'manager' && !ME.depts.includes(decodeURIComponent(mg[1])) && !(!mg[2] && (ME.jdDepts || []).includes(decodeURIComponent(mg[1])))) { location.replace('#manager'); return Promise.resolve(); }
  const tm = h.match(/^team\/(figures|scores)(?:\/(\d+))?(?:\/(all))?(?:\/role\/(\d+))?$/), mi = h.match(/^mine(?:\/(\d+))?$/), th = h.match(/^team(?:\/(\d+))?$/), tj = h === 'team/jds', tp = h === 'team/pickjd';
  document.body.classList.toggle('mgr', !!mg || personal()); // the manager view hides the admin menu
  // a manager's or employee's sidebar, on every page they open (pages with their own heading light up the same item again)
  if (personal()) myNav(/^team\/jds/.test(h) ? 'jds' : mg && mg[1] ? `src:${decodeURIComponent(mg[1])}` : h === 'srcdocs' ? 'srcdocs' : /^team\/figures/.test(h) ? 'figures'
    : /^(team\/scores|month|card)/.test(h) ? 'scores' : h === 'mine/figures' ? 'myfigs' : /^mine/.test(h) ? 'mine' : h === 'help' ? 'help' : h === 'revisions' ? 'revisions' : 'home');
  else { mgrSide([]); followRefresh(); } // HR and the administrator: the Follow up count on the menu's Dashboard
  const pe =h.match(/^people(?:\/(lines|own|norole))?$/);
  const td = h.match(/^todo\/(all|notfinal|final|figures|evidence|comments|calcs|weights)(?:\/(\d+))?$/);
  const tmo = h.match(/^thismonth(?:\/(\d*))?$/), fgs = h.match(/^figures(?:\/(\d*))?$/);
  const as = h.match(/^scores(?:\/(\d*))?(?:\/(.+))?$/);
  const rp = h.match(/^reports(?:\/(\w+))?(?:\/(\d*))?(?:\/(.+))?$/);
  const cy = h.match(/^cycle(?:\/(\w+))?(?:\/(\d*))?(?:\/(.+))?$/);
  // the menu item to light up: a department's figures page belongs to Monthly figures, its sources page to Figure sources
  const nav = tmo ? 'thismonth' : mg && mg[2] === 'targets' ? 'srcdocs' : fgs || (mg && mg[2] === 'figures') ? 'figures' : sy || mg ? 'data' : cy ? `cy-${['fill', 'sign', 'post', 'audit'].includes(cy[1]) ? cy[1] : 'pre'}` : td ? 'home' : as || mo || c ? 'scores' : rp ? 'reports'
    : h === 'depts' || d || m ? 'depts' : pe ? 'people' : u ? 'users' : h === 'help' ? 'help' : h === 'srcdocs' ? 'srcdocs' : h === 'revisions' ? 'revisions' : h === 'disagree' ? 'disagree' : 'home';
  document.querySelectorAll('[data-nav]').forEach(a => { a.classList.toggle('on', a.dataset.nav === nav); a.toggleAttribute('aria-current', a.dataset.nav === nav); });
  navOpen(nav);
  // KPI revisions waiting for this person's approval: a count on the menu item (lib/revisions.js)
  rvBadge();
  document.querySelector('.side nav.nav a.on')?.scrollIntoView({ block: 'nearest' }); // the page you are on stays visible in a scrolled menu
  if (!document.body.classList.contains('mgr') || personal()) sideMonth();
  const p = h === 'mine/figures' ? myFiguresPage() : tp ? pickJdPage() : tj ? teamJds() : th ? teamHome(+th[1] || null) : tm ? (tm[1] === 'scores' ? teamScores(+tm[2] || null, tm[3]) : teamFigures(+tm[2] || null, tm[3], +tm[4] || null)) : mi ? myCard(+mi[1] || null) : mg ? (mg[1] ? (mg[2] === 'scores' ? managerScores(decodeURIComponent(mg[1])) : managerPage(decodeURIComponent(mg[1]), mg[2], +mg[3] || null, +mg[4] || null)) : managerPick()) : m ? rolePage(+m[1])
    : mo ? monthPage(+mo[1] || null, +mo[2] || null) : c ? cardPage(+c[1], +c[2], +c[3]) : dt && dt[1] ? dataMonthPage(+dt[2] || null, +dt[3] || null) : sy ? systemsPage()
    : tmo ? thisMonthPage(+tmo[1] || null) : fgs ? figuresPage(+fgs[1] || null)
    : as ? allScores(+as[1] || null, as[2] ? decodeURIComponent(as[2]) : '') : cy ? cyclePage(cy[1], +cy[2] || null, cy[3] ? decodeURIComponent(cy[3]) : '') : rp ? reportsPage(rp[1], +rp[2] || null, rp[3] ? decodeURIComponent(rp[3]) : '') : td ? todoPage(td[1], +td[2] || null) : d ? deptPage(decodeURIComponent(d[1])) : h === 'depts' ? deptsPage() : pe ? peoplePage(pe[1]) : u ? usersPage(u[1]) : h === 'help' ? helpPage() : h === 'srcdocs' ? srcDocsPage() : h === 'revisions' ? revisionsPage() : h === 'disagree' ? disagreePage() : home();
  // a page that takes a moment: the old one dims and a bar runs along the top, so the click is seen straight away
  const slow = setTimeout(() => document.body.classList.add('loading'), 150), mine = ++routeNo;
  // opened from a link to one KPI (Targets page): scroll to its card once the role panels have drawn
  let jump = null; try { jump = sessionStorage.getItem('kpiJump'); sessionStorage.removeItem('kpiJump'); } catch { /* no jump */ }
  if (jump) { let n = 0; const look = () => { const el = document.getElementById(jump); if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2000); } else if (++n < 30) setTimeout(look, 200); }; p.then(look, () => {}); }
  return p.catch(e => { if (!e.quiet) $('#view').innerHTML = `<div class="hint bad"><b>This page could not be shown.</b> ${esc(e.message)} <a href="${startPage() || '#'}">Back to the start</a></div>`; })
    .finally(() => { clearTimeout(slow); if (mine === routeNo) document.body.classList.remove('loading'); });
}
// the menu's groups fold open and closed (remembered on this computer); the group of the page you are on always opens
const NAV_KEY = 'sfkl-nav-closed';
const navClosed = () => { try { return JSON.parse(localStorage.getItem(NAV_KEY) || '[]'); } catch { return []; } };
const navSave = list => { try { localStorage.setItem(NAV_KEY, JSON.stringify(list)); } catch { /* remembered for this visit only */ } };
document.querySelectorAll('.nav-group').forEach(g => {
  const b = g.querySelector('.nav-gh'), set = closed => { g.classList.toggle('closed', closed); b.setAttribute('aria-expanded', String(!closed)); };
  set(navClosed().includes(g.dataset.group));
  b.onclick = () => { const closed = !g.classList.contains('closed'); set(closed); const l = navClosed().filter(x => x !== g.dataset.group); navSave(closed ? [...l, g.dataset.group] : l); };
});
function navOpen(nav) {
  const g = document.querySelector(`.nav-group [data-nav="${nav}"]`)?.closest('.nav-group');
  if (g && g.classList.contains('closed')) { g.classList.remove('closed'); g.querySelector('.nav-gh').setAttribute('aria-expanded', 'true'); }
}
// the latest reporting month, under the menu
const sideMonth = () => api('/api/periods').then(ps => { $('#tbMonth').innerHTML = ps.length ? `Reporting month <b>${esc(ps[0].label)}</b>` : 'No reporting month yet'; }).catch(() => {});
// figures typed but not saved: ask before leaving the page, and before closing the tab
const unsaved = () => ME && ME.preview ? 0 : document.querySelectorAll('#view tr.dirty').length; // a preview saves nothing, so there is nothing to lose
let hereHash = location.hash, holdHash = false;
window.addEventListener('hashchange', async () => {
  if (holdHash) { holdHash = false; return; }
  if (uploading) {
    const to = location.hash;
    holdHash = true; location.hash = hereHash;
    if (!await ask('A file is still uploading.\n\nLeaving this page now stops it, and the file will not be attached. Stay until it says it is attached.', { ok: 'Leave and stop the upload', danger: true, cancel: 'Stay on this page' })) return;
    uploading = 0; holdHash = true; location.hash = to; location.reload(); return; // reloading is the sure way to stop the upload; the page opens where they were going
  }
  const n = unsaved();
  if (n) {
    const to = location.hash;
    holdHash = true; location.hash = hereHash;
    if (!await ask(`Leave without saving?\n\n${plural(n, 'row')} of figures ${n === 1 ? 'has' : 'have'} been typed but not saved. Stay and click Save on ${n === 1 ? 'it' : 'each one'}, or leave and lose ${n === 1 ? 'it' : 'them'}.`, { ok: 'Leave without saving', danger: true, cancel: 'Stay on this page' })) return;
    document.querySelectorAll('#view tr.dirty').forEach(tr => tr.classList.remove('dirty'));
    location.hash = to; return;
  }
  hereHash = location.hash;
  editing = null; editingKpi = null; editingSource = null; editingUser = null; route(); window.scrollTo(0, 0);
});
window.addEventListener('beforeunload', e => { if (unsaved() || uploading) { e.preventDefault(); e.returnValue = ''; } });
// who is signed in? (a sign-in screen shows if nobody is)
api('/api/auth/me').then(r => { ME = r.user; if (r.cap) SCORE_CAP = r.cap; ME.mustChange ? passwordPage(true) : enter(); })
  .catch(e => { if (!e.quiet) { document.body.className = 'auth'; $('#view').innerHTML = `<div class="hint bad" style="margin:40px">${esc(e.message)}</div>`; } });
