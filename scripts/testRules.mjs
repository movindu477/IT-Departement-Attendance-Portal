// Verifies the privacy boundary of firestore.rules against the Firestore
// emulator. Run with:  npx firebase emulators:exec --only firestore "node scripts/testRules.mjs"
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs, serverTimestamp } from 'firebase/firestore';

const ME = 'uid_me';
const OTHER = 'uid_other';

const testEnv = await initializeTestEnvironment({
  projectId: 'attendance-portal-it',
  firestore: {
    rules: readFileSync('firestore.rules', 'utf8'),
    host: '127.0.0.1',
    port: 8080,
  },
});

// Seed documents bypassing rules, so reads have something real to hit.
await testEnv.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'users', OTHER), { name: 'Other', role: 'staff', jobTitle: 'Engineer' });
  await setDoc(doc(db, 'users', ME), { name: 'Me', role: 'staff', jobTitle: 'Engineer' });
  await setDoc(doc(db, 'userPrivate', OTHER), { hourlyRate: 999 });
  await setDoc(doc(db, 'userPrivate', ME), { hourlyRate: 240 });
  await setDoc(doc(db, 'publicStats', OTHER), { uid: OTHER, month: '2026-09', daysPresent: 3 });
  await setDoc(doc(db, 'attendance', `${OTHER}_2026-09-01`), { userId: OTHER, salary: 1920, hours: '8.00' });
  await setDoc(doc(db, 'attendance', `${ME}_2026-09-01`), { userId: ME, salary: 1920, hours: '8.00' });
  await setDoc(doc(db, 'monthlyReports', 'r_other'), { userId: OTHER, month: '2026-09' });
  await setDoc(doc(db, 'monthlyArchives', `${ME}_2026-09`), {
    userId: ME, month: '2026-09', path: `${ME}/2026-09.xlsx`, bytes: 8192, daysPresent: 20, totalHours: 160,
  });
  await setDoc(doc(db, 'monthlyArchives', `${OTHER}_2026-09`), {
    userId: OTHER, month: '2026-09', path: `${OTHER}/2026-09.xlsx`, bytes: 8192, daysPresent: 18, totalHours: 144,
  });
  await setDoc(doc(db, 'monthlyArchives', '_team_2026-09'), {
    month: '2026-09', path: '_team/2026-09.xlsx', bytes: 16384, staffCount: 5,
  });
  await setDoc(doc(db, 'archiveFiles', `${ME}_2026-09`), { userId: ME, month: '2026-09', base64: 'UEsDBA==' });
  await setDoc(doc(db, 'archiveFiles', `${OTHER}_2026-09`), { userId: OTHER, month: '2026-09', base64: 'UEsDBA==' });
  await setDoc(doc(db, 'archiveFiles', '_team_2026-09'), { month: '2026-09', base64: 'UEsDBA==' });
  await setDoc(doc(db, 'snapshots', '2026-09-30'), { months: ['2026-08', '2026-09'], attendance: {} });
});

const me = testEnv.authenticatedContext(ME).firestore();
const anon = testEnv.unauthenticatedContext().firestore();
// Admin status comes from a custom claim on the token, simulated here the
// same way the emulator simulates any other claim - never from a Firestore field.
const admin = testEnv.authenticatedContext('uid_admin', { admin: true }).firestore();

const results = [];
const check = async (name, promise) => {
  try { await promise; results.push([true, name]); }
  catch (e) { results.push([false, name + ' :: ' + e.message]); }
};

// --- the boundary Step 15 cares about --------------------------------------
await check("DENY  read another user's pay data",
  assertFails(getDoc(doc(me, 'userPrivate', OTHER))));
await check("DENY  read another user's attendance (carries salary)",
  assertFails(getDoc(doc(me, 'attendance', `${OTHER}_2026-09-01`))));
await check('DENY  unfiltered attendance query',
  assertFails(getDocs(query(collection(me, 'attendance')))));
await check("DENY  query another user's attendance",
  assertFails(getDocs(query(collection(me, 'attendance'), where('userId', '==', OTHER)))));
await check("DENY  write another user's profile",
  assertFails(setDoc(doc(me, 'users', OTHER), { name: 'hacked' })));
await check("DENY  write another user's publicStats",
  assertFails(setDoc(doc(me, 'publicStats', OTHER), { uid: OTHER, daysPresent: 99 })));
