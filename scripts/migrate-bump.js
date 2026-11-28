/**
 * migrate-bump.js
 * One-time script to migrate bump leaderboard from Appwrite into Firebase.
 * Run once: node scripts/migrate-bump.js
 */
import dotenv from 'dotenv';
dotenv.config();
import { getAdminDb } from '../lib/firebase.js';

const bumpData = [
  { userId: '742420325559435375', count: 28,  lastBump: 1768876412685 },
  { userId: '731617267959463977', count: 43,  lastBump: 1772028185938 },
  { userId: '1233079293991452776', count: 17, lastBump: 1768549507251 },
  { userId: '873095080938975232', count: 312, lastBump: 1795535066222 },
  { userId: '1306942453479374889', count: 27, lastBump: 1767913268599 },
  { userId: '1382062525478080634', count: 16, lastBump: 1770018187571 },
  { userId: '1330131891973656639', count: 69, lastBump: 1774242157490 },
  { userId: '1330187030289842239', count: 1,  lastBump: 1768392009099 },
  { userId: '1461695210017784026', count: 90, lastBump: 1775171870884 },
  { userId: '1220596043964747807', count: 1,  lastBump: 1771025719657 },
  { userId: '1363806728407482430', count: 1,  lastBump: 1771680390423 },
  { userId: '984470340149338182',  count: 141, lastBump: 1775235988971 },
  { userId: '1294999826588766276', count: 4,  lastBump: 1773838880292 },
  { userId: '1119681040936615947', count: 85, lastBump: 1791131437116 },
  { userId: '1401338803930665111', count: 14, lastBump: 1792490643891 },
  { userId: '985173813455114300',  count: 61, lastBump: 1795690970874 },
  { userId: '727449289428566027',  count: 1,  lastBump: 1782136229855 },
  { userId: '1484938660200845373', count: 107, lastBump: 1795616208028 },
  { userId: '916961898153529374',  count: 7,  lastBump: 1791896123507 },
  { userId: '1386450129996742846', count: 8,  lastBump: 1794158461931 },
];

async function migrate() {
  const adminDb = getAdminDb();
  const col = adminDb.collection('discord_bump');
  let done = 0;
  for (const entry of bumpData) {
    await col.doc(entry.userId).set({ count: entry.count, lastBump: entry.lastBump }, { merge: true });
    console.log(`  ✓ ${entry.userId} — ${entry.count} bumps`);
    done++;
  }
  console.log(`\nMigrated ${done} bump entries to Firestore discord_bump collection.`);
  process.exit(0);
}

migrate().catch(err => { console.error(err); process.exit(1); });
