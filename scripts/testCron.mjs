// Runs the real daily cron (runDailyMaintenance) against an in-memory
// Firestore with the clock pinned to the instants Vercel actually fires it
// (22:00 UTC), under several server time zones. Run with:  npm run test:cron
//
// 22:00 UTC is 03:30 the NEXT day in Colombo, so:
//   22:00 UTC on the day before the last day  -> month-closing email
//   22:00 UTC on the last day                 -> the 1st: last month's archive,
//                                                staff sheet emails, admin notice
//   22:00 UTC on the 3rd                      -> the 4th: re-archive if changed
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';

// The modules under test are loaded only AFTER the process zone is pinned to
// somewhere that is not Colombo. Anything they capture at load time (e.g. a
// formatter built without an explicit zone) then gets a wrong zone and fails
// the tests - even on a laptop that is itself set to Asia/Colombo.
process.env.TZ = 'America/Los_Angeles';
assert.notEqual(Intl.DateTimeFormat().resolvedOptions().timeZone, 'Asia/Colombo');
const { default: handler, deps, runDailyMaintenance, runDryRun, runMonthEndCatchUp, archiveMonthSheets } = await import('../api/daily-maintenance.js');
const { colomboCalendar, colomboInstant, daysInMonth, parseDateKey } = await import('../api/_lib/colomboDate.js');
const { readOnlyFirestore } = await import('../api/_lib/dryRun.js');
const { sendChecked, remindersDue } = await import('../api/_lib/reminders.js');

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

/** The email run of one kind from a cron result (emails is a list, in send order). */
const em = (out, kind = 'month-closing') => out.emails.find((e) => e.kind === kind);
const kinds = (out) => out.emails.map((e) => e.kind);
/** Only the archive collections, to prove an unchanged 4th rewrites nothing. */
const archiveState = (db) => JSON.stringify([...db.store.entries()]
  .filter(([k]) => k.startsWith('monthlyArchives/') || k.startsWith('archiveFiles/'))
  .sort(([a], [b]) => a.localeCompare(b)));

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
      assert.deepEqual(kinds(out), ['month-closing']);
      assert.equal(em(out).month, month);
      assert.equal(em(out).error, undefined);
      assert.deepEqual(em(out).sent.map((s) => s.to).sort(), STAFF.map((s) => s.email).sort());
      assert.equal(w.sent.length, 2, 'one email per staff member, none to the admin');
      assert.ok(w.sent.every((e) => e.subject.includes('closes today')));
      assert.ok(w.sent.every((e) => e.text.includes('on the 1st')), 'copy names the new archive day');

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

// ---------------------------------------------------------------- the 1st
//
// 22:00 UTC on the LAST day = 03:30 on the 1st in Colombo. Covers a 31-day
// December (year change), a 31-day January, a non-leap February, a leap
// February and a 30-day April.
const FIRST_RUNS = [
  { at: '2026-12-31T22:00:00Z', dateKey: '2027-01-01', month: '2026-12', monthName: 'December 2026' },
  { at: '2027-01-31T22:00:00Z', dateKey: '2027-02-01', month: '2027-01', monthName: 'January 2027' },
  { at: '2027-02-28T22:00:00Z', dateKey: '2027-03-01', month: '2027-02', monthName: 'February 2027' },
  { at: '2028-02-29T22:00:00Z', dateKey: '2028-03-01', month: '2028-02', monthName: 'February 2028' },
  { at: '2027-04-30T22:00:00Z', dateKey: '2027-05-01', month: '2027-04', monthName: 'April 2027' },
];

