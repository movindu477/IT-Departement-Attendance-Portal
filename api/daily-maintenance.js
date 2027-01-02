// api/daily-maintenance.js
// -----------------------------------------------------------------
//  Daily Vercel Cron endpoint (`0 22 * * *` -> 22:00 UTC = 03:30 Colombo).
//
//  Every run:
//    1. Copies raw `attendance` documents for the previous and current month
//       into `snapshots/{YYYY-MM-DD}` in Firestore.
//    2. Prunes snapshots strictly older than 60 days. Nothing else is ever
//       deleted - not attendance, publicStats, monthlyArchives or archiveFiles.
//    3. Runs the `publicStats` vs worked-day consistency check and records
//       it in the snapshot's `statsCheck` block.
//
//  "Today" is decided in one place, colomboCalendar() in _lib/colomboDate.js:
//  the Asia/Colombo date, whatever the server's time zone. The cron fires at
//  22:00 UTC, which is already the next day (03:30) in Colombo.
//
//  Additionally, on the 1st of the month in Asia/Colombo (or when an
//  authenticated manual request passes `?archiveMonth=YYYY-MM`):
//    4. Generates last month's per-staff and team Excel workbooks using the
//       same pure builders as the browser exports (`buildTimesheetWorkbook`
//       and `buildTeamWorkbook`). The file goes to `archiveFiles/{id}` as
//       base64 and its metadata to `monthlyArchives/{id}` under the same id,
//       so listing archives never reads file bytes. Each sheet stores a
//       fingerprint of its inputs (`sourceHash`).
//    On the 4th, re-checks last month: any sheet whose inputs changed since
//       the 1st (e.g. a missing day filled in) is regenerated and overwritten,
//       with the team sheet; if nothing changed, nothing is rewritten.
//    Every outcome goes to archiveLog (kept forever) and onto that night's
//    snapshot as `archive`.
//
//  On the last day of the month and on the 1st (Colombo time):
//    5. Sends the month-end emails - see api/_lib/reminders.js: month-closing
//       on the last day; on the 1st each person's own sheet, then the admin's
//       team-sheet notice (a link, never the sheet).
//       Every run, attempt and failure is recorded in reminderLog; a failed
//       send never stops the run.
//
//  `?testEmail=<address>` does none of the above: it sends a single reminder
//  to that address and returns. Optional: `testType=month-closing|sheet-ready|
//  team-sheet-ready` (default sheet-ready), `testUser=<uid>` (that person's
//  name and own sheet), `testMonth=YYYY-MM` (default: last month, or this
//  month for month-closing).
//
//  `?sendMonthEnd=YYYY-MM` does none of the above either: it sends the
//  1st-of-month emails for the month that has just closed, from its already
//  archived sheets, when the 1st's run was missed - see runMonthEndCatchUp().
//  Days 1-7 only; with dryRun=true it is previewed instead.
//
//  `?dryRun=true` runs the real path - Firestore reads, Auth recipients via
//  _lib/authUsers.js, the emails built with their attachments, the archive
//  workbooks built - but writes nothing and sends nothing, and returns what
//  it would have done (see _lib/dryRun.js). `dryRunDate=YYYY-MM-DD` runs it
//  as the cron's 03:30 run on that Colombo date instead of now, e.g. the 1st
//  to see the archive and both sets of emails. Also reports the runtime's Node version
//  and whether firebase-admin/auth can be loaded there.
//
//  Server-only secrets: CRON_SECRET, FIREBASE_PROJECT_ID,
//  FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, GMAIL_USER,
//  GMAIL_APP_PASSWORD. PORTAL_URL (optional) overrides the production URL
//  Vercel provides for the email buttons.
// -----------------------------------------------------------------

import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { sendEmail as gmailSendEmail } from './_lib/sendEmail.js';
import { restAuthUsers, serviceAccountFromEnv } from './_lib/authUsers.js';
import { colomboCalendar, colomboInstant, parseDateKey } from './_lib/colomboDate.js';
import { readOnlyFirestore, recordingSender } from './_lib/dryRun.js';
import {
  remindersDue,
  reminderRunId,
  runMonthReminders,
  sendTestReminder,
  REMINDER_KINDS,
  SHEET_READY,
  TEAM_SHEET_READY,
  MONTH_CLOSING,
} from './_lib/reminders.js';
import { buildTimesheetWorkbook, timesheetFileName } from '../src/utils/generateTimesheet.js';
import { buildTeamWorkbook, teamTimesheetFileName } from '../src/utils/generateTeamTimesheet.js';
import { parsePayrollRates, hourlyRateOf, isWorkedRecord } from '../src/utils/payroll.js';
import { recordMinutes, minutesToHours } from '../src/utils/hours.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SNAPSHOT_RETENTION_DAYS = 60;

