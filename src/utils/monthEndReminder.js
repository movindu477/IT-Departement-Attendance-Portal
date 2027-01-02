// src/utils/monthEndReminder.js
// -----------------------------------------------------------------
//  When the staff dashboard shows its month-end banner, and for which month.
//
//    last 3 days of a month   'closing'  that month - check entries are complete
//    first 7 days of a month  'ready'    last month - the sheet is in Archives
//                                        (made by the cron at 03:30 on the 1st)
//
//  Only for a month the person worked at least one day in and has no
//  monthlyReports document for. A reminder, never a warning: nothing is
//  deleted at month end.
//
//  Pure, with dates from local components (never toISOString()).
// -----------------------------------------------------------------

import { isWorkedRecord } from './payroll.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const pad = (n) => String(n).padStart(2, '0');

/**
 * @param {Date}        today
 * @param {Array}       records         the person's attendance records
 * @param {Set<string>} exportedMonths  YYYY-MM with a monthlyReports document
 * @returns {null | {
 *   phase: 'closing' | 'ready', month: string, monthName: string,
 *   daysLeft?: number,   // closing: 0 = today, 1 = tomorrow, 2
 *   archived?: boolean,  // ready: false before 04:00 on the 1st - the archive runs at 03:30
 *   dismissKey: string
 * }}
 */
export function monthEndBanner({ today = new Date(), records = [], exportedMonths = new Set() }) {
  const y = today.getFullYear();
  const m = today.getMonth();
  const d = today.getDate();
  const hour = today.getHours();
  const lastDay = new Date(y, m + 1, 0).getDate();

  let state;
  if (d > lastDay - 3) {
    state = { phase: 'closing', year: y, monthIndex: m, daysLeft: lastDay - d };
  } else if (d <= 7) {
    const prev = new Date(y, m - 1, 1);
    // The cron archives at 03:30 Colombo on the 1st (staff browsers run on Colombo time)
    state = { phase: 'ready', year: prev.getFullYear(), monthIndex: prev.getMonth(), archived: d > 1 || hour >= 4 };
  } else {
    return null;
  }

  const month = `${state.year}-${pad(state.monthIndex + 1)}`;
  if (exportedMonths.has(month)) return null;
  const worked = records.some((r) => typeof r?.date === 'string' && r.date.startsWith(`${month}-`) && isWorkedRecord(r));
  if (!worked) return null;

  const { year: _y, monthIndex, ...rest } = state;
  return { ...rest, month, monthName: MONTHS[monthIndex], dismissKey: `monthEndBanner:${state.phase}:${month}` };
}