for (const zone of SERVER_ZONES) {
  for (const { at, dateKey, month, monthName } of FIRST_RUNS) {
    test(`[TZ=${zone}] ${at} is the 1st in Colombo: ${month} archived, own sheets emailed, admin told`, async () => {
      process.env.TZ = zone;
      const w = world([month]);
      const out = await run(w, at);

      assert.equal(out.dateKey, dateKey);

      // Archive: every staff sheet and the team sheet, fingerprinted and logged
      assert.equal(out.archive?.month, month);
      assert.equal(out.archive.mode, 'initial');
      assert.equal(out.archive.outcome, 'archived');
      assert.equal(out.archive.staffArchived, STAFF.length);
      for (const s of STAFF) {
        const meta = w.db.get('monthlyArchives', `${s.uid}_${month}`);
        assert.equal(meta?.month, month);
        assert.equal(meta.revision, 1);
        assert.match(meta.sourceHash, /^[0-9a-f]{64}$/);
        assert.equal(w.db.get('archiveFiles', `${s.uid}_${month}`)?.userId, s.uid);
      }
      assert.equal(w.db.get('monthlyArchives', `_team_${month}`)?.staffCount, STAFF.length);
      assert.equal(w.db.get('snapshots', dateKey)?.archive?.status, 'archived');
      assert.equal(w.db.get('archiveLog', `${month}_${dateKey}_initial`)?.outcome, 'archived');

      // Emails, in order: staff sheets, then the admin notice. No month-closing.
      assert.deepEqual(kinds(out), ['sheet-ready', 'team-sheet-ready']);
      const staffRun = em(out, 'sheet-ready');
      assert.equal(staffRun.month, month);
      assert.equal(staffRun.error, undefined);
      const staffMail = w.sent.filter((e) => e.to !== 'admin@example.test');
      assert.deepEqual(staffMail.map((e) => e.to).sort(), STAFF.map((s) => s.email).sort());
      for (const e of staffMail) {
        const who = STAFF.find((s) => s.email === e.to);
        assert.equal(e.subject, `Your ${monthName} timesheet`);
        assert.equal(e.attachments.length, 1, 'their own sheet attached');
        assert.equal(e.attachments[0].filename, `${who.name.replace(' ', '_')}_${monthName.replace(' ', '_')}_Timesheet.xlsx`);
        assert.ok(e.attachments[0].content.length > 0);
        assert.ok(e.text.includes('https://portal.example.test/archives'));
      }

      const adminRun = em(out, 'team-sheet-ready');
      assert.equal(adminRun.month, month);
      assert.deepEqual(adminRun.sent.map((x) => x.to), ['admin@example.test']);
      const adminMail = w.sent.filter((e) => e.to === 'admin@example.test');
      assert.equal(adminMail.length, 1, 'the admin gets only the team notice');
      assert.equal(adminMail[0].subject, `The ${monthName} team sheet is ready`);
      assert.deepEqual(adminMail[0].attachments, [], 'the team sheet is never attached');
      assert.ok(adminMail[0].text.includes('https://portal.example.test/admin/archives'));

      for (const s of STAFF) assert.equal(w.db.get('reminderLog', `sheet-ready_${month}_${s.uid}`)?.status, 'sent');
      assert.equal(w.db.get('reminderLog', `team-sheet-ready_${month}_u_admin`)?.status, 'sent');
      assert.equal(w.db.get('reminderLog', `run_sheet-ready_${month}_${dateKey}`)?.status, 'finished');
      assert.equal(w.db.get('reminderLog', `run_team-sheet-ready_${month}_${dateKey}`)?.status, 'finished');
    });
  }
}