/**
 * Tags Firestore Timestamps/Refs so a snapshot can be expressed as plain JSON.
 * Only for JSON: Firestore reserves field names matching `__.*__`, so tagged
 * values must never be written back to a document - store the native value.
 */
export function serialiseValue(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Timestamp || (typeof value === 'object' && typeof value.toDate === 'function')) {
    return { __type__: 'timestamp', iso: value.toDate().toISOString() };
  }
  if (value instanceof Date) {
    return { __type__: 'timestamp', iso: value.toISOString() };
  }
  if (Array.isArray(value)) return value.map(serialiseValue);
  if (typeof value === 'object') {
    if (typeof value.path === 'string' && typeof value.id === 'string') {
      return { __type__: 'ref', path: value.path };
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = serialiseValue(v);
    return out;
  }
  return value;
}

/** Base URL for the email buttons. */
function portalUrlFromEnv() {
  if (process.env.PORTAL_URL) return process.env.PORTAL_URL;
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return host ? `https://${host}` : null;
}

function getAdminFirestore() {
  if (!getApps().length) initializeApp({ credential: cert(serviceAccountFromEnv()) });
  return getFirestore();
}

/**
 * What the handler talks to. Tests replace these to run the real handler -
 * its own setup included - without a network or production data.
 */
export const deps = {
  firestore: getAdminFirestore,
  fetch: (...args) => globalThis.fetch(...args),
  sendEmail: gmailSendEmail,
  now: () => new Date(),
};

/**
 * Auth user lister for the reminders (see _lib/authUsers.js). Needs nothing
 * initialised first. If it cannot be built, the returned lister throws that
 * error, so it is reported and logged with its real cause.
 */
function getAuthUsers() {
  try {
    return restAuthUsers({ ...serviceAccountFromEnv(), fetchImpl: deps.fetch });
  } catch (err) {
    return { listUsers: async () => { throw err; } };
  }
}

/** Size of a snapshot expressed as JSON, recorded on the document as `bytes`. */
export function snapshotBytes(payload) {
  return Buffer.byteLength(JSON.stringify(serialiseValue(payload), null, 2), 'utf8');
}

/** Download name for an archived sheet. No `userName` means the team sheet. */
export function archiveFileName(month, userName) {
  const [year, monthNum] = month.split('-').map(Number);
  const monthDate = new Date(year, monthNum - 1, 1);
  return userName === undefined
    ? teamTimesheetFileName(monthDate)
    : timesheetFileName(monthDate, { name: userName.trim() });
}

/**
 * `archiveFiles/{id}` document. Shared with scripts/migrateArchivesToFirestore.cjs
 * so migrated and newly generated files have one shape. A team sheet has no
 * `userId`, which is what makes it admin-only under firestore.rules.
 */
export function buildArchiveFileDoc({ userId, month, filename, buffer, createdAt }) {
  return {
    ...(userId ? { userId } : {}),
    month,
    filename,
    contentType: XLSX_MIME,
    base64: buffer.toString('base64'),
    createdAt,
  };
}

/** Writes the file and its metadata together, so neither can exist alone. */
export async function saveArchive(db, { id, fileDoc, metadata }) {
  const batch = db.batch();
  batch.set(db.collection('archiveFiles').doc(id), fileDoc);
  batch.set(db.collection('monthlyArchives').doc(id), metadata);
  await batch.commit();
}

// Record fields a timesheet is built from - what the fingerprint covers
const SHEET_RECORD_FIELDS = ['date', 'status', 'checkIn', 'checkOut', 'reason', 'minutes'];

const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * Fingerprint of everything one person's sheet is built from: their records
 * for the month, name and weekday rate. Same inputs -> same sheet, so a
 * changed fingerprint is what makes the 4th re-archive a sheet.
 */
export function staffSheetFingerprint(member) {
  return fingerprint({
    uid: member.uid,
    name: member.name,
    weekdayRate: member.weekdayRate,
    records: member.records.map((r) => SHEET_RECORD_FIELDS.map((f) => r[f] ?? null)),
  });
}

