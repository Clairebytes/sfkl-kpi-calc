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
const EV_ACCEPT = '.pdf,.jpg,.jpeg,.png,.gif,.webp,.heic,.xlsx,.xlsm,.xls,.csv,.docx,.doc,.txt,.pptx,.ppt,.msg,.eml,.zip';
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
const ratingPill = r => r ? `<span class="rate r${r.level}">L${r.level} · ${esc(r.label)}</span>` : '<span class="rate r0">Provisional — not final</span>';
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
const manageBar = ({ rename, what }) => `<div class="manage">
  ${rename != null ? `<button class="ghost small" data-m="ren">Rename</button>
    <span class="renbox" hidden><input value="${esc(rename)}" aria-label="New ${what} name"><button class="small" data-m="save">Save</button><button class="ghost small" data-m="x">Cancel</button></span>` : ''}
  <button class="ghost small danger" data-m="del">Remove ${what}</button></div>`;
function bindManage({ onRename, onRemove }) {
  const bar = $('.manage'); if (!bar) return;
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
const whatGoes = c => [c.roles > 1 && plural(c.roles, 'role'), plural(c.kpis, 'KPI'), plural(c.people, 'person', 'people'), plural(c.figures, 'monthly figure')].filter(Boolean).join(', ');
const JD_KEEP = 'Its JD files stay in the folder but are no longer read. You can bring it back on Departments & KPIs, but its agreed calculations, people and figures will not come back.';
const monthChip = label => label ? `<span class="chip">Reporting month <b>${esc(label)}</b></span>` : '';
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
  const cols = (mo ? 8 : 6) + (rep ? 1 : 0);
  const avgCell = a => !a || a.average == null ? '<td><span class="muted">No final scorecards yet</span></td>'
    : `<td><div class="rep-avg"><b>${n1(a.average)}</b><span class="muted">/ 100</span></div>${bar(Math.round(a.average), 100)}<div class="rep-rate">${ratingPill(a.rating)}</div></td>`;
  const line = (d, total) => {
    const t = deptTotals(d), out = [], m = mo && (total ? mo : (mo.byDept || {})[d.name]) || { people: 0, expected: 0, figures: 0, final: 0 };
    if (t.ok < t.roles) out.push(`<span class="pill bad">✕ ${plural(t.roles - t.ok, 'role')} not at 100%</span>`);
    if (t.agreed < t.measures) out.push(`<span class="pill warn">${plural(t.measures - t.agreed, 'calculation')} to agree</span>`);
    if (t.sourced < t.kpis) out.push(`<span class="pill info">${plural(t.kpis - t.sourced, 'KPI')} without a source</span>`);
    return `<tr${total ? ' class="rep-total"' : ` data-dept="${esc(d.name.toLowerCase())}"`}><td>${total ? `<b class="dept-name">${esc(d.name)}</b>` : `<a class="dept-name" href="${deptHref(d.name)}">${esc(d.name)}</a>`}<div class="muted">${plural(t.roles, 'role')} · ${plural(t.kpis, 'KPI')}</div></td>
      <td>${stage(t.ok, t.roles, true)}</td><td>${stage(t.agreed, t.measures)}</td><td>${stage(t.sourced, t.kpis)}</td>
      ${mo ? `<td>${stage(m.figures, m.expected)}</td><td>${stage(m.final, m.people)}</td>` : ''}
      ${rep ? avgCell(total ? rep.total : rep.byName[d.name]) : ''}
      <td class="out"><div class="out-list">${out.join('') || `<span class="pill ok">${mo ? 'Set-up complete' : 'Nothing outstanding'}</span>`}</div></td>
      <td class="num${rep ? ' noprint' : ''}">${total ? '' : rep ? `<div class="rep-btns"><a class="btn ghost small" href="${rep.people(d.name)}" aria-label="See the people in ${esc(d.name)}">See people →</a>${rep.cards && rep.cards(d.name) ? `<a class="btn ghost small" href="${rep.cards(d.name)}" title="Every scorecard in ${esc(d.name)} with its evidence, in one zip file">${ICON.download}Scorecards + evidence</a>` : ''}</div>`
        : `<a class="btn ghost small" href="${deptHref(d.name)}" aria-label="Open ${esc(d.name)}">Open →</a>`}</td></tr>`;
  };
  const rows = depts.map(d => line(d)).join('') + (rep && !rep.noTotal && depts.length > 1 ? line({ name: 'All departments', roles: depts.flatMap(d => d.roles) }, true) : '');
  return `<div class="wrap"><table class="depts${mo ? ' with-month' : ''}${rep ? ' with-avg' : ''}"><colgroup><col class="c-dept"><col class="c-stage"><col class="c-stage"><col class="c-stage">${mo ? '<col class="c-stage"><col class="c-stage">' : ''}${rep ? '<col class="c-avg">' : ''}<col class="c-out"><col class="c-act${rep ? ' noprint' : ''}"></colgroup>
    <tr><th>Department</th><th>KPI weights<div class="th-sub">roles adding up to 100%</div></th><th>Calculations<div class="th-sub">agreed by HR</div></th>
      <th>Data sources<div class="th-sub">KPIs with a source</div></th>
      ${mo ? `<th>Monthly figures<div class="th-sub">in for ${esc(mo.label)}</div></th><th>Scorecards<div class="th-sub">final for ${esc(mo.label)}</div></th>` : ''}
      ${rep ? '<th>Average score<div class="th-sub">of final scorecards</div></th>' : ''}
      <th>${mo ? 'Set-up outstanding' : 'Outstanding'}</th><th${rep ? ' class="noprint"' : ''}></th></tr>
    ${rows || `<tr><td colspan="${cols}" class="muted">No departments yet — add the JDs to the JD folder (one sub-folder per department), then click <b>Refresh JDs</b>.</td></tr>`}
    <tr id="dqNone" hidden><td colspan="${cols}" class="muted">No department matches that search.</td></tr></table></div>`;
}

