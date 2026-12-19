// 18 Dec 2026: what on the hosting account could be deleted to free space? This only LOOKS; nothing is changed or deleted.
//   npm run cleanup-check   (cPanel → Setup Node.js App → Run JS script)
// Lists: mail Trash / Junk / Spam folders (and old mail in them), every mailbox's size, old app backups, caches, log files,
// and big single files outside mail.
const fs = require('fs'), os = require('os'), path = require('path');
const APP = path.join(__dirname, '..'), HOME = os.homedir() || process.env.HOME || path.dirname(APP);
const say = (...x) => console.log(...x);
const mb = n => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
const DAY = 86400e3, now = Date.now();

function walk(p, each) { // every file under p (links not followed, unreadable folders skipped)
  let st; try { st = fs.lstatSync(p); } catch { return; }
  if (st.isSymbolicLink()) return;
  if (!st.isDirectory()) { each(p, st); return; }
  let names; try { names = fs.readdirSync(p); } catch { return; }
  for (const n of names) walk(path.join(p, n), each);
}
const sizeOf = p => { let b = 0, n = 0, old = 0; walk(p, (f, st) => { b += st.size; n++; if (now - st.mtimeMs > 90 * DAY) old += st.size; }); return { b, n, old }; };
const dirs = p => { try { return fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; } };

say('=== CHECK ONLY — nothing is changed or deleted ===\n');

// ---- mail ----
const MAIL = path.join(HOME, 'mail');
const JUNKY = /^\.(trash|deleted[ _]?(items|messages)|junk|junk[ _]?e-?mail|spam|bulk[ _]?mail)$/i;
const boxes = [];
for (const dom of dirs(MAIL).filter(d => d.includes('.'))) {
  for (const user of dirs(path.join(MAIL, dom))) {
    const root = path.join(MAIL, dom, user), all = sizeOf(root);
    const bins = dirs(root).filter(f => JUNKY.test(f)).map(f => ({ f, ...sizeOf(path.join(root, f)) })).filter(x => x.b > 0);
    const sent = dirs(root).filter(f => /^\.sent/i.test(f)).reduce((s, f) => s + sizeOf(path.join(root, f)).b, 0);
    boxes.push({ box: `${user}@${dom}`, all, bins, binB: bins.reduce((s, x) => s + x.b, 0), sent });
  }
}
const tot = boxes.reduce((s, x) => s + x.all.b, 0), binTot = boxes.reduce((s, x) => s + x.binB, 0);
const old = boxes.reduce((s, x) => s + x.all.old, 0);
say(`MAIL: ${boxes.length} mailboxes, ${mb(tot)} in all; ${mb(old)} of it is mail older than 90 days`);
say(`  In Trash / Deleted / Junk / Spam folders: ${mb(binTot)} — safe to empty (people already threw it away)`);
for (const x of boxes.filter(x => x.binB > 20 * 1024 ** 2).sort((a, b) => b.binB - a.binB).slice(0, 25))
  say(`    ${mb(x.binB).padStart(9)}  ${x.box}   (${x.bins.map(y => `${y.f.slice(1)} ${mb(y.b)}`).join(', ')})`);
say('\n  Biggest mailboxes (whole box / of it Sent):');
for (const x of boxes.sort((a, b) => b.all.b - a.all.b).slice(0, 15))
  say(`    ${mb(x.all.b).padStart(9)}  ${x.box}   sent ${mb(x.sent)}, older than 90 days ${mb(x.all.old)}`);
const orphan = dirs(MAIL).filter(d => !d.includes('.') && !d.startsWith('.') && !['cur', 'new', 'tmp'].includes(d));
if (orphan.length) say('  Other folders in mail/:', orphan.join(', '));
const cpMain = ['cur', 'new', '.Trash', '.Junk', '.spam', '.Sent'].map(f => path.join(MAIL, f)).filter(f => fs.existsSync(f));
if (cpMain.length) say(`  The cPanel account's own default mailbox: ${mb(cpMain.reduce((s, f) => s + sizeOf(f).b, 0))}`);

// ---- old copies, caches, logs ----
say('\nOLD BACKUPS / COPIES in the home folder:');
let bk = 0;
for (const d of fs.readdirSync(HOME)) {
  if (/backup|\.bak$|-old$|_old$|\.zip$|\.tar|\.gz$|^softaculous_backups$/i.test(d)) {
    const s = sizeOf(path.join(HOME, d)); bk += s.b;
    let t = ''; try { t = fs.statSync(path.join(HOME, d)).mtime.toISOString().slice(0, 10); } catch {}
    say(`    ${mb(s.b).padStart(9)}  ${d}  (${t})`);
  }
}
say(`  together: ${mb(bk)}`);
say('\nCACHES (rebuilt automatically when needed):');
for (const d of ['.npm', '.cache', '.razor', 'tmp', '.trash', '.cpanel/caches', '.softaculous', '.cagefs/tmp']) {
  const p = path.join(HOME, d); if (fs.existsSync(p)) say(`    ${mb(sizeOf(p).b).padStart(9)}  ${d}`);
}

// ---- logs and big files outside mail ----
const logs = [], big = [];
for (const d of fs.readdirSync(HOME)) {
  if (d === 'mail') continue;
  walk(path.join(HOME, d), (f, st) => {
    if (/(^|\/)(error_log|php_errorlog|.*\.log(\.\d+)?(\.gz)?)$/i.test(f) && st.size > 1024 ** 2) logs.push({ f, b: st.size });
    else if (st.size > 50 * 1024 ** 2) big.push({ f, b: st.size, t: st.mtime.toISOString().slice(0, 10) });
  });
}
say(`\nLOG FILES over 1 MB (${mb(logs.reduce((s, x) => s + x.b, 0))}):`);
for (const x of logs.sort((a, b) => b.b - a.b).slice(0, 15)) say(`    ${mb(x.b).padStart(9)}  ${x.f.replace(HOME + '/', '')}`);
say('\nSINGLE FILES over 50 MB outside mail:');
for (const x of big.sort((a, b) => b.b - a.b).slice(0, 20)) say(`    ${mb(x.b).padStart(9)}  ${x.f.replace(HOME + '/', '')}  (${x.t})`);

say('\nTop folders in public_html:');
const PH = path.join(HOME, 'public_html');
for (const d of dirs(PH).map(d => ({ d, ...sizeOf(path.join(PH, d)) })).sort((a, b) => b.b - a.b).slice(0, 12)) say(`    ${mb(d.b).padStart(9)}  ${d.d}`);
say('\nSend this to Claude.');
