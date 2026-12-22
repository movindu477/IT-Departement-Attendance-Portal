import { useState, useEffect, useCallback } from 'react';
import { collection, getDocs, query, where, doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { PAYROLL_SETTINGS_PATH, parsePayrollRates, hourlyRateOf, summarisePay } from '../utils/payroll';
import { minutesToHours } from '../utils/hours';

const pad = n => String(n).padStart(2, '0');

function monthKeyOf(monthDate) {
  return `${monthDate.getFullYear()}-${pad(monthDate.getMonth() + 1)}`;
}

/**
 * All staff attendance for one month, for the read-only admin dashboard.
 *
 * Pay comes from summarisePay() in utils/payroll.js - the same function the
 * staff dashboard and the exports use: weekdays at the person's own rate,
 * Saturday and Sunday at the flat rates in settings/payroll.
 *
 * Someone marked `active: false` is left out, except in a month they have
 * records for.
 *
 * A permission error is surfaced, not swallowed into an empty list - for a
 * non-admin caller that would otherwise look identical to "no data".
 */
export function useAdminData(monthDate) {
  const monthKey = monthKeyOf(monthDate);
  const [state, setState] = useState({ staff: [], totals: null, rates: null, loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);

  const reload = useCallback(() => setReloadToken(t => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setState(s => ({ ...s, loading: true, error: null }));

    (async () => {
      try {
        const [usersSnap, privSnap, ratesSnap, attendanceSnap, statsSnap] = await Promise.all([
          getDocs(collection(db, 'users')),
          getDocs(collection(db, 'userPrivate')),
          getDoc(doc(db, ...PAYROLL_SETTINGS_PATH)),
          getDocs(query(
            collection(db, 'attendance'),
            where('date', '>=', `${monthKey}-01`),
            where('date', '<=', `${monthKey}-31`)
          )),
          getDocs(collection(db, 'publicStats')),
        ]);
        if (cancelled) return;

        // Throws if settings/payroll is missing - shown as the page error
        const rates = parsePayrollRates(ratesSnap.exists() ? ratesSnap.data() : null);

        const rateByUid = {};
        privSnap.forEach(d => {
          rateByUid[d.id] = hourlyRateOf(d.data());
        });

        const statsByUid = {};
        statsSnap.forEach(d => {
          const s = d.data();
          if (s.month === monthKey) {
            statsByUid[s.uid || d.id] = s;
          }
        });

        const recordsByUid = {};
        attendanceSnap.forEach(d => {
          const r = d.data();
          if (!r.userId) return;
          (recordsByUid[r.userId] ??= []).push(r);
        });

        const staff = usersSnap.docs
          .map(d => ({ uid: d.id, ...d.data() }))
          .filter(u => u.role !== 'admin')
          .filter(u => u.active !== false || recordsByUid[u.uid]?.length)
          .map(u => {
            const records = (recordsByUid[u.uid] || [])
              .slice()
              .sort((a, b) => a.date.localeCompare(b.date));
            const weekdayRate = rateByUid[u.uid] ?? hourlyRateOf(null);
            const pay = summarisePay(records, weekdayRate, rates);
            const daysPresent = pay.daysPresent;
            const pubStat = statsByUid[u.uid] || null;
            const claimedDaysPresent = pubStat ? (Number(pubStat.daysPresent) || 0) : null;
            const statsMismatch = claimedDaysPresent !== null && claimedDaysPresent > daysPresent;

            return {
              uid: u.uid,
              name: u.name || 'Unnamed',
              jobTitle: u.jobTitle || '',
              avatar: u.avatar || null,
              weekdayRate,
              records,
              daysPresent,
              claimedDaysPresent,
              statsMismatch,
              weekdayHours: minutesToHours(pay.weekdayMinutes),
              saturdayHours: minutesToHours(pay.saturdayMinutes),
              sundayHours: minutesToHours(pay.sundayMinutes),
              weekendHours: minutesToHours(pay.saturdayMinutes + pay.sundayMinutes),
              totalHours: minutesToHours(pay.totalMinutes),
              saturdayRate: rates.saturdayRate,
              sundayRate: rates.sundayRate,
              estPay: pay.pay,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));

        const totals = staff.reduce((acc, s) => ({
          staffCount: acc.staffCount + 1,
          daysPresent: acc.daysPresent + s.daysPresent,
          weekdayHours: acc.weekdayHours + s.weekdayHours,
          weekendHours: acc.weekendHours + s.weekendHours,
          totalHours: acc.totalHours + s.totalHours,
          estPay: acc.estPay + s.estPay,
        }), { staffCount: 0, daysPresent: 0, weekdayHours: 0, weekendHours: 0, totalHours: 0, estPay: 0 });

        setState({ staff, totals, rates, loading: false, error: null });
      } catch (e) {
        if (!cancelled) setState({ staff: [], totals: null, rates: null, loading: false, error: e });
      }
    })();

    return () => { cancelled = true; };
  }, [monthKey, reloadToken]);

  return { ...state, monthKey, reload };
}