async function home() {
  const [s, src] = await Promise.all([api('/api/summary'), api('/api/sources')]), c = s.counts, mo = s.month;
  const follow = followItems(src, s);
  const unsourced = s.depts.filter(d => { const t = deptTotals(d); return t.sourced < t.kpis; }).length;
  const metric = (href, n, title, sub, done) => `<a class="metric ${done ? 'done' : 'todo'}" href="${href}"><span class="n">${n}</span><span class="t">${title}</span><span class="muted">${sub}</span></a>`;
  const step = (n, title, line, done, of, href, button) => `<a class="step-card${of && done === of ? ' done' : ''}" href="${href}">
      <span class="num">${of && done === of ? '✓' : n}</span><b>${title}</b><span class="muted">${line}</span>${of ? bar(done, of) : ''}<span class="go">${button} →</span></a>`;
  const cards = mo ? mo.final + mo.notFinal : 0;
  $('#view').innerHTML = `
    ${pageHead('HR &amp; Performance Overview', 'What still needs doing to turn each job description\'s KPIs into a monthly score for every person.', monthChip(mo?.label))}
    ${s.scan?.error ? `<div class="hint bad">${esc(s.scan.error)}</div>` : ''}
    ${s.scan?.errors?.length ? `<div class="hint">${plural(s.scan.errors.length, 'JD file')} could not be read: ${s.scan.errors.map(e => esc(e.file)).join('; ')}. Check they open in Word, then click Refresh JDs.</div>` : ''}
    ${follow.n ? `<section class="follow-urgent" aria-labelledby="fuH">
      <div class="fu-head"><h2 id="fuH"><span class="fu-flag" aria-hidden="true">!</span> Follow up <span class="count">${follow.n}</span></h2>
        <span class="pill bad">Important</span></div>
      ${followBlock(follow, { overview: true })}</section>`
      : '<div class="hint good">✓ Nothing to follow up.</div>'}
    <h2>Needs attention</h2>
    <div class="metrics">
      ${metric('#depts', c.roles, 'Roles set up', `in ${plural(s.depts.length, 'department')}`, true)}
      ${metric('#todo/calcs', c.measures - c.agreed, 'Calculations to agree', `${c.agreed} of ${c.measures} agreed`, c.agreed === c.measures)}
      ${metric('#data', unsourced, `${unsourced === 1 ? 'Department' : 'Departments'} without all data sources`, `${c.sourced} of ${c.kpis} KPIs have a source`, !unsourced)}
      ${mo ? metric(`#todo/figures/${mo.id}`, mo.expected - mo.figures, 'Monthly figures missing', `${mo.figures} of ${mo.expected} in for ${esc(mo.label)}`, mo.expected === mo.figures)
        : metric('#data/month', '—', 'Monthly figures', 'No month opened yet', false)}
      ${mo ? metric(`#todo/${mo.notFinal ? 'notfinal' : 'final'}/${mo.id}`, mo.notFinal, 'Scorecards not final', `${mo.final} of ${cards} final for ${esc(mo.label)}`, !mo.notFinal) : ''}
    </div>
    <h2>The five stages</h2>
    <div class="steps">
      ${step(1, 'Job descriptions uploaded', `${c.ok} of ${c.roles} roles have KPI weights that add up to 100%`, c.ok, c.roles, c.ok < c.roles ? '#todo/weights' : '#depts', c.ok < c.roles ? 'Weights to fix' : 'Departments')}
      ${step(2, 'KPI calculations agreed', `${c.agreed} of ${c.measures} calculations agreed`, c.agreed, c.measures, '#todo/calcs', 'Calculations to agree')}
      ${step(3, 'Data sources confirmed', `${c.sourced} of ${c.kpis} KPIs have a source from their manager`, c.sourced, c.kpis, '#data', 'Data sources')}
      ${step(4, 'Monthly figures collected', mo ? `${mo.figures} of ${mo.expected} figures in for ${esc(mo.label)}` : 'No month opened yet', mo?.figures || 0, mo?.expected || 0, mo ? `#todo/figures/${mo.id}` : '#data/month', mo ? 'Figures missing' : 'Monthly figures')}
      ${step(5, 'Scores reviewed, scorecards done', mo ? `${mo.final} of ${cards} scorecards final for ${esc(mo.label)}` : 'Once the figures are in', mo?.final || 0, cards, mo ? `#todo/all/${mo.id}` : '#month', mo ? 'All scorecards' : 'Monthly scores')}
    </div>
    <h2>Departments</h2>
    ${deptTable(s.depts, mo)}`;
  bindSugDone();
}

// ---------- The lists behind the Overview's cards: scorecards not final / final, figures missing, calculations to agree ----------
const TODO_TABS = [['all', 'All scorecards'], ['notfinal', 'Scorecards not final'], ['final', 'Final scorecards'], ['figures', 'Figures missing'], ['calcs', 'Calculations to agree'], ['weights', 'Weights not at 100%']];
const NO_MONTH = t => t === 'calcs' || t === 'weights'; // lists about the JDs, not about a month
async function todoPage(tab, periodId) {
  const [s, periods] = await Promise.all([api('/api/summary'), api('/api/periods')]);
  const period = periods.find(p => p.id === periodId) || periods.find(p => p.id === s.month?.id) || periods[0];
  const list = period ? await api(`/api/periods/${period.id}/cards`) : [];
  const roles = s.depts.flatMap(d => d.roles.map(r => ({ ...r, dept: d.name })));
  // the figures still to come in, per role
  const byRole = [...list.reduce((m, p) => { const r = m.get(p.role_id) || { id: p.role_id, name: p.role, dept: p.dept, people: 0, figures: 0, expected: 0 }; r.people++; r.figures += p.figures; r.expected += p.expected; return m.set(p.role_id, r); }, new Map()).values()];
  const notFinal = list.filter(p => !p.rating), final = list.filter(p => p.rating), short = byRole.filter(r => r.figures < r.expected), toAgree = roles.filter(r => r.agreed < r.measures), badW = roles.filter(r => !r.ok);
  const count = { all: list.length, notfinal: notFinal.length, final: final.length, figures: short.reduce((a, r) => a + r.expected - r.figures, 0), calcs: toAgree.reduce((a, r) => a + r.measures - r.agreed, 0), weights: badW.length };
  const good = t => t === 'final' ? count.final > 0 : t === 'all' ? count.all > 0 && !count.notfinal : !count[t];
  const perRole = !['all', 'notfinal', 'final'].includes(tab); // a line per role, not per person
  const href = (t, p = period) => `#todo/${t}${p && !NO_MONTH(t) ? `/${p.id}` : ''}`;
  const figuresHref = r => `#manager/${encodeURIComponent(r.dept)}/figures/${period.id}`;
  // grouped by department, A–Z, with a heading each
  const grouped = (rows, draw) => [...new Set(rows.map(r => r.dept))].sort().map(d => `<section class="todo-dept" data-q="${esc(d.toLowerCase())}"><h2 class="role-h"><span>${esc(d)}</span><span class="dept-tag">${plural(rows.filter(r => r.dept === d).length, perRole ? 'role' : 'person', perRole ? 'roles' : 'people')}</span></h2>
    <div class="wrap"><table class="todo-table">${draw(rows.filter(r => r.dept === d).sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)))}</table></div></section>`).join('');
  const why = p => !sameAs100(p.roleWeight) ? `The role's KPI weights add up to ${pct(p.roleWeight)}, not 100% — <a href="#role/${p.role_id}">fix the weights →</a>`
    : `${p.expected - p.figures} of ${p.expected} ${p.expected === 1 ? 'figure' : 'figures'} missing${period.closed ? ' (month closed)' : ''}`;
  const card = p => `<a class="btn small ghost" href="#card/${period.id}/${p.role_id}/${p.id}">View scorecard</a>`;
  const who = p => `<td class="who" data-q="${esc(`${p.name} ${p.staff_no || ''} ${p.role}`.toLowerCase())}"><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}<div class="muted">${esc(p.role)}</div></td>`;
  // everyone at once: a summary line per department, then each person's score, rating and whether it is final
  const deptSum = d => { const ps = list.filter(p => p.dept === d), fin = ps.filter(p => p.rating), avg = fin.length ? fin.reduce((a, p) => a + p.earned, 0) / fin.length : null;
    return `<div class="dept-sum">${plural(ps.length, 'person', 'people')} · <b>${fin.length}</b> final${ps.length - fin.length ? ` · ${ps.length - fin.length} not final yet` : ''}${avg != null ? ` · average final score <b>${n1(avg)}</b> / 100` : ''}${bar(fin.length, ps.length)}</div>`; };
  const body = !period && !NO_MONTH(tab) ? `<div class="card">No month is open yet. ${can.hr() ? 'Add one on <a href="#month">Monthly Scores</a>.' : ''}</div>`
    : tab === 'all' ? (list.length ? grouped(list, rows => `<caption>${deptSum(rows[0].dept)}</caption><tr><th>Person</th><th>Status</th><th class="num">Score</th><th>Rating</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${p.rating ? '<span class="pill ok">✓ Final</span>' : `<span class="pill warn">Not final</span><div class="muted">${why(p)}</div>`}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${p.rating ? 100 : n1(p.withData)}</span>${p.rating ? '' : '<div class="muted">so far</div>'}</td>
        <td>${ratingPill(p.rating)}</td><td class="num">${card(p)}</td></tr>`).join('')}`)
        : `<div class="card muted">Nobody is scored in ${esc(period.label)} yet.</div>`)
    : tab === 'notfinal' ? (notFinal.length ? grouped(notFinal, rows => `<tr><th>Person</th><th>Why it isn't final</th><th class="num">Score so far</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td>${why(p)}${sameAs100(p.roleWeight) ? bar(p.figures, p.expected) : ''}</td>
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${n1(p.withData)}</span><div class="muted">provisional</div></td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end">${can.hr() && !period.closed && sameAs100(p.roleWeight) ? `<a class="btn small" href="${figuresHref(p)}">Add figures →</a>` : ''}${card(p)}</div></td></tr>`).join('')}`)
        : `<div class="hint good">✓ Every scorecard for ${esc(period.label)} is final.</div>`)
    : tab === 'final' ? (final.length ? grouped(final, rows => `<tr><th>Person</th><th class="num">Score</th><th>Rating</th><th></th></tr>${rows.map(p => `<tr>${who(p)}
        <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ 100</span></td><td>${ratingPill(p.rating)}</td><td class="num">${card(p)}</td></tr>`).join('')}`)
        : `<div class="card muted">No scorecard is final yet for ${esc(period.label)}. A scorecard is final once every figure is in and the role's weights add up to 100%.</div>`)
    : tab === 'figures' ? (short.length ? `${byRole.length > short.length ? `<p class="muted">${plural(byRole.length - short.length, 'role has', 'roles have')} all ${byRole.length - short.length === 1 ? 'its' : 'their'} figures in, so ${byRole.length - short.length === 1 ? 'it is' : 'they are'} not listed.</p>` : ''}
        ${grouped(short.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th class="num">People</th><th>Figures in</th><th class="num">Missing</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b></td>
        <td class="num">${r.people}</td><td>${r.figures} of ${r.expected}${bar(r.figures, r.expected)}</td><td class="num"><b>${r.expected - r.figures}</b></td>
        <td class="num">${period.closed ? '<span class="muted">Month closed</span>' : `<a class="btn small" href="${figuresHref(r)}">${can.hr() ? 'Add figures' : 'See figures'} →</a>`}</td></tr>`).join('')}`)}`
        : `<div class="hint good">✓ Every figure for ${esc(period.label)} is in.</div>`)
    : tab === 'weights' ? (badW.length ? grouped(badW.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th>What is wrong</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b><div class="muted">${r.file.startsWith('manual:') ? 'Typed in — no JD' : esc(r.file)}</div></td>
        <td>${r.issues.filter(i => i.level === 'error').map(i => `<div>✕ ${esc(i.text)}</div>`).join('')}</td><td class="num"><a class="btn small" href="#role/${r.id}">Open the role →</a></td></tr>`).join('')}`)
        : '<div class="hint good">✓ Every role\'s KPI weights add up to 100%.</div>')
    : (toAgree.length ? grouped(toAgree.map(r => ({ ...r, role: r.name })), rows => `<tr><th>Role</th><th>Agreed</th><th class="num">To agree</th><th></th></tr>${rows.map(r => `<tr><td class="who" data-q="${esc(r.name.toLowerCase())}"><b>${esc(r.name)}</b></td>
        <td>${r.agreed} of ${r.measures}${bar(r.agreed, r.measures)}</td><td class="num"><b>${r.measures - r.agreed}</b></td><td class="num"><a class="btn small" href="#role/${r.id}">Open the role →</a></td></tr>`).join('')}`)
        : `<div class="hint good">✓ All ${s.counts.measures} calculations are agreed.</div>`);
  const lead = { all: 'Everyone\'s scorecard for the month on one page, department by department: their score, rating, and whether it is final. Click View scorecard for the full card.',
    notfinal: 'Everyone whose scorecard is not final yet, and why. A scorecard is final once every figure is in and the role\'s KPI weights add up to 100%.',
    final: 'Everyone whose scorecard is final: every figure is in and their role\'s weights add up to 100%.',
    figures: 'The roles still waiting for monthly figures. Open a role\'s department to fill them in.',
    calcs: 'The roles with KPI calculations HR has not agreed yet. Open a role to check and agree them.',
    weights: 'The roles whose KPI weights do not add up to 100%. Nobody in them can get a final score until it is fixed — usually in the JD, then Replace the JD.' }[tab];
  $('#view').innerHTML = `${pageHead(esc(TODO_TABS.find(t => t[0] === tab)[1]), lead, `<div class="head-actions">${tab === 'all' && period ? `<a class="btn" href="#scores/${period.id}">Scores by KPI →</a>` : ''}<a class="btn ghost" href="#">← Back to the overview</a></div>`)}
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
async function deptsPage() {
  const s = await api('/api/summary'), c = s.counts;
  const open = jdMsg && jdMsg.dept === '' ? 'jd' : null; // the last import's result stays on show
  $('#view').innerHTML = `
    ${pageHead('Departments &amp; KPIs', 'Each department\'s roles and the KPIs read from their job descriptions. Open a department, then a role, to check its KPIs.',
      `<div class="head-actions"><button class="ghost hr-only" id="dScan">${ICON.refresh}Refresh JDs</button><a class="btn ghost" href="/api/export">${ICON.download}Export to Excel</a>
        <button class="ghost hr-only" id="dDept" aria-controls="addDeptBox">${ICON.plus}Add a department</button>
        <button class="ghost hr-only" id="dAdd" aria-controls="addRoleBox">${ICON.plus}Add a role</button><button class="hr-only" id="dImp" aria-controls="jdBox">${ICON.upload}Import JDs</button></div>`)}
    ${(() => { // the five indicators, all from the live counts: green when nothing is waiting, burnt orange / amber when something is
      // each one opens what it counts: a list, or (departments, roles) the table below
      const tile = (icon, n, label, sub, tone, href) => `<a class="ind ind-${tone}" href="${href}"${href === '#depts' ? ' data-jump="deptList"' : ''}><span class="ind-ico">${ICON[icon]}</span><span class="ind-n">${n}</span><span class="ind-t">${label}</span><span class="ind-s">${sub}</span></a>`;
      const wIss = c.roles - c.ok, toAgree = c.measures - c.agreed, noSrc = c.kpis - c.sourced;
      return `<div class="indicators">
        ${tile('building', s.depts.length, 'Departments loaded', `from the JD folder`, 'plain', '#depts')}
        ${tile('people', c.roles, 'Roles loaded', `${plural(c.kpis, 'KPI')} in total`, 'plain', '#depts')}
        ${tile(wIss ? 'scale' : 'check', wIss, 'KPI weight issues', wIss ? `${plural(wIss, 'role does', 'roles do')} not add up to 100%` : '✓ every role adds up to 100%', wIss ? 'bad' : 'ok', '#todo/weights')}
        ${tile('check', toAgree, 'Calculations to agree', `${c.agreed} of ${c.measures} agreed`, toAgree ? 'att' : 'ok', '#todo/calcs')}
        ${tile('db', noSrc, 'KPIs without a data source', `${c.sourced} of ${c.kpis} have one`, noSrc ? 'warn' : 'ok', '#data')}</div>`;
    })()}
    <section class="panel action-panel hr-only" id="addDeptBox" hidden aria-labelledby="adH">
      <div class="panel-head"><div><h2 id="adH">Add a department</h2><p class="muted">Give it a name, then add its roles: import their JDs, or type a role in if its JD is not written yet. The department shows in the list once it has its first role.</p></div>
        <button class="ghost small" data-close="addDeptBox">Close</button></div>
      <div class="nd-steps">
        <label class="field"><span><b>1.</b> Department name <span class="req">*</span></span><input id="ndName" placeholder="e.g. IT, Finance, Human Resources" style="min-width:280px" maxlength="80"></label>
        <div class="nd-two"><b><b>2.</b> Add its roles</b>
          <div class="nd-way"><label class="btn small">${ICON.upload}Import its JDs (Word)<input type="file" id="ndFiles" accept=".docx" multiple hidden></label>
            <span class="muted">Choose all its JDs at once — each JD becomes a role, with its KPIs read straight away.</span></div>
          <div class="nd-way"><span class="muted">or, no JD yet:</span><input id="ndRole" placeholder="Type a role, e.g. Systems Administrator" style="min-width:260px" maxlength="120"><button class="ghost small" id="ndRoleGo">Add this role</button></div>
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
    ${deptTable(s.depts, s.month)}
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
      ${saved.length ? `<b>✓ ${plural(saved.length, 'JD')} saved to ${esc(dept)} and read:</b><ul>${saved.map(s => `<li>${esc(s.title)} <span class="muted">· ${plural(s.kpis, 'KPI')}${s.kpis ? '' : ' — no KPI table found, check the JD'}</span></li>`).join('')}</ul>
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
  <div class="row swap-go"><button id="swGo">Replace the JD</button><button class="ghost" data-swx>Cancel</button></div></section>`;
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
        <button class="hr-only" id="dSwap" aria-controls="swapDept">${ICON.refresh}Replace JDs</button></div>`)}
    ${manageBar({ rename: d.name, what: 'department' })}
    <section class="panel action-panel hr-only" id="addRoleBox" hidden aria-labelledby="arH">
      <div class="panel-head"><div><h2 id="arH">Add a role to ${esc(d.name)} without a JD</h2><p class="muted">For a role whose JD is not written yet: you then type its KPIs in. When its JD is ready, open the role and click <b>Upload its JD</b>.</p></div>
        <button class="ghost small" data-close="addRoleBox">Close</button></div>
      ${addRoleForm(s.depts.map(x => x.name), d.name)}</section>
    ${jdImport([], d.name, { panel: true, open: impOpen && !swapOpen })}
    ${deptSwapPanel(d)}
    ${mo ? `<p class="muted role-month">Figures in and scorecards final are for <b>${esc(mo.label)}</b>.</p>` : ''}
    <div class="role-list">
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
  // Close: hides the panel and forgets what the last import or replacement said
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => {
    $(`#${b.dataset.close}`).hidden = true;
    if (b.dataset.close === 'jdBox') jdMsg = null;
    if (b.dataset.close === 'swapDept') deptSwap = null;
  });
  bindManage({
    onRename: async to => { await api(`/api/dept/${encodeURIComponent(d.name)}`, { method: 'PUT', body: { name: to } }); toast('Department renamed'); location.hash = deptHref(to); },
    onRemove: async () => {
      const c = await api(`/api/dept/${encodeURIComponent(d.name)}/counts`), jd = d.roles.some(r => !r.file.startsWith('manual:'));
      if (!await ask(`Remove the ${d.name} department?\n\nThis also removes ${whatGoes(c)}.${jd ? `\n\n${JD_KEEP}` : ''}`)) return;
      await api(`/api/dept/${encodeURIComponent(d.name)}`, { method: 'DELETE' }); toast(`${d.name} removed`); location.hash = '#depts';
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
    ${manageBar({ rename: r.manual ? r.name : null, what: 'role' })}
    ${jdSwap && jdSwap.roleId === r.id ? swapPanel(r, jdSwap) : ''}
    ${missing.length ? `<div class="hint bad"><b>KPI set-up incomplete:</b> ${missing.join('; ')}. Scores for this role are not final until this is fixed.</div>` : ''}
    <div class="checklist">
      <div class="${r.ok ? 'ok' : 'bad'}"><b>${r.ok ? '✓ ' : ''}${weightWords(r.total)}</b><span>${plural(r.kpis, 'KPI')}${r.ok ? '' : r.manual ? ' — add or edit KPIs below' : ' — the JD owner needs to fix the KPI table'}</span></div>
      <div class="${todo ? 'warn' : 'ok'}"><b>${todo ? `${all - todo} of ${all} calculations agreed` : `✓ All ${all} calculations agreed`}</b>
        <span>${todo ? `${todo} pending${notAgreed ? ` (${notAgreed} not agreed — with the manager)` : ''} — check each one below${todo > notAgreed ? '<span class="edit-only">, or <button class="small" id="agreeAll">Agree all</button></span>' : ''}` : 'Change one under "Details & edit"'}</span></div>
      <div class="${noSource ? 'warn' : 'ok'}"><b>${noSource ? `${r.kpis - noSource} of ${r.kpis} KPIs have a data source` : '✓ Every KPI has a data source'}</b>
        <span>${noSource ? 'The department manager chooses these on their manager view' : 'Change one under "Figures come from"'}</span></div>
    </div>
    ${r.issues.filter(i => !weightIssue(i)).length ? `<div class="hint"><b>Notes on this JD</b><ul class="issues">${r.issues.filter(i => !weightIssue(i)).map(i => `<li class="${i.level}">${esc(i.text)}</li>`).join('')}</ul></div>` : ''}
    ${r.kpiList.map(k => editingKpi === k.id ? kpiForm(k) : kpiCard(k, r.manual)).join('') || '<div class="card">No KPIs yet.</div>'}
    ${r.manual ? `<details class="add" id="addKpi" ${r.kpiList.length ? '' : 'open'}><summary>+ Add ${r.kpiList.length ? 'another' : 'a'} KPI
      <span class="muted">(${pct(Math.max(0, 100 - r.total))} of the weight is still free)</span></summary>${kpiForm(null)}</details>` : ''}
    ${peopleBlock(r)}`;
  bindPeople(r.id);
  bindSwap(r);
  bindManage({
    onRename: async to => { await api(`/api/role/${r.id}`, { method: 'PUT', body: { name: to } }); toast('Role renamed'); route(); },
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
// the saved figure (r) is already the person's own figure from their form (o): it was approved, or typed in the same
const sameAsOwn = (r, o) => !!r && !!o && o.value != null && Math.abs((r.value ?? NaN) - o.value) < 1e-9
  && (o.denominator == null || (r.numerator === o.numerator && r.denominator === o.denominator));
function figureNow(m, tr) {
  const g = f => { const i = tr.querySelector(`input[data-f="${f}"]`); return !i ? undefined : i.value.trim() === '' ? null : Number(i.value); };
  const num = g('numerator'), den = g('denominator');
  if (num === undefined) return { value: g('value') };
  if (num == null || den == null) return { value: null };
  return { value: den ? (isPct(m) ? 100 * num / den : num / den) : null, num, den };
}
// the result under the boxes while typing (and under a saved "count out of total"): the figure as it will be scored
function calcText(m, v, num, den) {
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
    : k.measures.some(m => m.status !== 'Agreed') ? '<span class="pill Suggested">Suggested — to agree</span>' : '<span class="pill Agreed">✓ Agreed</span>';
  return `<div class="kpi">
    <div class="head"><span class="kno">${k.no}</span><b>${esc(k.name)}</b>${state}<span class="w">${k.weight == null ? `<span class="pill bad">${esc(k.weight_text || 'no weight')}</span>` : `<small>Weight</small>${pct(k.weight)}`}</span></div>
    <div class="meta">
      <div class="line"><span class="lbl">Target</span><span>${esc(k.target) || '<i>none in the JD</i>'}</span></div>
      <div class="line"><span class="lbl">Worked out as</span><ul class="calc-sum">${k.measures.map(m => `<li><span>${esc(m.formula || m.name)} <span class="muted">· target ${targetOf(m)}</span>${hrNote(m)}${targetNote(k, m)}</span>
        <span class="row nowrap">${agreePill(m.status)}${agreeBtns(m)}</span></li>`).join('')
        || '<li class="muted">Nothing yet — open "Details &amp; edit" to add how it is worked out.</li>'}</ul></div>
    </div>
    ${sourceBar(k)}
    <details class="more" data-kpi="${k.id}"${open ? ' open' : ''}><summary>Details &amp; edit</summary>
      <div class="muted" style="padding:2px 14px 8px">In the JD — measurement: ${esc(k.measurement) || '—'} · evidence: ${esc(k.evidence) || '—'} · frequency: ${esc(k.frequency) || '—'}</div>
      <div class="wrap"><table>
        <tr><th>#</th><th>Measure</th><th>How to calculate</th><th>Target</th><th>How it is scored</th><th>Status</th><th></th></tr>
        ${k.measures.map(m => editing === m.id ? editRow(k, m) : viewRow(k, m)).join('') || '<tr><td colspan="7" class="muted">No measures.</td></tr>'}
      </table></div>
      <div class="foot row"><button class="ghost small" data-act="add" data-id="${k.id}">+ Add measure</button><button class="ghost small" data-act="resuggest" data-id="${k.id}">Suggest again</button>
        ${manual ? `<button class="ghost small" data-act="kpiedit" data-id="${k.id}" style="margin-left:auto">Edit KPI</button><button class="ghost small" data-act="kpidel" data-id="${k.id}">Delete KPI</button>` : ''}</div>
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
    <button class="ghost small" data-act="cancel" data-id="${m.id}">Cancel</button><button class="ghost small" data-act="del" data-id="${m.id}" style="margin-left:auto">Delete measure</button></div></td></tr>`;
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
  if (unit === '%' && t <= 100) return `For example: ${at(73)} earns 73% of the points and ${at(100)} earns all of them — the score is the actual % itself (the ${r(t)}% target shows whether it was met).`;
  return `For example: ${at(t)} or more earns all the points; ${at(t * 0.9)} earns 90% of them (${r(t * 0.9)} ÷ ${r(t)}).`;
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
  <label class="field">Role<select id="selR">${roles.filter(r => r.dept === dept).map(r => `<option value="${r.id}"${r.id === roleId ? ' selected' : ''}>${esc(r.name)}${r.people ? ` (${plural(r.people, 'person', 'people')})` : ' (nobody yet)'}</option>`).join('')}</select></label>
  <details class="inline hr-only"><summary>+ Add a month</summary><input type="month" id="newP" aria-label="Month to add"> <button class="small" id="addP">Add</button></details>
  ${!cur ? '' : cur.closed ? `<span class="pill closed" title="Closed ${esc(when(cur.closed_at))}">🔒 Closed</span>${can.admin() ? '<button class="ghost small" id="reopenP">Reopen this month</button>' : ''}`
    : '<span class="month-acts hr-only"><button class="small" id="closeP" title="Save everyone\'s scorecard for this month as it is now">🔒 Close this month</button><button class="ghost small danger" id="delP">Delete this month</button></span>'}</div>`;
};
function bindPickers(base, { periods, periodId, roleId, roles }) {
  if ($('#delP')) $('#delP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    if (!await ask(`Delete ${p.label}?\n\n${p.figures ? `Its ${plural(p.figures, 'figure')} (all departments) will be deleted too, and the scores worked out from them.` : 'No figures have been entered for it.'}`)) return;
    try { await api(`/api/periods/${periodId}`, { method: 'DELETE' }); toast(`${p.label} deleted`); location.hash = `${base}//${roleId || ''}`; } catch (e) { fail(e); }
  };
  // closing saves every scorecard as it is now; the dialog says how far the month has got first
  if ($('#closeP')) $('#closeP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    try {
      const g = await api(`/api/periods/${periodId}/progress`), missing = g.expected - g.figures;
      const state = g.people ? `${g.final} of ${plural(g.people, 'scorecard')} ${g.final === 1 ? 'is' : 'are'} final.${g.notFinal ? ` ${g.notFinal} ${g.notFinal === 1 ? 'is' : 'are'} not final (${plural(missing, 'figure')} still missing) and will be saved as they are.` : ''}`
        : 'Nobody has been scored for this month yet.';
      if (!await ask(`Close ${p.label}?\n\n${state}\n\nClosing saves everyone's scorecard as it is now:\n• figures and evidence for ${p.label} can no longer be changed\n• a new JD, new weights or someone moving role later will not change ${p.label}'s scores\n• everyone can still look back at their ${p.label} scorecard\n\nOnly an administrator can reopen it.`)) return;
      const r = await api(`/api/periods/${periodId}/close`, { method: 'POST' });
      toast(`${r.label} closed — ${plural(r.people, 'scorecard')} saved`); route();
    } catch (e) { fail(e); }
  };
  if ($('#reopenP')) $('#reopenP').onclick = async () => {
    const p = periods.find(x => x.id === periodId);
    if (!await ask(`Reopen ${p.label}?\n\nThe scorecards saved when it was closed are thrown away. Its scores are worked out again from today's JDs, weights and people, and figures and evidence can be changed again.\n\nClose it again when the changes are done.`)) return;
    try { await api(`/api/periods/${periodId}/reopen`, { method: 'POST' }); toast(`${p.label} reopened`); route(); } catch (e) { fail(e); }
  };
  $('#selP').onchange = e => { location.hash = `${base}/${e.target.value}/${roleId || ''}`; };
  $('#selR').onchange = e => { location.hash = `${base}/${periodId || ''}/${e.target.value}`; };
  // a department opens its first role that has people (or its first role)
  $('#selD').onchange = e => { const rs = roles.filter(r => r.dept === e.target.value); location.hash = `${base}/${periodId || ''}/${(rs.find(r => r.people) || rs[0]).id}`; };
  $('#addP').onclick = async () => {
    try { const p = await api('/api/periods', { method: 'POST', body: { month: $('#newP').value } }); location.hash = `${base}/${p.id}/${roleId || ''}`; } catch (e) { fail(e); }
  };
}

// ---------- Data & Sources: one page (where figures come from). Each department's monthly figures are on its own monthly page. ----------
const dataTabs = () => pageHead('Data &amp; Sources', 'Where each KPI\'s figures come from. Each department\'s figures for the month are submitted on its monthly page — open it from the table below.');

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
    <label class="field">Work email<input name="email" type="email" value="${esc(p.email || '')}" placeholder="for signing in with a code" style="min-width:230px"></label>
    <label class="field">Reports to<input name="boss" list="bossList" value="${esc(bossLabel(editingPerson.people.find(x => x.id === editingPerson.people.find(y => y.id === p.id)?.reports_to)))}" placeholder="Their manager — type a name" style="min-width:220px"></label>
    <datalist id="bossList">${editingPerson.people.filter(x => x.id !== p.id).map(x => `<option value="${esc(bossLabel(x))}">`).join('')}</datalist>
    <label class="field">KPI role<select name="role_id"><option value="">— No KPI role yet —</option>${depts.map(d => `<optgroup label="${esc(d)}">${editingPerson.roles.filter(x => x.dept === d).map(x => `<option value="${x.id}"${x.id === roleId ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}</select></label>
    <button class="small" id="peSave" data-id="${p.id}">Save</button><button class="ghost small" id="peX">Cancel</button></div>
    <div class="muted" style="margin-top:4px">Changing the role moves them. Figures already entered stay with them. <b>Reports to</b> is their manager: their manager (and everyone above) can see their scores. Leave it empty for the top of the line.</div></td></tr>`;
};
function peopleBlock(r) {
  return `<h2 id="people">People in this role <span class="muted">· ${r.people.length}</span></h2>
    <div class="wrap"><table>${r.people.map(p => editingPerson && editingPerson.id === p.id ? personForm(p, r.id) : `<tr><td><b>${esc(p.name)}</b>${p.staff_no ? ` <span class="muted">${esc(p.staff_no)}</span>` : ''}</td>
      <td class="num"><div class="row nowrap" style="justify-content:flex-end"><button class="ghost small" data-pedit="${p.id}">Edit</button><button class="ghost small" data-rm="${p.id}">Remove from this role</button></div></td></tr>`).join('') ||'<tr><td class="muted">Nobody yet — add the first person below. Only people listed here are scored each month.</td></tr>'}</table></div>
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
    if (!await ask(roleId ? 'Remove this person from the role? Their figures stay saved, but they will no longer be scored.' : 'Remove this person? Their figures stay saved, but they will no longer be scored. Importing the staff list again brings them back if they are on it.')) return;
    try { await api(`/api/employee/${b.dataset.rm}`, { method: 'DELETE' }); toast(roleId ? 'Removed from the role' : 'Removed'); route(); } catch (e) { fail(e); }
  });
}

