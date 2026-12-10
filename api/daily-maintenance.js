// api/daily-maintenance.js
// -----------------------------------------------------------------
//  Daily Vercel Cron endpoint (`0 22 * * *` -> 22:00 UTC = 03:30 Colombo).
//
//  Every run:
//    1. Dumps raw `attendance` documents for the previous and current month
//       to `archives/_snapshots/{YYYY-MM-DD}.json` in Supabase Storage.
//    2. Prunes snapshots strictly older than 60 days.
//    3. Runs the `publicStats` vs worked-day consistency check and records
//       it in the snapshot's `statsCheck` block.
//
//  Additionally, when today in Asia/Colombo is the 2nd of the month (or when
//  an authenticated manual request passes `?archiveMonth=YYYY-MM`):
//    4. Generates last month's per-staff and team Excel workbooks using the
//       same pure builders as the browser exports (`buildTimesheetWorkbook`
//       and `buildTeamWorkbook`), uploads them to the private `archives`
//       bucket, and writes metadata documents to `monthlyArchives`.
//
//  Server-only secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET,
//  FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY.
// -----------------------------------------------------------------

import ExcelJS from 'exceljs';
import { createClient } from '@supabase/supabase-js';
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { buildTimesheetWorkbook } from '../src/utils/generateTimesheet.js';
import { buildTeamWorkbook } from '../src/utils/generateTeamTimesheet.js';
import { DEFAULT_RATES } from '../src/utils/payroll.js';
import { recordMinutes, minutesToHours } from '../src/utils/hours.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const JSON_MIME = 'application/json';
const SNAPSHOT_RETENTION_DAYS = 60;

const pad = (n) => String(n).padStart(2, '0');

/**
 * Computes Colombo (Asia/Colombo, UTC+05:30) calendar date keys from `now`
 * without ever slicing `toISOString()`.
 */
export function colomboParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const year = get('year');
  const month = get('month'); // 1..12
  const day = get('day');     // 1..31

  const dateKey = `${year}-${pad(month)}-${pad(day)}`;
  const currentMonth = `${year}-${pad(month)}`;

  const prevUtc = new Date(Date.UTC(year, month - 2, 1));
  const prevMonth = `${prevUtc.getUTCFullYear()}-${pad(prevUtc.getUTCMonth() + 1)}`;

  const cutoffUtc = new Date(Date.UTC(year, month - 1, day - SNAPSHOT_RETENTION_DAYS));
  const cutoffDateKey = `${cutoffUtc.getUTCFullYear()}-${pad(cutoffUtc.getUTCMonth() + 1)}-${pad(cutoffUtc.getUTCDate())}`;

  return { year, month, day, dateKey, currentMonth, prevMonth, cutoffDateKey };
}

/** Tags Firestore Timestamps/Refs so snapshots remain readable and restorable. */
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

function getAdminFirestore() {
  if (!getApps().length) {
    initializeApp({
      credential: cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    });
  }
  return getFirestore();
}

function getServiceSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function isWorkedRecord(r) {
  return r?.status === 'Present' && recordMinutes(r) > 0;
}

/**
 * Generates and uploads per-staff + team Excel archives for `targetMonth`
 * (`YYYY-MM`) and writes corresponding `monthlyArchives` Firestore records.
 */
