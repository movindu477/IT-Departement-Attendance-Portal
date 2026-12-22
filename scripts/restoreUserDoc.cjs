// scripts/restoreUserDoc.cjs
//
//   node scripts/restoreUserDoc.cjs --backup <file> --user <uid> [--inactive]
//   node scripts/restoreUserDoc.cjs --backup <file> --user <uid> [--inactive] --confirm
//
// Puts a deleted users/{uid} document back exactly as a backupFirestore.cjs
// file recorded it. --inactive adds `active: false`.
//
// Dry run by default. Only ever creates: it refuses if the document exists.
// Touches nothing but that one users document - no login is recreated.

const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = { inactive: false, confirm: false };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--confirm') args.confirm = true;
  else if (argv[i] === '--inactive') args.inactive = true;
  else if (argv[i] === '--backup' && argv[i + 1]) args.backup = argv[++i];
  else if (argv[i] === '--user' && argv[i + 1]) args.user = argv[++i];
  else fail(`Unknown or incomplete argument: ${argv[i]}`);
}
if (!args.backup || !args.user) fail('Usage: node scripts/restoreUserDoc.cjs --backup <file> --user <uid> [--inactive] [--confirm]');

const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST;
initializeApp(EMULATOR
  ? { projectId: process.env.GCLOUD_PROJECT }
  : { credential: cert(require('./serviceAccountKey.json')) });
const db = getFirestore();

(async () => {
  const { collections } = JSON.parse(fs.readFileSync(path.resolve(args.backup), 'utf8'));
  const entry = collections?.users?.[args.user];
  if (!entry) fail(`users/${args.user} is not in that backup.`);

  const data = Object.fromEntries(Object.entries(entry.data).map(([k, v]) =>
    [k, v?.__type__ === 'timestamp' ? Timestamp.fromDate(new Date(v.iso)) : v]));
  if (args.inactive) data.active = false;

  const ref = db.collection('users').doc(args.user);
  if ((await ref.get()).exists) fail(`users/${args.user} already exists. Nothing written.`);

  console.log(`Mode: ${args.confirm ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}`);
  console.log(`From: ${args.backup}\n`);
  console.log(`users/${args.user}  (does not exist now, will be created)`);
  console.log(JSON.stringify(data, null, 2));

  if (!EMULATOR) {
    const login = await getAuth().getUser(args.user).catch((e) => {
      if (e.code === 'auth/user-not-found') return null;
      throw e;
    });
    console.log(`\nLogin account: ${login ? `exists (disabled: ${login.disabled})` : 'none - this person cannot sign in'}`);
  }

  if (!args.confirm) {
    console.log('\nDRY RUN - nothing was written. Re-run with --confirm to apply.');
    process.exit(0);
  }

  await ref.create(data);
  console.log('\nCreated. Stored document:');
  console.log(JSON.stringify((await ref.get()).data(), null, 2));
  process.exit(0);
})().catch((err) => fail(`FAILED: ${err.message}`));
