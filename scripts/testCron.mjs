// Runs the real daily cron (runDailyMaintenance) against an in-memory
// Firestore with the clock pinned to the instants Vercel actually fires it
// (22:00 UTC), under several server time zones. Run with:  npm run test:cron
//
// 22:00 UTC is 03:30 the NEXT day in Colombo, so:
//   22:00 UTC on the day before the last day  -> month-closing email
//   22:00 UTC on the 1st                      -> the 2nd: last month's archive
//   22:00 UTC on the 2nd                      -> the 3rd: sheet-ready email
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import handler, { deps, runDailyMaintenance, runDryRun } from '../api/daily-maintenance.js';
import { colomboCalendar, colomboInstant, daysInMonth, parseDateKey } from '../api/_lib/colomboDate.js';
import { readOnlyFirestore } from '../api/_lib/dryRun.js';

// ---------------------------------------------------------------- fake db

const clone = (v) => (v === undefined ? v : structuredClone(v));

class FakeDb {
  constructor() {
    this.store = new Map(); // 'collection/id' -> data
    this.failWritesTo = new Set(); // collection names whose writes throw
  }
  collection(name) { return new FakeQuery(this, name, []); }
  batch() {
    const ops = [];
    return {
      set: (ref, data) => ops.push(() => ref.setNow(data)),
      delete: (ref) => ops.push(() => ref.deleteNow()),
      commit: async () => { ops.forEach((op) => op()); },
    };
  }
  docs(name) {
    const out = [];
    for (const [path, data] of this.store) {
      const [col, id] = path.split('/');
      if (col === name) out.push({ id, data });
    }
    return out;
  }
  seed(name, id, data) { this.store.set(`${name}/${id}`, clone(data)); }
  get(name, id) { return this.store.get(`${name}/${id}`); }
}

class FakeDocRef {
  constructor(db, col, id) { Object.assign(this, { db, col, id, path: `${col}/${id}` }); }
  guard() { if (this.db.failWritesTo.has(this.col)) throw new Error(`simulated write failure on ${this.col}`); }
  setNow(data, { merge = false } = {}) {
    this.guard();
    const prev = merge ? this.db.store.get(this.path) || {} : {};
    this.db.store.set(this.path, { ...prev, ...clone(data) });
  }
  deleteNow() { this.guard(); this.db.store.delete(this.path); }
  async get() { return snap(this, this.db.store.get(this.path)); }
  async set(data, opts) { this.setNow(data, opts); }
  async update(data) {
    if (!this.db.store.has(this.path)) throw new Error(`no document ${this.path}`);
    this.setNow(data, { merge: true });
  }
  async delete() { this.deleteNow(); }
}

function snap(ref, data) {
  return {
    id: ref.id,
    ref,
    exists: data !== undefined,
    data: () => clone(data),
    get: (field) => data?.[field],
  };
}

const OPS = {
  '==': (a, b) => a === b, '<': (a, b) => a < b, '<=': (a, b) => a <= b,
  '>': (a, b) => a > b, '>=': (a, b) => a >= b,
};

class FakeQuery {
  constructor(db, col, filters, max = Infinity) { Object.assign(this, { db, col, filters, max }); }
  doc(id) { return new FakeDocRef(this.db, this.col, id); }
  // A non-string field is FieldPath.documentId()
  where(field, op, value) { return new FakeQuery(this.db, this.col, [...this.filters, { field, op, value }], this.max); }
  select() { return this; }
  limit(n) { return new FakeQuery(this.db, this.col, this.filters, n); }
  async get() {
    const docs = this.db.docs(this.col)
      .filter(({ id, data }) => this.filters.every(({ field, op, value }) =>
        OPS[op](typeof field === 'string' ? data[field] : id, value)))
      .slice(0, this.max)
      .map(({ id, data }) => snap(new FakeDocRef(this.db, this.col, id), data));
    return { docs, size: docs.length, empty: docs.length === 0, forEach: (fn) => docs.forEach(fn) };
  }
}

// ---------------------------------------------------------------- fixtures