export async function archiveMonthSheets({
  db,
  supabase,
  targetMonth,
  staffUsers,
  serverTimestamp = () => FieldValue.serverTimestamp(),
}) {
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

  const rates = ratesSnap.exists
    ? { ...DEFAULT_RATES, ...ratesSnap.data() }
    : DEFAULT_RATES;

  const rateByUid = {};
  privSnap.forEach((d) => {
    rateByUid[d.id] = Number(d.data().hourlyRate ?? rates.weekdayRate);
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
        .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      const weekdayRate = rateByUid[u.uid] ?? rates.weekdayRate;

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
        weekdayRate,
        records,
        daysPresent,
        totalHours: Number(totalHours.toFixed(2)),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  let staffArchived = 0;
  for (const member of staffForExport) {
    const { workbook } = buildTimesheetWorkbook(monthDate, member.records, { name: member.name });
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const storagePath = `${member.uid}/${targetMonth}.xlsx`;

    const { error: uploadErr } = await supabase.storage
      .from('archives')
      .upload(storagePath, buffer, { contentType: XLSX_MIME, upsert: true });
    if (uploadErr) {
      throw new Error(`Failed uploading ${storagePath}: ${uploadErr.message}`);
    }

    await db.collection('monthlyArchives').doc(`${member.uid}_${targetMonth}`).set({
      userId: member.uid,
      userName: member.name,
      month: targetMonth,
      path: storagePath,
      bytes: buffer.byteLength,
      daysPresent: member.daysPresent,
      totalHours: member.totalHours,
      createdAt: serverTimestamp(),
    });
    staffArchived++;
  }

  const { workbook: teamWb } = buildTeamWorkbook(ExcelJS, monthDate, staffForExport, rates);
  const teamBuffer = Buffer.from(await teamWb.xlsx.writeBuffer());
  const teamPath = `_team/${targetMonth}.xlsx`;

  const { error: teamErr } = await supabase.storage
    .from('archives')
    .upload(teamPath, teamBuffer, { contentType: XLSX_MIME, upsert: true });
  if (teamErr) {
    throw new Error(`Failed uploading ${teamPath}: ${teamErr.message}`);
  }

  await db.collection('monthlyArchives').doc(`_team_${targetMonth}`).set({
    month: targetMonth,
    path: teamPath,
    bytes: teamBuffer.byteLength,
    staffCount: staffForExport.length,
    createdAt: serverTimestamp(),
  });

  return {
    month: targetMonth,
    staffArchived,
    teamPath,
    teamBytes: teamBuffer.byteLength,
  };
}

/**
 * Core daily maintenance workflow, injectable for local testing.
 */
export async function runDailyMaintenance({
  db,
  supabase,
  now = new Date(),
  forceArchiveMonth = null,
  serverTimestamp = () => FieldValue.serverTimestamp(),
}) {
  const { day, dateKey, currentMonth, prevMonth, cutoffDateKey } = colomboParts(now);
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
    attendance[docSnap.id] = serialiseValue(raw);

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

  const snapshotPath = `_snapshots/${dateKey}.json`;
  const snapshotBuffer = Buffer.from(JSON.stringify(snapshotPayload, null, 2), 'utf8');

  const { error: snapErr } = await supabase.storage
    .from('archives')
    .upload(snapshotPath, snapshotBuffer, { contentType: JSON_MIME, upsert: true });
  if (snapErr) {
    throw new Error(`Failed uploading snapshot ${snapshotPath}: ${snapErr.message}`);
  }

  // Prune snapshots strictly older than 60 days
  const { data: existingFiles, error: listErr } = await supabase.storage
    .from('archives')
    .list('_snapshots', { limit: 1000 });
  if (listErr) {
    throw new Error(`Failed listing snapshots: ${listErr.message}`);
  }

  const toPrune = (existingFiles || [])
    .filter((f) => {
      const match = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f.name || '');
      return match && match[1] < cutoffDateKey;
    })
    .map((f) => `_snapshots/${f.name}`);

  if (toPrune.length > 0) {
    const { error: removeErr } = await supabase.storage.from('archives').remove(toPrune);
    if (removeErr) {
      throw new Error(`Failed pruning old snapshots: ${removeErr.message}`);
    }
  }

  // Monthly Excel archive on the 2nd (Colombo time), or explicit override
  const archiveTarget = forceArchiveMonth || (day === 2 ? prevMonth : null);
  let archiveResult = null;
  if (archiveTarget) {
    archiveResult = await archiveMonthSheets({
      db,
      supabase,
      targetMonth: archiveTarget,
      staffUsers,
      serverTimestamp,
    });
  }

  return {
    ok: true,
    dateKey,
    snapshot: {
      path: snapshotPath,
      bytes: snapshotBuffer.byteLength,
      attendanceDocs: Object.keys(attendance).length,
      months,
      prunedCount: toPrune.length,
      pruned: toPrune,
      mismatches: statsCheck.filter((s) => s.mismatch),
    },
    archive: archiveResult,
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

  try {
    const db = getAdminFirestore();
    const supabase = getServiceSupabase();
    const summary = await runDailyMaintenance({
      db,
      supabase,
      now: new Date(),
      forceArchiveMonth: rawMonth ? String(rawMonth) : null,
    });
    return res.status(200).json(summary);
  } catch (err) {
    console.error('daily-maintenance failed:', err);
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
