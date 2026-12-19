// Sending email: sign-in codes, and notifications (lib/notify.js). Set up on the server (cPanel "Setup Node.js App" → environment variables), never in the database:
//   SMTP_HOST   e.g. mail.savannafibre.net        (not set = email is off: sign-in is by password only, with no code)
//   SMTP_PORT   465 (SSL, the default) or 587
//   SMTP_USER   the mailbox it sends from, e.g. kpi@savannafibre.net
//   SMTP_PASS   that mailbox's password — since 16 Dec 2026 NOT in the cPanel settings (they show it to anyone who opens the app
//               there): kept in the file PASS_FILE below, outside the app folder, readable by the account only (scripts/smtp-pass.js).
//               SMTP_PASS in the environment still wins when it is set (e.g. on a laptop).
//   MAIL_FROM   optional, e.g. "SFKL KPI System <kpi@savannafibre.net>" (default: SMTP_USER)
const nodemailer = require('nodemailer');
const fs = require('fs'), path = require('path');

const on = () => !!process.env.SMTP_HOST;
// the mailbox password: SMTP_PASS if set, else the file next to the app folder (/home/savannaf/.sfkl-kpi-smtp on the server)
const PASS_FILE = process.env.SMTP_PASS_FILE || path.join(__dirname, '..', '..', '.sfkl-kpi-smtp');
const password = () => { if (process.env.SMTP_PASS) return process.env.SMTP_PASS; try { return fs.readFileSync(PASS_FILE, 'utf8').replace(/\r?\n$/, ''); } catch { return ''; } };
let transport = null;
function mailer() {
  if (!transport) {
    const port = +process.env.SMTP_PORT || 465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: password() } : undefined,
      connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 20e3
    });
  }
  return transport;
}
const from = () => process.env.MAIL_FROM || (process.env.SMTP_USER ? `SFKL KPI System <${process.env.SMTP_USER}>` : 'SFKL KPI System <no-reply@localhost>');
const send = (to, subject, text, attachments) => mailer().sendMail({ from: from(), to, subject, text, ...(attachments ? { attachments } : {}) });

// j••••@savannafibre.co.ke: enough to recognise, not the whole address
const mask = email => { const [a, d] = String(email).split('@'); return d ? `${a[0]}${'•'.repeat(Math.max(2, Math.min(6, a.length - 1)))}@${d}` : ''; };

