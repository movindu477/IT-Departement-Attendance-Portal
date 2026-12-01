// scripts/backupFirestore.cjs
//
//   node scripts/backupFirestore.cjs
//   node scripts/backupFirestore.cjs --out D:/backups
//
// Dumps every Firestore collection to one timestamped JSON file.
// Read-only — it never writes to Firestore.
//
// Works on the Spark plan: the managed Firestore export in the console
// needs a Cloud Storage bucket and billing (Blaze). This uses the Admin
// SDK instead, which has no such requirement.
//
// Written against firebase-admin v14 modular entry points, matching
// scripts/setClaims.cjs and scripts/setAdmin.cjs.

const fs   = require('fs');
const path = require('path');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');

// ---- output location ------------------------------------------------
const outFlag = process.argv.indexOf('--out');
const outDir  = outFlag !== -1 && process.argv[outFlag + 1]
  ? process.argv[outFlag + 1]
  : path.join(__dirname, '..', 'backups');

if (!getApps().length) {
  initializeApp({ credential: cert(serviceAccount) });
}
const db = getFirestore();

// ---- serialisation --------------------------------------------------
// Firestore Timestamps are objects, not strings. JSON.stringify would
// turn them into {_seconds, _nanoseconds}, which is restorable but
// unreadable. Tag them instead so the restore script can rebuild them
// and a human can still read the file.
function serialise(value) {
  if (value === null || value === undefined) return value;

  if (value instanceof Timestamp) {
    return { __type__: 'timestamp', iso: value.toDate().toISOString() };
  }
  if (value instanceof Date) {
    return { __type__: 'timestamp', iso: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map(serialise);

  if (typeof value === 'object') {
    // DocumentReference
    if (typeof value.path === 'string' && typeof value.id === 'string') {
      return { __type__: 'ref', path: value.path };
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = serialise(v);
    return out;
  }
  return value;
}

// ---- walk ------------------------------------------------------------
async function dumpCollection(ref, depth = 0) {
  const snap = await ref.get();
  const docs = {};

  for (const doc of snap.docs) {
    const entry = { data: serialise(doc.data()) };

    // Subcollections. None in this project today, but a backup that
    // silently skips them would be wrong the day one is added.
    if (depth < 3) {
      const subs = await doc.ref.listCollections();
      if (subs.length) {
        entry.subcollections = {};
        for (const sub of subs) {
          entry.subcollections[sub.id] = await dumpCollection(sub, depth + 1);
        }
      }
    }
    docs[doc.id] = entry;
  }
  return docs;
}

(async () => {
  const started = new Date();
  const stamp = started.toISOString().replace(/[:.]/g, '-').slice(0, 19);

  console.log(`Backing up project: ${serviceAccount.project_id}`);
  console.log(`Started: ${started.toISOString()}\n`);

  const collections = await db.listCollections();
  if (!collections.length) {
    console.error('No collections found. Check the service account key.');
    process.exit(1);
  }

  const backup = {
    __meta__: {
      projectId: serviceAccount.project_id,
      takenAt:   started.toISOString(),
      source:    'scripts/backupFirestore.cjs',
    },
    collections: {},
  };

  let total = 0;
  for (const col of collections) {
    const docs = await dumpCollection(col);
    const n = Object.keys(docs).length;
    backup.collections[col.id] = docs;
    total += n;
    console.log(`  ${col.id.padEnd(18)} ${String(n).padStart(5)} docs`);
  }

  // ---- November sanity check ----------------------------------------
  // Not part of the backup — just so the run tells you whether the
  // month you care about is actually in the file.
  const att = backup.collections.attendance || {};
  const novDates = Object.values(att)
    .map(d => d.data?.date)
    .filter(d => typeof d === 'string' && d.startsWith('2026-11'));

  const novUsers = new Set(
    Object.values(att)
      .filter(d => typeof d.data?.date === 'string' && d.data.date.startsWith('2026-11'))
      .map(d => d.data.userId)
  );

  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `firestore-backup-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify(backup, null, 2), 'utf8');

  const sizeKb = (fs.statSync(file).size / 1024).toFixed(1);

  console.log(`\n  ${total} documents in ${collections.length} collections`);
  console.log(`  November 2026 attendance: ${novDates.length} records across ${novUsers.size} staff`);
  console.log(`\nWritten to:\n  ${file}  (${sizeKb} KB)`);
  console.log('\nThis file contains salary data. Keep it out of git.');

  process.exit(0);
})().catch(err => {
  console.error('\nBackup FAILED — do not assume you have a backup.');
  console.error(err);
  process.exit(1);
});
