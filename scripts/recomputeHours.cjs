// scripts/recomputeHours.cjs
//
//   node scripts/recomputeHours.cjs                      dry run, every record
//   node scripts/recomputeHours.cjs --user <uid>         dry run, one person
//   node scripts/recomputeHours.cjs --month 2026-12      dry run, one month
//   node scripts/recomputeHours.cjs --confirm            write
//
// Recomputes the DERIVED attendance fields from the times people entered:
//
//   minutes  integer, checkOut - checkIn            (added; source of truth)
//   hours    decimal hours string, e.g. "9.98"      (was hours.minutes "9.59")
//   salary   dayPay(): own hourlyRate Mon-Fri, settings/payroll Sat/Sun
//
// Never touches checkIn, checkOut, date, dayOfWeek, status, reason, userId or
// updatedAt. Never creates or deletes a document. Writes use
// set(..., { merge: true }) inside a transaction that re-reads each document,
// so an edit made between the read and the write is recomputed from the
// fresh times rather than overwritten from stale ones.
//
// Dry run by default. --confirm also requires a backup in ./backups taken in
// the last 24 hours (node scripts/backupFirestore.cjs).
//
// After a confirmed write it rebuilds publicStats for each affected user, for
// the month that user's publicStats document currently holds, then re-reads
// everything and verifies checkIn/checkOut are byte-identical and the record
// count is unchanged.
//
// Written against firebase-admin v14 modular entry points, matching the
// other scripts in this folder.

const fs = require('fs');
const path = require('path');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');
const {
  diffMinutes,
  formatDecimalHours,
  formatDuration,
  recordMinutes,
} = require('../src/utils/hours.js');
const { dayPay, parsePayrollRates } = require('../src/utils/payroll.js');
const { computeMonthStats } = require('../src/utils/computeStats.js');

// ---- args -------------------------------------------------------------
const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const opt = name => {
  const i = argv.indexOf(name);
  if (i === -1) return null;
  const v = argv[i + 1];
  if (!v || v.startsWith('--')) {
    console.error(`${name} needs a value`);
    process.exit(1);
  }
  return v;
};

const CONFIRM = flag('--confirm');
const ONLY_USER = opt('--user');
const ONLY_MONTH = opt('--month');
if (ONLY_MONTH && !/^\d{4}-\d{2}$/.test(ONLY_MONTH)) {
  console.error('--month must be YYYY-MM, e.g. 2026-12');
  process.exit(1);
}
const known = new Set(['--confirm', '--user', '--month', ONLY_USER, ONLY_MONTH]);
const unknown = argv.filter(a => !known.has(a));
if (unknown.length) {
  console.error(`Unknown argument(s): ${unknown.join(' ')}`);
  process.exit(1);
}

if (!getApps().length) initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

// ---- helpers ------------------------------------------------------------
const money = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = n => (n > 0 ? '+' : n < 0 ? '-' : ' ') + money(Math.abs(n));
const isBlank = v => v === undefined || v === null || String(v).trim() === '';

function inScope(r) {
  if (ONLY_USER && r.userId !== ONLY_USER) return false;
  if (ONLY_MONTH && !(typeof r.date === 'string' && r.date.startsWith(`${ONLY_MONTH}-`))) return false;
  return true;
}