// ---------- the branded email (sign-in codes): tables and inline styles, so it looks the same in Outlook, Gmail and on phones ----------
// the plain-text version always goes with it, for mail apps that don't show HTML
const LOGO = [path.join(__dirname, '..', 'templates', 'logo-mail.png'), path.join(__dirname, '..', 'public', 'logo.png')].find(f => fs.existsSync(f)) || ''; // a small copy (~10 KB) keeps the email light
const C = { page: '#F7F2EA', card: '#FFFCF7', band: '#2A1C13', orange: '#B85A12', soft: '#F8EADB', line: '#EBCDAF', ink: '#302219', text: '#5E5044', muted: '#786B5E' };
const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const firstName = name => (name ? String(name).trim().split(/\s+/)[0] : '');
const appUrl = () => (process.env.APP_URL || '').replace(/\/+$/, '');
const font = "font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
function layout({ preview, title, body }) {
  const url = appUrl(), logo = fs.existsSync(LOGO);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${escH(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.page};">${escH(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:${C.card};border:1px solid ${C.line};border-radius:12px;overflow:hidden;">
  <tr><td style="background:${C.band};padding:18px 28px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      ${logo ? `<td style="padding-right:12px;vertical-align:middle;"><img src="cid:sfkl-logo" width="40" height="40" alt="" style="display:block;border:0;border-radius:50%;"></td>` : ''}
      <td style="vertical-align:middle;${font}"><div style="color:#F39A3C;font-size:17px;font-weight:700;line-height:1.2;">Savanna Fibre</div>
        <div style="color:#D9C8B4;font-size:12px;line-height:1.4;">SFKL KPI &amp; Performance</div></td></tr></table></td></tr>
  <tr><td style="height:4px;background:${C.orange};font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td style="padding:30px 28px 8px;${font}color:${C.ink};">${body}</td></tr>
  <tr><td style="padding:18px 28px 24px;${font}border-top:1px solid ${C.line};color:${C.muted};font-size:12px;line-height:1.6;">
    Savanna Fibre (Kenya) Limited · KPI &amp; Performance${url ? `<br><a href="${escH(url)}" style="color:${C.orange};text-decoration:none;">${escH(url.replace(/^https?:\/\//, ''))}</a>` : ''}<br>
    This is an automatic email; replies are not read.</td></tr>
</table></td></tr></table></body></html>`;
}
const logoFile = () => (fs.existsSync(LOGO) ? [{ filename: 'logo.png', path: LOGO, cid: 'sfkl-logo' }] : []);
const sendHtml = (to, subject, text, html) => mailer().sendMail({ from: from(), to, subject, text, html, attachments: logoFile() });

// the 6-digit code, big and spaced out so it is easy to read and type
function codeHtml(code, name) {
  const who = firstName(name);
  return layout({ preview: `Your code is ${code}. It works once, for 10 minutes.`, title: 'Your sign-in code', body: `
    <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:${C.ink};">Your sign-in code</h1>
    <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:${C.text};">${who ? `Hello ${escH(who)}, here` : 'Here'} is the code to sign in to the SFKL KPI System:</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="background:${C.soft};border:1px solid ${C.line};border-radius:10px;padding:18px 10px;">
      <div style="font-family:Consolas,'Courier New',monospace;font-size:36px;font-weight:700;letter-spacing:10px;color:${C.ink};line-height:1.1;padding-left:10px;">${escH(code)}</div>
      <div style="${font}font-size:13px;color:${C.muted};margin-top:8px;">Works once · expires in 10 minutes</div></td></tr></table>
    <p style="margin:20px 0 6px;font-size:14px;line-height:1.6;color:${C.text};">Type it on the sign-in page. <b style="color:${C.ink};">Nobody from SFKL will ever ask you for this code</b> — not HR, IT or your manager.</p>
    <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${C.muted};">Didn't try to sign in? Ignore this email: nobody can sign in without the code.</p>` });
}
const sendCode = (to, code, name) => sendHtml(to, `${code} is your SFKL KPI sign-in code`,
  `${firstName(name) ? `Hello ${firstName(name)},\n\n` : ''}Your sign-in code for the SFKL KPI System is:\n\n    ${code}\n\n` +
  'It works once, for 10 minutes. Nobody from SFKL will ever ask you for it.\n\n' +
  'If you did not try to sign in, ignore this email: nobody can sign in without the code.\n\nSavanna Fibre (Kenya) Limited · KPI & Performance', codeHtml(code, name));
// someone asked for a code with the email of an account that signs in with a password (HR, managers, administrators)
const sendUsePassword = (to, name) => sendHtml(to, 'Signing in to the SFKL KPI System',
  `${firstName(name) ? `Hello ${firstName(name)},\n\n` : ''}Someone asked for a sign-in code for this email address.\n\n` +
  'Your account signs in with your username and password: on the sign-in page choose "Username & password". A code is then emailed to you as a second step.\n\n' +
  'If this was not you, ignore this email.\n\nSavanna Fibre (Kenya) Limited · KPI & Performance',
  layout({ preview: 'Your account signs in with your username and password.', title: 'Signing in to the SFKL KPI System', body: `
    <h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;color:${C.ink};">Use your username and password</h1>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${C.text};">${firstName(name) ? `Hello ${escH(firstName(name))}, someone` : 'Someone'} asked for a sign-in code for this email address.</p>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${C.text};">Your account signs in with your <b style="color:${C.ink};">username and password</b>: on the sign-in page choose <b style="color:${C.ink};">Username &amp; password</b>. A code is then emailed to you as a second step.</p>
    <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:${C.muted};">If this was not you, ignore this email.</p>` }));

// someone does not agree with their job description (lib/jdack.js): to everyone in HR and the administrators
const sendJdDisagree = (to, name, jd, reason) => send(to.join(', '), `${name} does not agree with their JD (${jd.role})`,
  `${name} read the job description for ${jd.role}${jd.dept ? ` (${jd.dept})` : ''}${jd.version ? `, version ${jd.version}` : ''}, and does not agree with it.\n\n` +
  `Their reason:\n\n    ${String(reason).replace(/\n/g, '\n    ')}\n\n` +
  'Open the KPI system: the HR Dashboard lists it under Follow up. Reply to them on the role\'s page (they read your reply and the JD again at their next sign-in), or upload a corrected JD.\n\n' +
  'Internal Audit receives a copy of this email for information. Their line manager and HOD are also told, for information.\n\n' +
  'Savanna Fibre (Kenya) Limited · KPI & Performance');

// an employee signed their scorecard but does not agree with the rating (lib/review.js, part E): to everyone in HR, copy to the Auditors
const sendRatingDisagree = (to, name, role, dept, month, reason, appealBy) => send(to.join(', '), `${name} does not agree with their ${month} rating`,
  `${name}${role ? ` (${role}${dept ? `, ${dept}` : ''})` : ''} signed their ${month} scorecard and ticked "I disagree" in E (Employee response to the rating).\n\n` +
  `Their reasons:\n\n    ${String(reason || '').replace(/\n/g, '\n    ')}\n\n` +
  `They may appeal within 5 working days of HR's signature${appealBy ? `, that is by ${appealBy}` : ''}.\n\n` +
  'Open the KPI system: It is on the Dashboard (Follow up) and under HR signatures → Escalated to HR. HR follows it up and replies on the scorecard, or signs it as it is.\n\n' +
  'Internal Audit receives a copy of this email for information. Their line manager and HOD are also told, for information.\n\n' +
  'Savanna Fibre (Kenya) Limited · KPI & Performance');

// why a send failed, in plain words, for the activity log (the server's answer and error code; never the password)
function why(e) {
  const c = e && e.code, said = String((e && (e.response || e.message)) || '').replace(/\s+/g, ' ').slice(0, 140);
  const plain = c === 'EAUTH' ? 'the mailbox or its password (SMTP_USER / SMTP_PASS) is not accepted'
    : /ECONNREFUSED|ETIMEDOUT|ESOCKET|ECONNECTION|EHOSTUNREACH|ENOTFOUND|EDNS/.test(c || '') ? `could not reach ${process.env.SMTP_HOST}:${+process.env.SMTP_PORT || 465} (wrong host or port, or the server blocks it)`
    : c === 'EENVELOPE' ? 'the mail server refused the sender or the recipient' : 'the mail server said no';
  return `${plain}. Server: ${c || ''} ${said}`.trim();
}

module.exports = { PASS_FILE, password, mailer, on, mask, why, send, sendCode, sendUsePassword, sendJdDisagree, sendRatingDisagree };