const STAFF = [
  { uid: 'u_amal', name: 'Amal Perera', email: 'amal@example.test' },
  { uid: 'u_bina', name: 'Bina Silva', email: 'bina@example.test' },
];
const pad = (n) => String(n).padStart(2, '0');

/** A world with two staff who worked in `months`, plus an admin. */
function world(months) {
  const db = new FakeDb();
  db.seed('settings', 'payroll', { saturdayRate: 360, sundayRate: 480 });
  db.seed('users', 'u_admin', { name: 'Admin', role: 'admin' });
  for (const s of STAFF) {
    db.seed('users', s.uid, { name: s.name, role: 'staff' });
    db.seed('userPrivate', s.uid, { hourlyRate: 240 });
    for (const m of months) {
      for (const day of [5, 6, 7]) {
        const date = `${m}-${pad(day)}`;
        db.seed('attendance', `${s.uid}_${date}`, {
          userId: s.uid, date, status: 'Present', checkIn: '09:00', checkOut: '17:00', minutes: 480,
        });
      }
    }
  }
  const auth = {
    async listUsers() {
      return {
        users: [
          ...STAFF.map((s) => ({ uid: s.uid, email: s.email, disabled: false, customClaims: {} })),
          { uid: 'u_admin', email: 'admin@example.test', disabled: false, customClaims: { admin: true } },
        ],
      };
    },
  };
  const sent = [];
  const sendEmail = async (m) => { sent.push(m); return { messageId: `m${sent.length}` }; };
  return { db, auth, sent, sendEmail };
}

const monthOf = (iso) => iso.slice(0, 7); // only used on literal test inputs
const prevMonthKey = (key) => {
  const [y, m] = key.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
};

async function run(w, iso) {
  return runDailyMaintenance({
    db: w.db,
    now: new Date(iso),
    auth: w.auth,
    sendEmail: w.sendEmail,
    portalUrl: 'https://portal.example.test',
    serverTimestamp: () => 'TS',
  });
}

// The server's own zone must not matter: Vercel is UTC, a laptop may not be
const SERVER_ZONES = ['UTC', 'Asia/Colombo', 'America/Los_Angeles', 'Pacific/Kiritimati'];

// ---------------------------------------------------------------- tests

// 22:00 UTC on the day BEFORE each last day = 03:30 on the last day in Colombo
const MONTH_CLOSING_RUNS = [
  { at: '2026-12-30T22:00:00Z', month: '2026-12' }, // 31 December
  { at: '2026-11-29T22:00:00Z', month: '2026-11' }, // 30-day month
  { at: '2027-01-30T22:00:00Z', month: '2027-01' },
  { at: '2027-02-27T22:00:00Z', month: '2027-02' }, // 28 February
  { at: '2028-02-28T22:00:00Z', month: '2028-02' }, // 29 February, leap year
  { at: '2027-04-29T22:00:00Z', month: '2027-04' },
  { at: '2027-06-29T22:00:00Z', month: '2027-06' },
];

for (const zone of SERVER_ZONES) {
  for (const { at, month } of MONTH_CLOSING_RUNS) {
    test(`[TZ=${zone}] ${at} is the last day of ${month} in Colombo: month-closing email fires`, async () => {
      process.env.TZ = zone;
      const w = world([month]);
      const out = await run(w, at);
      const [y, m] = month.split('-').map(Number);

      assert.equal(out.dateKey, `${month}-${daysInMonth(y, m)}`);
      assert.equal(out.emails?.kind, 'month-closing');
      assert.equal(out.emails.month, month);
      assert.equal(out.emails.error, undefined);
      assert.deepEqual(out.emails.sent.map((s) => s.to).sort(), STAFF.map((s) => s.email).sort());
      assert.equal(w.sent.length, 2, 'one email per staff member, none to the admin');
      assert.ok(w.sent.every((e) => e.subject.includes('closes today')));

      // Logged: one entry per person marked sent, and the run itself
      for (const s of STAFF) {
        const entry = w.db.get('reminderLog', `month-closing_${month}_${s.uid}`);
        assert.equal(entry?.status, 'sent');
        assert.equal(entry.attempts, 1);
      }
      const runLog = w.db.get('reminderLog', `run_month-closing_${month}_${out.dateKey}`);
      assert.equal(runLog?.status, 'finished');
      assert.equal(runLog.sent, 2);
      assert.equal(out.archive, null, 'no archive on the last day');
    });
  }
}