await check('DENY  create attendance owned by someone else',
  assertFails(setDoc(doc(me, 'attendance', `${OTHER}_2026-09-02`), { userId: OTHER })));
await check("DENY  delete another user's attendance",
  assertFails(deleteDoc(doc(me, 'attendance', `${OTHER}_2026-09-01`))));
await check('DENY  delete own attendance record (soft-delete only)',
  assertFails(deleteDoc(doc(me, 'attendance', `${ME}_2026-09-01`))));
await check('DENY  signed-out read of users',
  assertFails(getDoc(doc(anon, 'users', OTHER))));

// --- publicStats field guard: shape, not just ownership --------------------
const STATS_OK = {
  uid: ME, name: 'Me', month: '2026-09',
  daysPresent: 3, currentStreak: 2, lastMarked: '2026-09-03',
  updatedAt: serverTimestamp(),
};

await check('DENY  publicStats carrying a salary key',
  assertFails(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, salary: 1920 })));
await check('DENY  publicStats carrying an hours key',
  assertFails(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, hours: '8.00' })));
await check('DENY  publicStats carrying checkIn/checkOut',
  assertFails(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, checkIn: '08:30', checkOut: '17:30' })));
await check('DENY  publicStats carrying an unknown key',
  assertFails(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, hourlyRate: 240 })));
await check('ALLOW publicStats with exactly the seven permitted keys',
  assertSucceeds(setDoc(doc(me, 'publicStats', ME), STATS_OK)));
await check('ALLOW publicStats with a null currentStreak (non-current month)',
  assertSucceeds(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, month: '2026-08', currentStreak: null })));
await check('ALLOW publicStats with a null lastMarked (no days present)',
  assertSucceeds(setDoc(doc(me, 'publicStats', ME), { ...STATS_OK, daysPresent: 0, currentStreak: 0, lastMarked: null })));

// --- monthlyReports ownership ---------------------------------------------
await check("DENY  create monthlyReports with someone else's userId",
  assertFails(setDoc(doc(me, 'monthlyReports', 'r_other'), { userId: OTHER, month: '2026-09' })));
await check('ALLOW create own monthlyReports',
  assertSucceeds(setDoc(doc(me, 'monthlyReports', 'r_me'), { userId: ME, month: '2026-09' })));
await check('ALLOW own monthlyReports query (as the month-end banner issues it)',
  assertSucceeds(getDocs(query(collection(me, 'monthlyReports'), where('userId', '==', ME)))));
await check("DENY  monthlyReports query not limited to own userId",
  assertFails(getDocs(query(collection(me, 'monthlyReports'), where('month', '==', '2026-09')))));

// --- archiveLog: server-only (no rule of its own, so default-deny) -----------
await check('DENY  staff reads archiveLog',
  assertFails(getDoc(doc(me, 'archiveLog', '2026-09_2026-10-01_initial'))));
await check('DENY  admin client reads archiveLog',
  assertFails(getDoc(doc(admin, 'archiveLog', '2026-09_2026-10-01_initial'))));
await check('DENY  admin client writes archiveLog',
  assertFails(setDoc(doc(admin, 'archiveLog', '2026-09_2026-10-01_initial'), { outcome: 'archived' })));

// --- reminderLog: server-only -------------------------------------------------
await check('DENY  staff reads reminderLog',
  assertFails(getDoc(doc(me, 'reminderLog', `sheet-ready_2026-09_${ME}`))));
await check('DENY  staff writes reminderLog',
  assertFails(setDoc(doc(me, 'reminderLog', `sheet-ready_2026-09_${ME}`), { uid: ME })));
await check('DENY  admin client reads reminderLog',
  assertFails(getDoc(doc(admin, 'reminderLog', `sheet-ready_2026-09_${ME}`))));
await check('DENY  admin client writes reminderLog',
  assertFails(setDoc(doc(admin, 'reminderLog', `sheet-ready_2026-09_${ME}`), { uid: ME })));

// --- what must still work --------------------------------------------------
await check('ALLOW read own pay data',
  assertSucceeds(getDoc(doc(me, 'userPrivate', ME))));
await check("ALLOW read another user's public profile (team page)",
  assertSucceeds(getDoc(doc(me, 'users', OTHER))));
