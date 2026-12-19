// 18 Dec 2026: Internal Audit signs scorecards last (Auditor accounts, role "management"). This only LOOKS; nothing is changed.
//   npm run audit-check   (cPanel → Setup Node.js App → Run JS script)
// Lists every Auditor account and the staff record it is linked to (an Auditor can never sign their own scorecard, which
// is known only through that link), any other account linked to the same staff record, and whether the new columns are in.
const { db } = require('../lib/db');
const say = (...x) => console.log(...x);
say('=== CHECK ONLY — nothing is changed ===  now', new Date().toISOString(), '(UTC)\n');
const us = db.prepare("SELECT id, username, name, role, active, employee_id FROM users WHERE role = 'management' ORDER BY id").all();
say(`Auditor accounts (role management): ${us.length}`);
for (const u of us) {
  const e = u.employee_id && db.prepare('SELECT id, name, staff_no, active FROM employees WHERE id = ?').get(u.employee_id);
  const others = u.employee_id ? db.prepare('SELECT id, username, role, active FROM users WHERE employee_id = ? AND id <> ?').all(u.employee_id, u.id) : [];
  const same = !e ? db.prepare('SELECT id, name, staff_no FROM employees WHERE active = 1 AND lower(name) LIKE ?').all('%' + String(u.name || '').toLowerCase().split(' ')[0] + '%').slice(0, 5) : [];
  say(`  #${u.id} ${u.username} "${u.name}" active=${u.active} → staff record: ${e ? `#${e.id} ${e.name} ${e.staff_no || ''}` : 'NONE'}`
    + (others.length ? ` · same person's other accounts: ${others.map(o => `#${o.id} ${o.username} (${o.role})`).join(', ')}` : '')
    + (same.length ? ` · possible staff records: ${same.map(s => `#${s.id} ${s.name} ${s.staff_no || ''}`).join('; ')}` : ''));
}
const cols = db.prepare('PRAGMA table_info(review_comments)').all().map(c => c.name);
say('\nreview_comments has ia_status/ia_by/ia_at:', ['ia_status', 'ia_note', 'ia_by', 'ia_at'].every(c => cols.includes(c)) ? 'yes' : 'NO (app not restarted yet)');
say('setting ia_from:', (db.prepare("SELECT value FROM settings WHERE key = 'ia_from'").get() || {}).value || '(not set — default 2026-11-01)');
say('setting audit_copy_users:', (db.prepare("SELECT value FROM settings WHERE key = 'audit_copy_users'").get() || {}).value || '(not set — default 189,190)');
