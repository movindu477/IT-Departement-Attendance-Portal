// scripts/regenerateArchive.cjs
//
//   node scripts/regenerateArchive.cjs --month 2026-11             dry run
//   node scripts/regenerateArchive.cjs --month 2026-11 --confirm   write
//
// Rebuilds an already archived month from today's attendance records and shows
// what would change, using the same builders as the monthly job.
//
// Use this instead of calling /api/daily-maintenance?archiveMonth=... for a
// month that is already archived: that route only covers people who have a
// users document today, so anyone removed since would vanish from the team
// sheet. This script keeps everyone who was in the original archive.
//
// "Before" figures are read out of the archived .xlsx files themselves -
// from Firestore, or from Supabase while a file has not been migrated yet.
//
// --confirm needs the originals to be in archiveFiles already (run
// migrateArchivesToFirestore.cjs --confirm first). It saves them under
// backups/replaced-archives/ and then replaces them. Attendance is only read.

const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { buildMonthArchives, saveArchive } = require('../api/daily-maintenance.js');

function fail(message) {
  console.error(message);
  process.exit(1);
}

const argv = process.argv.slice(2);
const CONFIRM = argv.includes('--confirm');
const monthAt = argv.indexOf('--month');
const MONTH = monthAt === -1 ? null : argv[monthAt + 1];
const extra = argv.filter((a, i) => a !== '--confirm' && a !== '--month' && !(monthAt !== -1 && i === monthAt + 1));
if (!/^\d{4}-\d{2}$/.test(MONTH || '') || extra.length) {
  fail('Usage: node scripts/regenerateArchive.cjs --month YYYY-MM [--confirm]');
}
const TEAM_ID = `_team_${MONTH}`;

initializeApp(process.env.FIRESTORE_EMULATOR_HOST
  ? { projectId: process.env.GCLOUD_PROJECT }
  : { credential: cert(require('./serviceAccountKey.json')) });
const db = getFirestore();

// ---- originals ------------------------------------------------------------
async function fromSupabase(objectPath) {
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) fail('An original is not in Firestore yet and SUPABASE_SERVICE_ROLE_KEY is not set in .env.');
  const { createClient } = require('@supabase/supabase-js');
  const { data, error } = await createClient(url, key, { auth: { persistSession: false } })
    .storage.from('archives').download(objectPath);
  if (error) throw new Error(`Downloading ${objectPath} failed: ${error.message}`);
  return Buffer.from(await data.arrayBuffer());
}

async function loadOriginal(metaDoc) {
  const file = await db.collection('archiveFiles').doc(metaDoc.id).get();
  if (file.exists) return { migrated: true, buffer: Buffer.from(file.data().base64, 'base64') };
  return { migrated: false, buffer: await fromSupabase(metaDoc.data().path) };
}

// ---- reading figures back out of a workbook ----------------------------------
async function openSheet(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb.worksheets[0];
}

const isDayRow = (row) => typeof row.getCell(3).value === 'number';
const isWeekend = (row) => ['Sat', 'Sun'].includes(row.getCell(4).value);

/**
 * A cell's value, working through the sheet's own formulas (cell references,
 * + * ( ), and SUM over one column). Lets the old and new grand-total
 * formulas be read the same way, whatever rates they use.
 */
function cellNumber(ws, address) {
  const v = ws.getCell(address).value;
  if (typeof v === 'number') return v;
  if (!v?.formula) return 0;
  const expr = v.formula
    .replace(/SUM\(([A-Z]+)(\d+):\1(\d+)\)/g, (_, col, from, to) => {
      let total = 0;
      for (let r = Number(from); r <= Number(to); r++) total += cellNumber(ws, `${col}${r}`);
      return `(${total})`;
    })
    .replace(/[A-Z]+\d+/g, (ref) => `(${cellNumber(ws, ref)})`);
  if (!/^[\d.+*()\s]+$/.test(expr)) throw new Error(`Unexpected formula in ${address}: ${v.formula}`);
  return Function(`return ${expr}`)();
}