test('the 1st: staff recipient rules - admin, inactive, disabled and no-worked-days are skipped', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  // u_idle worked no day; u_gone is inactive; u_off has a disabled login;
  // u_self set role 'admin' on their own profile but has no admin claim
  for (const uid of ['u_idle', 'u_gone', 'u_off', 'u_self']) {
    w.db.seed('users', uid, { name: uid, role: uid === 'u_self' ? 'admin' : 'staff', ...(uid === 'u_gone' ? { active: false } : {}) });
  }
  for (const uid of ['u_gone', 'u_off', 'u_self']) {
    w.db.seed('attendance', `${uid}_2027-01-05`, { userId: uid, date: '2027-01-05', status: 'Present', checkIn: '09:00', checkOut: '17:00', minutes: 480 });
  }
  const base = w.auth;
  w.auth = {
    async listUsers() {
      const { users } = await base.listUsers();
      return {
        users: [...users,
          { uid: 'u_idle', email: 'idle@example.test', disabled: false, customClaims: {} },
          { uid: 'u_gone', email: 'gone@example.test', disabled: false, customClaims: {} },
          { uid: 'u_off', email: 'off@example.test', disabled: true, customClaims: {} },
          { uid: 'u_self', email: 'self@example.test', disabled: false, customClaims: {} }],
      };
    },
  };
  const out = await run(w, '2027-01-31T22:00:00Z');
  const staffRun = em(out, 'sheet-ready');
  assert.deepEqual(staffRun.sent.map((x) => x.uid).sort(), ['u_amal', 'u_bina']);
  const reason = (r, uid) => r.skipped.find((x) => x.uid === uid)?.reason;
  assert.equal(reason(staffRun, 'u_admin'), 'admin');
  assert.equal(reason(staffRun, 'u_self'), 'admin');
  assert.equal(reason(staffRun, 'u_gone'), 'inactive');
  assert.equal(reason(staffRun, 'u_off'), 'login disabled');
  assert.equal(reason(staffRun, 'u_idle'), 'no worked days in 2027-01');
  // The admin notice goes only to the Auth admin claim, never a self-set role
  const adminRun = em(out, 'team-sheet-ready');
  assert.deepEqual(adminRun.sent.map((x) => x.uid), ['u_admin']);
  assert.equal(reason(adminRun, 'u_self'), 'not an admin');
});

test('the team-sheet email refuses any attachment, whoever builds it', async () => {
  const sent = [];
  const send = async (m) => { sent.push(m); return { messageId: 'x' }; };
  await assert.rejects(
    sendChecked(send, 'team-sheet-ready', { to: 'a@example.test', attachments: [{ filename: 'team.xlsx' }] }),
    /everyone's pay/,
  );
  assert.equal(sent.length, 0);
});

test('if the archive on the 1st fails, no "your sheet is ready" email goes out', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  w.db.store.delete('settings/payroll'); // builder refuses: no sheet is better than wrong pay
  await assert.rejects(run(w, '2027-01-31T22:00:00Z'));
  assert.equal(w.sent.length, 0);
  assert.equal(w.db.get('snapshots', '2027-02-01')?.archive?.status, 'failed');
  assert.equal(w.db.get('archiveLog', '2027-01_2027-02-01_initial')?.outcome, 'failed');
});

// ---------------------------------------------------------------- the 4th
//
// 22:00 UTC on the 3rd = 03:30 on the 4th in Colombo.
const FOURTH_RUNS = [
  { first: '2026-12-31T22:00:00Z', at: '2027-01-03T22:00:00Z', dateKey: '2027-01-04', month: '2026-12', missing: '2026-12-31' },
  { first: '2027-02-28T22:00:00Z', at: '2027-03-03T22:00:00Z', dateKey: '2027-03-04', month: '2027-02', missing: '2027-02-28' },
  { first: '2028-02-29T22:00:00Z', at: '2028-03-03T22:00:00Z', dateKey: '2028-03-04', month: '2028-02', missing: '2028-02-29' },
  { first: '2027-04-30T22:00:00Z', at: '2027-05-03T22:00:00Z', dateKey: '2027-05-04', month: '2027-04', missing: '2027-04-30' },
];