function recentBackup() {
  const dir = path.join(__dirname, '..', 'backups');
  if (!fs.existsSync(dir)) return null;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  return fs.readdirSync(dir)
    .filter(f => /^firestore-backup-.*\.json$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .filter(x => x.t >= cutoff)
    .sort((a, b) => b.t - a.t)[0]?.f ?? null;
}

/**
 * What a record should hold. Returns { action, ... }:
 *   skip-dayoff / skip-empty  - nothing derivable, left alone
 *   anomaly                   - times present but out <= in or unparseable
 *   change / same             - recomputed figures differ / already right
 */
let payRates; // settings/payroll, loaded in loadAll()

function plan(r, rate) {
  if (r.status === 'Day Off') return { action: 'skip-dayoff' };
  if (isBlank(r.checkIn) || isBlank(r.checkOut)) return { action: 'skip-empty' };

  const minutes = diffMinutes(r.checkIn, r.checkOut);
  if (minutes === null) return { action: 'anomaly' };

  const hours = formatDecimalHours(minutes);
  const salary = dayPay(minutes, r.date, rate, payRates);
  const same = r.minutes === minutes && r.hours === hours && r.salary === salary;
  return { action: same ? 'same' : 'change', minutes, hours, salary };
}

async function loadAll() {
  const [attSnap, usersSnap, privSnap, statsSnap, ratesSnap] = await Promise.all([
    db.collection('attendance').get(),
    db.collection('users').get(),
    db.collection('userPrivate').get(),
    db.collection('publicStats').get(),
    db.collection('settings').doc('payroll').get(),
  ]);
  payRates = parsePayrollRates(ratesSnap.exists ? ratesSnap.data() : null);
  const names = {};
  usersSnap.forEach(d => { names[d.id] = d.data().name || null; });
  const rates = {};
  privSnap.forEach(d => {
    const v = d.data().hourlyRate;
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) rates[d.id] = v;
    else if (typeof v === 'string' && Number(v) > 0) rates[d.id] = Number(v);
  });
  const stats = {};
  statsSnap.forEach(d => { stats[d.id] = d.data(); });
  return { attSnap, names, rates, stats };
}

