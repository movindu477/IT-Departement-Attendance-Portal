// scripts/recomputeWeekendPay.cjs
//
//   node scripts/recomputeWeekendPay.cjs                   dry run, every record
//   node scripts/recomputeWeekendPay.cjs --user <uid>      dry run, one person
//   node scripts/recomputeWeekendPay.cjs --month 2026-11   dry run, one month
//   node scripts/recomputeWeekendPay.cjs --confirm         write
//
// Corrects the stored `salary` on every Saturday and Sunday attendance record
// to the confirmed flat rates in settings/payroll (see src/utils/payroll.js):
//
//   salary = dayPay(minutes, date)  ->  round(minutes / 60 * saturdayRate or sundayRate, 2)
//
// Until now weekend days were stored at the person's weekday rate.
//
// Writes only the `salary` field, with update() inside a transaction that
// re-reads each record and recomputes from what it holds at that moment.
// Never touches checkIn, checkOut, date, dayOfWeek, status, reason, userId,
// minutes or hours, and never creates or deletes a document. Weekday records
// are only checked, never written. Days that weren't worked (Day Off, or no
// time on them) are left alone and listed if they carry a salary.
//
// Dry run by default. --confirm also requires a backup in ./backups taken in
// the last 24 hours (node scripts/backupFirestore.cjs), then re-reads
// everything and verifies the user-entered fields are byte-identical.

const fs = require('fs');
const path = require('path');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { recordMinutes, formatDuration } = require('../src/utils/hours.js');
const {
  dayPay,
  dayTypeOf,
  hourlyRateOf,
  isWorkedRecord,
  parsePayrollRates,
} = require('../src/utils/payroll.js');

// ---- args -------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  if (i === -1) return null;
  const v = argv[i + 1];
  if (!v || v.startsWith('--')) {
    console.error(`${name} needs a value`);
    process.exit(1);
  }
  return v;
};
const CONFIRM = argv.includes('--confirm');
const ONLY_USER = opt('--user');
const ONLY_MONTH = opt('--month');
if (ONLY_MONTH && !/^\d{4}-\d{2}$/.test(ONLY_MONTH)) {
  console.error('--month must be YYYY-MM, e.g. 2026-11');
  process.exit(1);
}
const known = new Set(['--confirm', '--user', '--month', ONLY_USER, ONLY_MONTH]);
const unknown = argv.filter((a) => !known.has(a));
if (unknown.length) {
  console.error(`Unknown argument(s): ${unknown.join(' ')}`);
  process.exit(1);
}

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
if (!getApps().length) {
  initializeApp(EMULATOR
    ? { projectId: process.env.GCLOUD_PROJECT }
    : { credential: cert(require('./serviceAccountKey.json')) });
}
const db = getFirestore();

// ---- helpers ------------------------------------------------------------
const money = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n) => (n > 0.004 ? '+' : n < -0.004 ? '-' : ' ') + money(Math.abs(n));
const DAY = { saturday: 'Sat', sunday: 'Sun', weekday: '' };
const validDate = (r) => typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date);
const ENTERED = ['checkIn', 'checkOut', 'date', 'dayOfWeek', 'status', 'reason', 'userId', 'minutes', 'hours'];
const enteredOf = (r) => JSON.stringify(ENTERED.map((k) => r[k]));

function inScope(r) {
  if (ONLY_USER && r.userId !== ONLY_USER) return false;
  if (ONLY_MONTH && !(validDate(r) && r.date.startsWith(`${ONLY_MONTH}-`))) return false;
  return true;
}

function recentBackup() {
  const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(dir)) return null;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return fs.readdirSync(dir)
    .filter((f) => /^firestore-backup-.*\.json$/.test(f))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .filter((x) => x.t >= cutoff)
    .sort((a, b) => b.t - a.t)[0]?.f ?? null;
}

/** What a weekend record's salary should be: { action, salary }. */
function plan(r, rates) {
  if (!isWorkedRecord(r)) return { action: 'not-worked' };
  const salary = dayPay(recordMinutes(r), r.date, null, rates);
  return { action: Number(r.salary) === salary ? 'same' : 'change', salary };
}

