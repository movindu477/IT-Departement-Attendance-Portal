// scripts/restoreFromSnapshot.cjs
//
// Restores attendance documents from a nightly snapshot - in Firestore
// (snapshots/{YYYY-MM-DD}) or as a JSON file - or a full backupFirestore.cjs
// dump.
//
// Usage:
//   node scripts/restoreFromSnapshot.cjs --snapshot <YYYY-MM-DD> [options]
//   node scripts/restoreFromSnapshot.cjs <snapshot.json> [options]
//
// Options:
//   --snapshot <YYYY-MM-DD> Read the snapshot for that date from Firestore
//   --user <uid|name>       Filter by userId (or case-insensitive staff name in statsCheck)
//   --month <YYYY-MM>       Filter by month prefix on `date`
//   --collection <name>     Target Firestore collection (default: "attendance";
//                           use e.g. "attendance_scratch" to test safely)
//   --overwrite             Overwrite documents that already exist (default: skip existing)
//   --confirm               Actually write to Firestore (default: DRY RUN only)
//
// Safety guarantees:
//   - Dry run by default: prints what would be written and exits without writing.
//   - Never deletes any document.
//   - Prints before/after document counts in the target collection.

const fs = require('fs');
const path = require('path');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { serialiseValue } = require('../api/daily-maintenance.js');

function parseArgs(argv) {
  const args = {
    file: null,
    snapshot: null,
    user: null,
    month: null,
    collection: 'attendance',
    overwrite: false,
    confirm: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') {
      args.help = true;
    } else if (a === '--confirm') {
      args.confirm = true;
    } else if (a === '--overwrite') {
      args.overwrite = true;
    } else if (a === '--user' && argv[i + 1]) {
      args.user = argv[++i];
    } else if (a === '--month' && argv[i + 1]) {
      args.month = argv[++i];
    } else if (a === '--collection' && argv[i + 1]) {
      args.collection = argv[++i];
    } else if (a === '--snapshot' && argv[i + 1]) {
      args.snapshot = argv[++i];
    } else if (a === '--file' && argv[i + 1]) {
      args.file = argv[++i];
    } else if (!a.startsWith('-') && !args.file) {
      args.file = a;
    } else {
      throw new Error(`Unknown or incomplete argument: ${a}`);
    }
  }

  return args;
}

function printUsage() {
  console.log(
    'Usage:\n' +
    '  node scripts/restoreFromSnapshot.cjs (--snapshot <YYYY-MM-DD> | <snapshot.json>) [--user <uid|name>] [--month <YYYY-MM>] [--collection <name>] [--overwrite] [--confirm]'
  );
}

function deserialise(value, db) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => deserialise(v, db));
  if (typeof value === 'object') {
    if (value.__type__ === 'timestamp' && typeof value.iso === 'string') {
      return Timestamp.fromDate(new Date(value.iso));
    }
    if (value.__type__ === 'ref' && typeof value.path === 'string') {
      return db.doc(value.path);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = deserialise(v, db);
    }
    return out;
  }
  return value;
}

function extractAttendanceMap(parsed) {
  // Nightly snapshot format: { takenAt, months, attendance: { [docId]: { ...fields } } }
  if (parsed && typeof parsed.attendance === 'object' && parsed.attendance !== null) {
    return parsed.attendance;
  }
  // Full backupFirestore.cjs format: { collections: { attendance: { [docId]: { data: { ...fields } } } } }
  if (parsed?.collections?.attendance && typeof parsed.collections.attendance === 'object') {
    const out = {};
    for (const [docId, entry] of Object.entries(parsed.collections.attendance)) {
      if (entry && typeof entry.data === 'object') {
        out[docId] = entry.data;
      }
    }
    return out;
  }
  throw new Error('Unrecognised snapshot file: expected top-level "attendance" map.');
}

function resolveUserFilter(rawUser, parsed, rawMap) {
  if (!rawUser) return null;
  const allUids = new Set(Object.values(rawMap).map((d) => d?.userId).filter(Boolean));
  if (allUids.has(rawUser)) return rawUser;

  // Allow matching by staff name from snapshot.statsCheck when unambiguous
  if (Array.isArray(parsed.statsCheck)) {
    const q = rawUser.toLowerCase();
    const matches = parsed.statsCheck.filter(
      (s) => s?.uid && typeof s.name === 'string' && s.name.toLowerCase() === q
    );
    const matchedUids = [...new Set(matches.map((m) => m.uid))];
    if (matchedUids.length === 1) return matchedUids[0];
  }

  return rawUser;
}

function initFirestore() {
  if (!getApps().length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'attendance-portal-it' });
    } else {
      const keyPath = path.join(__dirname, 'serviceAccountKey.json');
      if (!fs.existsSync(keyPath)) {
        throw new Error(`Missing ${keyPath}. Place the Firebase service account key there first.`);
      }
      const serviceAccount = require(keyPath);
      initializeApp({ credential: cert(serviceAccount) });
    }
  }
  return getFirestore();
}

