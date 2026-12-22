// src/utils/payroll.js
// -----------------------------------------------------------------
//  Single source of truth for pay rates and pay. The staff dashboard, the
//  admin pages, the team Excel export, the nightly job and the scripts all
//  go through these functions, so they cannot disagree.
//
//    Mon-Fri   the person's own rate, userPrivate/{uid}.hourlyRate
//    Saturday  settings/payroll.saturdayRate  - flat, the same for everyone
//    Sunday    settings/payroll.sundayRate    - flat, the same for everyone
//
//    day pay    = round(minutes / 60 * rate, 2)     (payForMinutes, hours.js)
//    month pay  = sum of day pay over worked days
//
//  There is no fallback weekend rate. If settings/payroll is missing or
//  invalid, anything that needs a weekend rate stops with an error rather
//  than paying a guessed figure.
//
//  Plain ESM, shared with api/ and the CommonJS scripts like hours.js.
// -----------------------------------------------------------------

import { payForMinutes, recordMinutes } from './hours.js';

/** Weekday rate written to userPrivate for new accounts, and used for anyone without one. */
export const DEFAULT_HOURLY_RATE = 240;

/** Path of the weekend-rates document: doc(db, ...PAYROLL_SETTINGS_PATH). */
export const PAYROLL_SETTINGS_PATH = ['settings', 'payroll'];

/**
 * Validated weekend rates from the settings/payroll document data.
 * Throws if the document is missing or either rate is not a positive number.
 */
export function parsePayrollRates(data) {
  const saturdayRate = Number(data?.saturdayRate);
  const sundayRate = Number(data?.sundayRate);
  if (!(saturdayRate > 0) || !(sundayRate > 0)) {
    throw new Error(
      data
        ? `settings/payroll needs positive saturdayRate and sundayRate (has ${JSON.stringify(data)}).`
        : 'settings/payroll is missing, so weekend pay cannot be calculated.'
    );
  }
  return Object.freeze({ saturdayRate, sundayRate });
}

/** A person's weekday rate from their userPrivate data. */
export function hourlyRateOf(privateData) {
  const rate = Number(privateData?.hourlyRate);
  return rate > 0 ? rate : DEFAULT_HOURLY_RATE;
}

/** 'weekday' | 'saturday' | 'sunday' for a local YYYY-MM-DD date key. */
export function dayTypeOf(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 6 ? 'saturday' : dow === 0 ? 'sunday' : 'weekday';
}

/** True for Saturday/Sunday, given a local YYYY-MM-DD date key. */
export function isWeekendDateKey(dateKey) {
  return dayTypeOf(dateKey) !== 'weekday';
}

/** Rs/hr for one day. `rates` is only needed for weekends. */
export function rateForDay(dateKey, hourlyRate, rates) {
  const type = dayTypeOf(dateKey);
  if (type === 'weekday') return Number(hourlyRate) > 0 ? Number(hourlyRate) : DEFAULT_HOURLY_RATE;
  if (!rates) throw new Error('Weekend pay rates (settings/payroll) are not loaded.');
  return type === 'saturday' ? rates.saturdayRate : rates.sundayRate;
}

/** Pay for `minutes` worked on `dateKey`. */
export function dayPay(minutes, dateKey, hourlyRate, rates) {
  return payForMinutes(minutes, rateForDay(dateKey, hourlyRate, rates));
}

/** Short on-screen explanation of a day's rate, e.g. "Rs. 360/hr Saturday rate". */
export function rateLabel(dateKey, hourlyRate, rates) {
  const type = dayTypeOf(dateKey);
  const rate = rateForDay(dateKey, hourlyRate, rates);
  return type === 'weekday' ? `Rs. ${rate}/hr` : `Rs. ${rate}/hr ${type === 'saturday' ? 'Saturday' : 'Sunday'} rate`;
}

/** A day that counts as worked: Present with time on it. */
export function isWorkedRecord(r) {
  return r?.status === 'Present' && recordMinutes(r) > 0;
}

/**
 * Worked time and pay for one person's records (any span of dates).
 * Integer minutes per day type, and pay as the sum of each day's pay.
 */
export function summarisePay(records, hourlyRate, rates) {
  const out = { daysPresent: 0, weekdayMinutes: 0, saturdayMinutes: 0, sundayMinutes: 0, totalMinutes: 0, pay: 0 };
  for (const r of records || []) {
    if (!isWorkedRecord(r)) continue;
    const minutes = recordMinutes(r);
    out.daysPresent++;
    out[`${dayTypeOf(r.date)}Minutes`] += minutes;
    out.totalMinutes += minutes;
    out.pay += dayPay(minutes, r.date, hourlyRate, rates);
  }
  out.pay = Math.round(out.pay * 100) / 100;
  return out;
}