for (const zone of SERVER_ZONES) {
  for (const { first, at, dateKey, month, missing } of FOURTH_RUNS) {
    test(`[TZ=${zone}] ${at} is the 4th in Colombo: ${month} unchanged -> nothing rewritten`, async () => {
      process.env.TZ = zone;
      const w = world([month]);
      await run(w, first);
      const sentOnFirst = w.sent.length;
      const before = archiveState(w.db);

      const out = await run(w, at);
      assert.equal(out.dateKey, dateKey);
      assert.equal(out.archive?.mode, 'recheck');
      assert.equal(out.archive.outcome, 'unchanged');
      assert.equal(out.archive.staffArchived, 0);
      assert.equal(archiveState(w.db), before, 'no sheet rewritten');
      assert.equal(w.db.get('archiveLog', `${month}_${dateKey}_recheck`)?.outcome, 'unchanged');
      assert.equal(w.db.get('snapshots', dateKey)?.archive?.status, 'unchanged');
      assert.deepEqual(out.emails, [], 'no email on the 4th');
      assert.equal(w.sent.length, sentOnFirst);
    });

    test(`[TZ=${zone}] ${at} is the 4th in Colombo: a filled-in ${missing} re-archives that sheet and the team sheet`, async () => {
      process.env.TZ = zone;
      const w = world([month]);
      await run(w, first);
      const amalBefore = JSON.stringify([w.db.get('archiveFiles', `u_amal_${month}`), w.db.get('monthlyArchives', `u_amal_${month}`)]);
      const binaHash = w.db.get('monthlyArchives', `u_bina_${month}`).sourceHash;

      // Bina fills in the month's last day (the 29th in a leap February)
      w.db.seed('attendance', `u_bina_${missing}`, {
        userId: 'u_bina', date: missing, status: 'Present', checkIn: '09:00', checkOut: '13:00', minutes: 240,
      });
      const out = await run(w, at);

      assert.equal(out.dateKey, dateKey);
      assert.equal(out.archive?.outcome, 're-archived');
      assert.deepEqual(out.archive.changedStaff.map((c) => c.uid), ['u_bina']);
      assert.equal(out.archive.staffArchived, 1);
      const bina = w.db.get('monthlyArchives', `u_bina_${month}`);
      assert.equal(bina.daysPresent, 4, 'the filled-in day is in the new sheet');
      assert.equal(bina.revision, 2);
      assert.equal(bina.replacedAt, 'TS');
      assert.notEqual(bina.sourceHash, binaHash);
      assert.equal(w.db.get('monthlyArchives', `_team_${month}`).revision, 2, 'team sheet regenerated');
      assert.equal(JSON.stringify([w.db.get('archiveFiles', `u_amal_${month}`), w.db.get('monthlyArchives', `u_amal_${month}`)]),
        amalBefore, "Amal's unchanged sheet is left alone");
      const log = w.db.get('archiveLog', `${month}_${dateKey}_recheck`);
      assert.equal(log?.outcome, 're-archived');
      assert.deepEqual(log.changedStaff, [{ uid: 'u_bina', reason: 'attendance or pay inputs changed' }]);
      assert.deepEqual(out.emails, []);
      // Nothing was deleted: every attendance record is still there
      assert.equal(w.db.docs('attendance').length, STAFF.length * 3 + 1);
    });
  }
}

test('the 4th re-archives a month whose sheets were never made on the 1st', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  const out = await run(w, '2027-02-03T22:00:00Z');
  assert.equal(out.archive.outcome, 're-archived');
  assert.deepEqual(out.archive.changedStaff.map((c) => c.reason), ['no sheet from the first run', 'no sheet from the first run']);
  assert.equal(w.db.get('monthlyArchives', 'u_amal_2027-01').revision, 1);
});

test('an edit to a checkOut time on an existing day counts as a change', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  await run(w, '2027-01-31T22:00:00Z');
  w.db.store.get('attendance/u_amal_2027-01-06').checkOut = '18:30';
  const out = await run(w, '2027-02-03T22:00:00Z');
  assert.deepEqual(out.archive.changedStaff.map((c) => c.uid), ['u_amal']);
});

// Every other Colombo day around the month boundary does neither
const QUIET_RUNS = [
  { at: '2027-02-01T22:00:00Z', dateKey: '2027-02-02' },
  { at: '2027-02-02T22:00:00Z', dateKey: '2027-02-03' },
  { at: '2027-02-04T22:00:00Z', dateKey: '2027-02-05' },
  { at: '2028-03-01T22:00:00Z', dateKey: '2028-03-02' },
  { at: '2027-02-27T22:00:00Z', dateKey: '2027-02-28' }, // last day: month-closing only
];
for (const { at, dateKey } of QUIET_RUNS) {
  test(`${at} (${dateKey} in Colombo): no archive, and no sheet or admin email`, async () => {
    process.env.TZ = 'UTC';
    const w = world(['2027-01', '2027-02', '2028-02', '2028-03']);
    const out = await run(w, at);
    assert.equal(out.dateKey, dateKey);
    assert.equal(out.archive, null);
    assert.ok(!kinds(out).includes('sheet-ready') && !kinds(out).includes('team-sheet-ready'));
    assert.deepEqual(w.db.docs('monthlyArchives'), []);
  });
}

