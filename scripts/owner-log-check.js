// 12 Nov 2026: shows, for every active Administrator, whether the "Set the owner account" line appears in the activity log
// they see on Users & access → Activity. Only looks; nothing is changed.
//   npm run owner-log-check   (cPanel → Setup Node.js App → Run JS script)
const { db } = require('../lib/db');
const auth = require('../lib/auth');

const admins = db.prepare("SELECT id, name, username, protected FROM users WHERE role = 'admin' AND active = 1 ORDER BY name").all();
console.log('=== CHECK ONLY — nothing is changed ===\n');
console.log('Does the "Set the owner account" line show in each administrator\'s activity log?');
for (const a of admins) {
  const sees = auth.activity({ id: a.id }).some(r => r.action === 'Set the owner account');
  console.log(`   ${a.name} (${a.username}): ${sees ? 'YES — shown' : 'no — hidden'}${a.protected ? '   ← the owner account' : ''}`);
}
console.log('\nOnly the owner account should say YES. Send this to Claude.');
