// 16 Dec 2026: the email password (SMTP_PASS) was in the cPanel Node.js app settings, where anyone who opens the app in cPanel
// sees it. This moves it to a private file outside the app folder (lib/mail.js PASS_FILE: /home/savannaf/.sfkl-kpi-smtp), readable
// by the account only. It never prints the password.
//   npm run smtp-pass-check   (cPanel → Setup Node.js App → Run JS script) — where the password is, and does sign-in to the mailbox work
//   npm run smtp-pass-move    — copies SMTP_PASS from the settings into the file. Then delete SMTP_PASS in the cPanel settings and restart.
const fs = require('fs');
const mail = require('../lib/mail');
const say = (...x) => console.log(...x);
const MOVE = process.argv.includes('--move');
const F = mail.PASS_FILE;

const env = process.env.SMTP_PASS || '';
const fileHas = () => { try { return fs.readFileSync(F, 'utf8').replace(/\r?\n$/, ''); } catch { return null; } };
const mode = () => { try { return (fs.statSync(F).mode & 0o777).toString(8); } catch { return null; } };

say(`Password in the cPanel settings (SMTP_PASS): ${env ? `yes (${env.length} characters)` : 'no'}`);
say(`Password file ${F}: ${fileHas() !== null ? `yes (${fileHas().length} characters, permissions ${mode()})` : 'not there'}`);
if (env && fileHas() !== null) say(`The file ${fileHas() === env ? 'matches' : 'does NOT match'} the cPanel setting.`);

if (MOVE) {
  if (!env) { say('\nNothing to move: SMTP_PASS is not in the cPanel settings.'); }
  else {
    fs.writeFileSync(F, env, { mode: 0o600 });
    fs.chmodSync(F, 0o600);
    say(`\nWritten to ${F} (permissions ${mode()}). Read back: ${fileHas() === env ? 'matches' : 'DOES NOT MATCH'}.`);
    say('Next: delete SMTP_PASS from the cPanel settings (Environment variables), click Save, then restart the app.');
  }
}

if (!mail.on()) { say('\nEmail is not set up (SMTP_HOST missing) — not testing.'); process.exit(0); }
// signs in to the mailbox without sending anything, with the password the app would use now
const using = process.env.SMTP_PASS ? 'the cPanel setting' : 'the file';
mail.mailer().verify().then(() => say(`\nMailbox sign-in WORKS (${process.env.SMTP_USER} on ${process.env.SMTP_HOST}), using ${using}.`))
  .catch(e => { say(`\nMailbox sign-in FAILED using ${using}: ${mail.why ? mail.why(e) : e.message}`); process.exit(1); });