test('22:00 UTC ON the last day is already the 1st in Colombo: no month-closing email', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12', '2027-01']);
  const out = await run(w, '2026-12-31T22:00:00Z');
  assert.equal(out.dateKey, '2027-01-01');
  assert.equal(out.emails, null);
  assert.equal(w.sent.length, 0);
});

// 22:00 UTC on the 1st = 03:30 on the 2nd in Colombo
const ARCHIVE_RUNS = ['2027-01-01T22:00:00Z', '2027-02-01T22:00:00Z', '2027-03-01T22:00:00Z', '2028-03-01T22:00:00Z'];

for (const zone of SERVER_ZONES) {
  for (const at of ARCHIVE_RUNS) {
    const target = prevMonthKey(monthOf(at));
    test(`[TZ=${zone}] ${at} is the 2nd in Colombo: ${target} archive is generated`, async () => {
      process.env.TZ = zone;
      const w = world([target]);
      const out = await run(w, at);

      assert.equal(out.dateKey, `${monthOf(at)}-02`);
      assert.equal(out.archive?.month, target);
      assert.equal(out.archive.staffArchived, STAFF.length);
      for (const s of STAFF) {
        assert.equal(w.db.get('monthlyArchives', `${s.uid}_${target}`)?.month, target);
        assert.equal(w.db.get('archiveFiles', `${s.uid}_${target}`)?.userId, s.uid);
      }
      assert.equal(w.db.get('monthlyArchives', `_team_${target}`)?.staffCount, STAFF.length);
      assert.equal(w.db.get('snapshots', out.dateKey)?.archive?.status, 'done');
      assert.equal(out.emails, null, 'no email on the 2nd');
    });
  }
}

test('22:00 UTC on the 2nd is the 3rd in Colombo: sheet-ready email with the own sheet attached', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  await run(w, '2027-01-01T22:00:00Z'); // archive first, as in production
  const out = await run(w, '2027-01-02T22:00:00Z');
  assert.equal(out.dateKey, '2027-01-03');
  assert.equal(out.emails?.kind, 'sheet-ready');
  assert.equal(out.emails.month, '2026-12');
  assert.equal(w.sent.length, 2);
  for (const e of w.sent) {
    assert.equal(e.attachments.length, 1);
    assert.match(e.attachments[0].filename, /_December_2026_Timesheet\.xlsx$/);
  }
  assert.equal(out.archive, null);
});

test('a failed send is logged as failed with the error, and retried on the next run', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const realSend = w.sendEmail;
  w.sendEmail = async (m) => {
    if (m.to === 'bina@example.test') throw new Error('SMTP 421 try again later');
    return realSend(m);
  };
  const first = await run(w, '2026-12-30T22:00:00Z');
  assert.equal(first.emails.sent.length, 1);
  assert.equal(first.emails.failed.length, 1);
  const failed = w.db.get('reminderLog', 'month-closing_2026-12_u_bina');
  assert.equal(failed?.status, 'failed');
  assert.match(failed.error, /SMTP 421/);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'finished with failures');

  // A manual re-run the same day: Amal is not emailed twice, Bina is retried
  w.sendEmail = realSend;
  const second = await run(w, '2026-12-30T23:00:00Z');
  assert.deepEqual(second.emails.sent.map((s) => s.uid), ['u_bina']);
  assert.ok(second.emails.skipped.some((s) => s.uid === 'u_amal' && s.reason === 'already sent'));
  const retried = w.db.get('reminderLog', 'month-closing_2026-12_u_bina');
  assert.equal(retried.status, 'sent');
  assert.equal(retried.attempts, 2);
});