/** Fingerprint of the team sheet: every staff sheet's inputs plus weekend rates. */
export function teamSheetFingerprint(staffForExport, rates) {
  return fingerprint({
    rates: [rates.saturdayRate, rates.sundayRate],
    staff: staffForExport.map((m) => [m.uid, m.sourceHash]),
  });
}

/**
 * Reads everything the `targetMonth` sheets are built from and fingerprints
 * it. Writes nothing.
 */
export async function loadMonthSheetInputs({ db, targetMonth, staffUsers }) {
  const [year, monthNum] = targetMonth.split('-').map(Number);
  const monthDate = new Date(year, monthNum - 1, 1);

  const [privSnap, ratesSnap, monthAttSnap] = await Promise.all([
    db.collection('userPrivate').get(),
    db.collection('settings').doc('payroll').get(),
    db.collection('attendance')
      .where('date', '>=', `${targetMonth}-01`)
      .where('date', '<=', `${targetMonth}-31`)
      .get(),
  ]);

  // Throws if settings/payroll is missing: no sheet is better than wrong pay
  const rates = parsePayrollRates(ratesSnap.exists ? ratesSnap.data() : null);

  const rateByUid = {};
  privSnap.forEach((d) => {
    rateByUid[d.id] = hourlyRateOf(d.data());
  });

  const recordsByUid = {};
  monthAttSnap.forEach((d) => {
    const r = d.data();
    if (!r.userId) return;
    (recordsByUid[r.userId] ??= []).push(r);
  });

  const staffForExport = staffUsers
    .map((u) => {
      const records = (recordsByUid[u.uid] || [])
        .slice()
        .sort((a, b) => (a.date || '').localeCompare(b.date || '')
          || JSON.stringify(a).localeCompare(JSON.stringify(b)));
      const weekdayRate = rateByUid[u.uid] ?? hourlyRateOf(null);

      let daysPresent = 0;
      let totalMinutes = 0;
      for (const r of records) {
        if (isWorkedRecord(r)) {
          daysPresent++;
          totalMinutes += recordMinutes(r);
        }
      }
      const totalHours = minutesToHours(totalMinutes);

      return {
        uid: u.uid,
        name: u.name || 'Unnamed',
        active: u.active,
        weekdayRate,
        records,
        daysPresent,
        totalHours: Number(totalHours.toFixed(2)),
      };
    })
    // Someone marked inactive only gets a sheet for a month they have records in
    .filter((m) => m.active !== false || m.records.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => ({ ...m, sourceHash: staffSheetFingerprint(m) }));

  return { monthDate, rates, staffForExport, teamHash: teamSheetFingerprint(staffForExport, rates) };
}

/**
 * Builds the per-staff + team Excel archives for `targetMonth` (`YYYY-MM`)
 * without writing anything. Returns `{ id, fileDoc, metadata, buffer }` per
 * sheet, the team sheet last. `onlyUids` limits the staff sheets built (the
 * team sheet is always built). Also used by scripts/regenerateArchive.cjs.
 */
export async function buildMonthArchives({
  db,
  targetMonth,
  staffUsers,
  serverTimestamp = () => FieldValue.serverTimestamp(),
  inputs = null,
  onlyUids = null,
}) {
  const { monthDate, rates, staffForExport, teamHash } =
    inputs || await loadMonthSheetInputs({ db, targetMonth, staffUsers });

  const archives = [];
  for (const member of staffForExport) {
    if (onlyUids && !onlyUids.has(member.uid)) continue;
    const { workbook } = buildTimesheetWorkbook(monthDate, member.records, { name: member.name });
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const createdAt = serverTimestamp();

    archives.push({
      id: `${member.uid}_${targetMonth}`,
      buffer,
      fileDoc: buildArchiveFileDoc({
        userId: member.uid,
        month: targetMonth,
        filename: archiveFileName(targetMonth, member.name),
        buffer,
        createdAt,
      }),
      metadata: {
        userId: member.uid,
        userName: member.name,
        month: targetMonth,
        bytes: buffer.byteLength,
        daysPresent: member.daysPresent,
        totalHours: member.totalHours,
        sourceHash: member.sourceHash,
        createdAt,
      },
    });
  }

  const { workbook: teamWb } = buildTeamWorkbook(ExcelJS, monthDate, staffForExport, rates);
  const teamBuffer = Buffer.from(await teamWb.xlsx.writeBuffer());
  const createdAt = serverTimestamp();
  archives.push({
    id: `_team_${targetMonth}`,
    buffer: teamBuffer,
    fileDoc: buildArchiveFileDoc({
      month: targetMonth,
      filename: archiveFileName(targetMonth),
      buffer: teamBuffer,
      createdAt,
    }),
    metadata: {
      month: targetMonth,
      bytes: teamBuffer.byteLength,
      staffCount: staffForExport.length,
      sourceHash: teamHash,
      createdAt,
    },
  });

  return archives;
}

