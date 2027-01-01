// api/_lib/colomboDate.js
// -----------------------------------------------------------------
//  The one place the cron decides what day it is. Every date decision in
//  /api/daily-maintenance and api/_lib/reminders.js goes through here.
//
//  "Today" is read once, as Asia/Colombo wall-clock year/month/day, with
//  Intl (independent of the server's own time zone, which is UTC on Vercel).
//  Everything after that - month lengths, previous month, N days ago - is
//  plain calendar arithmetic on those numbers. No toISOString(), no
//  getUTCDate()/getDate(), no Date maths.
// -----------------------------------------------------------------

export const COLOMBO_TZ = 'Asia/Colombo';

const pad = (n) => String(n).padStart(2, '0');

const colomboFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: COLOMBO_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Colombo calendar date of an instant: { year, month (1-12), day (1-31) }. */
export function colomboDate(now = new Date()) {
  const parts = colomboFormatter.formatToParts(now);
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const date = { year: get('year'), month: get('month'), day: get('day') };
  if (![date.year, date.month, date.day].every(Number.isInteger)) {
    throw new Error(`Could not read the ${COLOMBO_TZ} date for ${String(now)}`);
  }
  return date;
}

export const isLeapYear = (year) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Days in a calendar month (month 1-12). */
export function daysInMonth(year, month) {
  return month === 2 && isLeapYear(year) ? 29 : MONTH_DAYS[month - 1];
}

/** { year, month } moved by `delta` months. */
export function shiftMonth({ year, month }, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12 + 12) % 12 + 1 };
}

// Days since 1970-01-01 for a civil date and back (H. Hinnant's algorithm),
// so day offsets never touch Date or a time zone.
function toDayNumber({ year, month, day }) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function fromDayNumber(n) {
  const z = n + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: era * 400 + yoe + (month <= 2 ? 1 : 0), month, day };
}

/** A calendar date moved by `delta` days. */
export function addDays(date, delta) {
  return fromDayNumber(toDayNumber(date) + delta);
}

export const toMonthKey = ({ year, month }) => `${year}-${pad(month)}`;
export const toDateKey = ({ year, month, day }) => `${year}-${pad(month)}-${pad(day)}`;

/**
 * Everything the cron needs to know about "today" in Colombo, from one
 * reading of the clock.
 */
export function colomboCalendar(now = new Date(), { retentionDays = 60 } = {}) {
  const today = colomboDate(now);
  const lastDayOfMonth = daysInMonth(today.year, today.month);
  return {
    ...today,
    dateKey: toDateKey(today),
    currentMonth: toMonthKey(today),
    prevMonth: toMonthKey(shiftMonth(today, -1)),
    lastDayOfMonth,
    isLastDayOfMonth: today.day === lastDayOfMonth,
    // Snapshots with an id (date key) before this are pruned
    cutoffDateKey: toDateKey(addDays(today, -retentionDays)),
  };
}

/** { year, month, day } from a 'YYYY-MM-DD' key, or null if it is not a real date. */
export function parseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!m) return null;
  const [year, month, day] = m.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

// Sri Lanka has used UTC+05:30 all year, with no daylight saving, since 2006
const COLOMBO_OFFSET_MINUTES = 5 * 60 + 30;

/**
 * The instant that is `hour`:`minute` on a Colombo calendar date - e.g. the
 * cron's 03:30 run, for a dry run of a chosen day. Checked against Intl, so a
 * future change to Colombo's offset fails loudly instead of picking the
 * wrong day.
 */
export function colomboInstant(date, hour = 0, minute = 0) {
  const instant = new Date(
    Date.UTC(date.year, date.month - 1, date.day, hour, minute) - COLOMBO_OFFSET_MINUTES * 60_000
  );
  if (toDateKey(colomboDate(instant)) !== toDateKey(date)) {
    throw new Error(`${toDateKey(date)} ${hour}:${minute} does not map to that ${COLOMBO_TZ} date`);
  }
  return instant;
}