// ---- main ---------------------------------------------------------------------
(async () => {
  const [attSnap, usersSnap, privSnap, ratesSnap] = await Promise.all([
    db.collection('attendance').get(),
    db.collection('users').get(),
    db.collection('userPrivate').get(),
    db.collection('settings').doc('payroll').get(),
  ]);
  const rates = parsePayrollRates(ratesSnap.exists ? ratesSnap.data() : null);
  const names = {};
  usersSnap.forEach((d) => { names[d.id] = d.data().name || null; });
  const hourly = {};
  privSnap.forEach((d) => { hourly[d.id] = hourlyRateOf(d.data()); });
  const label = (uid) => (names[uid] ? `${names[uid].trim()} (${uid})` : `${uid} [no users doc]`);

  console.log(`Project: ${EMULATOR ? `emulator ${EMULATOR}` : require('./serviceAccountKey.json').project_id}`);
  console.log(`Mode:    ${CONFIRM ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}`);
  console.log(`Scope:   user=${ONLY_USER || 'all'}  month=${ONLY_MONTH || 'all'}`);
  console.log(`Rates:   Saturday Rs. ${rates.saturdayRate}/hr, Sunday Rs. ${rates.sundayRate}/hr (settings/payroll)\n`);

  if (CONFIRM) {
    const b = recentBackup();
    if (!b) {
      console.error('No backup from the last 24 hours in ./backups. Run  node scripts/backupFirestore.cjs  first.');
      process.exit(1);
    }
    console.log(`Backup:  backups/${b}\n`);
  }

  const totalDocsBefore = attSnap.size;
  const entered = new Map(attSnap.docs.map((d) => [d.id, enteredOf(d.data())]));

  const byUser = {};
  const badDates = [];
  const weekdayOff = [];
  let weekdayChecked = 0;
  attSnap.forEach((d) => {
    const r = { id: d.id, ...d.data() };
    if (!inScope(r)) return;
    if (!validDate(r)) { badDates.push(r); return; }
    if (dayTypeOf(r.date) === 'weekday') {
      // Check only: weekday pay should already be at the person's own rate
      if (isWorkedRecord(r)) {
        weekdayChecked++;
        const expected = dayPay(recordMinutes(r), r.date, hourly[r.userId], rates);
        if (Number(r.salary) !== expected) weekdayOff.push({ r, expected });
      }
      return;
    }
    (byUser[r.userId || '(no userId)'] ??= []).push(r);
  });

  const writes = [];
  const leftWithSalary = [];
  const summary = [];
  const byMonth = {};

  for (const uid of Object.keys(byUser).sort((a, b) => label(a).localeCompare(label(b)))) {
    const recs = byUser[uid].sort((a, b) => a.date.localeCompare(b.date));
    const rows = [];
    const counts = { change: 0, same: 0, 'not-worked': 0 };
    let oldSalary = 0;
    let newSalary = 0;

    for (const r of recs) {
      const p = plan(r, rates);
      counts[p.action]++;
      const oldSal = Number(r.salary) || 0;
      const newSal = p.action === 'not-worked' ? oldSal : p.salary;
      oldSalary += oldSal;
      newSalary += newSal;
      if (p.action === 'not-worked' && oldSal !== 0) leftWithSalary.push({ uid, r });
      if (p.action === 'change') {
        writes.push({ id: r.id, uid, salary: p.salary });
        rows.push({ r, oldSal, newSal });
        const m = (byMonth[r.date.slice(0, 7)] ??= { old: 0, new: 0, n: 0 });
        m.old += oldSal; m.new += newSal; m.n++;
      }
    }
    summary.push({ uid, recs: recs.length, counts, oldSalary, newSalary, rows });
  }

  // ---- per-record table ---------------------------------------------------------
  for (const s of summary) {
    console.log('='.repeat(108));
    console.log(`${label(s.uid)}   ${s.recs} weekend record(s)`);
    console.log('-'.repeat(108));
    if (!s.rows.length) {
      console.log('  (no changes)');
    } else {
      console.log(
        '  ' + 'date'.padEnd(11) + 'day'.padEnd(5) + 'in'.padEnd(7) + 'out'.padEnd(7) +
        'duration'.padEnd(9) + 'rate old -> new'.padEnd(17) + 'salary old -> new'.padEnd(28) + 'diff'
      );
      for (const { r, oldSal, newSal } of s.rows) {
        const minutes = recordMinutes(r);
        const oldRate = minutes ? Math.round((oldSal / (minutes / 60)) * 100) / 100 : 0;
        const newRate = dayTypeOf(r.date) === 'saturday' ? rates.saturdayRate : rates.sundayRate;
        console.log(
          '  ' + r.date.padEnd(11) + DAY[dayTypeOf(r.date)].padEnd(5) + String(r.checkIn).padEnd(7) + String(r.checkOut).padEnd(7) +
          formatDuration(minutes).padEnd(9) +
          `${String(oldRate).padStart(6)} -> ${String(newRate).padStart(4)}`.padEnd(17) +
          `${money(oldSal).padStart(10)} -> ${money(newSal).padStart(10)}`.padEnd(28) +
          signed(newSal - oldSal).padStart(10)
        );
      }
    }
    const c = s.counts;
    console.log('-'.repeat(108));
    console.log(`  records: ${c.change} to update, ${c.same} already correct, ${c['not-worked']} not worked (left alone)`);
    console.log(`  weekend salary before Rs. ${money(s.oldSalary).padStart(11)}   after Rs. ${money(s.newSalary).padStart(11)}   difference Rs. ${signed(s.newSalary - s.oldSalary)}`);
  }

  // ---- totals / reports -----------------------------------------------------------
  console.log('\n' + '='.repeat(108));
  console.log('TOTAL DIFFERENCE PER USER (weekend records)');
  for (const s of summary) {
    console.log(`  ${label(s.uid).padEnd(52)} Rs. ${money(s.oldSalary).padStart(11)} -> ${money(s.newSalary).padStart(11)}   ${signed(s.newSalary - s.oldSalary).padStart(11)}`);
  }
  const allOld = summary.reduce((a, s) => a + s.oldSalary, 0);
  const allNew = summary.reduce((a, s) => a + s.newSalary, 0);
  console.log(`  ${'ALL'.padEnd(52)} Rs. ${money(allOld).padStart(11)} -> ${money(allNew).padStart(11)}   ${signed(allNew - allOld).padStart(11)}`);

  if (Object.keys(byMonth).length) {
    console.log('\nDIFFERENCE BY MONTH (records that change)');
    for (const m of Object.keys(byMonth).sort()) {
      const x = byMonth[m];
      console.log(`  ${m}   ${String(x.n).padStart(3)} record(s)   Rs. ${money(x.old).padStart(11)} -> ${money(x.new).padStart(11)}   ${signed(x.new - x.old).padStart(11)}`);
    }
  }

  console.log(`\nWeekday records checked (not written): ${weekdayChecked}, ${weekdayOff.length} not at the person's own rate.`);
  weekdayOff.forEach(({ r, expected }) => console.log(`  ${label(r.userId)}  ${r.date}  stored ${money(r.salary)}  expected ${money(expected)}`));
  if (leftWithSalary.length) {
    console.log('\nWARNING - weekend days not worked but carrying a salary (left untouched):');
    leftWithSalary.forEach(({ uid, r }) => console.log(`  ${label(uid)}  ${r.date}  status=${r.status} salary=${r.salary}`));
  }
  if (badDates.length) {
    console.log('\nWARNING - records with no usable date (left untouched):');
    badDates.forEach((r) => console.log(`  ${r.id}  date=${JSON.stringify(r.date)}`));
  }

  console.log(`\n${writes.length} document(s) would be updated (field: salary only). ${totalDocsBefore} attendance documents in total.`);

  if (!CONFIRM) {
    console.log('\nDRY RUN - nothing was written. Re-run with --confirm to apply.');
    process.exit(0);
  }
  if (!writes.length) {
    console.log('\nNothing to write.');
    process.exit(0);
  }

  // ---- write ------------------------------------------------------------------------
  let written = 0;
  for (let i = 0; i < writes.length; i += 200) {
    const chunk = writes.slice(i, i + 200);
    written += await db.runTransaction(async (tx) => {
      const refs = chunk.map((w) => db.collection('attendance').doc(w.id));
      const snaps = await tx.getAll(...refs);
      let n = 0;
      snaps.forEach((snap, idx) => {
        if (!snap.exists) return;                 // never create
        const p = plan(snap.data(), rates);       // from what it holds now
        if (p.action !== 'change') return;
        tx.update(refs[idx], { salary: p.salary });
        n++;
      });
      return n;
    });
  }
  console.log(`\nWrote ${written} document(s).`);

  // ---- verify --------------------------------------------------------------------
  const after = await db.collection('attendance').get();
  let ok = after.size === totalDocsBefore;
  if (!ok) console.error(`\nFAIL: attendance count ${totalDocsBefore} -> ${after.size}`);
  let identical = 0;
  let stillWrong = 0;
  after.forEach((d) => {
    const r = d.data();
    if (entered.get(d.id) === enteredOf(r)) identical++;
    else { ok = false; console.error(`FAIL: user-entered fields differ on ${d.id} (edited by its owner during the run?)`); }
    if (validDate(r) && dayTypeOf(r.date) !== 'weekday' && inScope(r) && plan(r, rates).action === 'change') stillWrong++;
  });
  if (stillWrong) { ok = false; console.error(`FAIL: ${stillWrong} weekend record(s) still not at the weekend rate`); }
  console.log(`\nVerify: ${after.size} attendance docs (was ${totalDocsBefore}); user-entered fields byte-identical on ${identical}/${after.size}; weekend records left wrong: ${stillWrong}.`);
  console.log(ok ? 'OK' : 'VERIFY FAILED - restore from the backup if needed.');
  process.exit(ok ? 0 : 1);
})().catch((err) => {
  console.error('\nFAILED:', err.message);
  process.exit(1);
});