/**
 * Archives `targetMonth` and records the outcome in archiveLog (kept forever).
 *
 *   mode 'initial' (the 1st) / 'manual' (?archiveMonth=): every sheet.
 *   mode 'recheck' (the 4th): compares each sheet's fingerprint with the one
 *     stored on the 1st. Rewrites only the staff sheets whose inputs changed
 *     (e.g. a missing day filled in), plus the team sheet; writes nothing but
 *     the log entry if nothing changed.
 *
 * Overwrites only ever replace a sheet with a newer one - nothing is deleted.
 */
export async function archiveMonthSheets({
  db,
  targetMonth,
  staffUsers,
  serverTimestamp = () => FieldValue.serverTimestamp(),
  mode = 'manual',
  dateKey = null,
}) {
  const logRef = db.collection('archiveLog').doc(`${targetMonth}_${dateKey ?? 'manual'}_${mode}`);
  const log = (fields) => logRef.set({ month: targetMonth, dateKey, mode, at: serverTimestamp(), ...fields });

  try {
    const inputs = await loadMonthSheetInputs({ db, targetMonth, staffUsers });
    const teamId = `_team_${targetMonth}`;
    const ids = [...inputs.staffForExport.map((m) => `${m.uid}_${targetMonth}`), teamId];
    const existingSnaps = await Promise.all(ids.map((id) => db.collection('monthlyArchives').doc(id).get()));
    const existing = new Map(existingSnaps.map((snap, i) => [ids[i], snap.exists ? snap.data() : null]));

    let onlyUids = null;
    const changedStaff = [];
    if (mode === 'recheck') {
      for (const m of inputs.staffForExport) {
        const prev = existing.get(`${m.uid}_${targetMonth}`);
        const reason = !prev ? 'no sheet from the first run'
          : !prev.sourceHash ? 'archived before change tracking'
            : prev.sourceHash !== m.sourceHash ? 'attendance or pay inputs changed'
              : null;
        if (reason) changedStaff.push({ uid: m.uid, name: m.name, reason });
      }
      const prevTeam = existing.get(teamId);
      const teamChanged = !prevTeam || prevTeam.sourceHash !== inputs.teamHash;
      if (!changedStaff.length && !teamChanged) {
        await log({ outcome: 'unchanged', changedStaff: [], staffArchived: 0, teamRewritten: false });
        return { month: targetMonth, mode, outcome: 'unchanged', staffArchived: 0, changedStaff: [], teamRewritten: false };
      }
      onlyUids = new Set(changedStaff.map((c) => c.uid));
    }

    const archives = await buildMonthArchives({ db, targetMonth, staffUsers, serverTimestamp, inputs, onlyUids });
    for (const archive of archives) {
      const prev = existing.get(archive.id);
      archive.metadata.revision = (Number(prev?.revision) || 0) + 1;
      if (prev) archive.metadata.replacedAt = serverTimestamp();
      await saveArchive(db, archive);
    }

    const team = archives.at(-1);
    const outcome = mode === 'recheck' ? 're-archived' : 'archived';
    const result = {
      month: targetMonth,
      mode,
      outcome,
      staffArchived: archives.length - 1,
      changedStaff,
      teamRewritten: true,
      teamId: team.id,
      teamBytes: team.buffer.byteLength,
    };
    await log({
      outcome,
      staffArchived: result.staffArchived,
      changedStaff: changedStaff.map(({ uid, reason }) => ({ uid, reason })),
      teamRewritten: true,
    });
    return result;
  } catch (err) {
    await log({ outcome: 'failed', error: err.message || String(err) }).catch(() => {});
    throw err;
  }
}

/**
 * Sends each due reminder run in order, recording every run and attempt in
 * reminderLog (see _lib/reminders.js). Errors are returned, never thrown.
 * Shared by the nightly cron and the ?sendMonthEnd= catch-up, so both send
 * through exactly the same path.
 */
