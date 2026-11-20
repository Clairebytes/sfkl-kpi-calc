// IT Helpdesk (it.savannafibre.co.ke) as a data source: imports a ticket list and turns it into KPI figures per person and month.
// Clocks run in working hours only (Mon–Fri 08:00–17:00), so a ticket logged at 16:50 on Friday is not "late" over the weekend.
const { db, tx } = require('./db');

const DAY_START = 8 * 60, DAY_END = 17 * 60; // minutes after midnight
const WORK_DAY = DAY_END - DAY_START;          // 540 minutes

// SLA per helpdesk priority, in working minutes. Tickets with no priority use "Generally".
const SLA = {
  first_response: { 'Very Urgent': 15, 'Urgent': 30, 'Generally': 120, 'Less Urgent': 240 },
  resolution: { 'Very Urgent': 4 * 60, 'Urgent': 8 * 60, 'Generally': 2 * WORK_DAY, 'Less Urgent': 5 * WORK_DAY }
};
const slaFor = (kind, priority) => SLA[kind][priority] ?? SLA[kind].Generally;

// "2026-10-03 14:05" -> Date (local time). Also dd/mm/yyyy or dd-mm-yyyy (day first, as in Kenya), "3:05 PM",
// Excel date cells, and text such as "Oct 3, 2026 2:05 PM".
function toDate(s) {
  if (!s) return null;
  if (s instanceof Date) return isNaN(s) ? null : new Date(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate(), s.getUTCHours(), s.getUTCMinutes()); // Excel cells hold local time as UTC
  const t = String(s).trim();
  const hm = (h, mi, ap) => { h = +(h || 0); if (/pm/i.test(ap || '') && h < 12) h += 12; if (/am/i.test(ap || '') && h === 12) h = 0; return [h, +(mi || 0)]; };
  let m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?)?/i);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], ...hm(m[4], m[5], m[6]));
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?)?/i);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], ...hm(m[4], m[5], m[6]));
  const d = new Date(t);
  return isNaN(d) || !/[a-z]{3}/i.test(t) ? null : d;
}
const pad = n => String(n).padStart(2, '0');
const fmt = d => d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : null;

