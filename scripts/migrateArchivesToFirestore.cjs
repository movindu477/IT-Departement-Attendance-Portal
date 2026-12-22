// scripts/migrateArchivesToFirestore.cjs
//
//   node scripts/migrateArchivesToFirestore.cjs                 dry run
//   node scripts/migrateArchivesToFirestore.cjs --confirm       write
//   node scripts/migrateArchivesToFirestore.cjs --export <dir>  save the
//        Firestore copies as .xlsx files, to open and check in Excel
//
// Copies everything in the Supabase `archives` bucket into Firestore:
//
//   {uid}/{YYYY-MM}.xlsx            -> archiveFiles/{uid}_{YYYY-MM}
//   _team/{YYYY-MM}.xlsx            -> archiveFiles/_team_{YYYY-MM}
//   _snapshots/{YYYY-MM-DD}.json    -> snapshots/{YYYY-MM-DD}
//
// Supabase is only ever listed and downloaded from - never written, never
// deleted. In Firestore it only creates documents that do not exist yet; one
// that already exists is compared and left alone, so a re-run is safe and can
// never replace a newer file written by the nightly job. monthlyArchives
// metadata is read for checks but not modified.
//
// Needs scripts/serviceAccountKey.json, and in .env (no VITE_ prefix - this
// key bypasses all Supabase security and must never reach the browser):
//   SUPABASE_SERVICE_ROLE_KEY=...

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { createClient } = require('@supabase/supabase-js');
const { initializeApp, cert, getApps } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const {
  archiveFileName,
  buildArchiveFileDoc,
  serialiseValue,
  snapshotBytes,
} = require('../api/daily-maintenance.js');

const BUCKET = 'archives';
const PAGE = 100;
const PARALLEL = 5; // downloads at a time
// Firestore's document limit is 1 MiB; leave room for the other fields.
const MAX_DOC_BYTES = 1024 * 1024 - 4096;

// ---- args -------------------------------------------------------------
const argv = process.argv.slice(2);
const CONFIRM = argv.includes('--confirm');
const exportAt = argv.indexOf('--export');
const EXPORT_DIR = exportAt === -1 ? null : argv[exportAt + 1];
if (exportAt !== -1 && (!EXPORT_DIR || EXPORT_DIR.startsWith('--'))) fail('--export needs a folder');
const unknown = argv.filter((a, i) => a !== '--confirm' && a !== '--export' && i !== exportAt + 1);
if (unknown.length || (exportAt === -1 && argv.some((a) => a !== '--confirm'))) {
  fail(`Unknown argument(s): ${argv.join(' ')}`);
}
if (CONFIRM && EXPORT_DIR) fail('Use --confirm and --export separately.');

function fail(message) {
  console.error(message);
  process.exit(1);
}

// ---- clients ------------------------------------------------------------
function initFirestore() {
  if (!getApps().length) {
    if (process.env.FIRESTORE_EMULATOR_HOST) {
      initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'attendance-portal-it' });
    } else {
      initializeApp({ credential: cert(require('./serviceAccountKey.json')) });
    }
  }
  return getFirestore();
}

function initSupabase() {
  const envFile = path.join(__dirname, '..', '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile); // never overrides the shell
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) fail('Missing SUPABASE_URL (or VITE_SUPABASE_URL) in .env.');
  if (!key) {
    fail(
      'Missing SUPABASE_SERVICE_ROLE_KEY in .env.\n' +
      'The archives bucket is private, so the browser (anon) key cannot read it.\n' +
      'Copy it from Supabase > Project Settings > API keys, or from Vercel.'
    );
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// ---- helpers --------------------------------------------------------------
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** JSON with sorted keys: Firestore does not preserve map key order. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Reverses serialiseValue(): tagged timestamps/refs back to native values. */
function untag(value, db) {
  if (Array.isArray(value)) return value.map((v) => untag(v, db));
  if (value && typeof value === 'object') {
    if (value.__type__ === 'timestamp') return Timestamp.fromDate(new Date(value.iso));
    if (value.__type__ === 'ref') return db.doc(value.path);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, untag(v, db)]));
  }
  return value;
}

/** Every object in the bucket, walking folders and pages. */
async function listAll(bucket, prefix = '') {
  const out = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await bucket.list(prefix, {
      limit: PAGE,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw new Error(`Listing "${prefix || '/'}" failed: ${error.message}`);
    for (const item of data) {
      const full = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) out.push(...await listAll(bucket, full)); // a folder
      else out.push({ path: full, size: item.metadata?.size ?? null, createdAt: item.created_at, updatedAt: item.updated_at || item.created_at });
    }
    if (data.length < PAGE) return out;
  }
}

function classify(objectPath) {
  let m = /^_snapshots\/(\d{4}-\d{2}-\d{2})\.json$/.exec(objectPath);
  if (m) return { collection: 'snapshots', id: m[1] };
  m = /^_team\/(\d{4}-\d{2})\.xlsx$/.exec(objectPath);
  if (m) return { collection: 'archiveFiles', id: `_team_${m[1]}`, month: m[1] };
  m = /^([A-Za-z0-9]+)\/(\d{4}-\d{2})\.xlsx$/.exec(objectPath);
  if (m) return { collection: 'archiveFiles', id: `${m[1]}_${m[2]}`, month: m[2], userId: m[1] };
  return null;
}