async function sendDueEmails({ db, auth, dues, dateKey, portalUrl, sendEmail, workedDays, serverTimestamp }) {
  const emails = [];
  for (const due of dues) {
    const runRef = db.collection('reminderLog').doc(reminderRunId(due.kind, due.month, dateKey));
    const logProblems = [];
    const recordRun = async (fields) => {
      try {
        await runRef.set(fields, { merge: true });
      } catch (err) {
        logProblems.push(`reminderLog/${runRef.id} not written: ${err.message}`);
      }
    };

    // Written before anything that can fail, so even a run that dies before
    // reaching anyone leaves a record
    await recordRun({ type: 'run', ...due, dateKey, status: 'started', startedAt: serverTimestamp() });
    let result;
    try {
      if (!auth) throw new Error('No Auth user lister was provided, so recipients cannot be listed.');
      result = await runMonthReminders({
        db,
        auth,
        ...due,
        portalUrl,
        sendEmail,
        workedDays: (uid) => workedDays(uid, due.month),
        serverTimestamp,
      });
      await recordRun({
        status: result.failed.length ? 'finished with failures' : 'finished',
        finishedAt: serverTimestamp(),
        sent: result.sent.length,
        skipped: result.skipped.map(({ uid, reason }) => ({ uid, reason })),
        failed: result.failed.map(({ uid, error }) => ({ uid, error })),
        error: null,
      });
    } catch (err) {
      result = { ...due, error: err.message || String(err) };
      await recordRun({ status: 'failed', finishedAt: serverTimestamp(), error: result.error });
    }
    if (logProblems.length) result.logProblems = logProblems;
    emails.push(result);
  }
  return emails;
}

/**
 * Core daily maintenance workflow, injectable for local testing.
 */