test('remindersDue: only the last day and the 1st have emails', () => {
  const cal = (day, last = false) => ({ day, isLastDayOfMonth: last, currentMonth: '2027-02', prevMonth: '2027-01' });
  assert.deepEqual(remindersDue(cal(1)).map((d) => d.kind), ['sheet-ready', 'team-sheet-ready']);
  assert.deepEqual(remindersDue(cal(1)).map((d) => d.month), ['2027-01', '2027-01']);
  assert.deepEqual(remindersDue(cal(28, true)), [{ kind: 'month-closing', month: '2027-02' }]);
  for (const day of [2, 3, 4, 5, 15, 27]) assert.deepEqual(remindersDue(cal(day)), [], `day ${day}`);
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
  assert.equal(em(first).sent.length, 1);
  assert.equal(em(first).failed.length, 1);
  const failed = w.db.get('reminderLog', 'month-closing_2026-12_u_bina');
  assert.equal(failed?.status, 'failed');
  assert.match(failed.error, /SMTP 421/);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'finished with failures');

  // A manual re-run the same day: Amal is not emailed twice, Bina is retried
  w.sendEmail = realSend;
  const second = await run(w, '2026-12-30T23:00:00Z');
  assert.deepEqual(em(second).sent.map((s) => s.uid), ['u_bina']);
  assert.ok(em(second).skipped.some((s) => s.uid === 'u_amal' && s.reason === 'already sent'));
  const retried = w.db.get('reminderLog', 'month-closing_2026-12_u_bina');
  assert.equal(retried.status, 'sent');
  assert.equal(retried.attempts, 2);
});

test('a run that fails before reaching anyone still leaves a failed run record', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.auth = { async listUsers() { throw new Error('Listing Firebase Auth users failed: HTTP 403'); } };
  const out = await run(w, '2026-12-30T22:00:00Z');
  assert.match(em(out).error, /HTTP 403/);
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
  assert.match(em(out).error, /No Auth user lister/);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'failed');
});

test('if the attempt cannot be recorded, nothing is sent', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.db.failWritesTo.add('reminderLog');
  const out = await run(w, '2026-12-30T22:00:00Z');
  assert.equal(w.sent.length, 0);
  assert.equal(em(out).failed.length, 2);
  assert.ok(em(out).failed.every((f) => /not sent/.test(f.error)));
  assert.ok(em(out).logProblems?.length > 0, 'the unwritable run record is reported');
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

test('dry run of the 1st with no archive yet: sheets built in memory, attached, nothing written or sent', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  const before = frozen(w.db);

  const out = await dry(w, '2027-02-01');

  assert.equal(frozen(w.db), before, 'Firestore unchanged');
  assert.equal(w.sent.length, 0, 'nothing sent');
  assert.equal(out.dryRun, true);
  assert.equal(out.dateKey, '2027-02-01');
  assert.equal(out.archive.month, '2027-01');
  assert.equal(out.archive.outcome, 'archived');
  assert.deepEqual(out.emails.map((e) => e.kind), ['sheet-ready', 'team-sheet-ready']);
  assert.ok(out.emails.every((e) => e.error === undefined));
  // The staff emails find the sheets the (recorded) archive step just made
  const staffMail = out.wouldSend.filter((m) => m.to !== 'admin@example.test');
  assert.deepEqual(staffMail.map((m) => m.to).sort(), STAFF.map((x) => x.email).sort());
  assert.ok(staffMail.every((m) => m.attachments.length === 1 && m.attachments[0].bytes > 0
    && m.attachments[0].filename.endsWith('_January_2027_Timesheet.xlsx')));
  const adminMail = out.wouldSend.filter((m) => m.to === 'admin@example.test');
  assert.equal(adminMail.length, 1);
  assert.deepEqual(adminMail[0].attachments, []);
  const paths = out.wouldWrite.map((x) => x.path);
  for (const p of ['snapshots/2027-02-01', 'archiveFiles/_team_2027-01', 'monthlyArchives/u_amal_2027-01',
    'archiveLog/2027-01_2027-02-01_initial', 'reminderLog/sheet-ready_2027-01_u_amal',
    'reminderLog/team-sheet-ready_2027-01_u_admin', 'reminderLog/run_team-sheet-ready_2027-01_2027-02-01']) {
    assert.ok(paths.includes(p), `would write ${p}`);
  }
  assert.ok(out.wouldWrite.every((x) => !('data' in x)), 'values (e.g. files) are never echoed');
});