/** What a stored document holds, in a form comparable with the source file. */
function measure(collection, data) {
  if (collection === 'archiveFiles') {
    const buf = Buffer.from(data.base64 || '', 'base64');
    return { bytes: buf.byteLength, fingerprint: sha(buf) };
  }
  const { bytes: _recorded, ...payload } = data;
  return { bytes: snapshotBytes(payload), fingerprint: sha(canonical(serialiseValue(payload))) };
}

/** Downloads one object and prepares its Firestore document. Writes nothing. */
async function prepare(bucket, db, object, metaById, nameByUid) {
  const target = classify(object.path);
  const problems = [];
  const warnings = [];

  const { data: blob, error } = await bucket.download(object.path);
  if (error) throw new Error(`Downloading ${object.path} failed: ${error.message}`);
  const buffer = Buffer.from(await blob.arrayBuffer());
  if (object.size !== null && object.size !== buffer.byteLength) {
    problems.push(`Supabase lists ${object.size} bytes but sent ${buffer.byteLength}`);
  }

  // A sheet regenerated since (scripts/regenerateArchive.cjs) replaces the
  // Supabase one on purpose: its metadata no longer describes this file.
  const existing = await db.collection(target.collection).doc(target.id).get();
  const superseded = existing.exists && target.collection === 'archiveFiles'
    && existing.data().createdAt?.toMillis?.() > Date.parse(object.updatedAt);

  let doc;
  let sourceFingerprint;
  let docBytes;
  if (target.collection === 'archiveFiles') {
    const meta = metaById[target.id];
    if (!meta) {
      warnings.push('no monthlyArchives entry, so the Archives page will not list it');
    } else if (!superseded && meta.bytes !== buffer.byteLength) {
      problems.push(`monthlyArchives records ${meta.bytes} bytes, file is ${buffer.byteLength}`);
    }
    try {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer);
      if (!wb.worksheets.length) problems.push('workbook has no sheets');
    } catch (e) {
      problems.push(`does not open as .xlsx: ${e.message}`);
    }
    const userName = target.userId
      ? meta?.userName || nameByUid[target.userId] || 'Staff'
      : undefined;
    doc = buildArchiveFileDoc({
      userId: target.userId,
      month: target.month,
      filename: archiveFileName(target.month, userName),
      buffer,
      // When the sheet was frozen, not when it was copied.
      createdAt: meta?.createdAt || Timestamp.fromDate(new Date(object.createdAt)),
    });
    sourceFingerprint = sha(buffer);
    docBytes = doc.base64.length;
  } else {
    try {
      const parsed = JSON.parse(buffer.toString('utf8'));
      doc = { ...untag(parsed, db), bytes: buffer.byteLength };
      sourceFingerprint = sha(canonical(parsed));
    } catch (e) {
      problems.push(`not valid JSON: ${e.message}`);
      doc = null;
    }
    docBytes = buffer.byteLength;
  }

  const after = doc ? measure(target.collection, doc) : { bytes: 0, fingerprint: null };
  if (after.bytes !== buffer.byteLength) problems.push(`byte count would change to ${after.bytes}`);
  if (after.fingerprint !== sourceFingerprint) problems.push('content would change');
  if (docBytes > MAX_DOC_BYTES) problems.push(`too large for one Firestore document (${docBytes} bytes)`);

  let action = 'create';
  if (existing.exists) {
    const same = measure(target.collection, existing.data()).fingerprint === sourceFingerprint;
    if (same) action = 'already there';
    else action = superseded ? 'replaced by newer' : 'DIFFERS';
  }
  if (problems.length) action = 'PROBLEM';

  return {
    ...object, ...target, doc, action, problems, warnings,
    before: buffer.byteLength, after: after.bytes, fingerprint: sourceFingerprint,
  };
}

// ---- export -----------------------------------------------------------------
async function exportCopies(db) {
  const snap = await db.collection('archiveFiles').get();
  if (snap.empty) fail('archiveFiles is empty - nothing to export. Run --confirm first.');
  fs.mkdirSync(EXPORT_DIR, { recursive: true });
  for (const d of snap.docs) {
    const { filename, base64 } = d.data();
    // The id keeps two people with the same name from overwriting each other.
    const file = path.join(EXPORT_DIR, `${d.id}__${filename.replace(/[<>:"/\\|?*]/g, '_')}`);
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    console.log(`  ${file}`);
  }
  console.log(`\n${snap.size} file(s) saved from Firestore. They contain pay data - keep them out of git.`);
}