await check("ALLOW read another user's publicStats (team page)",
  assertSucceeds(getDoc(doc(me, 'publicStats', OTHER))));
await check('ALLOW own attendance query (as the Dashboard issues it)',
  assertSucceeds(getDocs(query(collection(me, 'attendance'), where('userId', '==', ME)))));
await check('ALLOW write own publicStats',
  assertSucceeds(setDoc(doc(me, 'publicStats', ME), { uid: ME, month: '2026-09', daysPresent: 1 })));
await check('ALLOW create own attendance',
  assertSucceeds(setDoc(doc(me, 'attendance', `${ME}_2026-09-02`), { userId: ME, salary: 100 })));
await check('ALLOW update own attendance (including soft-delete to Day Off)',
  assertSucceeds(setDoc(doc(me, 'attendance', `${ME}_2026-09-01`), { userId: ME, status: 'Day Off', hours: '0.00', salary: 0 })));

// --- admin: read-only on attendance, read access to pay data -------------
await check("DENY  non-admin reads another user's attendance",
  assertFails(getDoc(doc(me, 'attendance', `${OTHER}_2026-09-01`))));
await check('DENY  non-admin unfiltered attendance query',
  assertFails(getDocs(query(collection(me, 'attendance')))));
await check("ALLOW admin reads another user's attendance",
  assertSucceeds(getDoc(doc(admin, 'attendance', `${OTHER}_2026-09-01`))));
await check('ALLOW admin unfiltered attendance query',
  assertSucceeds(getDocs(query(collection(admin, 'attendance')))));
await check('DENY  admin writes any attendance record',
  assertFails(setDoc(doc(admin, 'attendance', `${OTHER}_2026-09-03`), { userId: OTHER, hours: '1.00' })));
await check("DENY  admin updates another user's attendance",
  assertFails(setDoc(doc(admin, 'attendance', `${OTHER}_2026-09-01`), { userId: OTHER, hours: '9.99' })));
await check('DENY  admin deletes any attendance record',
  assertFails(deleteDoc(doc(admin, 'attendance', `${OTHER}_2026-09-01`))));
await check("ALLOW admin reads another user's userPrivate",
  assertSucceeds(getDoc(doc(admin, 'userPrivate', OTHER))));
await check("DENY  admin writes another user's userPrivate",
  assertFails(setDoc(doc(admin, 'userPrivate', OTHER), { hourlyRate: 1 })));
await check("ALLOW admin reads another user's monthlyReports",
  assertSucceeds(getDoc(doc(admin, 'monthlyReports', 'r_other'))));
await check("DENY  a user who sets role:'admin' in their own users doc gains any access",
  assertFails((async () => {
    await setDoc(doc(me, 'users', ME), { name: 'Me', role: 'admin', jobTitle: 'Engineer' });
    return getDoc(doc(me, 'attendance', `${OTHER}_2026-09-01`));
  })()));

// --- settings: payroll readable by staff (flat weekend rates), else admin --
await check('ALLOW staff reads settings/payroll',
  assertSucceeds(getDoc(doc(me, 'settings', 'payroll'))));
await check('DENY  signed-out reads settings/payroll',
  assertFails(getDoc(doc(anon, 'settings', 'payroll'))));
await check('DENY  staff writes settings/payroll',
  assertFails(setDoc(doc(me, 'settings', 'payroll'), { saturdayRate: 1, sundayRate: 1 })));
await check('DENY  staff updates settings/payroll',
  assertFails(setDoc(doc(me, 'settings', 'payroll'), { saturdayRate: 1 }, { merge: true })));
await check('DENY  staff reads any other settings document',
  assertFails(getDoc(doc(me, 'settings', 'other'))));
await check('ALLOW admin reads settings/payroll',
  assertSucceeds(getDoc(doc(admin, 'settings', 'payroll'))));
await check('ALLOW admin writes settings/payroll',
  assertSucceeds(setDoc(doc(admin, 'settings', 'payroll'), { saturdayRate: 360, sundayRate: 480 })));

// --- monthlyArchives: server-write only; owner reads own, admin reads all -
await check('DENY  owner writes monthlyArchives',
  assertFails(setDoc(doc(me, 'monthlyArchives', `${ME}_2026-10`), { userId: ME, month: '2026-10' })));