test('a run that fails before reaching anyone still leaves a failed run record', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.auth = { async listUsers() { throw new Error('Listing Firebase Auth users failed: HTTP 403'); } };
  const out = await run(w, '2026-12-30T22:00:00Z');
  assert.match(out.emails.error, /HTTP 403/);
  assert.equal(w.sent.length, 0);
  const runLog = w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31');
  assert.equal(runLog?.status, 'failed');
  assert.match(runLog.error, /HTTP 403/);
});

test('with no Auth lister at all, the failure is recorded rather than lost', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.auth = null;
  const out = await run(w, '2026-12-30T22:00:00Z');
  assert.match(out.emails.error, /No Auth user lister/);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'failed');
});

test('if the attempt cannot be recorded, nothing is sent', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.db.failWritesTo.add('reminderLog');
  const out = await run(w, '2026-12-30T22:00:00Z');
  assert.equal(w.sent.length, 0);
  assert.equal(out.emails.failed.length, 2);
  assert.ok(out.emails.failed.every((f) => /not sent/.test(f.error)));
  assert.ok(out.emails.logProblems?.length > 0, 'the unwritable run record is reported');
});

test('colomboCalendar ignores the server zone at every hour around midnight Colombo', () => {
  for (const zone of SERVER_ZONES) {
    process.env.TZ = zone;
    // 18:29 UTC is 23:59 in Colombo; 18:30 UTC is 00:00 the next day
    assert.equal(colomboCalendar(new Date('2026-12-30T18:29:00Z')).dateKey, '2026-12-30');
    assert.equal(colomboCalendar(new Date('2026-12-30T18:30:00Z')).dateKey, '2026-12-31');
    assert.equal(colomboCalendar(new Date('2026-12-31T18:30:00Z')).dateKey, '2027-01-01');
  }
});

// ---------------------------------------------------------------- dry run

const frozen = (db) => JSON.stringify([...db.store.entries()].sort(([a], [b]) => a.localeCompare(b)));

async function dry(w, dateKey, extra = {}) {
  return runDryRun({
    db: w.db,
    auth: w.auth,
    now: colomboInstant(parseDateKey(dateKey), 3, 30),
    portalUrl: 'https://portal.example.test',
    ...extra,
  });
}

test('dryRunDate maps to the real cron instant: 03:30 Colombo is 22:00 UTC the day before', () => {
  assert.equal(colomboInstant(parseDateKey('2027-01-03'), 3, 30).getTime(), Date.parse('2027-01-02T22:00:00Z'));
  assert.equal(parseDateKey('2027-02-29'), null);
  assert.equal(parseDateKey('2027-1-3'), null);
});

test('dry run of the 3rd: builds the sheet-ready emails with attachments, writes and sends nothing', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  await run(w, '2027-01-01T22:00:00Z'); // the real archive run on the 2nd
  const sentBefore = w.sent.length;
  const before = frozen(w.db);

  const out = await dry(w, '2027-01-03');

  assert.equal(frozen(w.db), before, 'Firestore unchanged');
  assert.equal(w.sent.length, sentBefore, 'nothing sent');
  assert.equal(out.dryRun, true);
  assert.equal(out.dateKey, '2027-01-03');
  assert.equal(out.emails.kind, 'sheet-ready');
  assert.equal(out.emails.error, undefined);
  assert.equal(out.wouldSend.length, 2);
  assert.ok(out.wouldSend.every((m) => m.attachments.length === 1 && m.attachments[0].bytes > 0));
  assert.deepEqual(out.emails.wouldSend.map((m) => m.to).sort(), STAFF.map((x) => x.email).sort());
  const paths = out.wouldWrite.map((x) => x.path);
  assert.ok(paths.includes('snapshots/2027-01-03'));
  assert.ok(paths.includes('reminderLog/run_sheet-ready_2026-12_2027-01-03'));
  assert.ok(paths.includes('reminderLog/sheet-ready_2026-12_u_amal'));
  assert.ok(out.wouldWrite.every((x) => !('data' in x)), 'values (e.g. files) are never echoed');
});