/** Team sheet -> per person, in column order: weekday/weekend hours and pay. */
async function readTeamSheet(buffer) {
  const ws = await openSheet(buffer);
  let grandRow;
  ws.eachRow((row) => { if (row.getCell(1).value === 'Grand total') grandRow = row; });
  const people = [];
  for (let col = 5; ws.getCell(2, col).value; col += 2) {
    let weekday = 0;
    let weekend = 0;
    ws.eachRow((row) => {
      const v = row.getCell(col).value;
      if (!isDayRow(row) || typeof v !== 'number') return;
      if (isWeekend(row)) weekend += v; else weekday += v;
    });
    const pay = cellNumber(ws, grandRow.getCell(col).address);
    people.push({ name: ws.getCell(2, col).value, weekday, weekend, hours: weekday + weekend, pay });
  }
  return people;
}

/** Individual sheet -> total hours, and what was entered on each day. */
async function readStaffSheet(buffer) {
  const ws = await openSheet(buffer);
  let hours = 0;
  const entered = {};
  ws.eachRow((row) => {
    if (!isDayRow(row)) return;
    const [inTime, outTime, h, remarks] = [5, 6, 7, 9].map((c) => row.getCell(c).value);
    if (typeof h === 'number') hours += h;
    entered[row.getCell(3).value] = [inTime || '', outTime || '', typeof h === 'number', remarks || ''].join(' | ');
  });
  return { hours, entered };
}

const n2 = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const diff = (n) => (Math.abs(n) < 0.005 ? '-' : `${n > 0 ? '+' : '-'}${n2(Math.abs(n))}`);