test('dry run of the 4th: reports what a re-archive would rewrite, writes nothing', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  await run(w, '2027-01-31T22:00:00Z'); // the real run on the 1st
  w.db.seed('attendance', 'u_bina_2027-01-29', { userId: 'u_bina', date: '2027-01-29', status: 'Present', checkIn: '09:00', checkOut: '17:00', minutes: 480 });
  const before = frozen(w.db);
  const out = await dry(w, '2027-02-04');
  assert.equal(frozen(w.db), before);
  assert.equal(out.archive.outcome, 're-archived');
  assert.deepEqual(out.archive.changedStaff.map((c) => c.uid), ['u_bina']);
  assert.ok(out.wouldWrite.some((x) => x.op === 'batch.set' && x.path === 'archiveFiles/u_bina_2027-01'));
  assert.ok(!out.wouldWrite.some((x) => x.path === 'archiveFiles/u_amal_2027-01'));
  assert.deepEqual(out.emails, []);
});

test('dry run of the last day: month-closing recipients, and pruning is only reported', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.db.seed('snapshots', '2026-10-01', { old: true }); // older than 60 days
  const before = frozen(w.db);
  const out = await dry(w, '2026-12-31');
  assert.equal(frozen(w.db), before, 'old snapshot not deleted');
  assert.deepEqual(out.snapshot.wouldPrune, ['2026-10-01']);
  assert.deepEqual(out.emails.map((e) => e.kind), ['month-closing']);
  assert.equal(out.wouldSend.length, 2);
  assert.ok(out.wouldWrite.some((x) => x.op === 'batch.delete' && x.path === 'snapshots/2026-10-01'));
});

test('a dry run reports an Auth failure instead of hiding it', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  w.auth = { async listUsers() { throw new Error('Listing Firebase Auth users failed: HTTP 403'); } };
  const out = await dry(w, '2026-12-31');
  assert.match(em(out).error, /HTTP 403/);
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
  assert.equal(em(body).error, undefined, `emails.error: ${em(body).error}`);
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
  assert.equal(em(body).error, undefined, `emails.error: ${em(body).error}`);
  assert.equal(w.sent.length, 2);
  for (const x of STAFF) assert.equal(w.db.get('reminderLog', `month-closing_2026-12_${x.uid}`)?.status, 'sent');
});

test('handler with a missing credential reports which variable, and logs the failed run', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const { body } = await viaHandler(w, {}, { env: { FIREBASE_PRIVATE_KEY: undefined } });
  assert.match(em(body).error, /FIREBASE_PRIVATE_KEY/);
  assert.equal(w.sent.length, 0);
  assert.equal(w.db.get('reminderLog', 'run_month-closing_2026-12_2026-12-31')?.status, 'failed');
});

test('handler surfaces a rejected token request instead of a generic failure', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2026-12']);
  const { body } = await viaHandler(w, { dryRun: 'true', dryRunDate: '2026-12-31' }, { google: { tokenStatus: 400 } });
  assert.match(em(body).error, /OAuth token failed: HTTP 400.*invalid_grant/);
  assert.deepEqual(body.wouldSend, []);
});

test('handler dryRun=true&dryRunDate=2027-02-01: archive, own sheets attached, admin link - nothing written or sent', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  const before = frozen(w.db);
  const { status, body } = await viaHandler(w, { dryRun: 'true', dryRunDate: '2027-02-01' });
  assert.equal(status, 200);
  assert.equal(body.dateKey, '2027-02-01');
  assert.equal(body.archive.month, '2027-01');
  assert.deepEqual(body.emails.map((e) => e.kind), ['sheet-ready', 'team-sheet-ready']);
  for (const e of body.emails) assert.equal(e.error, undefined, `${e.kind} error: ${e.error}`);
  const staffMail = body.wouldSend.filter((m) => m.to !== 'admin@example.test');
  assert.deepEqual(staffMail.map((m) => m.to).sort(), STAFF.map((x) => x.email).sort());
  assert.ok(staffMail.every((m) => m.attachments.length === 1));
  assert.deepEqual(body.wouldSend.filter((m) => m.to === 'admin@example.test').map((m) => m.attachments), [[]]);
  assert.equal(frozen(w.db), before, 'Firestore unchanged');
  assert.equal(w.sent.length, 0, 'nothing sent');
});

