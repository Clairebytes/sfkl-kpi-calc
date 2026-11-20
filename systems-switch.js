// Pause or bring back "figures from a work system" (IT Helpdesk, APIs) for the pilot.
//   node systems-switch.js off  — KPIs set to "From a system" become "Entered by hand" and helpdesk counting rules are
//                                  taken off their measures; what they were is saved in data/systems-paused.json
//   node systems-switch.js on   — puts them back from that file
// Also set SYSTEMS at the top of public/app.js to match, so the screens show or hide the system options.
const fs = require('fs');
const path = require('path');
const { db, tx } = require('./lib/db');

const FILE = path.join(__dirname, 'data', 'systems-paused.json');
const mode = process.argv[2];

if (mode === 'off') {
  if (fs.existsSync(FILE)) { console.log('Already off — data/systems-paused.json exists. Run "on" first.'); process.exit(1); }
  const kpis = db.prepare("SELECT id, name, data_from FROM kpis WHERE data_from = 'system'").all();
  const measures = db.prepare("SELECT id, name, source_key FROM measures WHERE source_key IS NOT NULL AND source_key <> ''").all();
  fs.writeFileSync(FILE, JSON.stringify({ saved: new Date().toISOString(), kpis, measures }, null, 2));
  tx(() => {
    for (const k of kpis) db.prepare("UPDATE kpis SET data_from = 'manual' WHERE id = ?").run(k.id);
    for (const m of measures) db.prepare('UPDATE measures SET source_key = NULL WHERE id = ?').run(m.id);
  });
  console.log(`Off: ${kpis.length} KPIs now "Entered by hand", ${measures.length} measures no longer counted from a system. Saved in ${FILE}`);
} else if (mode === 'on') {
  if (!fs.existsSync(FILE)) { console.log('Nothing to bring back — data/systems-paused.json not found.'); process.exit(1); }
  const { kpis, measures } = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  tx(() => {
    // only KPIs still "Entered by hand" go back, so a choice made since then is kept
    for (const k of kpis) db.prepare("UPDATE kpis SET data_from = ? WHERE id = ? AND data_from = 'manual'").run(k.data_from, k.id);
    for (const m of measures) db.prepare("UPDATE measures SET source_key = ? WHERE id = ? AND (source_key IS NULL OR source_key = '')").run(m.source_key, m.id);
  });
  fs.renameSync(FILE, FILE.replace(/\.json$/, `-restored-${Date.now()}.json`));
  console.log(`On: ${kpis.length} KPIs and ${measures.length} measures put back.`);
} else console.log('usage: node systems-switch.js off | on');