test('dry run of the 2nd: builds the archive workbooks, writes nothing', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const before = frozen(w.db);
  const out = await dry(w, '2027-01-02');
  assert.equal(frozen(w.db), before);
  assert.equal(out.archive.month, '2026-12');
  assert.equal(out.archive.staffArchived, STAFF.length);
  assert.ok(out.wouldWrite.some((x) => x.op === 'batch.set' && x.path === 'archiveFiles/_team_2026-12'));
  assert.equal(out.emails, null);
});

test('dry run of the last day: month-closing recipients, and pruning is only reported', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.db.seed('snapshots', '2026-10-01', { old: true }); // older than 60 days
  const before = frozen(w.db);
  const out = await dry(w, '2026-12-31');
  assert.equal(frozen(w.db), before, 'old snapshot not deleted');
  assert.deepEqual(out.snapshot.wouldPrune, ['2026-10-01']);
  assert.equal(out.emails.kind, 'month-closing');
  assert.equal(out.wouldSend.length, 2);
  assert.ok(out.wouldWrite.some((x) => x.op === 'batch.delete' && x.path === 'snapshots/2026-10-01'));
});

test('a dry run reports an Auth failure instead of hiding it', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.auth = { async listUsers() { throw new Error('Listing Firebase Auth users failed: HTTP 403'); } };
  const out = await dry(w, '2026-12-31');
  assert.match(out.emails.error, /HTTP 403/);
  assert.equal(out.wouldSend.length, 0);
});

test('the read-only Firestore refuses anything outside its read list', async () => {
  const w = world([]);
  w.db.runTransaction = async () => {};
  const { db, writes } = readOnlyFirestore(w.db);
  assert.throws(() => db.runTransaction(), /not allowed/);
  assert.throws(() => db.collection('users').doc('u_amal').firestore, /not available/);
  await db.collection('users').doc('u_amal').set({ name: 'X' });
  assert.equal(w.db.get('users', 'u_amal').name, 'Amal Perera', 'set was recorded, not executed');
  assert.deepEqual(writes, [{ op: 'set', path: 'users/u_amal', fields: ['name'] }]);
});

async function callHandler(query) {
  process.env.CRON_SECRET = 'test-secret';
  let status = null;
  let body = null;
  const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
  await handler({ method: 'GET', headers: { authorization: 'Bearer test-secret' }, query }, res);
  return { status, body };
}

test('handler rejects malformed dry-run parameters before touching Firestore', async () => {
  assert.equal((await callHandler({ dryRun: 'yes' })).status, 400);
  assert.equal((await callHandler({ dryRun: 'true', dryRunDate: '2027-02-30' })).status, 400);
  assert.equal((await callHandler({ dryRunDate: '2027-01-03' })).status, 400);
  assert.equal((await callHandler({ dryRun: 'true', testEmail: 'a@b.co' })).status, 400);
});

// ------------------------------------------- the real handler, end to end
//
// Everything above injects a ready-made `auth` into runDailyMaintenance, so
// none of it runs the handler's own setup: reading the FIREBASE_* env vars,
// building the Auth lister, minting the OAuth token, calling the REST API.
// That is exactly where production broke ("The default Firebase app does not
// exist"). These tests call the exported handler the way Vercel does, with
// only environment variables, and stub at the network edge instead: a fake
// Google that verifies the signed JWT before issuing a token. Nothing here is
// initialised beforehand - no firebase-admin app exists in this process.

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const TEST_ENV = {
  FIREBASE_PROJECT_ID: 'demo-project',
  FIREBASE_CLIENT_EMAIL: 'cron@demo-project.iam.gserviceaccount.com',
  // Escaped "\n", as Vercel stores it
  FIREBASE_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n'),
  CRON_SECRET: 'test-secret',
  PORTAL_URL: 'https://portal.example.test',
};