// ---- main ---------------------------------------------------------------------
async function main() {
  const db = initFirestore();
  if (EXPORT_DIR) return exportCopies(db);

  const bucket = initSupabase().storage.from(BUCKET);
  console.log(`Mode: ${CONFIRM ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}`);
  console.log(`From: Supabase bucket "${BUCKET}" (read only)`);
  console.log(`To:   Firestore archiveFiles / snapshots${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}\n`);

  const objects = await listAll(bucket);
  // Supabase answers "[]" rather than an error when a key may not see a bucket.
  if (!objects.length) {
    fail('The bucket listed no files. That usually means SUPABASE_SERVICE_ROLE_KEY is not the service role key.');
  }

  const [metaSnap, usersSnap] = await Promise.all([
    db.collection('monthlyArchives').get(),
    db.collection('users').get(),
  ]);
  const metaById = Object.fromEntries(metaSnap.docs.map((d) => [d.id, d.data()]));
  const nameByUid = Object.fromEntries(usersSnap.docs.map((d) => [d.id, d.data().name]));

  const unrecognised = objects.filter((o) => !classify(o.path));
  const items = [];
  const known = objects.filter((o) => classify(o.path));
  for (let i = 0; i < known.length; i += PARALLEL) {
    const group = known.slice(i, i + PARALLEL);
    items.push(...await Promise.all(group.map((o) => prepare(bucket, db, o, metaById, nameByUid))));
  }

  const wPath = Math.max(...items.map((i) => i.path.length), 14) + 2;
  const wDoc = Math.max(...items.map((i) => i.collection.length + i.id.length + 1), 18) + 2;
  console.log(`${'Supabase object'.padEnd(wPath)}${'Firestore document'.padEnd(wDoc)}${'before'.padStart(8)}${'after'.padStart(8)}  bytes  action`);
  for (const i of items) {
    console.log(
      i.path.padEnd(wPath) + `${i.collection}/${i.id}`.padEnd(wDoc) +
      String(i.before).padStart(8) + String(i.after).padStart(8) +
      `  ${i.before === i.after ? 'match' : 'DIFF '}  ${i.action}`
    );
    i.problems.forEach((p) => console.log(`    PROBLEM: ${p}`));
    i.warnings.forEach((w) => console.log(`    note: ${w}`));
  }

  const of = (action) => items.filter((i) => i.action === action);
  const toCreate = of('create');
  const xlsx = items.filter((i) => i.collection === 'archiveFiles').length;
  const total = (key) => items.reduce((a, i) => a + i[key], 0);
  console.log(`\n${objects.length} object(s) in Supabase: ${xlsx} sheet(s), ${items.length - xlsx} snapshot(s), ${unrecognised.length} unrecognised`);
  console.log(`Bytes: ${total('before')} before, ${total('after')} after`);
  console.log(`To create: ${toCreate.length}   already there: ${of('already there').length}   replaced by newer: ${of('replaced by newer').length}   differs: ${of('DIFFERS').length}   problems: ${of('PROBLEM').length}`);

  if (unrecognised.length) {
    console.log('\nNOT MIGRATED - path not recognised:');
    unrecognised.forEach((o) => console.log(`  ${o.path}  (${o.size ?? '?'} bytes)`));
  }
  if (of('DIFFERS').length) {
    console.log('\nNOT MIGRATED - Firestore already holds a different version (left as it is):');
    of('DIFFERS').forEach((i) => console.log(`  ${i.collection}/${i.id}`));
  }
  const orphans = Object.entries(metaById)
    .filter(([id, m]) => m.path && !items.some((i) => i.collection === 'archiveFiles' && i.id === id));
  if (orphans.length) {
    console.log('\nWARNING - listed in monthlyArchives but missing from Supabase:');
    orphans.forEach(([id, m]) => console.log(`  ${id}  (${m.path})`));
  }

  const incomplete = unrecognised.length + of('DIFFERS').length + of('PROBLEM').length + orphans.length;

  if (!CONFIRM) {
    console.log('\nDRY RUN - nothing was written. Re-run with --confirm to apply.');
    return incomplete ? 1 : 0;
  }

  // create() fails rather than overwrites if a document has appeared meanwhile.
  for (const i of toCreate) await db.collection(i.collection).doc(i.id).create(i.doc);
  console.log(`\nCreated ${toCreate.length} document(s). Reading them back:`);

  let bad = 0;
  for (const i of [...toCreate, ...of('already there')]) {
    const stored = await db.collection(i.collection).doc(i.id).get();
    const now = stored.exists ? measure(i.collection, stored.data()) : { bytes: 0 };
    const ok = now.bytes === i.before && now.fingerprint === i.fingerprint;
    if (!ok) bad++;
    console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${i.collection}/${i.id}  ${i.before} -> ${now.bytes}`);
  }
  console.log(
    bad || incomplete
      ? `\nINCOMPLETE: ${bad} failed read-back, ${incomplete} not migrated or needing attention. Keep Supabase.`
      : `\nAll ${toCreate.length + of('already there').length} copied object(s) verified in Firestore. Supabase was not modified.`
  );
  return bad || incomplete ? 1 : 0;
}

main()
  .then((code) => process.exit(code ?? 0))
  .catch((err) => fail(`\nFAILED: ${err.message}`));