(async () => {
  console.log(`Month: ${MONTH}`);
  console.log(`Mode:  ${CONFIRM ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}\n`);

  const [metaSnap, usersSnap, attSnap] = await Promise.all([
    db.collection('monthlyArchives').where('month', '==', MONTH).get(),
    db.collection('users').get(),
    db.collection('attendance').where('date', '>=', `${MONTH}-01`).where('date', '<=', `${MONTH}-31`).get(),
  ]);
  const teamMeta = metaSnap.docs.find((d) => d.id === TEAM_ID);
  if (!teamMeta) fail(`${MONTH} has not been archived, so there is nothing to regenerate.`);
  const staffMeta = metaSnap.docs.filter((d) => d.data().userId);

  // Everyone in the original archive, plus any current user with records that
  // month who was missing from it.
  const users = new Map(usersSnap.docs.map((d) => [d.id, d.data()]));
  const withRecords = new Set(attSnap.docs.map((d) => d.data().userId));
  const archivedNames = new Map(staffMeta.map((d) => [d.data().userId, d.data().userName]));
  const uids = new Set(archivedNames.keys());
  for (const uid of withRecords) if (users.has(uid) && users.get(uid).role !== 'admin') uids.add(uid);
  const staffUsers = [...uids].map((uid) => ({ uid, name: users.get(uid)?.name || archivedNames.get(uid) }));

  const unknownOwners = [...withRecords].filter((uid) => !uids.has(uid));
  if (unknownOwners.length) console.log(`WARNING - records with no user or archive entry, not included: ${unknownOwners.join(', ')}\n`);

  const originals = new Map(await Promise.all(metaSnap.docs.map(async (d) => [d.id, await loadOriginal(d)])));
  const archives = await buildMonthArchives({ db, targetMonth: MONTH, staffUsers });
  const rebuilt = new Map(archives.map((a) => [a.id, a]));

  const teamBefore = await readTeamSheet(originals.get(TEAM_ID).buffer);
  const teamAfter = await readTeamSheet(rebuilt.get(TEAM_ID).buffer);

  console.log(`${'Staff'.padEnd(22)}${'Days'.padStart(9)}${'Hours before'.padStart(14)}${'after'.padStart(9)}${'diff'.padStart(8)}${'Rs. before'.padStart(14)}${'after'.padStart(12)}${'diff'.padStart(11)}`);
  const line = (name, days, b, a) => console.log(
    name.padEnd(22) + days.padStart(9) + n2(b.hours).padStart(14) + n2(a.hours).padStart(9) + diff(a.hours - b.hours).padStart(8) +
    n2(b.pay).padStart(14) + n2(a.pay).padStart(12) + diff(a.pay - b.pay).padStart(11));

  const checks = [];
  const notes = [];
  const zero = { hours: 0, pay: 0 };
  // buildMonthArchives returns staff in the same order as the team columns
  const staffArchives = archives.filter((a) => a.id !== TEAM_ID);
  for (const [i, archive] of staffArchives.entries()) {
    const { userId, userName, daysPresent, totalHours } = archive.metadata;
    const oldMeta = staffMeta.find((d) => d.id === archive.id)?.data();
    const after = teamAfter[i];
    const before = teamBefore.find((p) => p.name === (oldMeta?.userName ?? null)) || zero;
    line(userName, `${oldMeta ? oldMeta.daysPresent : 0} -> ${daysPresent}`, before, after);

    const own = await readStaffSheet(archive.buffer);
    if (Math.abs(own.hours - after.hours) > 1e-9 || Math.abs(own.hours - totalHours) > 0.005) {
      checks.push(`${userName}: own sheet, team sheet and metadata disagree on hours`);
    }
    if (originals.has(archive.id)) {
      const old = await readStaffSheet(originals.get(archive.id).buffer);
      if (Math.abs(old.hours - before.hours) > 0.005) checks.push(`${userName}: the original own and team sheets disagree on hours`);
      for (const day of Object.keys(own.entered)) {
        if (own.entered[day] !== old.entered[day]) {
          checks.push(`${userName}, day ${day}: entry differs, not just hours: [${old.entered[day]}] -> [${own.entered[day]}]`);
        }
      }
    } else notes.push(`${userName} was not in the original archive.`);
    if (!users.has(userId)) notes.push(`${userName} has no users document; kept because they were in the original archive.`);
    else if (users.get(userId).active === false) notes.push(`${userName} is marked inactive.`);
  }
  const sum = (list) => list.reduce((t, p) => ({ hours: t.hours + p.hours, pay: t.pay + p.pay }), zero);
  console.log('-'.repeat(99));
  line('TEAM SHEET', `${teamBefore.length} -> ${teamAfter.length} ppl`, sum(teamBefore), sum(teamAfter));

  const missing = teamBefore.length > teamAfter.length;
  if (missing) checks.push('the new team sheet has fewer people than the original');
  notes.forEach((n) => console.log(`\nNote: ${n}`));
  if (checks.length) {
    console.log('\nCHECK THESE:');
    checks.forEach((c) => console.log(`  ${c}`));
  } else {
    console.log('\nChecks: times, days worked and remarks are identical to the originals for every day; only hours and pay change.');
  }
  const notMigrated = [...originals].filter(([, o]) => !o.migrated).map(([id]) => id);
  console.log(`Originals: ${originals.size - notMigrated.length} in Firestore, ${notMigrated.length} still only in Supabase.`);

  if (!CONFIRM) {
    console.log(`\nWould replace ${archives.length} sheet(s) in archiveFiles and monthlyArchives.`);
    console.log('DRY RUN - nothing was written. Re-run with --confirm to apply.');
    process.exit(0);
  }
  if (notMigrated.length) fail('\nRefusing to write: run migrateArchivesToFirestore.cjs --confirm first, so the originals are in Firestore.');
  if (missing) fail('\nRefusing to write a team sheet with fewer people than the original.');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupDir = path.join(process.env.ARCHIVE_BACKUP_DIR || path.join(__dirname, '..', 'backups', 'replaced-archives'), `${MONTH}_${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });
  for (const [id, o] of originals) fs.writeFileSync(path.join(backupDir, `${id}.xlsx`), o.buffer);
  console.log(`\nOriginals saved to ${backupDir}`);

  for (const archive of archives) await saveArchive(db, archive);

  let bad = 0;
  for (const a of archives) {
    const [file, meta] = await Promise.all([
      db.collection('archiveFiles').doc(a.id).get(),
      db.collection('monthlyArchives').doc(a.id).get(),
    ]);
    const ok = Buffer.from(file.data().base64, 'base64').equals(a.buffer) && meta.data().bytes === a.buffer.byteLength;
    if (!ok) bad++;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${a.id}  ${a.buffer.byteLength} bytes`);
  }
  console.log(bad ? `\n${bad} sheet(s) FAILED read-back.` : `\nReplaced ${archives.length} sheet(s) and verified them.`);
  process.exit(bad ? 1 : 0);
})().catch((err) => fail(`FAILED: ${err.message}`));