function fakeGoogle(w, { tokenStatus = 200 } = {}) {
  const calls = [];
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push(url);
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(init.body));
      assert.equal(init.method, 'POST');
      assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const [h, c, sig] = form.get('assertion').split('.');
      assert.ok(verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, 'base64url')), 'JWT signed with the env key');
      const claims = JSON.parse(Buffer.from(c, 'base64url').toString());
      assert.equal(claims.iss, TEST_ENV.FIREBASE_CLIENT_EMAIL);
      assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
      assert.match(claims.scope, /identitytoolkit|cloud-platform/);
      assert.ok(claims.exp > claims.iat);
      if (tokenStatus !== 200) return json(tokenStatus, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      return json(200, { access_token: 'tok-1', expires_in: 3599, token_type: 'Bearer' });
    }
    if (url.startsWith(`https://identitytoolkit.googleapis.com/v1/projects/${TEST_ENV.FIREBASE_PROJECT_ID}/accounts:batchGet`)) {
      if (init.headers?.Authorization !== 'Bearer tok-1') return json(401, { error: { message: 'UNAUTHENTICATED' } });
      const { users } = await w.auth.listUsers();
      return json(200, {
        users: users.map((u) => ({
          localId: u.uid,
          email: u.email,
          disabled: u.disabled,
          ...(u.customClaims?.admin ? { customAttributes: JSON.stringify(u.customClaims) } : {}),
        })),
      });
    }
    throw new Error(`unexpected network call in a test: ${url}`);
  };
  return { fetchImpl, calls };
}

async function viaHandler(w, query, { at = '2026-12-30T22:00:00Z', env = {}, google = {} } = {}) {
  const saved = { ...deps };
  const savedEnv = { ...process.env };
  const g = fakeGoogle(w, google);
  Object.assign(process.env, TEST_ENV, env);
  for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
  Object.assign(deps, {
    firestore: () => w.db,
    fetch: g.fetchImpl,
    sendEmail: w.sendEmail,
    now: () => new Date(at),
  });
  try {
    let status = null;
    let body = null;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await handler({ method: 'GET', headers: { authorization: `Bearer ${TEST_ENV.CRON_SECRET}` }, query }, res);
    return { status, body, calls: g.calls };
  } finally {
    Object.assign(deps, saved);
    process.env = savedEnv;
  }
}

test('handler dryRun=true&dryRunDate=2026-12-31: real recipients via minted token, nothing written or sent', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const before = frozen(w.db);
  const { status, body, calls } = await viaHandler(w, { dryRun: 'true', dryRunDate: '2026-12-31' });
  assert.equal(status, 200);
  assert.equal(body.dryRun, true);
  assert.equal(body.emails.error, undefined, `emails.error: ${body.emails.error}`);
  assert.deepEqual(body.wouldSend.map((m) => m.to).sort(), STAFF.map((x) => x.email).sort());
  assert.equal(frozen(w.db), before, 'Firestore unchanged');
  assert.equal(w.sent.length, 0, 'nothing sent');
  assert.ok(calls.includes('https://oauth2.googleapis.com/token'), 'token minted from the env credentials');
});

test('handler cron run at 22:00 UTC on 30 Dec: sends the month-closing emails and logs them', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const { status, body } = await viaHandler(w, {});
  assert.equal(status, 200);
  assert.equal(body.emails.error, undefined, `emails.error: ${body.emails?.error}`);
  assert.equal(w.sent.length, 2);
  for (const x of STAFF) assert.equal(w.db.get('reminderLog', `month-closing_2026-12_${x.uid}`)?.status, 'sent');
});

test('handler with a missing credential reports which variable, and logs the failed run', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const { body } = await viaHandler(w, {}, { env: { FIREBASE_PRIVATE_KEY: undefined } });
  assert.match(body.emails.error, /FIREBASE_PRIVATE_KEY/);
  assert.equal(w.sent.length, 0);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'failed');
});

test('handler surfaces a rejected token request instead of a generic failure', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const { body } = await viaHandler(w, { dryRun: 'true', dryRunDate: '2026-12-31' }, { google: { tokenStatus: 400 } });
  assert.match(body.emails.error, /OAuth token failed: HTTP 400.*invalid_grant/);
  assert.deepEqual(body.wouldSend, []);
});