export async function runDailyMaintenance({
  db,
  now = new Date(),
  forceArchiveMonth = null,
  serverTimestamp = () => FieldValue.serverTimestamp(),
  auth = null,
  sendEmail = gmailSendEmail,
  portalUrl = portalUrlFromEnv(),
}) {
  const today = colomboCalendar(now, { retentionDays: SNAPSHOT_RETENTION_DAYS });
  const { day, dateKey, currentMonth, prevMonth, cutoffDateKey } = today;
  const months = [prevMonth, currentMonth];

  const [usersSnap, statsSnap, attSnap] = await Promise.all([
    db.collection('users').get(),
    db.collection('publicStats').get(),
    db.collection('attendance')
      .where('date', '>=', `${prevMonth}-01`)
      .where('date', '<=', `${currentMonth}-31`)
      .get(),
  ]);

  const staffUsers = usersSnap.docs
    .map((d) => ({ uid: d.id, ...d.data() }))
    .filter((u) => u.role !== 'admin');

  const counts = {};
  for (const u of staffUsers) {
    counts[u.uid] = { docs: 0, worked: 0 };
  }

  const attendance = {};
  const workedByUidAndMonth = {};

  attSnap.forEach((docSnap) => {
    const raw = docSnap.data();
    attendance[docSnap.id] = raw;

    const uid = raw.userId;
    if (uid) {
      counts[uid] ??= { docs: 0, worked: 0 };
      counts[uid].docs++;
      if (isWorkedRecord(raw)) {
        counts[uid].worked++;
        const mKey = typeof raw.date === 'string' ? raw.date.slice(0, 7) : '';
        if (mKey) {
          const key = `${uid}__${mKey}`;
          workedByUidAndMonth[key] = (workedByUidAndMonth[key] || 0) + 1;
        }
      }
    }
  });

  const statsByUid = {};
  statsSnap.forEach((d) => {
    const s = d.data();
    statsByUid[s.uid || d.id] = s;
  });

  const statsCheck = [];
  for (const u of staffUsers) {
    const stat = statsByUid[u.uid];
    if (!stat || !months.includes(stat.month)) continue;
    const claimed = Number(stat.daysPresent) || 0;
    const actual = workedByUidAndMonth[`${u.uid}__${stat.month}`] || 0;
    statsCheck.push({
      uid: u.uid,
      name: u.name || 'Unnamed',
      month: stat.month,
      claimed,
      actual,
      mismatch: claimed > actual,
    });
  }

  const snapshotPayload = {
    takenAt: now.toISOString(),
    months,
    counts,
    statsCheck,
    attendance,
  };

  const bytes = snapshotBytes(snapshotPayload);
  const snapshots = db.collection('snapshots');
  await snapshots.doc(dateKey).set({ ...snapshotPayload, bytes });

  // Prune snapshots strictly older than 60 days. Ids are date keys, so an id
  // range finds them; select() with no fields avoids loading their contents.
  const expired = await snapshots
    .where(FieldPath.documentId(), '<', cutoffDateKey)
    .select()
    .limit(500)
    .get();
  const toPrune = expired.docs.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.id));

  if (toPrune.length > 0) {
    const batch = db.batch();
    toPrune.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }

  // Monthly Excel archive (Colombo dates): last month's sheets on the 1st,
  // re-checked on the 4th; or an explicit ?archiveMonth= override. The
  // outcome is logged in archiveLog and on tonight's snapshot, so a failure
  // leaves a trace in Firestore and not only in the HTTP response.
  const archivePlan = forceArchiveMonth ? { month: forceArchiveMonth, mode: 'manual' }
    : day === 1 ? { month: prevMonth, mode: 'initial' }
      : day === 4 ? { month: prevMonth, mode: 'recheck' }
        : null;
  let archiveResult = null;
  if (archivePlan) {
    try {
      archiveResult = await archiveMonthSheets({
        db,
        targetMonth: archivePlan.month,
        staffUsers,
        serverTimestamp,
        mode: archivePlan.mode,
        dateKey,
      });
    } catch (err) {
      await snapshots.doc(dateKey)
        .update({ archive: { status: 'failed', ...archivePlan, error: err.message || String(err) } })
        .catch(() => {});
      // No "your sheet is ready" email for a sheet that was not made
      throw err;
    }
    await snapshots.doc(dateKey)
      .update({
        archive: {
          status: archiveResult.outcome,
          ...archivePlan,
          staffArchived: archiveResult.staffArchived,
          changedStaff: archiveResult.changedStaff.map((c) => c.uid),
        },
      })
      .catch(() => {});
  }

  // Emails, in order (on the 1st: staff sheets, then the admin's team-sheet
  // notice). Any error is reported and recorded in reminderLog, not thrown:
  // the snapshot and archive above are already saved.
  const emails = await sendDueEmails({
    db,
    auth,
    dues: remindersDue(today),
    dateKey,
    portalUrl,
    sendEmail,
    workedDays: (uid, month) => workedByUidAndMonth[`${uid}__${month}`] || 0,
    serverTimestamp,
  });

  return {
    ok: true,
    dateKey,
    snapshot: {
      id: dateKey,
      bytes,
      attendanceDocs: Object.keys(attendance).length,
      months,
      prunedCount: toPrune.length,
      pruned: toPrune.map((d) => d.id),
      mismatches: statsCheck.filter((s) => s.mismatch),
    },
    archive: archiveResult,
    emails,
  };
}

/** A catch-up request that is refused before anything is read or sent (HTTP 400). */
export class CatchUpRefused extends Error {}

/**
 * ?sendMonthEnd=YYYY-MM: sends the 1st-of-month emails (each person's own
 * sheet, then the admin's team-sheet notice) for a month whose 1st was missed
 * - e.g. because a broken build was live that night.
 *
 * Send-only: it never archives, snapshots or prunes, and it refuses unless
 *   - `month` is the month that has just closed (Colombo), and today is
 *     between the 1st and the 7th;
 *   - that month's team sheet and the sheet of everyone with worked days are
 *     already archived (it attaches those stored files, nothing rebuilt).
 * Recipients, skips and reminderLog are exactly the cron's (sendDueEmails),
 * so anyone already sent that month's email is skipped: running it twice, or
 * the cron running afterwards, sends nobody anything twice.
 */