test('handler cron run at 22:00 UTC on 31 Jan: archives January and sends both sets of emails', async () => {
  process.env.TZ = 'UTC';
  const w = world(['2027-01']);
  const { status, body } = await viaHandler(w, {}, { at: '2027-01-31T22:00:00Z' });
  assert.equal(status, 200);
  assert.equal(body.archive.outcome, 'archived');
  assert.equal(w.sent.length, 3);
  assert.equal(w.db.get('reminderLog', 'team-sheet-ready_2027-01_u_admin')?.status, 'sent');
});

// ---------------------------------------------------------------- ?sendMonthEnd= catch-up
//
// The 1st's emails for a month whose 1st was missed. Uses the sheets already
// archived (production's 2026-12 sheets were made by the old 2nd-of-month run).

/** A world where 2026-12 was archived but its 1st-of-month emails never went out. */
async function missedFirst() {
  const w = world(['2026-12']);
  const staffUsers = STAFF.map((x) => ({ uid: x.uid, name: x.name, role: 'staff' }));
  await archiveMonthSheets({ db: w.db, targetMonth: '2026-12', staffUsers, serverTimestamp: () => 'TS', mode: 'manual' });
  return w;
}
const catchUp = (w, at = '2027-01-02T05:00:00Z', month = '2026-12') => runMonthEndCatchUp({
  db: w.db, auth: w.auth, month, now: new Date(at), portalUrl: 'https://portal.example.test',
  sendEmail: w.sendEmail, serverTimestamp: () => 'TS',
});
const reminderKeys = (w) => w.db.docs('reminderLog').map((d) => d.id).sort();

test('sendMonthEnd=2026-12 on 2 Jan: own sheets to staff, link to the admin, all logged', async () => {
  process.env.TZ = 'UTC';
  const w = await missedFirst();
  const archivesBefore = archiveState(w.db);
  assert.deepEqual(reminderKeys(w), [], 'no reminderLog keys before');

  const out = await catchUp(w);

  assert.equal(out.ok, true);
  assert.equal(out.dateKey, '2027-01-02');
  assert.deepEqual(kinds(out), ['sheet-ready', 'team-sheet-ready']);
  const staffMail = w.sent.filter((e) => e.to !== 'admin@example.test');
  assert.deepEqual(staffMail.map((e) => e.to).sort(), STAFF.map((x) => x.email).sort());
  assert.ok(staffMail.every((e) => e.attachments.length === 1 && e.attachments[0].filename.endsWith('_December_2026_Timesheet.xlsx')));
  const adminMail = w.sent.filter((e) => e.to === 'admin@example.test');
  assert.equal(adminMail.length, 1);
  assert.deepEqual(adminMail[0].attachments, []);
  assert.equal(archiveState(w.db), archivesBefore, 'send-only: no sheet rebuilt or rewritten');
  assert.equal(w.db.get('snapshots', '2027-01-02'), undefined, 'no snapshot written');
  assert.deepEqual(reminderKeys(w), [
    'run_sheet-ready_2026-12_2027-01-02', 'run_team-sheet-ready_2026-12_2027-01-02',
    'sheet-ready_2026-12_u_amal', 'sheet-ready_2026-12_u_bina', 'team-sheet-ready_2026-12_u_admin',
  ]);
  for (const k of ['sheet-ready_2026-12_u_amal', 'sheet-ready_2026-12_u_bina', 'team-sheet-ready_2026-12_u_admin']) {
    assert.equal(w.db.get('reminderLog', k).status, 'sent');
  }
});