/** Loads a snapshot in its JSON form, whichever place it came from. */
async function loadSnapshot(args, db) {
  if (args.snapshot) {
    const snap = await db.collection('snapshots').doc(args.snapshot).get();
    if (!snap.exists) {
      const all = await db.collection('snapshots').select().get();
      const dates = all.docs.map((d) => d.id);
      throw new Error(
        `No snapshot for ${args.snapshot} in Firestore. ` +
        (dates.length ? `Available: ${dates.join(', ')}` : 'The snapshots collection is empty.')
      );
    }
    // Firestore holds native timestamps; tag them so both sources look alike.
    return { source: `Firestore snapshots/${args.snapshot}`, parsed: serialiseValue(snap.data()) };
  }

  const file = path.resolve(args.file);
  if (!fs.existsSync(file)) throw new Error(`Snapshot file not found: ${file}`);
  return { source: file, parsed: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

(async () => {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    printUsage();
    process.exit(1);
  }

  if (args.help || (!args.file && !args.snapshot)) {
    printUsage();
    process.exit(args.help ? 0 : 1);
  }

  if (args.month && !/^\d{4}-\d{2}$/.test(args.month)) {
    console.error(`Invalid --month "${args.month}"; expected YYYY-MM.`);
    process.exit(1);
  }

  if (args.file && args.snapshot) {
    console.error('Give either a snapshot file or --snapshot, not both.');
    process.exit(1);
  }
  if (args.snapshot && !/^\d{4}-\d{2}-\d{2}$/.test(args.snapshot)) {
    console.error(`Invalid --snapshot "${args.snapshot}"; expected YYYY-MM-DD.`);
    process.exit(1);
  }

  const db = initFirestore();
  const { source, parsed } = await loadSnapshot(args, db);
  const rawAttendance = extractAttendanceMap(parsed);
  const targetUid = resolveUserFilter(args.user, parsed, rawAttendance);

  const candidates = Object.entries(rawAttendance)
    .filter(([, data]) => {
      if (targetUid && data?.userId !== targetUid) return false;
      if (args.month && !(typeof data?.date === 'string' && data.date.startsWith(args.month))) {
        return false;
      }
      return true;
    })
    .sort(([, a], [, b]) => String(a?.date || '').localeCompare(String(b?.date || '')));

  const colRef = db.collection(args.collection);

  const beforeSnap = await colRef.get();
  const beforeCount = beforeSnap.size;
  const existingIds = new Set(beforeSnap.docs.map((d) => d.id));

  const toWrite = [];
  const skippedExisting = [];

  for (const [docId, rawData] of candidates) {
    const exists = existingIds.has(docId);
    if (exists && !args.overwrite) {
      skippedExisting.push(docId);
    } else {
      toWrite.push([docId, rawData, exists ? 'overwrite' : 'create']);
    }
  }

  console.log(`Snapshot:   ${source}`);
  if (parsed.takenAt) console.log(`Taken at:   ${parsed.takenAt}`);
  console.log(`Collection: ${args.collection}${process.env.FIRESTORE_EMULATOR_HOST ? ` (emulator ${process.env.FIRESTORE_EMULATOR_HOST})` : ''}`);
  console.log(`Filters:    user=${targetUid || 'ALL'}  month=${args.month || 'ALL'}  overwrite=${args.overwrite}`);
  console.log(`Matched:    ${candidates.length} document(s) in snapshot`);
  console.log(`Skipped:    ${skippedExisting.length} already-present document(s)`);
  console.log(`To write:   ${toWrite.length} document(s)\n`);

  for (const [docId, data, action] of toWrite) {
    console.log(
      `  [${action.toUpperCase().padEnd(9)}] ${docId}  date=${data.date || '—'}  status=${data.status || '—'}  hours=${data.hours || '0.00'}`
    );
  }

  // Snapshots from before the 10 December 2026 pay fix carry the old figures.
  const preFix = toWrite.filter(([, d]) => d.status === 'Present' && !Number.isInteger(d.minutes)).length;
  if (preFix) {
    console.log(`\nNOTE: ${preFix} of these predate the pay fix (no "minutes" field).`);
    console.log('      Run scripts/recomputeHours.cjs after restoring to correct their hours and salary.');
  }

  const projectedAfter = beforeCount + toWrite.filter(([, , a]) => a === 'create').length;

  if (!args.confirm) {
    console.log(`\nCollection "${args.collection}" count: before=${beforeCount}, projected after=${projectedAfter}`);
    console.log('DRY RUN — no documents were written. Re-run with --confirm to apply.');
    process.exit(0);
  }

  // Commit in chunks of 400 (Firestore batch limit is 500)
  const BATCH_SIZE = 400;
  for (let i = 0; i < toWrite.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const [docId, rawData] of toWrite.slice(i, i + BATCH_SIZE)) {
      batch.set(colRef.doc(docId), deserialise(rawData, db));
    }
    await batch.commit();
  }

  const afterSnap = await colRef.get();
  console.log(`\nRestored ${toWrite.length} document(s) into "${args.collection}".`);
  console.log(`Collection "${args.collection}" count: before=${beforeCount}, after=${afterSnap.size}`);
  process.exit(0);
})().catch((err) => {
  console.error('Restore failed:', err);
  process.exit(1);
});
