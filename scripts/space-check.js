// 9 Nov 2026: a manager could not attach evidence — the server said it was full. This only LOOKS; nothing is changed or deleted.
//   npm run space-check   (cPanel → Setup Node.js App → Run JS script)
// Shows how much room is left on the server's disk (and in the temp folder), how much this app uses,
// and the biggest folders in the home folder, so you can see what is filling it up.
const fs = require('fs'), os = require('os'), path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APP = path.join(__dirname, '..'), HOME = os.homedir() || process.env.HOME || path.dirname(APP); // cPanel's Run JS script has no HOME set
const say = (...x) => console.log(...x);
const mb = n => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

function sizeOf(p) { // bytes and file count under p; links are not followed, unreadable folders are skipped
  let bytes = 0, files = 0;
  const walk = d => {
    let st; try { st = fs.lstatSync(d); } catch { return; }
    if (st.isSymbolicLink()) return;
    if (!st.isDirectory()) { bytes += st.size; files++; return; }
    let names; try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) walk(path.join(d, n));
  };
  walk(p);
  return { bytes, files };
}
function free(p) {
  try { const s = fs.statfsSync(p); return `${mb(s.bavail * s.bsize)} free of ${mb(s.blocks * s.bsize)}`; } catch (e) { return `could not read (${e.code || e.message})`; }
}

say('=== CHECK ONLY — nothing is changed ===\n');
say('Room left on the disk');
say(`   home folder (${HOME}): ${free(HOME)}`);
say(`   temp folder (${os.tmpdir()}): ${free(os.tmpdir())}`);
try { // can we actually write? (a quota can be full even when the disk is not)
  const t = path.join(APP, 'data', `.space-test-${process.pid}`);
  fs.writeFileSync(t, Buffer.alloc(1024 * 1024)); fs.unlinkSync(t);
  say('   writing a 1 MB test file in the app\'s data folder: OK');
} catch (e) { say(`   writing a 1 MB test file in the app's data folder: FAILED — ${e.code || ''} ${e.message}`); }

say('\nThis app');
for (const [label, rel] of [['database', 'data/kpi-calc.db'], ['evidence files', 'data/evidence'], ['whole data folder (incl. backups)', 'data'], ['code libraries (node_modules)', 'node_modules'], ['whole app', '.']]) {
  const s = sizeOf(path.join(APP, rel)); say(`   ${label}: ${mb(s.bytes)} (${s.files} files)`);
}
try {
  const db = new DatabaseSync(path.join(APP, 'data', 'kpi-calc.db'), { readOnly: true });
  const ev = db.prepare('SELECT COUNT(*) n, COALESCE(SUM(size), 0) b, COUNT(DISTINCT sha256) u FROM evidence').get();
  say(`   evidence uploads on record: ${ev.n} (${mb(ev.b)}), ${ev.u} different files`);
} catch (e) { say(`   evidence records: could not read (${e.message})`); }
const extra = fs.readdirSync(path.join(APP, 'data')).filter(n => !/^kpi-calc\.db(-wal|-shm)?$/.test(n) && /\.db|before/i.test(n))
  .map(n => ({ n, bytes: sizeOf(path.join(APP, 'data', n)).bytes }));
if (extra.length) {
  say(`   old copies/backups in data/: ${extra.length} (${mb(extra.reduce((t, x) => t + x.bytes, 0))}); database copies:`);
  extra.filter(x => /\.db$/i.test(x.n)).forEach(x => say(`      ${x.n} (${mb(x.bytes)})`));
}

say(`\nBiggest things in ${HOME} (this can take a minute)`);
const top = [];
for (const n of fs.readdirSync(HOME)) { const s = sizeOf(path.join(HOME, n)); top.push({ n, ...s }); }
top.sort((a, b) => b.bytes - a.bytes).slice(0, 25).forEach(x => say(`   ${mb(x.bytes).padStart(10)}  ${x.n}${x.files > 1 ? `  (${x.files} files)` : ''}`));
say(`   total: ${mb(top.reduce((t, x) => t + x.bytes, 0))}`);
say('\nSend this to Claude.');