test('sendMonthEnd twice, or the cron afterwards: nobody gets a second email', async () => {
  process.env.TZ = 'UTC';
  const w = await missedFirst();
  await catchUp(w);
  assert.equal(w.sent.length, 3);

  const again = await catchUp(w, '2027-01-02T09:00:00Z');
  assert.equal(w.sent.length, 3, 'second catch-up sends nothing');
  for (const e of again.emails) assert.ok(e.skipped.filter((x) => x.reason === 'already sent').length >= 1);

  // Even if the 1st's cron job ran for 2026-12 afterwards, the keys block it
  const cron = await run(w, '2026-12-31T22:00:00Z');
  assert.equal(w.sent.length, 3, 'the cron sends nothing twice either');
  assert.ok(em(cron, 'sheet-ready').skipped.some((x) => x.uid === 'u_amal' && x.reason === 'already sent'));
  assert.ok(em(cron, 'team-sheet-ready').skipped.some((x) => x.uid === 'u_admin' && x.reason === 'already sent'));
});

test('sendMonthEnd refuses, before sending or logging anything, when it is not a safe catch-up', async () => {
  process.env.TZ = 'UTC';
  const cases = [
    ['an older month', await missedFirst(), '2027-01-02T05:00:00Z', '2026-11', /Only the month that has just closed \(2026-12\)/],
    ['after the 7th', await missedFirst(), '2027-01-08T05:00:00Z', '2026-12', /first 7 days/],
    ['a future month', await missedFirst(), '2027-01-02T05:00:00Z', '2027-01', /just closed/],
    ['no team sheet', world(['2026-12']), '2027-01-02T05:00:00Z', '2026-12', /team sheet is not archived/],
  ];
  const noStaffSheet = await missedFirst();
  noStaffSheet.db.store.delete('monthlyArchives/u_bina_2026-12');
  cases.push(['a worked staff member without a sheet', noStaffSheet, '2027-01-02T05:00:00Z', '2026-12', /No archived 2026-12 sheet for u_bina/]);
  for (const [label, w, at, month, msg] of cases) {
    await assert.rejects(catchUp(w, at, month), msg, label);
    assert.equal(w.sent.length, 0, `${label}: nothing sent`);
    assert.deepEqual(reminderKeys(w), [], `${label}: nothing logged`);
  }
});

test('handler dryRun=true&sendMonthEnd=2026-12 previews exactly what the real call then sends', async () => {
  process.env.TZ = 'UTC';
  const w = await missedFirst();
  const before = frozen(w.db);
  const preview = await viaHandler(w, { dryRun: 'true', sendMonthEnd: '2026-12' }, { at: '2027-01-02T05:00:00Z' });
  assert.equal(preview.status, 200);
  assert.equal(preview.body.dryRun, true);
  assert.equal(frozen(w.db), before, 'preview wrote nothing');
  assert.equal(w.sent.length, 0, 'preview sent nothing');
  for (const e of preview.body.emails) assert.equal(e.error, undefined);
  assert.ok(preview.body.wouldWrite.every((x) => x.path.startsWith('reminderLog/')), 'would write only reminderLog');

  const real = await viaHandler(w, { sendMonthEnd: '2026-12' }, { at: '2027-01-02T05:00:00Z' });
  assert.equal(real.status, 200);
  assert.equal(real.body.ok, true);
  const summary = (list) => list.map((m) => [m.to, m.subject, m.attachments.length]).sort();
  assert.deepEqual(summary(w.sent), summary(preview.body.wouldSend), 'the real send matches the preview');
});

test('handler rejects bad sendMonthEnd requests with 400', async () => {
  process.env.TZ = 'UTC';
  const w = await missedFirst();
  const bad = [
    { sendMonthEnd: '2026-1' },
    { sendMonthEnd: '2026-12', archiveMonth: '2026-12' },
    { sendMonthEnd: '2026-12', testEmail: 'a@example.test' },
    { dryRun: 'true', sendMonthEnd: '2026-12', dryRunDate: '2027-01-01' },
    { sendMonthEnd: '2026-11' },
  ];
  for (const q of bad) {
    const { status } = await viaHandler(w, q, { at: '2027-01-02T05:00:00Z' });
    assert.equal(status, 400, JSON.stringify(q));
  }
  assert.equal(w.sent.length, 0);
  assert.deepEqual(reminderKeys(w), []);
});