// working minutes between two times
function workMinutes(a, b) {
  if (!a || !b || b <= a) return 0;
  let total = 0;
  const day = new Date(a.getFullYear(), a.getMonth(), a.getDate());
  while (day <= b) {
    const dow = day.getDay();
    if (dow >= 1 && dow <= 5) {
      const open = new Date(day.getTime() + DAY_START * 60000), close = new Date(day.getTime() + DAY_END * 60000);
      const s = Math.max(a, open), e = Math.min(b, close);
      if (e > s) total += (e - s) / 60000;
    }
    day.setDate(day.getDate() + 1);
  }
  return Math.round(total);
}
const showMins = m => m == null ? '—' : m < 60 ? `${m} min` : m < WORK_DAY ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${Math.round(m / WORK_DAY * 10) / 10} working days`;

// ---------- what can be calculated from tickets ----------
// Each source looks at one person's tickets for the month and returns the count, what it is out of, and each ticket's verdict.
const isClosed = t => /closed|completed|resolved/i.test(t.status || '') || !!t.closed_at;
const SOURCES = {
  'helpdesk.first_response': {
    label: 'IT Helpdesk — first response within SLA',
    explain: 'Tickets created in the month. Responded = first reply by IT (or the ticket being closed, if nobody replied). Clock runs in working hours. Limit by priority: Very Urgent 15 min, Urgent 30 min, Generally 2 h, Less Urgent 4 h.',
    ticket(t, now) {
      const created = toDate(t.created_at), resp = toDate(t.first_response_at) || toDate(t.closed_at), limit = slaFor('first_response', t.priority);
      if (!resp) { const so_far = workMinutes(created, now); return so_far > limit ? { counted: true, ok: false, mins: null, limit, why: `No response yet — over the ${showMins(limit)} limit` } : { counted: false, why: 'Still within its limit, no response yet' }; }
      const mins = workMinutes(created, resp);
      return { counted: true, ok: mins <= limit, mins, limit, why: `${t.first_response_at ? 'First reply' : 'Closed without a reply'} after ${showMins(mins)} (limit ${showMins(limit)})` };
    }
  },
  'helpdesk.resolution': {
    label: 'IT Helpdesk — resolved within SLA',
    explain: 'Tickets created in the month. Resolved = status Completed / Closed. Clock runs in working hours. Limit by priority: Very Urgent 4 h, Urgent 8 h, Generally 2 working days, Less Urgent 5 working days. Open tickets count only once they are past their limit.',
    ticket(t, now) {
      const created = toDate(t.created_at), closed = isClosed(t) ? toDate(t.closed_at) : null, limit = slaFor('resolution', t.priority);
      if (!closed) { const so_far = workMinutes(created, now); return so_far > limit ? { counted: true, ok: false, mins: null, limit, why: `Still open — over the ${showMins(limit)} limit` } : { counted: false, why: 'Still open, within its limit' }; }
      const mins = workMinutes(created, closed);
      return { counted: true, ok: mins <= limit, mins, limit, why: `Closed after ${showMins(mins)} (limit ${showMins(limit)})` };
    }
  },
  'helpdesk.closed_with_note': {
    label: 'IT Helpdesk — closed tickets with a written resolution',
    explain: 'Closed tickets created in the month. Counted as documented when IT wrote at least one reply on the ticket before closing it.',
    ticket(t) {
      if (!isClosed(t)) return { counted: false, why: 'Not closed' };
      const n = +t.replies || 0;
      return { counted: true, ok: n > 0, why: n > 0 ? `${n} repl${n === 1 ? 'y' : 'ies'} written` : 'Closed with no reply or note' };
    }
  },
  'helpdesk.reopened': {
    label: 'IT Helpdesk — closed tickets reopened (lower is better)',
    explain: 'Closed tickets created in the month. Counted when the same ticket had to be reopened. The figure is the % reopened, so lower is better.',
    ticket(t) {
      if (!isClosed(t)) return { counted: false, why: 'Not closed' };
      return { counted: true, ok: !!+t.reopened, why: +t.reopened ? 'Reopened after closing' : 'Stayed closed' };
    }
  }
};

for (const s of Object.values(SOURCES)) s.system = 'IT Helpdesk'; // its name in the systems & sheets list

// one person's tickets for a period, judged by one source
function figure(sourceKey, agentName, period, now = new Date()) {
  const src = SOURCES[sourceKey];
  if (!src) throw new Error(`Unknown data source: ${sourceKey}`);
  const end = `${period.end_date} 23:59`;
  const list = db.prepare('SELECT * FROM tickets WHERE lower(agent) = lower(?) AND created_at >= ? AND created_at <= ? ORDER BY created_at')
    .all(agentName, period.start_date, end);
  const asOf = Math.min(now, toDate(end).getTime() + 60000); // a closed month is judged at its last minute
  const rows = list.map(t => ({ ticket_no: t.ticket_no, subject: t.subject, priority: t.priority || '—', status: t.status, created_at: t.created_at, ...src.ticket(t, new Date(asOf)) }));
  const counted = rows.filter(r => r.counted);
  return { numerator: counted.filter(r => r.ok).length, denominator: counted.length, tickets: rows };
}

// ---------- import a ticket list (CSV export, or the demo file) ----------
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
// column names as they may appear in an export
const HEAD = {
  ticket_no: /^(ticket|key|ticket ?(no|id|#)|id|#)$/i, subject: /subject|title/i, customer: /customer|requester|raised by/i,
  agent: /assigned|agent|technician/i, priority: /priority/i, status: /status/i, type: /type/i, department: /department/i,
  created_at: /^(created|created at|date created|opened|date|submitted)/i, first_response_at: /first ?(response|reply)/i, closed_at: /closed|resolved at|completed at/i,
  updated_at: /^(updated|last updated|updated at)/i, replies: /repl|comments/i, reopened: /reopen/i
};
const CSV_COLUMNS = ['Ticket', 'Subject', 'Customer', 'Assigned to', 'Priority', 'Status', 'Type', 'Department', 'Created', 'First response', 'Closed', 'Replies', 'Reopened'];
const LABEL = { ticket_no: 'Ticket', agent: 'Assigned to', created_at: 'Created', first_response_at: 'First response', closed_at: 'Closed', priority: 'Priority', status: 'Status', replies: 'Replies', reopened: 'Reopened' };

// a CSV export
const importTickets = (text, opts) => importRows(parseCsv(String(text || '').replace(/^﻿/, '')), opts);

// an Excel export (.xlsx): the first sheet with a ticket column
async function importXlsx(buffer, opts) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  for (const ws of wb.worksheets) {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, row => {
      const out = [];
      row.eachCell({ includeEmpty: true }, (c, i) => {
        const v = c.value;
        out[i - 1] = v instanceof Date ? v : v && typeof v === 'object' ? (v.text ?? v.result ?? (v.richText ? v.richText.map(x => x.text).join('') : '')) : v ?? '';
      });
      rows.push(Array.from(out, x => x ?? ''));
    });
    if (rows.length > 1 && rows[0].some(h => HEAD.ticket_no.test(String(h).trim()))) return importRows(rows, opts);
  }
  throw new Error('No sheet in this file has a ticket column (e.g. "Ticket" or "Key").');
}

function importRows(rows, { demo = false } = {}) {
  if (rows.length < 2) throw new Error('The file has no ticket rows.');
  const head = rows[0].map(h => String(h).trim()), col = {};
  // most specific first, so "First response" is not taken as "Created" and "Closed" not as "Status"
  for (const f of ['first_response_at', 'closed_at', 'updated_at', 'ticket_no', 'subject', 'customer', 'agent', 'priority', 'status', 'type', 'department', 'replies', 'reopened', 'created_at']) {
    const i = head.findIndex((h, j) => HEAD[f].test(h) && !Object.values(col).includes(j));
    if (i >= 0) col[f] = i;
  }
  for (const need of ['ticket_no', 'agent', 'created_at']) if (col[need] == null) throw new Error(`Could not find the "${LABEL[need]}" column. Columns in the file: ${head.join(', ')}.`);
  // what the KPIs will be missing, said plainly
  const warnings = [];
  if (col.first_response_at == null) warnings.push('No "First response" column — first-response KPIs will use the closing time instead.');
  if (col.closed_at == null) warnings.push(col.updated_at != null ? 'No "Closed" column — the "Updated" time is used as the closing time for closed tickets.' : 'No "Closed" column — resolution-time KPIs cannot be worked out.');
  if (col.replies == null) warnings.push('No "Replies" column — the documentation KPI cannot be worked out.');
  const get = (r, f) => { if (col[f] == null) return null; const v = r[col[f]]; return v instanceof Date ? v : String(v ?? '').trim() || null; };
  const closedAt = r => get(r, 'closed_at') ?? (/closed|completed|resolved/i.test(get(r, 'status') || '') ? get(r, 'updated_at') : null);
  const at = new Date().toISOString();
  const up = db.prepare(`INSERT INTO tickets (ticket_no, subject, customer, agent, priority, status, type, department, created_at, first_response_at, closed_at, replies, reopened, demo, imported_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(ticket_no) DO UPDATE SET subject = excluded.subject, customer = excluded.customer, agent = excluded.agent, priority = excluded.priority,
      status = excluded.status, type = excluded.type, department = excluded.department, created_at = excluded.created_at,
      first_response_at = excluded.first_response_at, closed_at = excluded.closed_at, replies = excluded.replies, reopened = excluded.reopened, imported_at = excluded.imported_at`);
  let n = 0, skipped = 0;
  tx(() => {
    for (const r of rows.slice(1)) {
      const created = toDate(get(r, 'created_at'));
      if (!get(r, 'ticket_no') || !created) { skipped++; continue; }
      up.run(String(get(r, 'ticket_no')).replace(/^#/, ''), get(r, 'subject'), get(r, 'customer'), get(r, 'agent'), get(r, 'priority'), get(r, 'status'), get(r, 'type'), get(r, 'department'),
        fmt(created), fmt(toDate(get(r, 'first_response_at'))), fmt(toDate(closedAt(r))),
        get(r, 'replies') == null ? null : +get(r, 'replies') || 0, /^(1|yes|true|y)$/i.test(get(r, 'reopened') || '') ? 1 : 0, demo ? 1 : 0, at);
      n++;
    }
  });
  const agents = db.prepare('SELECT agent, COUNT(*) AS n FROM tickets WHERE imported_at = ? GROUP BY agent ORDER BY n DESC').all(at);
  return { imported: n, skipped, warnings, agents };
}

module.exports = { SOURCES, SLA, figure, importTickets, importXlsx, workMinutes, toDate, fmt, showMins, CSV_COLUMNS };