await check('DENY  admin client writes monthlyArchives (server-only)',
  assertFails(setDoc(doc(admin, 'monthlyArchives', '_team_2026-10'), { month: '2026-10' })));
await check('DENY  owner deletes own monthlyArchives',
  assertFails(deleteDoc(doc(me, 'monthlyArchives', `${ME}_2026-09`))) );
await check('ALLOW owner reads own monthlyArchives',
  assertSucceeds(getDoc(doc(me, 'monthlyArchives', `${ME}_2026-09`))));
await check('ALLOW owner queries own monthlyArchives',
  assertSucceeds(getDocs(query(collection(me, 'monthlyArchives'), where('userId', '==', ME)))));
await check("DENY  non-admin reads another user's monthlyArchives",
  assertFails(getDoc(doc(me, 'monthlyArchives', `${OTHER}_2026-09`))));
await check('DENY  non-admin reads team monthlyArchives',
  assertFails(getDoc(doc(me, 'monthlyArchives', '_team_2026-09'))));
await check("ALLOW admin reads another user's monthlyArchives",
  assertSucceeds(getDoc(doc(admin, 'monthlyArchives', `${OTHER}_2026-09`))));
await check('ALLOW admin reads team monthlyArchives',
  assertSucceeds(getDoc(doc(admin, 'monthlyArchives', '_team_2026-09'))));
await check('ALLOW admin queries all monthlyArchives',
  assertSucceeds(getDocs(collection(admin, 'monthlyArchives'))));

// --- archiveFiles: the sheets themselves, same access as monthlyArchives ---
await check('ALLOW owner reads own archiveFiles',
  assertSucceeds(getDoc(doc(me, 'archiveFiles', `${ME}_2026-09`))));
await check("DENY  non-admin reads another user's archiveFiles",
  assertFails(getDoc(doc(me, 'archiveFiles', `${OTHER}_2026-09`))));
await check('DENY  non-admin reads team archiveFiles',
  assertFails(getDoc(doc(me, 'archiveFiles', '_team_2026-09'))));
await check('DENY  non-admin unfiltered archiveFiles query',
  assertFails(getDocs(collection(me, 'archiveFiles'))));
await check('DENY  signed-out read of archiveFiles',
  assertFails(getDoc(doc(anon, 'archiveFiles', `${ME}_2026-09`))));
await check("ALLOW admin reads another user's archiveFiles",
  assertSucceeds(getDoc(doc(admin, 'archiveFiles', `${OTHER}_2026-09`))));
await check('ALLOW admin reads team archiveFiles',
  assertSucceeds(getDoc(doc(admin, 'archiveFiles', '_team_2026-09'))));
await check('DENY  owner creates archiveFiles',
  assertFails(setDoc(doc(me, 'archiveFiles', `${ME}_2026-10`), { userId: ME, month: '2026-10' })));
await check('DENY  owner overwrites own archiveFiles',
  assertFails(setDoc(doc(me, 'archiveFiles', `${ME}_2026-09`), { userId: ME, base64: 'x' })));
await check('DENY  owner deletes own archiveFiles',
  assertFails(deleteDoc(doc(me, 'archiveFiles', `${ME}_2026-09`))));
await check('DENY  admin client writes archiveFiles (server-only)',
  assertFails(setDoc(doc(admin, 'archiveFiles', '_team_2026-10'), { month: '2026-10' })));
await check('DENY  admin client deletes archiveFiles',
  assertFails(deleteDoc(doc(admin, 'archiveFiles', '_team_2026-09'))));

// --- snapshots: no client access at all, not even admin --------------------
await check('DENY  staff reads snapshots',
  assertFails(getDoc(doc(me, 'snapshots', '2026-09-30'))));
await check('DENY  admin reads snapshots (server-only)',
  assertFails(getDoc(doc(admin, 'snapshots', '2026-09-30'))));
await check('DENY  staff writes snapshots',
  assertFails(setDoc(doc(me, 'snapshots', '2026-10-01'), { attendance: {} })));
await check('DENY  admin writes snapshots (server-only)',
  assertFails(setDoc(doc(admin, 'snapshots', '2026-10-01'), { attendance: {} })));
await check('DENY  admin deletes snapshots (server-only)',
  assertFails(deleteDoc(doc(admin, 'snapshots', '2026-09-30'))));

await testEnv.cleanup();

let failed = 0;
for (const [ok, name] of results) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