export async function runMonthEndCatchUp({
  db,
  auth,
  month,
  now = new Date(),
  portalUrl = portalUrlFromEnv(),
  sendEmail = gmailSendEmail,
  serverTimestamp = () => FieldValue.serverTimestamp(),
}) {
  const today = colomboCalendar(now);
  if (month !== today.prevMonth) {
    throw new CatchUpRefused(`Only the month that has just closed (${today.prevMonth}) can be sent, not ${month}.`);
  }
  if (today.day > 7) {
    throw new CatchUpRefused(`sendMonthEnd only runs in the first 7 days of the month; today is ${today.dateKey}.`);
  }

  const [usersSnap, archivesSnap, attSnap] = await Promise.all([
    db.collection('users').get(),
    db.collection('monthlyArchives').where('month', '==', month).get(),
    db.collection('attendance').where('date', '>=', `${month}-01`).where('date', '<=', `${month}-31`).get(),
  ]);
  const archived = new Set(archivesSnap.docs.map((d) => d.id));
  if (!archived.has(`_team_${month}`)) {
    throw new CatchUpRefused(`The ${month} team sheet is not archived yet; archive the month first (?archiveMonth=${month}).`);
  }

  const worked = {};
  attSnap.forEach((d) => {
    const r = d.data();
    if (r.userId && isWorkedRecord(r)) worked[r.userId] = (worked[r.userId] || 0) + 1;
  });
  const admins = new Set(usersSnap.docs.filter((d) => d.get('role') === 'admin').map((d) => d.id));
  const missing = Object.keys(worked).filter((uid) => !admins.has(uid) && !archived.has(`${uid}_${month}`));
  if (missing.length) {
    throw new CatchUpRefused(`No archived ${month} sheet for ${missing.join(', ')}; archive the month first (?archiveMonth=${month}).`);
  }

  const emails = await sendDueEmails({
    db,
    auth,
    dues: [{ kind: SHEET_READY, month }, { kind: TEAM_SHEET_READY, month }],
    dateKey: today.dateKey,
    portalUrl,
    sendEmail,
    workedDays: (uid) => worked[uid] || 0,
    serverTimestamp,
  });
  return {
    ok: emails.every((e) => !e.error && !e.failed?.length),
    catchUp: true,
    month,
    dateKey: today.dateKey,
    sheetsArchived: archived.size,
    emails,
  };
}

/**
 * Whether firebase-admin/auth can be loaded in this runtime. The cron no
 * longer needs it; this only reports it, for the dry run's diagnostics.
 */
async function firebaseAdminAuthLoads() {
  try {
    await import('firebase-admin/auth');
    return { loads: true };
  } catch (err) {
    return { loads: false, error: [err.code, err.message].filter(Boolean).join(': ') };
  }
}

/**
 * The real daily run with every write recorded instead of executed and every
 * email kept instead of sent. Returns what it would have done.
 */
