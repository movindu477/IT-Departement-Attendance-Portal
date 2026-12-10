// src/utils/hours.js
// -----------------------------------------------------------------
//  Single source of truth for shift duration and day pay.
//
//  A shift is stored as an integer number of MINUTES. Everything else is
//  derived from that:
//
//    decimal hours  = minutes / 60          (pay, sums, Excel cells)
//    display        = "9h 59m"
//    day pay        = round(minutes / 60 * rate, 2)
//
//  History: `hours` used to be written as hours.minutes ("9.59" for 9h 59m)
//  and then multiplied by the rate and summed as if it were decimal, which
//  divided minutes by 100 instead of 60 and never carried minutes into hours.
//  Never parse, multiply or sum a hours.minutes value - go through
//  recordMinutes() instead.
//
//  Plain ESM with no imports, so the browser bundle, api/daily-maintenance.js
//  and the CommonJS scripts (via require) all share this one implementation.
// -----------------------------------------------------------------

/** "HH:MM" (or "H:MM") -> minutes since midnight, or null if not a valid time. */
export function parseClock(str) {
  if (typeof str !== 'string') return null;
  const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Whole minutes between check-in and check-out on the same day.
 *
 * Returns null when either time is missing/unparseable, or when check-out is
 * not after check-in. A shift crossing midnight cannot be represented on a
 * single dated record, so it is rejected rather than guessed at.
 */
export function diffMinutes(checkIn, checkOut) {
  const a = parseClock(checkIn);
  const b = parseClock(checkOut);
  if (a === null || b === null) return null;
  if (b <= a) return null;
  return b - a;
}

/** Decimal hours for pay and summing. Not rounded - round only for display. */
export function minutesToHours(minutes) {
  return (Number(minutes) || 0) / 60;
}

/** Decimal hours as a 2-dp string, e.g. 599 -> "9.98". This is what `hours` stores. */
export function formatDecimalHours(minutes) {
  return minutesToHours(minutes).toFixed(2);
}

/** Human duration, e.g. 599 -> "9h 59m". */
export function formatDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Day pay in rupees, rounded to cents. */
export function payForMinutes(minutes, rate) {
  return Math.round(minutesToHours(minutes) * (Number(rate) || 0) * 100) / 100;
}

/**
 * Authoritative worked minutes for an attendance record.
 *
 *  1. `minutes` field, when present - written by the fixed client and by
 *     scripts/recomputeHours.cjs.
 *  2. Day Off -> 0.
 *  3. Recomputed from checkIn/checkOut - covers records saved before the fix
 *     (and any save from a stale, pre-fix browser tab), so their legacy
 *     hours.minutes `hours` string is never trusted.
 *  4. Otherwise 0. A record with no usable times has no derivable duration.
 */
export function recordMinutes(r) {
  if (!r) return 0;
  if (Number.isInteger(r.minutes) && r.minutes >= 0) return r.minutes;
  if (r.status === 'Day Off') return 0;
  return diffMinutes(r.checkIn, r.checkOut) ?? 0;
}

/** Sum of worked minutes across records. Sum minutes, never hours strings. */
export function sumMinutes(records) {
  return (records || []).reduce((acc, r) => acc + recordMinutes(r), 0);
}
