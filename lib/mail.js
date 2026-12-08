// Sending email: sign-in codes, and notifications (lib/notify.js). Set up on the server (cPanel "Setup Node.js App" → environment variables), never in the database:
//   SMTP_HOST   e.g. mail.savannafibre.net        (not set = email is off: sign-in is by password only, with no code)
//   SMTP_PORT   465 (SSL, the default) or 587
//   SMTP_USER   the mailbox it sends from, e.g. kpi@savannafibre.net
//   SMTP_PASS   that mailbox's password
//   MAIL_FROM   optional, e.g. "SFKL KPI System <kpi@savannafibre.net>" (default: SMTP_USER)
const nodemailer = require('nodemailer');

const on = () => !!process.env.SMTP_HOST;
let transport = null;
function mailer() {
  if (!transport) {
    const port = +process.env.SMTP_PORT || 465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 15e3, greetingTimeout: 15e3, socketTimeout: 20e3
    });
  }
  return transport;
}
const from = () => process.env.MAIL_FROM || (process.env.SMTP_USER ? `SFKL KPI System <${process.env.SMTP_USER}>` : 'SFKL KPI System <no-reply@localhost>');
const send = (to, subject, text, attachments) => mailer().sendMail({ from: from(), to, subject, text, ...(attachments ? { attachments } : {}) });

// j••••@savannafibre.co.ke: enough to recognise, not the whole address
const mask = email => { const [a, d] = String(email).split('@'); return d ? `${a[0]}${'•'.repeat(Math.max(2, Math.min(6, a.length - 1)))}@${d}` : ''; };

const sendCode = (to, code, name) => send(to, `${code} is your SFKL KPI sign-in code`,
  `${name ? `Hello ${name.split(' ')[0]},\n\n` : ''}Your sign-in code for the SFKL KPI System is:\n\n    ${code}\n\n` +
  'It works once, for 10 minutes. Nobody from SFKL will ever ask you for it.\n\n' +
  'If you did not try to sign in, ignore this email: nobody can sign in without the code.\n\nSavanna Fibre (Kenya) Limited · KPI & Performance');
// someone asked for a code with the email of an account that signs in with a password (HR, managers, administrators)
const sendUsePassword = (to, name) => send(to, 'Signing in to the SFKL KPI System',
  `${name ? `Hello ${name.split(' ')[0]},\n\n` : ''}Someone asked for a sign-in code for this email address.\n\n` +
  'Your account signs in with your username and password: on the sign-in page choose "Username & password". A code is then emailed to you as a second step.\n\n' +
  'If this was not you, ignore this email.\n\nSavanna Fibre (Kenya) Limited · KPI & Performance');

// someone does not agree with their job description (lib/jdack.js): to everyone in HR and the administrators
const sendJdDisagree = (to, name, jd, reason) => send(to.join(', '), `${name} does not agree with their JD (${jd.role})`,
  `${name} read the job description for ${jd.role}${jd.dept ? ` (${jd.dept})` : ''}${jd.version ? `, version ${jd.version}` : ''}, and does not agree with it.\n\n` +
  `Their reason:\n\n    ${String(reason).replace(/\n/g, '\n    ')}\n\n` +
  'Open the KPI system: the HR Dashboard lists it under Follow up. Reply to them on the role\'s page (they read your reply and the JD again at their next sign-in), or upload a corrected JD.\n\n' +
  'Savanna Fibre (Kenya) Limited · KPI & Performance');

// an employee signed their scorecard but does not agree with the rating (lib/review.js, part E): to everyone in HR
const sendRatingDisagree = (to, name, role, dept, month, reason, appealBy) => send(to.join(', '), `${name} does not agree with their ${month} rating`,
  `${name}${role ? ` (${role}${dept ? `, ${dept}` : ''})` : ''} signed their ${month} scorecard and ticked "I disagree" in E (Employee response to the rating).\n\n` +
  `Their reasons:\n\n    ${String(reason || '').replace(/\n/g, '\n    ')}\n\n` +
  `They may appeal within 5 working days of their line manager's signature${appealBy ? `, that is by ${appealBy}` : ''}.\n\n` +
  'Open the KPI system: It is on the Dashboard (Follow up) and under HR signatures → Escalated to HR. Follow it up and reply on the scorecard, or sign it as it is.\n\n' +
  'Savanna Fibre (Kenya) Limited · KPI & Performance');

module.exports = { on, mask, send, sendCode, sendUsePassword, sendJdDisagree, sendRatingDisagree };
