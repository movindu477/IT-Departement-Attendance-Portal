// scripts/setPayrollRates.cjs
//
//   node scripts/setPayrollRates.cjs --saturday 360 --sunday 480             dry run
//   node scripts/setPayrollRates.cjs --saturday 360 --sunday 480 --confirm   write
//
// Sets the flat weekend rates in settings/payroll, the only place they live
// (see src/utils/payroll.js). Weekday rates stay per person in userPrivate.
// Shows the document before and after. Other fields in it are kept.

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { parsePayrollRates } = require('../src/utils/payroll.js');

const argv = process.argv.slice(2);
const opt = (name) => { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; };
const CONFIRM = argv.includes('--confirm');
const known = new Set(['--confirm', '--saturday', '--sunday', opt('--saturday'), opt('--sunday')]);
if (argv.some((a) => !known.has(a)) || !opt('--saturday') || !opt('--sunday')) {
  console.error('Usage: node scripts/setPayrollRates.cjs --saturday <Rs/hr> --sunday <Rs/hr> [--confirm]');
  process.exit(1);
}

initializeApp(process.env.FIRESTORE_EMULATOR_HOST
  ? { projectId: process.env.GCLOUD_PROJECT }
  : { credential: cert(require('./serviceAccountKey.json')) });
const ref = getFirestore().collection('settings').doc('payroll');

(async () => {
  // Same validation the app applies when it reads them back
  const rates = parsePayrollRates({ saturdayRate: Number(opt('--saturday')), sundayRate: Number(opt('--sunday')) });
  const before = await ref.get();
  const current = before.exists ? before.data() : null;
  const next = { ...current, ...rates };

  console.log(`Mode:   ${CONFIRM ? 'WRITE (--confirm)' : 'DRY RUN - nothing will be written'}`);
  console.log(`Before: settings/payroll ${current ? JSON.stringify(current) : 'does not exist'}`);
  console.log(`After:  settings/payroll ${JSON.stringify(next)}`);

  if (!CONFIRM) {
    console.log('\nDRY RUN - nothing was written. Re-run with --confirm to apply.');
    process.exit(0);
  }
  await ref.set(rates, { merge: true });
  console.log(`Stored: settings/payroll ${JSON.stringify((await ref.get()).data())}`);
  process.exit(0);
})().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