export async function runDryRun({ db, auth, now, forceArchiveMonth = null, catchUpMonth = null, portalUrl }) {
  const { db: readOnlyDb, writes } = readOnlyFirestore(db);
  const { sendEmail, outbox } = recordingSender();

  if (catchUpMonth) {
    const result = await runMonthEndCatchUp({ db: readOnlyDb, auth, month: catchUpMonth, now, portalUrl, sendEmail });
    return {
      dryRun: true,
      note: 'Nothing was written and no email was sent.',
      simulatedAt: now.toISOString(),
      ...result,
      emails: result.emails.map(({ sent, ...rest }) => ({ ...rest, wouldSend: sent ?? [] })),
      wouldSend: outbox,
      wouldWrite: writes,
    };
  }

  const summary = await runDailyMaintenance({
    db: readOnlyDb,
    now,
    forceArchiveMonth,
    auth,
    sendEmail,
    portalUrl,
  });

  return {
    dryRun: true,
    note: 'Nothing was written and no email was sent.',
    simulatedAt: now.toISOString(),
    dateKey: summary.dateKey,
    archive: summary.archive,
    emails: summary.emails.map(({ sent, ...rest }) => ({ ...rest, wouldSend: sent ?? [] })),
    wouldSend: outbox,
    wouldWrite: writes,
    snapshot: {
      attendanceDocs: summary.snapshot.attendanceDocs,
      wouldPrune: summary.snapshot.pruned,
      mismatches: summary.snapshot.mismatches,
    },
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const secret = process.env.CRON_SECRET;
  const authHeader = req.headers?.authorization || '';
  if (!secret || authHeader !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const rawMonth = req.query?.archiveMonth;
  if (rawMonth !== undefined && !/^\d{4}-\d{2}$/.test(String(rawMonth))) {
    return res.status(400).json({ error: 'Invalid archiveMonth; expected YYYY-MM' });
  }

  const q = req.query || {};
  const dryRun = q.dryRun !== undefined;
  if (dryRun && !/^(true|1)$/.test(String(q.dryRun))) {
    return res.status(400).json({ error: 'dryRun must be true' });
  }
  if (q.dryRunDate !== undefined && !dryRun) {
    return res.status(400).json({ error: 'dryRunDate is only used with dryRun=true' });
  }
  if (dryRun && q.testEmail !== undefined) {
    return res.status(400).json({ error: 'dryRun cannot be combined with testEmail' });
  }
  const catchUpMonth = q.sendMonthEnd === undefined ? null : String(q.sendMonthEnd);
  if (catchUpMonth !== null) {
    if (!/^\d{4}-\d{2}$/.test(catchUpMonth)) {
      return res.status(400).json({ error: 'Invalid sendMonthEnd; expected YYYY-MM' });
    }
    if (rawMonth !== undefined || q.testEmail !== undefined || q.dryRunDate !== undefined) {
      return res.status(400).json({ error: 'sendMonthEnd cannot be combined with archiveMonth, testEmail or dryRunDate' });
    }
  }

  if (dryRun) {
    let now = deps.now();
    if (q.dryRunDate !== undefined) {
      const date = parseDateKey(q.dryRunDate);
      if (!date) return res.status(400).json({ error: 'Invalid dryRunDate; expected a real YYYY-MM-DD date' });
      now = colomboInstant(date, 3, 30); // when the cron fires: 22:00 UTC the day before
    }
    const diagnostics = {
      node: process.version,
      region: process.env.VERCEL_REGION || null,
      firebaseAdminAuth: await firebaseAdminAuthLoads(),
    };
    try {
      const result = await runDryRun({
        db: deps.firestore(),
        auth: getAuthUsers(),
        now,
        forceArchiveMonth: rawMonth ? String(rawMonth) : null,
        catchUpMonth,
        portalUrl: portalUrlFromEnv(),
      });
      return res.status(200).json({ ...result, diagnostics });
    } catch (err) {
      if (err instanceof CatchUpRefused) return res.status(400).json({ dryRun: true, error: err.message, diagnostics });
      console.error('dry run failed:', err);
      return res.status(500).json({ dryRun: true, error: err.message || String(err), diagnostics });
    }
  }

  // The missed 1st-of-month emails for the month that just closed - nothing else
  if (catchUpMonth !== null) {
    try {
      const result = await runMonthEndCatchUp({
        db: deps.firestore(),
        auth: getAuthUsers(),
        month: catchUpMonth,
        now: deps.now(),
        sendEmail: deps.sendEmail,
      });
      return res.status(200).json(result);
    } catch (err) {
      if (err instanceof CatchUpRefused) return res.status(400).json({ ok: false, catchUp: true, error: err.message });
      console.error('sendMonthEnd failed:', err);
      return res.status(500).json({ ok: false, catchUp: true, error: err.message || String(err) });
    }
  }

  // One test email and nothing else - no snapshot, archive or team sends
  if (q.testEmail !== undefined) {
    const to = String(q.testEmail);
    const kind = q.testType === undefined ? SHEET_READY : String(q.testType);
    if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)) {
      return res.status(400).json({ error: 'testEmail must be a single email address' });
    }
    if (!REMINDER_KINDS.includes(kind)) {
      return res.status(400).json({ error: `testType must be one of ${REMINDER_KINDS.join(', ')}` });
    }
    if (q.testMonth !== undefined && !/^\d{4}-\d{2}$/.test(String(q.testMonth))) {
      return res.status(400).json({ error: 'Invalid testMonth; expected YYYY-MM' });
    }
    if (rawMonth !== undefined) {
      return res.status(400).json({ error: 'testEmail cannot be combined with archiveMonth' });
    }
    const { currentMonth, prevMonth } = colomboCalendar(deps.now());
    const month = q.testMonth ? String(q.testMonth) : (kind === MONTH_CLOSING ? currentMonth : prevMonth);
    try {
      const result = await sendTestReminder({
        db: deps.firestore(),
        to,
        kind,
        month,
        uid: q.testUser ? String(q.testUser) : null,
        portalUrl: portalUrlFromEnv(),
        sendEmail: deps.sendEmail,
      });
      return res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('test email failed:', err);
      return res.status(500).json({ ok: false, test: true, to, kind, month, error: err.message || String(err) });
    }
  }

  try {
    const summary = await runDailyMaintenance({
      db: deps.firestore(),
      now: deps.now(),
      forceArchiveMonth: rawMonth ? String(rawMonth) : null,
      auth: getAuthUsers(),
      sendEmail: deps.sendEmail,
    });
    return res.status(200).json(summary);
  } catch (err) {
    console.error('daily-maintenance failed:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
