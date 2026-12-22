import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { PAYROLL_SETTINGS_PATH, parsePayrollRates } from '../utils/payroll';

/**
 * The Saturday/Sunday rates from settings/payroll. `rates` is null while
 * loading or if they could not be read; `error` says why. Never a default.
 */
export function usePayrollRates() {
  const [state, setState] = useState({ rates: null, error: null });

  useEffect(() => {
    let cancelled = false;
    getDoc(doc(db, ...PAYROLL_SETTINGS_PATH))
      .then((snap) => parsePayrollRates(snap.exists() ? snap.data() : null))
      .then((rates) => { if (!cancelled) setState({ rates, error: null }); })
      .catch((error) => {
        console.error('Could not load weekend pay rates:', error);
        if (!cancelled) setState({ rates: null, error });
      });
    return () => { cancelled = true; };
  }, []);

  return state;
}