// ---- main ---------------------------------------------------------------------
(async () => {
  console.log(`Project: ${serviceAccount.project_id}`);
  console.log(`Mode:    ${CONFIRM ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}`);
  console.log(`Scope:   user=${ONLY_USER || 'all'}  month=${ONLY_MONTH || 'all'}\n`);

  if (CONFIRM) {
    const b = recentBackup();
    if (!b) {
      console.error('No backup from the last 24 hours in ./backups. Run  node scripts/backupFirestore.cjs  first.');
      process.exit(1);
    }
    console.log(`Backup:  backups/${b}\n`);
  }

  const { attSnap, names, rates, stats } = await loadAll();
  const totalDocsBefore = attSnap.size;
  const label = uid => (names[uid] ? `${names[uid]} (${uid})` : `${uid} [no users doc]`);

  // Snapshot of the user-entered fields, for the post-write byte check.
  const entered = new Map();
  attSnap.forEach(d => {
    const r = d.data();
    entered.set(d.id, JSON.stringify([r.checkIn, r.checkOut, r.date, r.dayOfWeek, r.status, r.reason, r.userId]));
  });

  const byUser = {};
  attSnap.forEach(d => {
    const r = { id: d.id, ...d.data() };
    if (!inScope(r)) return;
    (byUser[r.userId || '(no userId)'] ??= []).push(r);
  });

  const missingRate = [];
  const anomalies = [];
  const presentEmptyWithHours = [];
  const writes = [];        // { id, uid, minutes, hours, salary }
  const summary = [];

  for (const uid of Object.keys(byUser).sort((a, b) => label(a).localeCompare(label(b)))) {
    const recs = byUser[uid].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const rate = rates[uid];
    if (rate === undefined) {
      missingRate.push({ uid, count: recs.length });
      continue;
    }

    const rows = [];
    let oldSalary = 0, newSalary = 0, oldHoursNaive = 0, newMinutes = 0;
    let counts = { change: 0, same: 0, 'skip-dayoff': 0, 'skip-empty': 0, anomaly: 0 };

    for (const r of recs) {
      const p = plan(r, rate);
      counts[p.action]++;
      const oldSal = Number(r.salary) || 0;
      oldSalary += oldSal;
      oldHoursNaive += parseFloat(r.hours) || 0;   // what the app used to display

      if (p.action === 'anomaly') {
        anomalies.push({ uid, ...r });
        newSalary += oldSal;                       // left as-is
        newMinutes += recordMinutes(r);
        continue;
      }
      if (p.action === 'skip-dayoff' || p.action === 'skip-empty') {
        if (p.action === 'skip-empty' && (parseFloat(r.hours) > 0 || oldSal > 0)) presentEmptyWithHours.push({ uid, ...r });
        newSalary += oldSal;
        continue;
      }

      newSalary += p.salary;
      newMinutes += p.minutes;
      if (p.action === 'change') {
        writes.push({ id: r.id, uid, minutes: p.minutes, hours: p.hours, salary: p.salary });
        rows.push({ r, p, oldSal });
      }
    }

    summary.push({ uid, rate, recs: recs.length, counts, oldSalary, newSalary, oldHoursNaive, newMinutes, rows });
  }

  // ---- per-record table ---------------------------------------------------------
  for (const s of summary) {
    console.log('='.repeat(108));
    console.log(`${label(s.uid)}   rate Rs. ${s.rate}/hr   ${s.recs} record(s)`);
    console.log('-'.repeat(108));
    if (!s.rows.length) {
      console.log('  (no changes)');
    } else {
      console.log(
        '  ' + 'date'.padEnd(11) + 'in'.padEnd(7) + 'out'.padEnd(7) +
        'duration'.padEnd(9) + 'hours old -> new'.padEnd(20) + 'salary old -> new'.padEnd(28) + 'diff'
      );
      for (const { r, p, oldSal } of s.rows) {
        const note = r.hours === p.hours && oldSal === p.salary ? '  (adds minutes only)' : '';
        console.log(
          '  ' + String(r.date).padEnd(11) + String(r.checkIn).padEnd(7) + String(r.checkOut).padEnd(7) +
          formatDuration(p.minutes).padEnd(9) +
          `${String(r.hours).padStart(6)} -> ${p.hours.padStart(6)}`.padEnd(20) +
          `${money(oldSal).padStart(10)} -> ${money(p.salary).padStart(10)}`.padEnd(28) +
          signed(p.salary - oldSal).padStart(10) + note
        );
      }
    }
    const c = s.counts;
    console.log('-'.repeat(108));
    console.log(`  records: ${c.change} to update, ${c.same} already correct, ${c['skip-dayoff']} Day Off, ${c['skip-empty']} no times, ${c.anomaly} anomalous`);
    console.log(`  hours  before ${s.oldHoursNaive.toFixed(2).padStart(8)} (old app sum of hours.minutes)   after ${formatDecimalHours(s.newMinutes).padStart(8)} (${formatDuration(s.newMinutes)})`);
    console.log(`  salary before Rs. ${money(s.oldSalary).padStart(11)}   after Rs. ${money(s.newSalary).padStart(11)}   difference Rs. ${signed(s.newSalary - s.oldSalary)}`);
  }

  // ---- totals / reports -----------------------------------------------------------
  console.log('\n' + '='.repeat(108));
  console.log('TOTAL DIFFERENCE PER USER');
  for (const s of summary) {
    console.log(`  ${label(s.uid).padEnd(52)} Rs. ${money(s.oldSalary).padStart(11)} -> ${money(s.newSalary).padStart(11)}   ${signed(s.newSalary - s.oldSalary).padStart(11)}`);
  }
  const allOld = summary.reduce((a, s) => a + s.oldSalary, 0);
  const allNew = summary.reduce((a, s) => a + s.newSalary, 0);
  console.log(`  ${'ALL'.padEnd(52)} Rs. ${money(allOld).padStart(11)} -> ${money(allNew).padStart(11)}   ${signed(allNew - allOld).padStart(11)}`);

  if (missingRate.length) {
    console.log('\nSKIPPED - no userPrivate.hourlyRate:');
    missingRate.forEach(m => console.log(`  ${label(m.uid)}  ${m.count} record(s) untouched`));
  }
  if (anomalies.length) {
    console.log('\nANOMALIES - check-out not after check-in, or unparseable times (left untouched):');
    anomalies.forEach(a => console.log(`  ${label(a.uid)}  ${a.date}  in=${JSON.stringify(a.checkIn)} out=${JSON.stringify(a.checkOut)}  hours=${a.hours} salary=${a.salary}`));
  }
  if (presentEmptyWithHours.length) {
    console.log('\nWARNING - no times but non-zero hours/salary (left untouched):');
    presentEmptyWithHours.forEach(a => console.log(`  ${label(a.uid)}  ${a.date}  status=${a.status} hours=${a.hours} salary=${a.salary}`));
  }

  console.log(`\n${writes.length} document(s) would be updated (fields: minutes, hours, salary). ${totalDocsBefore} attendance documents in total.`);

  if (!CONFIRM) {
    console.log('\nDRY RUN - nothing was written. Re-run with --confirm to apply.');
    process.exit(0);
  }
  if (!writes.length) {
    console.log('\nNothing to write.');
    process.exit(0);
  }

  // ---- write ------------------------------------------------------------------------
  const rateOf = Object.fromEntries(summary.map(s => [s.uid, s.rate]));
  let written = 0;
  for (let i = 0; i < writes.length; i += 200) {
    const chunk = writes.slice(i, i + 200);
    written += await db.runTransaction(async tx => {
      const refs = chunk.map(w => db.collection('attendance').doc(w.id));
      const snaps = await tx.getAll(...refs);
      let n = 0;
      snaps.forEach((snap, idx) => {
        if (!snap.exists) return;               // never create
        const fresh = snap.data();
        const p = plan(fresh, rateOf[chunk[idx].uid]);
        if (p.action !== 'change') return;      // edited meanwhile and already right, or now skippable
        tx.set(refs[idx], { minutes: p.minutes, hours: p.hours, salary: p.salary }, { merge: true });
        n++;
      });
      return n;
    });
  }
  console.log(`\nWrote ${written} document(s).`);

  // ---- rebuild publicStats --------------------------------------------------------------
  // publicStats/{uid} holds one month per user. Rebuild that month for every
  // user whose records were touched, keeping the month it already holds.
  const after = await db.collection('attendance').get();
  const allByUser = {};
  after.forEach(d => { const r = d.data(); (allByUser[r.userId] ??= []).push(r); });
  const touched = [...new Set(writes.map(w => w.uid))];
  console.log('\nRebuilding publicStats:');
  for (const uid of touched) {
    const existing = stats[uid];
    if (!existing?.month) {
      console.log(`  ${label(uid)}  no publicStats document - left absent`);
      continue;
    }
    const s = computeMonthStats(allByUser[uid] || [], existing.month);
    await db.collection('publicStats').doc(uid).set({
      uid,
      name: names[uid] || existing.name || 'User',
      month: existing.month,
      ...s,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const changed = s.daysPresent !== existing.daysPresent || s.lastMarked !== existing.lastMarked;
    console.log(`  ${label(uid)}  ${existing.month}  days ${existing.daysPresent} -> ${s.daysPresent}  last ${existing.lastMarked} -> ${s.lastMarked}${changed ? '' : '  (unchanged)'}`);
  }

  // ---- verify --------------------------------------------------------------------
  let ok = true;
  if (after.size !== totalDocsBefore) {
    ok = false;
    console.error(`\nFAIL: attendance count ${totalDocsBefore} -> ${after.size}`);
  }
  let identical = 0;
  after.forEach(d => {
    const r = d.data();
    const now = JSON.stringify([r.checkIn, r.checkOut, r.date, r.dayOfWeek, r.status, r.reason, r.userId]);
    if (entered.get(d.id) === now) identical++;
    else { ok = false; console.error(`FAIL: user-entered fields differ on ${d.id} (edited by its owner during the run?)`); }
  });
  console.log(`\nVerify: ${after.size} attendance docs (was ${totalDocsBefore}); user-entered fields byte-identical on ${identical}/${after.size}.`);
  console.log(ok ? 'OK' : 'VERIFY FAILED - restore from the backup if needed.');
  process.exit(ok ? 0 : 1);
})().catch(err => {
  console.error('\nFAILED:', err);
  process.exit(1);
});