// one file sent to the server, reporting how much has gone up so far (fetch can't, so this uses XMLHttpRequest).
// Errors read the same as send(): the server's own message, or a plain one when the answer isn't JSON.
let uploading = 0; // files going up now: leaving the page would stop them
function sendWithProgress(url, f, onProgress) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('POST', url);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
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
  const s = await api(`/api/month?period=${periodId}&role=${roleId}${ME.role === 'manager' ? '&entry=1' : ''}`);
  if (opts.only) s.people = s.people.filter(p => opts.only.includes(p.id)); // "Reports to you directly": just those people
  const again = justSaved => collectPanel(el, periodId, roleId, { ...opts, justSaved, failed: null });
  const isAuto = m => !!s.sources[m.source_key];
  const ms = s.kpis.flatMap(k => k.measures.map(m => ({ ...m, k })));
  // how many KPIs fall under each tab of My team's figures (figures / evidence are parts of pending)
  const counted = (pending, done, figures = 0, evidence = 0) => {
    Object.assign(el.dataset, { pending, done, figures, evidence });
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
    const fields = (own ? r.denominator != null : ['percent', 'trend'].includes(m.kind))
      ? `<input data-f="numerator" type="number" step="any" placeholder="count" aria-label="${lbl}: count" value="${own ? r.numerator ?? '' : ''}"> <span class="muted">out of</span> <input data-f="denominator" type="number" step="any" placeholder="total" aria-label="${lbl}: out of" value="${own ? r.denominator ?? '' : ''}">`
      : `<input data-f="value" type="number" step="any" placeholder="${m.kind === 'check' ? '1 = yes, 0 = no' : 'number'}" aria-label="${lbl}: number" value="${own ? r.value ?? '' : ''}">${m.unit ? `<span class="unit">${esc(m.unit)}</span>` : ''}`;
    const tag = !r ? '<span class="pill warn">Still to fill</span>' : typedOver ? '<span class="pill warn">Typed in — replacing the helpdesk number</span>' : isAuto(m) ? '<span class="pill ok">Counted from the helpdesk</span>'
      : /^From Excel/.test(r.entered_by || '') ? '<span class="pill ok">From the sheet</span>' : '<span class="pill ok">✓ Saved</span>';
    // a saved figure is shown locked, as text; Edit opens the boxes again and Cancel puts the saved figure back
    const view = own ? `<div class="fig-view${r.denominator != null ? ' ratio' : ''}">${r.denominator != null ? `<b>${n1(r.numerator)}</b> <span class="muted">out of</span> <b>${n1(r.denominator)}</b>` : `<b>${m.kind === 'check' ? (r.value ? 'Yes' : 'No') : n1(r.value)}</b>${m.kind !== 'check' && m.unit ? ` <span class="muted">${esc(m.unit)}</span>` : ''}`}</div>` : '';
    // what the person put on their own figures form (People → Own figures forms): a guide only, the manager types the real figure
    const o = p.own && p.own[m.id];
    // Approve copies it into the real figure (the same save as typing it in); once the saved figure is the same, it says Approved
    const ownFig = !o ? '' : `<div class="own-fig">📝 ${esc(p.name.split(' ')[0])}'s own figure: ${o.value == null ? '<span class="muted">none, only a comment</span>'
      : o.denominator != null ? `<b>${n1(o.numerator)}</b> out of <b>${n1(o.denominator)}</b> = ${n1(o.value)}${unitOf(m)}` : m.kind === 'check' ? `<b>${o.value ? 'Yes' : 'No'}</b>` : `<b>${n1(o.value)}</b>${unitOf(m)}`}${o.note ? ` <span class="muted">— “${esc(o.note)}”</span>` : ''}
      ${o.value == null ? '' : sameAsOwn(r, o) ? ' <span class="pill ok">✓ Approved</span>' : ` <button class="small" data-approve="${key}">✓ Approve</button>`}</div>`;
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
        <div class="ev-file"><a href="/api/evidence/${e.id}/file" target="_blank" rel="noopener">${esc(e.file_name)}</a>
          <span class="muted">${fileSize(e.size)} · added by ${esc(e.uploaded_by || '')}, ${new Date(e.uploaded_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></div>
        <button class="ghost small rm" data-evdel="${e.id}" aria-label="Remove ${esc(e.file_name)}">Remove</button></li>`;
    const attach = (who, word, lbl) => `<label class="btn small${who ? ' ghost' : ''}">📎 ${word}<input type="file" multiple data-ev="${k.id}" data-evp="${who}" accept="${EV_ACCEPT}" hidden aria-label="${lbl}"></label>`;
    const without = s.people.filter(p => !forAll.length && !list.some(e => e.employee_id === p.id)).length;
    return `<div class="evid${list.length ? ' has' : ' none'}">
      <div class="ev-top"><span class="ev-title">Evidence</span><span class="ev-why">The document each person's figures were taken from, so nobody has to guess them.</span>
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
        <span class="muted">PDF, Excel, Word, PowerPoint, CSV, email, a photo or a .zip of several · up to ${EV_MAX_MB} MB each (photos are made smaller for you)</span></div></div></div>`;
  };
  let done = 0, figGaps = 0, evGaps = 0;
  const states = []; // per KPI, for the "jump to a KPI" row: done / evidence (figures in, no document yet) / figures (some missing)
  const cards = s.kpis.map(k => {
    const kms = ms.filter(m => m.k.id === k.id), kind = kms.some(isAuto) ? 'auto' : k.data_from === 'excel' && LIVE.excel ? 'excel' : 'typed';
    const of = kms.length * s.people.length, n = filled(kms), over = kind === 'auto' ? kms.reduce((a, m) => a + overridden(m), 0) : 0;
    const needsEv = kind !== 'auto', evIn = evOf(k).length > 0, complete = n === of && (!needsEv || evIn);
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
    const state = complete ? 'done' : n === of ? 'evidence' : 'figures';
    states.push({ k, state, word: complete ? 'done' : n === of ? 'figures in, evidence missing' : `${of - n} of ${of} figures still to fill` });
    return `<section class="todo-k ${complete ? 'ok' : n === of ? 'evwait' : 'warn'}" id="k-${roleId}-${k.id}" data-state="${complete ? 'done' : 'pending'}"${figGap ? ' data-fig="1"' : ''}${evGap ? ' data-evgap="1"' : ''}>
      <div class="top"><span class="kno">${k.no}</span><h3 class="k-name">${esc(k.name)}</h3>${k.weight != null ? `<span class="k-w">weight ${n1(k.weight)}</span>` : ''}
        ${complete ? '<span class="pill ok">✓ Done</span>' : n === of ? '<span class="pill warn ev">Figures in — attach the evidence</span>' : `<span class="pill warn">${of - n} of ${of} still to fill</span>`}</div>
      <dl class="kv"><dt>Figures come from</dt><dd>${comes}</dd><dt>What to do</dt><dd>${todo}</dd></dl>
      ${summary}${over ? `<div class="hint">⚠ ${plural(over, 'number')} typed in by hand instead of the helpdesk count — open "See the numbers" below.</div>` : ''}
      ${kind === 'typed' ? kms.map(table).join('') : `<details class="more"${over ? ' open' : ''}><summary>See the numbers${kind === 'auto' ? ', or type one in if the helpdesk is down' : ', or type one in'}</summary>${kms.map(table).join('')}</details>`}
      ${needsEv ? evBlock(k) : ''}
    </section>`;
  }).join('');
  // own figures (from the people's own figures forms) not approved yet: "Approve all" at the top of the role
  const toApprove = s.people.flatMap(p => ms.filter(m => p.own?.[m.id]?.value != null && !sameAsOwn(p.results[m.id], p.own[m.id])).map(m => ({ p, m })));
  const approveBar = !toApprove.length ? '' : `<div class="approve-bar">📝 <span><b>${[...new Set(toApprove.map(x => x.p.name.split(' ')[0]))].map(esc).join(', ')}</b> filled in ${plural(toApprove.length, 'own figure')} on their form, not approved yet.</span>
    <button class="small" data-approveall>✓ Approve all ${toApprove.length}</button><span class="muted">Each one is saved as their figure. You can still change any of them afterwards with Edit.</span></div>`;
  // numbers typed in other rows but not saved yet are kept when the panel is drawn again (e.g. after one row is saved)
  const typed = [...el.querySelectorAll('tr.dirty[data-row]')].map(tr => [tr.dataset.row, [...tr.querySelectorAll('input[data-f]')].map(i => [i.dataset.f, i.value])]);
  const STATE_WORD = { done: 'Done', evidence: 'Evidence missing', figures: 'Figures missing' };
  el.innerHTML = `
    <div class="todo-head">
      <div class="th-prog">${done === s.kpis.length ? `<span class="pill ok">✓ All done for ${month} (${plural(s.kpis.length, 'KPI')})</span>` : `<span><b>${done} of ${s.kpis.length} KPIs done</b> <span class="muted">for ${month}</span></span>${bar(done, s.kpis.length)}`}</div>
      <div class="k-index" role="group" aria-label="Jump to a KPI">${states.map(x => `<button type="button" class="link kdot ${x.state}" data-jump="k-${roleId}-${x.k.id}" title="KPI ${x.k.no}: ${esc(x.k.name)} (${x.word})" aria-label="KPI ${x.k.no}, ${x.word}">${x.k.no}</button>`).join('')}
        <span class="k-key"><i class="kdot-key figures"></i>${STATE_WORD.figures} <i class="kdot-key evidence"></i>${STATE_WORD.evidence} <i class="kdot-key done"></i>${STATE_WORD.done}</span></div>
      <div class="th-who muted">Scored this month: ${s.people.map(p => esc(p.name)).join(', ')} · ${can.hr() ? `<a href="#role/${roleId}">change who is listed</a>` : 'HR keeps this list'}</div></div>
    ${lastUpload && lastUpload.roleId === roleId ? lastUpload.html : ''}
    ${approveBar}
    <div class="tab-empty for-pending">✓ Nothing pending for this role: every KPI is done for ${month}.</div>
    <div class="tab-empty for-done">No KPI is done yet for this role this month.</div>
    ${cards}`;
  counted(s.kpis.length - done, done, figGaps, evGaps);
  // a closed month: everything shows, nothing can be changed (the server refuses changes too)
  el.classList.toggle('is-closed', !!s.period.closed);
  // a closed month, or a preview (nothing can be saved): the boxes and buttons are switched off, so nothing can be typed in and lost
  if (s.period.closed || ME.preview) el.querySelectorAll('input, select, textarea, button:not(.kdot)').forEach(x => { x.disabled = true; if (ME.preview) x.title = 'This is a preview, so nothing can be entered'; });
  el.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => {
    const k = document.getElementById(b.dataset.jump); if (!k) return;
    if (!k.offsetParent) document.querySelector(`[data-ftab="${k.dataset.state}"]`)?.click(); // on the other tab: switch to it first
    k.scrollIntoView({ behavior: 'smooth', block: 'start' }); k.querySelector('input:not([hidden]), button')?.focus({ preventScroll: true });
  });

  for (const [key, vals] of typed) {
    const tr = key !== opts.justSaved && el.querySelector(`tr[data-row="${key}"]`); if (!tr) continue;
    tr.classList.add('dirty'); tr.classList.remove('locked'); for (const [f, v] of vals) { const i = tr.querySelector(`input[data-f="${f}"]`); if (i) i.value = v; }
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
    const tr = b.closest('tr'); tr.classList.remove('locked'); tr.querySelector('input[data-f]')?.focus();
  });
  el.querySelectorAll('[data-fcancel]').forEach(b => b.onclick = () => {
    const tr = b.closest('tr'); tr.querySelectorAll('input[data-f]').forEach(i => { i.value = i.defaultValue; });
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
    const files = [...e.target.files], who = inp.dataset.evp;
    if (!files.length) return;
    const got = [], btns = [...el.querySelectorAll('[data-ev]')], line = document.createElement('div');
    line.className = 'ev-up'; line.setAttribute('role', 'status'); inp.closest('label').after(line);
    const busy = on => btns.forEach(x => { x.disabled = on; x.closest('label').classList.toggle('busy', on); });
    const mb = n => (n / 1048576).toFixed(1);
    busy(true); uploading++;
    try {
      for (const [i, raw] of files.entries()) {
        const of = files.length > 1 ? ` (${i + 1} of ${files.length})` : '';
        line.innerHTML = `<span>Getting ${esc(raw.name)} ready${of}…</span>`;
        const f = await shrinkPicture(raw);
        if (f.size > EV_MAX_MB * 1024 * 1024) throw new Error(`${f.name} is over ${EV_MAX_MB} MB. Save a smaller copy (e.g. a PDF of the relevant pages) and attach that.`);
        await sendWithProgress(`/api/evidence?period=${periodId}&role=${roleId}&kpi=${inp.dataset.ev}${who ? `&employee=${who}` : ''}&name=${encodeURIComponent(f.name)}`, f, (sent, total) => {
          const pc = Math.floor(100 * sent / total);
          line.innerHTML = sent < total
            ? `<span>Uploading <b>${esc(f.name)}</b>${of}… ${pc}% · ${mb(sent)} of ${mb(total)} MB — keep this page open</span><progress max="100" value="${pc}"></progress>`
            : `<span>Saving <b>${esc(f.name)}</b>${of}…</span><progress max="100" value="100"></progress>`;
        });
        got.push(f.name);
      }
      const p = s.people.find(x => x.id === +who);
      toast(`Attached ${got.length === 1 ? got[0] : plural(got.length, 'file')} ${p ? `for ${p.name}` : 'for everyone in this role'}`);
    } catch (err) { fail(err); }
    uploading--; busy(false); line.remove();
    if (got.length) again(); else e.target.value = '';
  });
  el.querySelectorAll('[data-evdel]').forEach(b => b.onclick = async () => {
    if (!await ask('Remove this evidence file? It is kept on record (with who removed it), but no longer counts for this KPI.')) return;
    try { await api(`/api/evidence/${b.dataset.evdel}`, { method: 'DELETE' }); toast('Evidence removed'); again(); } catch (e) { fail(e); }
  });
  // Approve: their own figure becomes the real one — saved exactly as if it had been typed into the boxes
  const approveBody = (p, m) => { const o = p.own[m.id];
    return { period: periodId, employee: p.id, measure: m.id, ...(o.denominator != null ? { numerator: o.numerator, denominator: o.denominator } : { value: o.value }),
      evidence_ref: `From ${p.name.split(' ')[0]}'s own figures form${o.note ? `: ${o.note}` : ''}`.slice(0, 300) }; };
  el.querySelectorAll('[data-approve]').forEach(b => b.onclick = async () => {
    const [emp, mea] = b.dataset.approve.split(':'), p = s.people.find(x => x.id === +emp), m = ms.find(x => x.id === +mea);
    b.disabled = true;
    try { await api('/api/month/result', { method: 'PUT', body: approveBody(p, m) }); toast(`Approved — saved as ${p.name.split(' ')[0]}'s figure`); again(b.dataset.approve); } catch (e) { b.disabled = false; fail(e); }
  });
  el.querySelectorAll('[data-approveall]').forEach(b => b.onclick = async () => {
    b.disabled = true; let n = 0;
    for (const { p, m } of toApprove) {
      try { await api('/api/month/result', { method: 'PUT', body: approveBody(p, m) }); n++; }
      catch (e) { fail(e); break; }
    }
    toast(`${plural(n, 'figure')} approved`); again();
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
  const head = ME.role === 'manager' ? `${myHead('My team\'s scores', 'scores', 'Your own score and the scores of everyone below you, for the month. Pick a role below; click a person to see how their score was worked out, or open their printable scorecard.')}
    ${teamSplit() ? `<div class="card filters scope-bar">${whoSwitch(`#team/scores/${periodId || ''}`, `#month/${periodId || ''}/${roleId || ''}`, true, 'Whose scores to show')}</div>` : ''}
    ${pickers(pr)}` : `${pageHead('Monthly Scores', `Each person's score, how it was worked out, and their printable scorecard. Figures come in on <a href="#data/month/${periodId || ''}/${roleId || ''}">the department's monthly figures page</a>.`, `<div class="head-actions">${can.view() ? `<a class="btn ghost" href="#todo/all/${periodId || ''}">All scorecards (summary) →</a>` : ''}${monthChip(label)}</div>`)}
    ${pickers(pr)}`;
  if (!periodId || !roleId) { $('#view').innerHTML = head + `<div class="card">${can.hr() ? 'No month is open yet. Use <b>+ Add a month</b> above to start.' : 'HR has not opened a month yet.'}</div>`; return bindPickers('month', pr); }
  const s = await api(`/api/month?period=${periodId}&role=${roleId}`);
  const final = s.people.filter(p => p.rating).length;
  const gaps = s.people.reduce((a, p) => a + s.kpis.reduce((b, k) => b + k.measures.filter(m => !p.results[m.id]).length, 0), 0);
  $('#view').innerHTML = head + closedNote(s.period) + `
    ${s.people.length ? `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(s.people.length, 'person', 'people')} · click to list them`, final === s.people.length)}
      ${statCard({ filter: 'notfinal' }, s.people.length - final, 'Not final', 'missing figures or weights · click to list them', final === s.people.length)}
      ${statCard(gaps && !s.period.closed ? `#data/month/${periodId}/${roleId}` : null, gaps, 'Figures missing', !gaps ? 'all in' : s.period.closed ? 'month closed' : 'add them →', !gaps)}
      ${statCard(can.hr() ? `#role/${roleId}` : null, pct(s.roleWeight), 'KPI weights', sameAs100(s.roleWeight) ? 'complete' : `${pct(100 - s.roleWeight)} unallocated${can.hr() ? ' →' : ''}`, sameAs100(s.roleWeight))}
    </div>${filterNote}` : ''}
    ${s.roleWeight < 100 ? `<div class="hint">⚠ This role's KPI weights only add up to ${n1(s.roleWeight)}%, so nobody in it can get a final rating yet. <a href="#role/${roleId}">See the role →</a></div>` : ''}
    ${s.people.length ? `<div class="muted" style="margin:10px 0 6px">Click a person (or press Enter on their row) to see how their score was worked out.</div>${summaryTable(s)}`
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

function summaryTable(s) {
  return `<div class="wrap"><table class="sum">
    <tr><th>Person</th>${s.kpis.map(k => `<th class="num">${k.no}. ${esc(k.name)}<div class="muted-h">weight ${n1(k.weight)}</div></th>`).join('')}
      <th class="num">Total</th><th>Status</th><th>Rating</th><th></th></tr>
    ${s.people.map(p => `<tr class="click${isOpen(p.id) ? ' opened' : ''}" data-person="${p.id}" data-final="${p.rating ? 1 : 0}" tabindex="0" aria-expanded="${isOpen(p.id)}"><td><span class="caret" aria-hidden="true">${isOpen(p.id) ? '▾' : '▸'}</span> <b>${esc(p.name)}</b></td>
      ${s.kpis.map(k => { const x = p.kpis[k.id]; return `<td class="num">${x ? `<b>${n1(x.weighted_score)}</b> <span class="muted">/ ${n1(k.weight)}</span>` : '<span class="pill warn">no figure</span>'}</td>`; }).join('')}
      <td class="num"><b>${n1(p.earned)}</b> <span class="muted">/ ${n1(p.withData)}</span>${!p.complete && p.ofAvailable != null ? '<div class="muted">provisional</div>' : ''}</td>
      <td>${p.rating ? '<span class="pill ok">Final</span>' : `<span class="pill warn">Not final</span><div class="muted">${n1(p.withData)} of 100 weight has figures</div>`}</td>
      <td>${p.rating ? ratingPill(p.rating) : '<span class="muted">Not rated yet</span>'}</td>
      <td class="num"><a class="btn small ghost" href="#card/${s.period.id}/${s.role.id}/${p.id}">View scorecard</a></td></tr>
      ${isOpen(p.id) ? `<tr class="detail" data-final="${p.rating ? 1 : 0}"><td colspan="${s.kpis.length + 5}">${personDetail(s, p)}</td></tr>` : ''}`).join('')}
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

// a percentage where higher is better (target up to 100%) scores the actual % itself, as in the v_measure_scores view
const actualPct = m => m.unit === '%' && m.direction !== '<=' && m.scoring !== 'met' && +m.target <= 100;
// the calculation in words, matching the database views
function workingOf(m, r) {
  const t = m.target, v = r.value, u = unitOf(m);
  const actual = r.denominator != null ? `${n1(r.numerator)} ÷ ${n1(r.denominator)}${u === '%' ? ' × 100' : ''} = ${n1(v)}${u}` : `${n1(v)}${u}`;
  let score;
  if (m.scoring === 'met') score = (m.direction === '<=' ? v <= t : v >= t) ? `target ${SIGN[m.direction]} ${t}${u} met → 100%` : `target ${SIGN[m.direction]} ${t}${u} missed → 0%`;
  else if (m.direction === '<=') score = v <= t ? `at or under ${t}${u} → 100%` : `over target: ${t} ÷ ${n1(v)} = ${n1(r.score)}%`;
  else if (actualPct(m)) score = `score = the actual % → ${n1(r.score)}%${v >= t ? ` (target ${SIGN[m.direction]} ${t}% met)` : ` (target ${SIGN[m.direction]} ${t}% missed)`}`;
  else score = v >= t ? `at or above ${t}${u} → 100%` : `${n1(v)} ÷ ${t} = ${n1(r.score)}%`;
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
    <div><b>4. Score</b><span>a % scores itself: 89.1% → 89.1%; other figures: actual ÷ target, max 100%</span></div>
    <div><b>5. Points</b><span>KPI score × weight: 89.1% × 30 = 26.7</span></div>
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
  <p><b>3. Score.</b> The database views turn each result into a score: a percentage where higher is better = the actual % itself (73% → 73%); other higher-is-better figures = actual ÷ target (max 100%); lower-is-better = 100% at or under target, otherwise target ÷ actual; met / not met = 100% or 0%.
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
    <div class="row noprint" style="margin-bottom:10px;align-items:end">${mine ? `<label class="field">Month<select id="myP">${mine.periods.map(x => `<option value="${x.id}"${x.id === periodId ? ' selected' : ''}>${esc(x.label)}${x.closed ? " · closed" : ""}</option>`).join('')}</select></label>` : `<a class="muted" href="#month/${periodId}/${roleId}">← Monthly Scores</a>`}
      <button id="print" style="margin-left:auto">Print / save as PDF</button></div>
    <div class="noprint">${closedNote(s.period)}</div>
    <div class="scorecard">
      <div class="sc-conf">Confidential — for the employee, their line manager and HR only</div>
      <div class="sc-head"><img src="logo.png" alt=""><div><b>Savanna Fibre (Kenya) Limited</b><div class="sc-title">Monthly KPI Scorecard · ${esc(s.period.label)}</div></div>
        <div class="sc-total">${p.rating ? ratingPill(p.rating) : '<div class="sc-flag">Provisional — not final</div>'}<span>${n1(p.earned)}</span><small>points out of ${n1(p.withData)} available</small></div></div>
      <table class="sc-info">
        <tr><th>Name</th><td>${esc(p.name)}</td><th>Month</th><td>${esc(s.period.label)}</td></tr>
        <tr><th>Role</th><td>${esc(s.role.name)}</td><th>Department</th><td>${esc(s.role.dept)}</td></tr>
        <tr><th>Staff no.</th><td>${esc(p.staff_no || '—')}</td><th>Reports to</th><td>${p.reports_to ? `${esc(p.reports_to.name)}${p.reports_to.role ? `<div class="muted">${esc(p.reports_to.role)}</div>` : ''}` : '—'}</td></tr>
        <tr><th>Rating</th><td colspan="3">${p.rating ? `<b>Level ${p.rating.level} of 5 — ${esc(p.rating.label)}</b>`
          : `Not final — ${n1(p.withData)} of 100 weight has data so far${p.ofAvailable != null ? ` (${n1(p.ofAvailable)}% on those KPIs)` : ''}`}</td></tr>
      </table>
      <table class="sc-kpis">
        <tr><th>#</th><th>KPI</th><th class="num">Weight</th><th>Measure</th><th class="num">Target</th><th class="num">Actual</th><th class="num">Score</th><th class="num">Points</th></tr>
        ${rows}
        <tr class="tot"><td colspan="7">Total points</td><td class="num">${n1(p.earned)}</td></tr>
      </table>
      <table class="sc-scale" aria-label="SFKL rating scale"><tr>${s.levels.map(l => `<td class="${p.rating && p.rating.level === l.level ? 'on' : ''}"><span class="rate r${l.level}">L${l.level}</span> ${esc(l.label)}<small>${l.min}${l.level === 5 ? ' and above' : '+'}</small></td>`).join('')}</tr></table>
      ${(() => { // the documents behind this person's figures (those for everyone in the role, and their own), KPI by KPI —
        // including the KPIs with none yet, by name; a KPI counted by a system needs no document
        const ev = (s.evidence || []).filter(e => !e.employee_id || e.employee_id === p.id);
        const auto = k => k.measures.some(m => s.sources?.[m.source_key]), has = k => ev.some(e => e.kpi_id === k.id);
        const need = s.kpis.filter(k => !auto(k)), without = need.filter(k => !has(k));
        return `<div class="sc-ev"><b>Evidence attached</b> <span class="muted">· ${without.length ? `${need.length - without.length} of ${plural(need.length, 'KPI')} have evidence` : '✓ every KPI has evidence'}</span>
          <ul class="ev-list">${s.kpis.map(k => `<li><span class="ev-k">${k.no}. ${esc(k.name)}</span>${has(k)
            // an employee is told only that there is evidence: the files are for managers, HR and management
            ? !ev.some(e => e.kpi_id === k.id && !e.hidden) ? '<span class="ev-yes">✓ Evidence attached</span>'
            : ev.filter(e => e.kpi_id === k.id && !e.hidden).map(e => `<a href="/api/evidence/${e.id}/file" target="_blank" rel="noopener">${esc(e.file_name)}</a>`).join(', ')
            : auto(k) ? '<span class="muted">Counted by the system — no document needed</span>'
            : '<span class="ev-none">✕ No evidence attached</span>'}</li>`).join('')}</ul></div>`;
      })()}
      ${missing.length ? `<p class="muted">No data this month for: ${missing.map(k => `${k.no}. ${esc(k.name)}`).join(', ')}.</p>` : ''}
      <p class="muted">Score: a percentage where higher is better = the actual % itself (73% → 73%); other higher-is-better figures = actual ÷ target (max 100%); lower-is-better = 100% at or under target, else target ÷ actual; met / not met = 100% or 0%.
        Points = KPI score × weight. Rating (SFKL 5-point): ${s.levels.map(l => `L${l.level} ${l.min}+`).join(' · ')}.
        ${SYSTEMS && s.imported ? `Helpdesk figures as imported on ${new Date(s.imported).toLocaleString('en-GB')}.` : ''}</p>
      <div class="sc-box"><b>Comments</b><div class="lines"></div></div>
      <div class="sc-sign"><div>Employee<span></span>Date</div><div>Line manager<span></span>Date</div><div>HR<span></span>Date</div></div>
      <div class="sc-foot">${s.period.closed ? `Month closed ${esc(when(s.period.closed_at))} — final for the month · ` : ''}Printed ${new Date().toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · SFKL KPI &amp; Performance System · Confidential</div>
    </div>`;
  $('#print').onclick = () => window.print();
  if ($('#myP')) $('#myP').onchange = e => { location.hash = `mine/${e.target.value}`; };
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
        ${s.id ? `<button class="ghost small" id="sDel" data-id="${s.id}" style="margin-left:auto">Remove from the list</button>` : ''}
        <span class="muted">Never put API keys or passwords here.</span></div>`; };

  $('#view').innerHTML = `
    ${dataTabs('setup')}
    <p class="muted">Managers say where each KPI's figure comes from on their manager view. Here you check they have, and follow up. <b>Monthly figures</b> opens a department's page for the month's figures — the same page its manager uses.</p>

    <h2 class="step"><span>1</span> Check every department has answered <small class="muted">· ${c.kpis - undecided} of ${c.kpis} KPIs so far</small></h2>
    <div class="wrap"><table>
      <tr><th>Department</th><th>Answered</th><th></th></tr>
      ${r.depts.map(d => `<tr><td><b>${esc(d.name)}</b></td>
        <td style="min-width:240px">${d.answered} of ${d.kpis} KPIs${d.answered === d.kpis ? ' <span class="pill ok">✓ all answered</span>' : ''}${bar(d.answered, d.kpis)}</td>
        <td class="num"><div class="row nowrap" style="justify-content:flex-end"><a class="btn ghost small" href="#manager/${encodeURIComponent(d.name)}">Sources</a><a class="btn small" href="#manager/${encodeURIComponent(d.name)}/figures">Monthly figures</a></div></td></tr>`).join('')}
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
      <td>${fs.map(f => `<div><a href="/api/evidence/${f.id}/file" target="_blank" rel="noopener">${esc(f.file_name)}</a></div>`).join('') || '<span class="muted">none</span>'}</td></tr>`;
  }).join('');
  return `<table class="tt"><tr><th>KPI (as it reads now)</th><th>Their figure</th><th>Documents</th></tr>${rows}</table>`;
}
async function ownFormsPage() {
  const r = await api('/api/own-links');
  const open = ownOpen && r.links.find(l => l.id === ownOpen) ? await api(`/api/own-links/${ownOpen}`) : null;
  const status = l => l.stopped_at ? '<span class="pill">Stopped</span>' : l.closed ? '<span class="pill">Month closed</span>'
    : l.filled === l.measures && l.measures ? '<span class="pill ok">✓ All filled in</span>' : l.filled || l.files ? '<span class="pill warn">Started</span>' : '<span class="pill">Not opened yet</span>';
  $('#view').innerHTML = `
    ${pageHead('People', 'Everyone who can be scored, the KPI role they are scored on, and who they report to. Import HR\'s staff list, then check each person\'s role and manager.')}
    ${peopleTabs('own')}
    <div class="card imp">
      <h2 class="step"><span>1</span> Make a form link</h2>
      <p class="muted">A private link for one person and one month. It opens only once they <b>sign in with their own KPI account</b>, so everything on it is theirs; then they fill in their <b>own figures</b> for each KPI of their role, <b>attach the documents</b> they come from, and can <b>change a KPI's wording</b> (name, target, how it is measured — never the weight), which is saved straight into their JD when they are the only person in that role. Their figures do not count by themselves: their line manager sees them beside the boxes on the monthly figures page and clicks <b>Approve</b>. Wording changes are listed on Users &amp; access → Activity.</p>
      ${r.periods.length ? `<div class="row" style="align-items:end">
        <label class="field">Person<select id="ofP" style="min-width:300px"><option value="">— pick someone with a KPI role —</option>${r.people.map(p => `<option value="${p.id}">${esc(p.name)} — ${esc(p.role)}</option>`).join('')}</select></label>
        <label class="field">Month<select id="ofM">${r.periods.map(p => `<option value="${p.id}">${esc(p.label)}</option>`).join('')}</select></label>
        <button class="small" id="ofGo">Make the link</button></div>` : '<div class="hint">No month is open. Open a month on Monthly Scores first.</div>'}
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
  const [list, roles] = await Promise.all([api('/api/people'), api('/api/roles')]);
  const depts = [...new Set(roles.map(r => r.dept))];
  const roleSelect = (sel, attrs) => `<select ${attrs}><option value="">— No KPI role —</option>${depts.map(d => `<optgroup label="${esc(d)}">${roles.filter(r => r.dept === d)
    .map(r => `<option value="${r.id}"${r.id === sel ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>`).join('')}</select>`;
  const noRole = list.filter(p => !p.role_id).length;
  $('#view').innerHTML = `
    ${pageHead('People', 'Everyone who can be scored, the KPI role they are scored on, and who they report to. Import HR\'s staff list, then check each person\'s role and manager.')}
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
      <td class="num"><div class="row nowrap" style="justify-content:flex-end"><button class="ghost small" data-pedit="${p.id}">Edit</button><button class="ghost small" data-rm="${p.id}">Remove</button></div></td></tr>`).join('')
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
    const fieldWords = { reports_to: 'reports to', boss_name: 'manager name', staff_no: 'SFKL no.', name: 'name', first: 'first name', other: 'other names', last: 'surname', designation: 'designation', department: 'department', email: 'work email' };
    box.innerHTML = `<div class="imp-prev">
      <p><b>${esc(s.file)}: ${plural(s.people.length, 'person', 'people')} read.</b> Columns used: ${s.used.map(u => `${esc(u.heading)} → ${fieldWords[u.field]}`).join(', ')}.
        ${s.ignored.length ? `<br>Ignored and not saved: ${s.ignored.map(esc).join(', ')}.` : ''}${s.already ? `<br>${plural(s.already, 'person is', 'people are')} already in the system and will be updated.` : ''}</p>
      ${s.warnings.length ? `<div class="hint">${s.warnings.slice(0, 8).map(w => `<div>⚠ ${esc(w)}</div>`).join('')}${s.warnings.length > 8 ? `<div>… and ${s.warnings.length - 8} more</div>` : ''}</div>` : ''}
      <h3>a. Which departments to import <span class="muted">(as named in the staff list)</span></h3>
      <div class="deptpick">${s.departments.map(d => `<label><input type="checkbox" data-dk="${esc(d.name)}"${keep.has(d.name) ? ' checked' : ''}> ${esc(d.name || '(no department)')} <span class="muted">${d.count}${d.matched ? ` · ${d.matched} matched to a role` : ''}</span></label>`).join('')}</div>
      <h3>b. Check the KPI role for each designation</h3>
      <p class="muted">The KPI role decides which KPIs a person is scored on. Choose "No KPI role" where there is no JD yet: they are still imported, and can be given a role later. Your choices are remembered for the next import.</p>
      <div class="wrap"><table><thead><tr><th>Designation</th><th class="num">People</th><th>KPI role</th><th></th></tr></thead><tbody>
        ${ds.map(d => `<tr${d.role_id ? '' : ' class="norole"'}><td><b>${esc(d.designation) || '<span class="muted">(none)</span>'}</b><div class="muted">${d.departments.map(esc).join(', ')}</div></td><td class="num">${counts.get(d.key)}</td>
          <td>${roleSelect(d.role_id, `data-dkey="${esc(d.key)}" aria-label="KPI role for ${esc(d.designation)}"`)}</td><td class="muted">${d.role_id ? HOW_WORDS[d.how] || 'chosen now' : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="row" style="margin-top:10px"><button id="stGo"${n ? '' : ' disabled'}>Import ${plural(n, 'person', 'people')}</button><button class="ghost" id="stX">Cancel</button>
        <span class="muted">${withRole} with a KPI role · ${n - withRole} without</span></div></div>`;
    box.querySelectorAll('[data-dk]').forEach(c => c.onchange = () => { s.keep = c.checked ? [...s.keep, c.dataset.dk] : s.keep.filter(x => x !== c.dataset.dk); preview(); });
    box.querySelectorAll('[data-dkey]').forEach(sel => sel.onchange = () => { const d = s.designations.find(x => x.key === sel.dataset.dkey); d.role_id = sel.value ? +sel.value : null; d.how = 'now'; preview(); });
    $('#stX').onclick = () => { staffImport = null; preview(); };
    $('#stGo').onclick = async () => {
      const map = Object.fromEntries(ds.map(d => [d.key, d.role_id || '']));
      try {
        const x = await api('/api/people/import', { method: 'POST', body: { people: s.people, map, departments: s.keep } });
        staffMsg = `<div class="hint good" role="status"><b>✓ Imported from ${esc(s.file)}:</b> ${plural(x.added, 'person', 'people')} added, ${x.updated} updated${x.unchanged ? `, ${x.unchanged} already up to date` : ''}. ${x.withRole} ${x.withRole === 1 ? 'has' : 'have'} a KPI role${x.noRole ? `, ${x.noRole} ${x.noRole === 1 ? 'has' : 'have'} none yet` : ''}. ${x.emails ? `${plural(x.emails, 'work email')} saved. ` : ''}${x.lines ? `${plural(x.lines, 'reporting line')} set.` : 'No reporting lines in the file — set who each person reports to below (Edit), or add a "Reports to" column with their manager\'s SFKL no.'}</div>${x.warnings?.length ? `<div class="hint">${x.warnings.slice(0, 10).map(w => `<div>⚠ ${esc(w)}</div>`).join('')}${x.warnings.length > 10 ? `<div>… and ${x.warnings.length - 10} more</div>` : ''}</div>` : ''}`;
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
  $('#view').innerHTML = `${pageHead('People', 'Who reports to whom. A manager sees their own scores and everyone below them; never anyone above or beside them, unless they share a team.')}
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

async function managerPick() {
  const depts = await api('/api/manager');
  if (ME.role === 'manager' && depts.length === 1) return location.replace(`#manager/${encodeURIComponent(depts[0].name)}`);
  if (!depts.length) { $('#view').innerHTML = `<div class="card">${ME.role === 'manager' ? 'No department has been given to you yet, or it has no KPIs yet. Ask the administrator.' : 'No department has KPIs yet.'}</div>`; return; }
  $('#view').innerHTML = `
    <div class="mgr-intro">
      <h1>Choose your department</h1>
      <p class="lead">${ME.role === 'manager' ? 'These are the departments you look after.' : 'Pick a department to see its KPIs.'} You confirm where each KPI's figures come from, then submit the figures each month.</p></div>
    <div class="dept-grid">${depts.map(d => `<a class="dept-card" href="#manager/${encodeURIComponent(d.name)}"><b>${esc(d.name)}</b>
      <span class="muted">${d.answered} of ${d.kpis} KPIs answered</span>${bar(d.answered, d.kpis)}<span class="go">Open →</span></a>`).join('')}</div>`;
}

async function managerPage(deptName, tab, periodId) {
  const r = await api(`/api/manager/${encodeURIComponent(deptName)}`);
  if (tab === 'figures') return managerFigures(r, periodId);
  const kpis = new Map(r.kpis.map(k => [k.id, k]));
  const roles = [...new Set(r.kpis.map(k => k.role_id))].map(id => r.kpis.filter(k => k.role_id === id));
  const fixCount = r.kpis.reduce((a, k) => a + k.measures.filter(m => m.status === 'Not agreed').length, 0);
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
        <button class="small" data-fix="${m.id}">Change how it is worked out</button></div>`).join('')}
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
    ${fixCount ? `<div class="hint bad">⚠ <b>HR did not agree with how ${plural(fixCount, 'calculation')} ${fixCount === 1 ? 'is' : 'are'} worked out.</b> Find the red card${fixCount === 1 ? '' : 's'} below, read what HR says, and click <b>Change how it is worked out</b>.</div>` : ''}
    <div class="card mgr-progress"><b id="mProg"></b><div id="mBar"></div>
      <label class="muted"><input type="checkbox" id="mOnly"> Only show the KPIs I haven't answered</label></div>
    <div id="mList">${roles.map(ks => `<section class="mgr-role"><h2>${esc(ks[0].role)} <span class="muted">· ${ks.length} KPI${ks.length === 1 ? '' : 's'}</span></h2>
      ${ks.map(card).join('')}</section>`).join('')}</div>
    <p class="muted mgr-foot">Questions? Ask HR. <a href="#manager">Change department</a></p>`;

  const progress = () => {
    const n = r.kpis.filter(k => k.data_from).length;
    $('#mProg').textContent = n === r.kpis.length ? `All ${n} KPIs answered — thank you!` : `${n} of ${r.kpis.length} KPIs answered`;
    $('#mBar').innerHTML = bar(n, r.kpis.length);
  };
  progress();
  $('#mOnly').onchange = e => $('#mList').classList.toggle('only-open', e.target.checked);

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
    box.innerHTML = `${measureForm(m)}<div class="row"><button class="small" data-send="${id}">Send back to HR</button><button class="ghost small" data-unfix="${id}">Cancel</button></div>`;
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
const myNav = active => {
  const t = ME.depts.map(d => [`#manager/${encodeURIComponent(d)}`, `Where figures come from${ME.depts.length > 1 ? ` · ${d}` : ''}`, `src:${d}`]);
  if (ME.role === 'manager') t.unshift(['#team', 'Overview', 'home']);
  if (ME.team.length) t.push(['#team/figures', 'My team\'s figures', 'figures'], ['#team/scores', 'My team\'s scores', 'scores']);
  if (ME.person) t.push(['#mine', 'My scorecard', 'mine']);
  if (t.length) t.push(['#help', 'Help', 'help']); // always the last tab, so everyone can find the guide
  return t.length > 1 ? `<nav class="subtabs">${t.map(([href, label, k]) => `<a href="${href}"${k === active ? ' class="on"' : ''}>${esc(label)}</a>`).join('')}</nav>` : '';
};
const myHead = (title, active, lead) => `<div class="mgr-intro"><h1>${title}</h1>${myNav(active)}${lead ? `<p class="lead">${lead}</p>` : ''}</div>`;
// the people below a manager, by role, for this month's figures (the server leaves out the manager themselves).
// A manager with people further down opens on the ones who report straight to them; "Everyone below you" shows the rest too.
async function teamFigures(periodId, who) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  const roles = await rolesFor(periodId);
  const direct = ME.direct || [], split = teamSplit(), all = !split || who === 'all';
  const mineOnly = r => ME.person && r.id === ME.person.role_id && r.people === 1; // only themselves in it: nothing for them to enter
  const rs = roles.filter(r => !mineOnly(r) && (all || r.direct));
  const lead = all ? `Each month, enter the figures for the ${plural(ME.team.length, 'person', 'people')} below you in the reporting line, and attach the document you took them from. Your own figures are entered by your manager.`
    : `The ${plural(direct.length, 'person', 'people')} who report straight to you. Enter their figures each month and attach the document you took them from. For the others below you, pick <b>Everyone below you</b>.`;
  const show = split ? whoSwitch(`#team/figures/${periodId || ''}`, `#team/figures/${periodId || ''}/all`, all, 'Whose figures to show') : '';
  $('#view').innerHTML = `${myHead('My team\'s figures', 'figures', lead)}
    ${!periods.length ? '<div class="card">HR has not opened a month yet.</div>' : !rs.length ? `<div class="card">${all ? 'Nobody below you has a KPI role yet. Ask HR.' : 'Nobody who reports straight to you has a KPI role yet. Ask HR, or pick <b>Everyone below you</b>.'}</div>`
      : `<div class="card filters scope-bar"><label class="field">Month<select id="mP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('')}</select></label>${show}</div>
      ${closedNote(periods.find(p => p.id === periodId))}
      <div class="fig-tabs" role="tablist" aria-label="Which KPIs to show">${FIG_TABS.map(([t, label, hint]) =>
        `<button type="button" class="link ftab" role="tab" data-ftab="${t}" aria-selected="${figTab === t}" title="${hint}">${label} <span class="n" data-fcount="${t}">…</span></button>`).join('')}</div>
      <div class="tab-note-row"><p class="muted tab-note">Click a role to open its KPIs and enter the figures. The numbers on the tabs count KPIs, role by role: one KPI covers everyone in that role.</p>
        ${rs.length > 1 ? '<button type="button" class="ghost small" id="figOpenAll">Open all roles</button>' : ''}</div>
      <p class="tab-none" id="figNone" hidden></p>
      <div class="figs show-${figTab}">${rs.map(r => `<details class="mgr-role role-fold" data-role="${r.id}"${rs.length === 1 ? ' open' : ''}>
        <summary class="role-sum"><span class="rs-name"><b>${esc(r.name)}</b><span class="dept-tag">${esc(r.dept)}</span></span>
          <span class="rs-state" data-sum="${r.id}"><span class="muted">Loading…</span></span><span class="rs-chev" aria-hidden="true"></span></summary>
        <div class="role-body"><div data-collect="${r.id}"><div class="muted">Loading…</div></div></div></details>`).join('')}</div>`}`;
  if (!periods.length || !rs.length) return;
  $('#mP').onchange = e => { location.hash = `team/figures/${e.target.value}${all && split ? '/all' : ''}`; };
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
      sum.innerHTML = !kpis ? '<span class="muted">Nothing to fill in</span>'
        : `<span class="rs-prog"><span><b>${d.done} of ${kpis}</b> KPIs done</span>${bar(+d.done, kpis)}</span>
          ${+d.figures ? `<span class="pill warn">${plural(+d.figures, 'KPI')} — figures missing</span>` : ''}${+d.evidence ? `<span class="pill ev-miss">${plural(+d.evidence, 'KPI')} — evidence missing</span>` : ''}${!+d.pending ? '<span class="pill ok">✓ All done</span>' : ''}`;
    }
    // Edit scorecard: once every role has loaded, open the person's role on the tab where it shows, and go to it
    if (figFocus && total('pending') != null) {
      const focus = panels.find(p => +p.dataset.collect === figFocus);
      figFocus = null;
      if (!focus) return;
      const tab = +focus.dataset.pending > 0 ? 'pending' : 'done';
      if (tab !== figTab) document.querySelector(`[data-ftab="${tab}"]`)?.click();
      const row = focus.closest('.mgr-role'); row.open = true;
      row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  };
  document.querySelectorAll('[data-ftab]').forEach(b => b.onclick = () => {
    figTab = b.dataset.ftab;
    document.querySelectorAll('[data-ftab]').forEach(x => x.setAttribute('aria-selected', x === b));
    $('.figs').className = `figs show-${figTab}`;
    recount();
  });
  // Open all roles / Close all roles
  const rolesFold = [...document.querySelectorAll('.figs > .mgr-role')];
  const openAllWord = () => { if ($('#figOpenAll')) $('#figOpenAll').textContent = rolesFold.every(x => x.open) ? 'Close all roles' : 'Open all roles'; };
  if ($('#figOpenAll')) $('#figOpenAll').onclick = () => { const open = !rolesFold.every(x => x.open); rolesFold.forEach(x => { x.open = open; }); openAllWord(); };
  rolesFold.forEach(x => x.addEventListener('toggle', openAllWord));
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
async function teamHome(periodId) {
  const r = await api(`/api/team/summary${periodId ? `?period=${periodId}` : ''}`), p = r.period, lbl = p ? esc(p.label) : '';
  const f = r.figures, k = r.kpis, c = r.cards, missing = f.expected - f.in, kpiCount = k.done + k.evidence + k.missing;
  const setup = r.depts.reduce((a, d) => ({ unsourced: a.unsourced + d.unsourced, notAgreed: a.notAgreed + d.notAgreed }), { unsourced: 0, notAgreed: 0 });
  const dept = r.depts.find(d => d.notAgreed) || r.depts.find(d => d.unsourced) || r.depts[0], deptHash = dept ? `#manager/${encodeURIComponent(dept.name)}` : '';
  // the one thing to do next, most urgent first
  const next = setup.notAgreed ? [`HR did not agree ${plural(setup.notAgreed, 'calculation')} in ${esc(dept.name)}. Change ${setup.notAgreed === 1 ? 'it' : 'them'} and send ${setup.notAgreed === 1 ? 'it' : 'them'} back to HR.`, deptHash, 'Fix calculations']
    : !p ? ['HR has not opened a month yet, so there is nothing to enter for now.']
    : p.closed && r.teamSize ? [`${lbl} is closed, so nothing more can be entered for it. Your team's scores for it are final.`, `#team/scores/${p.id}`, 'See scores']
    : r.teamSize && missing ? [`Enter the ${plural(missing, 'figure')} still missing for ${lbl}.`, `#team/figures/${p.id}/all`, 'Enter figures', 'figures']
    : r.teamSize && k.evidence ? [`Attach the evidence for ${plural(k.evidence, 'KPI result')}: the figures are in, but not the document they were taken from.`, `#team/figures/${p.id}/all`, 'Attach evidence', 'evidence']
    : setup.unsourced ? [`Say where the figures come from for ${plural(setup.unsourced, 'KPI')} in ${esc(dept.name)}.`, deptHash, 'Answer now']
    : r.teamSize ? [`Everything is in for ${lbl}. Check your team's scores.`, '#team/scores', 'See scores']
    : ['Nobody reports to you yet. HR sets who reports to whom.'];
  const done = next[2] === 'See scores';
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
    <section class="mh-next${done ? ' done' : ''}" aria-label="Next step">
      <div class="mh-next-txt"><span class="mh-eyebrow">${p && p.closed ? '🔒 Month closed' : done ? '✓ All in' : 'Next step'}${p ? ` · ${lbl}` : ''}</span><p>${next[0]}</p></div>
      ${next[1] ? `<a class="btn mh-go" href="${next[1]}"${next[3] ? ` data-figtab="${next[3]}"` : ''}>${next[2]} →</a>` : ''}
    </section>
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
  const folded = new Set();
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
  if ($('#thP')) $('#thP').onchange = e => { location.hash = `team/${e.target.value}`; };
  bindCardFilter();
}
// My team's scores. A manager with people further down opens on the ones who report straight to them, all on one page
// (a table per role); "Everyone below you" is the Monthly Scores page, a role at a time.
async function teamScores(periodId, who) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  const rs = await rolesFor(periodId);
  if (!rs.length) throw new Error('Nobody below you has a KPI role yet.');
  const firstRole = (rs.find(r => r.people > (ME.person && r.id === ME.person.role_id ? 1 : 0)) || rs[0]).id;
  if (!teamSplit() || who === 'all' || !periods.length) return location.replace(`#month/${periodId || ''}/${firstRole}`);
  const direct = ME.direct, mine = rs.filter(r => r.direct);
  const sets = (await Promise.all(mine.map(r => api(`/api/month?period=${periodId}&role=${r.id}`))))
    .map(s => ({ ...s, people: s.people.filter(p => direct.includes(p.id)) })).filter(s => s.people.length);
  const ppl = sets.flatMap(s => s.people), final = ppl.filter(p => p.rating).length;
  const gaps = sets.reduce((a, s) => a + s.people.reduce((b, p) => b + s.kpis.reduce((c, k) => c + k.measures.filter(m => !p.results[m.id]).length, 0), 0), 0);
  const closed = (periods.find(p => p.id === periodId) || {}).closed;
  $('#view').innerHTML = `${myHead('My team\'s scores', 'scores', `The scores of the ${plural(direct.length, 'person', 'people')} who report straight to you, for the month. Click a person to see how their score was worked out, or open their printable scorecard. For the others below you, pick <b>Everyone below you</b>.`)}
    <div class="card filters scope-bar"><label class="field">Month<select id="tsP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? " · closed" : ""}</option>`).join('')}</select></label>
      ${whoSwitch(`#team/scores/${periodId}`, `#month/${periodId}/${firstRole}`, false, 'Whose scores to show')}</div>
    ${closedNote(periods.find(p => p.id === periodId))}
    ${!ppl.length ? '<div class="card">Nobody who reports straight to you has a KPI role yet. Ask HR, or pick <b>Everyone below you</b>.</div>' : `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(ppl.length, 'person', 'people')} · click to list them`, final === ppl.length)}
      ${statCard({ filter: 'notfinal' }, ppl.length - final, 'Not final', 'missing figures or weights · click to list them', final === ppl.length)}
      ${statCard(gaps && !closed ? { href: `#team/figures/${periodId}`, tab: 'figures' } : null, gaps, 'Figures missing', !gaps ? 'all in' : closed ? 'month closed' : 'add them →', !gaps)}</div>${filterNote}
    <div class="muted" style="margin:10px 0 6px">Click a person (or press Enter on their row) to see how their score was worked out.</div>
    ${sets.map(s => `<section class="mgr-role"><h2 class="role-h"><span>${esc(s.role.name)}</span><span class="dept-tag">${esc((rs.find(r => r.id === s.role.id) || {}).dept || '')}</span></h2>${summaryTable(s)}</section>`).join('')}`}`;
  $('#tsP').onchange = e => { location.hash = `team/scores/${e.target.value}`; };
  bindScoreRows(periodId);
  bindCardFilter();
}
// HR, admin and management: every role's scores for the month, KPI by KPI — the same tables a manager sees for their team,
// for the whole company (or one department). #scores/<month>/<department>
async function allScores(periodId, dept) {
  const periods = await api('/api/periods');
  if (!periodId && periods.length) periodId = periods[0].id;
  if (!periodId) throw new Error('No month is open yet. Add one on Monthly Scores.');
  const rs = (await rolesFor(periodId)).filter(r => r.people), depts = [...new Set(rs.map(r => r.dept))].sort();
  if (dept && !depts.includes(dept)) dept = '';
  const shown = rs.filter(r => !dept || r.dept === dept).sort((a, b) => a.dept.localeCompare(b.dept) || a.name.localeCompare(b.name));
  const sets = await Promise.all(shown.map(r => api(`/api/month?period=${periodId}&role=${r.id}`).then(s => ({ ...s, dept: r.dept }))));
  const ppl = sets.flatMap(s => s.people), final = ppl.filter(p => p.rating).length;
  const period = periods.find(p => p.id === periodId);
  const href = (p, d) => `#scores/${p}${d ? `/${encodeURIComponent(d)}` : ''}`;
  $('#view').innerHTML = `${pageHead('All scorecards — scores by KPI', 'Every role\'s scores for the month, KPI by KPI, department by department. Click a person to see how their score was worked out, or open their printable scorecard.',
      `<div class="head-actions"><a class="btn ghost" href="#todo/all/${periodId}">One line per person</a>${monthChip(period?.label)}</div>`)}
    <div class="card filters"><label class="field">Month<select id="asP">${periods.map(p => `<option value="${p.id}"${p.id === periodId ? ' selected' : ''}>${esc(p.label)}${p.closed ? ' · closed' : ''}</option>`).join('')}</select></label>
      <label class="field">Department<select id="asD"><option value="">All departments</option>${depts.map(d => `<option${d === dept ? ' selected' : ''}>${esc(d)}</option>`).join('')}</select></label></div>
    ${closedNote(period)}
    ${!ppl.length ? '<div class="card muted">Nobody is scored for this month yet.</div>' : `<div class="metrics small">
      ${statCard({ filter: 'final' }, final, 'Final scorecards', `of ${plural(ppl.length, 'person', 'people')} · click to list them`, final === ppl.length)}
      ${statCard({ filter: 'notfinal' }, ppl.length - final, 'Not final', 'missing figures or weights · click to list them', final === ppl.length)}</div>${filterNote}
    <div class="muted" style="margin:10px 0 6px">Click a person (or press Enter on their row) to see how their score was worked out.</div>
    ${[...new Set(sets.map(s => s.dept))].map(d => `<h2 class="dept-h">${esc(d)}</h2>
      ${sets.filter(s => s.dept === d).map(s => `<section class="mgr-role"><h2 class="role-h"><span>${esc(s.role.name)}</span><span class="dept-tag">${plural(s.people.length, 'person', 'people')}</span></h2>${summaryTable(s)}</section>`).join('')}`).join('')}`}`;
  $('#asP').onchange = e => { location.hash = href(e.target.value, dept); };
  $('#asD').onchange = e => { location.hash = href(periodId, e.target.value); };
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
  const why = (p, role) => !sameAs100(role.roleWeight) ? `Role's KPI weights add up to ${pct(role.roleWeight)}, not 100%` : `${p.expected - p.figures} of ${p.expected} ${p.expected === 1 ? 'figure' : 'figures'} missing`;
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
    const level = v => { const l = r.levels.find(x => v >= x.min); return { level: l.level, label: l.label }; };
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
}
const mgrTabs = (dept, active) => ME.role === 'manager' ? myNav(active === 'sources' ? `src:${dept}` : active) : `<nav class="subtabs"><a href="#manager/${encodeURIComponent(dept)}"${active === 'sources' ? ' class="on"' : ''}>1. Confirm where figures come from</a>
  <a href="#manager/${encodeURIComponent(dept)}/figures"${active === 'figures' ? ' class="on"' : ''}>2. Submit this month's figures</a>
  <a href="#manager/${encodeURIComponent(dept)}/scores"${active === 'scores' ? ' class="on"' : ''}>3. Scores</a></nav>`;
// tab 3 opens Monthly Scores at the department's first role that has people
async function managerScores(dept) {
  const rs = (await api('/api/roles')).filter(r => r.dept === dept);
  if (!rs.length) throw new Error(`${dept} has no roles yet.`);
  location.replace(`#month//${(rs.find(r => r.people) || rs[0]).id}`);
}

async function managerFigures(r, periodId) {
  if (ME.role === 'manager') return location.replace('#team/figures'); // a manager enters figures for the people below them
  const [periods, all] = await Promise.all([api('/api/periods'), api('/api/roles')]);
  if (!periodId && periods.length) periodId = periods[0].id;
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
      ${roles.map(([id, name]) => `<section class="mgr-role"><h2>${esc(name)} <span class="muted">· ${plural(counts.get(id), 'person', 'people')}</span></h2><div data-collect="${id}"><div class="muted">Loading…</div></div></section>`).join('')}
      ${empty.length ? `<p class="muted">No figures needed yet for ${plural(empty.length, 'role')} with nobody listed: ${empty.map(esc).join(', ')}.</p>` : ''}`
      : '<div class="card">HR has not opened a month yet.</div>'}
    <p class="muted mgr-foot">Questions? Ask HR. <a href="#manager">Change department</a></p>`;
  if (!periods.length) return;
  $('#mP').onchange = e => { location.hash = `manager/${encodeURIComponent(r.dept)}/figures/${e.target.value}`; };
  document.querySelectorAll('[data-collect]').forEach(el => collectPanel(el, periodId, +el.dataset.collect, { manager: true }).catch(e => { el.innerHTML = `<div class="card">${esc(e.message)}</div>`; }));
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
    <div class="ab-top"><img src="logo.png" alt="Savanna Fibre"><span><b>Savanna Fibre</b><small>SFKL KPI &amp; Performance</small></span></div>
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
      ' Your email must be on SFKL\'s staff list. HR, managers and administrators: use <b>Username &amp; password</b>.')
    : authLayout('Welcome back', 'Sign in to access your performance workspace.',
      `${tabs}<form id="authF" class="auth-form" novalidate>${authField('Username', 'username', 'text', 'autocomplete="username" autocapitalize="none" spellcheck="false" autofocus')}
        ${authField('Password', 'password', 'password', 'autocomplete="current-password"', FIRST_OPEN ? 'Manager signing in for the first time? Leave the password empty and click <b>Sign in</b>, then choose your own password.' : '')}
        ${formErr}<button class="auth-go">Sign in</button></form>`,
      ' Forgotten your password? Ask the administrator to reset it.');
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
    <span class="acts">${can.admin() ? `<a class="btn ghost small" href="#users" data-pvopen>${ICON.eye}Preview as…</a>` : ''}<a class="btn small help-btn" href="#help" title="What each page is for">${ICON.help}Help</a>${pwLink()}<a class="btn ghost small" href="" data-out>${ICON.out}Sign out</a></span>`;
  $('#meTop').innerHTML = `<span class="avatar" aria-hidden="true">${esc(initials)}</span><span class="who">${who}</span>
    <span class="acts">${personal() ? '' : `<a class="btn ghost small" href="#data">${ICON.back}HR screens</a>`}<a class="btn small help-btn" href="#help" title="What each page is for">${ICON.help}Help</a>${pwLink()}<a class="btn ghost small" href="" data-out>${ICON.out}Sign out</a></span>`;
  document.querySelectorAll('[data-out]').forEach(a => a.onclick = e => { e.preventDefault(); signOut(); });
  // Preview as…: the panel is at the bottom of Users & access, so go there (if needed) and jump straight to it
  document.querySelectorAll('[data-pvopen]').forEach(a => a.onclick = e => { e.preventDefault(); if (location.hash === '#users') showPreviewBox(); else { pvJump = true; location.hash = '#users'; } });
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
  return /^(manager|month|card|data\/month|team|mine)(\/|$)/.test(h); // manager
}

// ---------- Preview as (administrator): see the screens exactly as another role does, with changes switched off ----------
let deptNames = [];
const PREVIEWS = () => [['hr', '', 'HR'], ['management', '', 'Management']];
async function startPreview(role, employee) {
  try { ME = (await api('/api/auth/preview', { method: 'POST', body: { role, employee } })).user; location.hash = ''; enter(); window.scrollTo(0, 0); } catch (e) { fail(e); }
}
async function stopPreview() {
  try { ME = (await api('/api/auth/preview', { method: 'DELETE' })).user; location.hash = '#users'; enter(); } catch (e) { fail(e); }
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
  ['Read JDs, add and change KPIs, agree calculations', '✓', '✓', '—', '—', '—'],
  ['Say where KPI figures come from; fix calculations HR did not agree', '✓', '✓', '—', 'Departments ticked for them', '—'],
  ['People, reporting lines, staff list import, months', '✓', '✓', '—', '—', '—'],
  ['Users & access (add accounts, reset passwords, turn access off), activity log', '✓', '✓', '—', '—', '—'],
  ['Administrator accounts, sign-in settings, Preview as, database copy', '✓', '—', '—', '—', '—']
];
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
  const tabs = `<nav class="subtabs"><a href="#users"${tab ? '' : ' class="on"'}>Users</a><a href="#users/activity"${tab ? ' class="on"' : ''}>Activity</a></nav>`;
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
      <td>${roleBadge(u.role, u.roleLabel.replace(' (view only)', ''))}${u.role === 'management' ? ' <span class="muted">view only</span>' : ''}${u.person ? `<div class="muted">${esc(bossLabel(u.person))}</div>` : ['manager', 'employee'].includes(u.role) ? '<div class="muted warn-text">⚠ Not linked to a person yet</div>' : ''}
        ${u.role === 'manager' ? `<div class="muted">${plural(u.teamSize, 'person', 'people')} below them${u.depts.length ? ` · sets up KPIs for ${esc(u.depts.join(', '))}` : ''}</div>` : ''}</td>
      <td>${state(u)}</td><td class="muted">${u.lastLogin ? ago(u.lastLogin) : 'never'}</td>
      <td class="num">${u.role === 'admin' && !can.admin() ? '<span class="muted">Only an administrator can change this account</span>' : `<div class="actions">
        <button class="ghost small" data-uedit="${u.id}">Edit</button>
        ${u.codeOnly ? '' : `<button class="ghost small" data-ureset="${u.id}">Reset password</button>`}
        ${u.id === ME.id ? '<span class="act-gap" aria-hidden="true"></span>' : `<span class="act-sep" aria-hidden="true"></span><button class="ghost small${u.active ? ' danger' : ''}" data-uactive="${u.id}">${u.active ? 'Turn off access' : 'Turn access back on'}</button>
          <button class="ghost small danger" data-udel="${u.id}">Delete</button>`}</div>`}</td></tr>`;
  $('#view').innerHTML = `${head}${tabs}
    ${addingUser && !editingUser ? `<section class="panel"><div class="panel-head"><h2>Add a user</h2><button class="ghost small" id="uAddX">Cancel</button></div>${form({ name: '', username: '' })}</section>` : ''}
    ${newPass ? `<div class="hint good passbox" role="status"><b>Temporary password for ${esc(newPass.name)}:</b> <code id="tmpPw">${esc(newPass.temp)}</code>
      <button class="small" id="cpPw">Copy</button><button class="ghost small" id="hidePw">Done — hide it</button>
      <div>Give it to them in person or by phone, not by email. It works once: at their first sign-in they choose their own password. It is not shown again.</div></div>` : ''}
    ${staffPanel(r.staffAccounts)}
    ${can.admin() ? firstPanel(r.firstOpen, r.users) + emailPanel(r.email) : ''}
    <div class="section-head" id="uList"><h2>People who can sign in <span class="count">${r.users.length}</span></h2>
      <span class="sh-right"><span class="muted" id="uqN"></span><label class="search">${ICON.search}<input type="search" id="uq" value="${esc(userQ)}" placeholder="Search by name, SFKL no. or username" aria-label="Search people who can sign in" style="min-width:280px"></label></span></div>
    <div class="wrap"><table class="users"><tr><th>Person</th><th>Role</th><th>Status</th><th>Last signed in</th><th class="num">Actions</th></tr>${r.users.map(row).join('')}
      <tr id="uqNone" hidden><td colspan="5" class="muted">Nobody matches that search.</td></tr></table></div>
    <p class="muted foot-note">Turning off someone's access signs them out straight away and keeps their history in the activity log. Changing someone's role signs them out, so they sign in again with what they can do now.</p>

    ${can.admin() ? `<section class="panel pv-panel" id="pvBox" aria-labelledby="pvH">
      <div class="panel-head"><div><h2 id="pvH">Preview as</h2><p class="muted">See the screens exactly as someone else would. It is read-only: nothing can be changed while you preview, and <b>Stop preview</b> at the top brings you back.</p></div></div>
      <div class="pv-grid">
        <div class="pv-col"><span class="lbl">A role</span><div class="seg">${PREVIEWS().map(([v, d, label]) => `<button class="ghost" data-pv="${v}" data-pd="${esc(d)}">${esc(label)}</button>`).join('')}</div></div>
        <div class="pv-or" aria-hidden="true">or</div>
        <div class="pv-col grow"><span class="lbl">A person</span>
          <div class="pv-person"><input id="pvWho" list="uPeople" aria-label="Person to preview as" placeholder="${r.people.length ? 'Type a name or SFKL no.' : 'Import the staff list on People first'}">
            <select id="pvAs" aria-label="Preview them as"><option value="manager">as Manager — sees everyone below them</option><option value="employee">as Employee — sees only themselves</option></select>
            <button class="ghost" id="pvGo">Preview</button></div></div>
      </div>
    </section>` : ''}

    <div class="section-head"><h2>What each role can do</h2><span class="muted">Checked on the server for every request, not just hidden on screen.</span></div>
    <div class="wrap"><table class="cantable"><tr><th>Can…</th>${Object.entries(r.roles).map(([k, v]) => `<th>${roleBadge(k, v.replace(' (view only)', ''))}${k === 'management' ? '<div class="th-sub">view only</div>' : ''}</th>`).join('')}</tr>
      ${CAN_TABLE.map(([what, ...cols]) => `<tr><td>${esc(what)}</td>${cols.map(c => `<td>${canCell(c)}</td>`).join('')}</tr>`).join('')}</table></div>
    ${peopleList}`;
  // search the list by name, username, SFKL no., email or role; kept while the page redraws (e.g. after Edit or Reset password)
  const findUsers = () => {
    const q = userQ.trim().toLowerCase(); let n = 0;
    document.querySelectorAll('table.users tr[data-uq]').forEach(tr => { const hit = !q || tr.dataset.uq === '*' || tr.dataset.uq.includes(q); tr.hidden = !hit; n += hit; });
    $('#uqNone').hidden = n > 0;
    $('#uqN').textContent = q ? `${n} of ${r.users.length} shown` : '';
  };
  $('#uq').oninput = e => { userQ = e.target.value; findUsers(); };
  findUsers();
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
    if (!await ask(`Give ${u.name} a new temporary password?\n\nTheir old password stops working and they are signed out.`)) return;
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
        Each username is the person's SFKL no. with its own temporary password; at the first sign-in they choose their own. Run this again after importing new staff.</p></div>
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
function firstPanel(x, users) {
  if (!x) return '';
  const waiting = `<b>${x.waiting}</b> manager ${x.waiting === 1 ? 'account is' : 'accounts are'} still waiting for a first sign-in.`;
  // accounts left out: they always sign in with their password (e.g. the ones used for training)
  const kept = users.filter(u => x.keep.includes(u.id)), canAdd = users.filter(u => u.active && u.role === 'manager' && !x.keep.includes(u.id));
  const keepRow = `<div class="fo-keep"><b>Always need their password</b> <span class="muted">— left out of this, e.g. the accounts you train with</span>
      <div class="fo-chips">${kept.map(u => `<span class="fo-chip">${esc(u.name)} <span class="muted">${esc(u.username)}</span><button type="button" class="link" data-fokeep-rm="${u.id}" aria-label="Take ${esc(u.name)} off this list">✕</button></span>`).join('') || '<span class="muted">Nobody yet.</span>'}
        ${canAdd.length ? `<select id="foKeepAdd" aria-label="Add a manager account that always needs its password"><option value="">+ Add a manager account…</option>${canAdd.map(u => `<option value="${u.id}">${esc(u.name)} (${esc(u.username)})</option>`).join('')}</select>` : ''}</div></div>`;
  return `<section class="panel fo-panel${x.on ? ' on' : ''}"><div class="em-row"><div><h2>Managers' first sign-in without a password <span class="pill ${x.on ? 'warn' : ''}">${x.on ? 'On' : 'Off'}</span></h2>
      <div class="muted">${x.on
        ? `A manager who hasn't chosen a password yet types only their username, clicks Sign in, then chooses their own password. <b>While this is on, anyone who knows or guesses such a manager's username could do that first</b>, so switch it off when training is done. ${waiting}`
        : `When on, managers who haven't chosen a password yet sign in with only their username, then choose their own password: no temporary password to type. Only manager accounts; HR, management and administrators always need a password. ${waiting}`}</div></div>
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
    <p class="muted">Email isn't set up on the server, so everyone signs in with a username and password. Once it is set up: staff can sign in with only a code sent to their work email (no password), and everyone with a password also gets a code after it.</p></div></div>${setup}</section>`;
  return `<section class="panel em-panel"><div class="panel-head"><div><h2>Sign-in codes by email <span class="pill ok">Email set up</span></h2>
    <p class="muted">Accounts with a password and an email get a 6-digit code by email after their password.</p></div></div>
    <div class="em-row"><div><b>Staff sign in with only an email code</b> <span class="pill ${m.staff ? 'ok' : ''}">${m.staff ? 'On' : 'Off'}</span>
      <div class="muted">${m.staff ? 'Anyone on People with a work email can sign in and see their own scorecard. Their account is made at their first sign-in and shows below; <b>Turn off access</b> stops one person.' : 'When on, anyone on People with a work email can sign in and see their own scorecard — no account to add, no password to hand out.'}
        <b>${m.withEmail} of ${m.people}</b> people have a work email${m.withEmail < m.people ? ' (add the rest with an Email column in the staff list, or Edit on People)' : ''}.</div></div>
      <button class="${m.staff ? 'ghost' : ''}" id="emSwitch">${m.staff ? 'Switch off' : 'Switch on'}</button></div>${setup}</section>`;
}

// management sees every page but cannot change anything: boxes are locked as pages draw (some parts load after the page)
new MutationObserver(() => {
  if (!document.body.classList.contains('ro')) return;
  document.querySelectorAll('#view input, #view select, #view textarea, #view button.choice').forEach(el => { if (!el.disabled && !el.closest('.filters') && el.id !== 'mOnly') el.disabled = true; });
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
    body = section('Your page', [
      item(ICON.people, 'My scorecard', 'Your KPI score for the month and exactly how it was worked out, KPI by KPI.'),
    ]) + note('Your figures are entered by your manager each month. If something looks wrong, talk to your manager or HR. Scores use the five SFKL performance levels, shown with their words, and are not final until the month is closed.');
  } else if (personal()) { // a department manager
    lead = 'What each of your pages is for.';
    body = section('Your pages', [
      item(ICON.check, 'Overview', 'Your team at a glance for the month, with what still needs doing.'),
      item(ICON.db, 'Where figures come from', "Confirm where each of your department's KPI figures come from. You do this once."),
      item(ICON.scale, "My team's figures", 'Each month, enter the figures for the people below you and attach the document you took them from.'),
      item(ICON.check, "My team's scores", "See each person's score for the month and open their printable scorecard."),
      item(ICON.people, 'My scorecard', 'Your own score — entered by your manager.'),
    ]) + note('Enter figures before the month is closed; after it closes the scores are final. Performance data is confidential.');
  } else { // HR, admin, management
    lead = 'What this system is and what each part of the menu does.';
    const mods = [
      item(ICON.check, 'Overview', 'What still needs doing this month, at a glance, with a link to each next step.'),
      item(ICON.building, 'Departments &amp; KPIs', "Every department, its roles and KPIs, and where each KPI's figures come from. You confirm the source once."),
    ];
    if (role !== 'management') mods.push(item(ICON.people, 'People', "The staff list, each person's KPI role and who they report to."));
    mods.push(item(ICON.db, 'Data &amp; Sources', 'Where the figures come from each month, gathered in one place.'));
    mods.push(item(ICON.scale, 'Monthly Scores', "Open a month, enter or collect each person's figures, then close the month to produce everyone's scorecard."));
    mods.push(item(ICON.download, 'Reports', 'Three reports for any month: 1. each department\'s average score, 2. everyone\'s score in a department, 3. everyone\'s points KPI by KPI. Download any of them as Excel (or all three in one file), or print / save as PDF. Scorecards + evidence downloads every scorecard in a department with the evidence files behind it, in one zip.'));
    if (can.hr()) mods.push(item(ICON.key, 'Users &amp; access', can.admin()
      ? 'Who can sign in and what they can see or change, the sign-in settings, Preview as, and the activity log.'
      : 'Add sign-in accounts (one by one or for the whole staff list), reset forgotten passwords, turn access off, and see the activity log. Administrator accounts can only be changed by an administrator.'));
    const tools = [];
    if (can.hr()) tools.push(item(ICON.refresh, 'Refresh JDs', 'Read the job-description folder again after you add or change a JD.'));
    tools.push(item(ICON.download, 'Export to Excel', 'Download every role, KPI and calculation in one spreadsheet.'));
    body = section('The menu', mods) + section('Tools', tools)
      + note("Performance data is confidential — only HR, admins and each person's own manager can see it. Scores use the five SFKL performance levels, always shown with their words.");
  }
  $('#view').innerHTML = (personal() ? myHead('Help &amp; guide', 'help', lead) : pageHead('Help &amp; guide', lead)) + body;
  return Promise.resolve();
}

function route() {
  if (!ME) return Promise.resolve(); // the sign-in screen is showing
  const h = location.hash.slice(1);
  if (h !== routeHash) { cardFilter = null; lineEdit = null; routeHash = h; }
  if (!allowed(h)) { if (h) toast('You don\'t have access to that page.', true); location.replace(startPage() || '#'); return Promise.resolve(); }
  if (h === 'password') { passwordPage(false); return Promise.resolve(); }
  if (document.body.classList.contains('auth')) return Promise.resolve(enter()); // coming back from the password screen
  if (personal() && !h) { location.replace(startPage()); return Promise.resolve(); }
  // a manager's team pages, opened by someone who is not a manager (an old link or bookmark): their own start page instead of an error
  if (/^team(\/|$)/.test(h) && ME.role !== 'manager') { location.replace(startPage() || '#'); return Promise.resolve(); }
  const m = h.match(/^role\/(\d+)$/), mo = h.match(/^month\/?(\d*)\/?(\d*)$/), c = h.match(/^card\/(\d+)\/(\d+)\/(\d+)$/), d = h.match(/^dept\/(.+)$/), u = h.match(/^users(?:\/(activity))?$/);
  const mg = h.match(/^manager(?:\/([^/]+))?(?:\/(figures|scores))?(?:\/(\d+))?$/), dt = h.match(/^data(?:\/(month))?(?:\/(\d*))?(?:\/(\d*))?$/), sy = !!dt || h === 'systems';
  // a department manager opening another department's link goes to their own
  if (mg && mg[1] && ME.role === 'manager' && !ME.depts.includes(decodeURIComponent(mg[1]))) { location.replace('#manager'); return Promise.resolve(); }
  const tm = h.match(/^team\/(figures|scores)(?:\/(\d+))?(?:\/(all))?$/), mi = h.match(/^mine(?:\/(\d+))?$/), th = h.match(/^team(?:\/(\d+))?$/);
  document.body.classList.toggle('mgr', !!mg || personal()); // the manager view hides the admin menu
  const pe = h.match(/^people(?:\/(lines|own))?$/);
  const td = h.match(/^todo\/(all|notfinal|final|figures|calcs|weights)(?:\/(\d+))?$/);
  const as = h.match(/^scores(?:\/(\d*))?(?:\/(.+))?$/);
  const rp = h.match(/^reports(?:\/(\w+))?(?:\/(\d*))?(?:\/(.+))?$/);
  const nav = sy ? 'data' : mo || c || as ? 'month' : rp ? 'reports' : h === 'depts' || d || m ? 'depts' : pe ? 'people' : u ? 'users' : h === 'help' ? 'help' : 'home';
  document.querySelectorAll('[data-nav]').forEach(a => { a.classList.toggle('on', a.dataset.nav === nav); a.toggleAttribute('aria-current', a.dataset.nav === nav); });
  if (!document.body.classList.contains('mgr')) sideMonth();
  const p = th ? teamHome(+th[1] || null) : tm ? (tm[1] === 'scores' ? teamScores(+tm[2] || null, tm[3]) : teamFigures(+tm[2] || null, tm[3])) : mi ? myCard(+mi[1] || null) : mg ? (mg[1] ? (mg[2] === 'scores' ? managerScores(decodeURIComponent(mg[1])) : managerPage(decodeURIComponent(mg[1]), mg[2], +mg[3] || null)) : managerPick()) : m ? rolePage(+m[1])
    : mo ? monthPage(+mo[1] || null, +mo[2] || null) : c ? cardPage(+c[1], +c[2], +c[3]) : dt && dt[1] ? dataMonthPage(+dt[2] || null, +dt[3] || null) : sy ? systemsPage()
    : as ? allScores(+as[1] || null, as[2] ? decodeURIComponent(as[2]) : '') : rp ? reportsPage(rp[1], +rp[2] || null, rp[3] ? decodeURIComponent(rp[3]) : '') : td ? todoPage(td[1], +td[2] || null) : d ? deptPage(decodeURIComponent(d[1])) : h === 'depts' ? deptsPage() : pe ? peoplePage(pe[1]) : u ? usersPage(u[1]) : h === 'help' ? helpPage() : home();
  // a page that takes a moment: the old one dims and a bar runs along the top, so the click is seen straight away
  const slow = setTimeout(() => document.body.classList.add('loading'), 150), mine = ++routeNo;
  return p.catch(e => { if (!e.quiet) $('#view').innerHTML = `<div class="hint bad"><b>This page could not be shown.</b> ${esc(e.message)} <a href="${startPage() || '#'}">Back to the start</a></div>`; })
    .finally(() => { clearTimeout(slow); if (mine === routeNo) document.body.classList.remove('loading'); });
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
api('/api/auth/me').then(r => { ME = r.user; ME.mustChange ? passwordPage(true) : enter(); })
  .catch(e => { if (!e.quiet) { document.body.className = 'auth'; $('#view').innerHTML = `<div class="hint bad" style="margin:40px">${esc(e.message)}</div>`; } });
