import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { db } from '../../firebase';
import { collection, query, where, onSnapshot, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import Avatar from '../Layout/Avatar';
import DetailRows from '../Layout/DetailRows';
import MonthNav from '../Layout/MonthNav';
import StaffShell from '../Layout/StaffShell';
import StatCard from './StatCard';
import TopAttendance from './TopAttendance';
import HoursChart from './HoursChart';
import MonthProgress from './MonthProgress';
import { useTeam } from '../../hooks/useTeam';
import { useSmoothNumber } from '../../hooks/useSmoothNumber';
import { computeMonthStats } from '../../utils/computeStats';
import { monthEndBanner } from '../../utils/monthEndReminder';
import MonthEndBanner from './MonthEndBanner';
import {
  diffMinutes,
  recordMinutes,
  minutesToHours,
  formatDecimalHours,
  formatDuration,
} from '../../utils/hours';
import {
  DEFAULT_HOURLY_RATE,
  dayPay,
  rateLabel,
  isWeekendDateKey,
  isWorkedRecord,
} from '../../utils/payroll';
import { usePayrollRates } from '../../hooks/usePayrollRates';
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval,
} from 'date-fns';
import {
  Clock,
  ChevronLeft,
  ChevronRight,
  FileText,
  X,
  Save,
  CheckCircle2,
  Trash2,
  AlertCircle,
  Mail,
  Hash,
  Wallet,
  CalendarDays,
  AlignJustify,
} from 'lucide-react';

// Monthly target (160 hrs = standard month)
const HOURS_TARGET = 160;

const PRESETS = [
  ['08:30', '17:30', 'Full 08:30-17:30'],
  ['09:00', '18:00', 'Full 09:00-18:00'],
  ['08:30', '13:00', 'Half 08:30-13:00'],
  ['13:00', '17:30', 'Half 13:00-17:30'],
];

const Dashboard = () => {
  const { user } = useAuth();

  // Weekday rate from userPrivate/{uid} via AuthContext; the default only
  // covers the first render before the profile resolves.
  const hourlyRate = user?.hourlyRate ?? DEFAULT_HOURLY_RATE;

  // Saturday/Sunday rates from settings/payroll. Until they load (or if they
  // can't be read) a weekend day's pay is null - shown as a dash, never guessed.
  const { rates: payRates, error: payRatesError } = usePayrollRates();
  const payFor = (minutes, dateKey) => {
    if (!minutes) return 0;
    if (!payRates && isWeekendDateKey(dateKey)) return null;
    return dayPay(minutes, dateKey, hourlyRate, payRates);
  };
  const rateTextFor = (dateKey) => (
    !payRates && isWeekendDateKey(dateKey) ? 'weekend rate unavailable' : rateLabel(dateKey, hourlyRate, payRates)
  );

  // Navigation states
  const today = new Date();
  const [currentYear, setCurrentYear] = useState(today.getFullYear());
  const [currentMonth, setCurrentMonth] = useState(today.getMonth());

  // Real-time time display
  const [timeString, setTimeString] = useState('');

  // Real-world current date key (YYYY-MM-DD)
  const [realDateKey, setRealDateKey] = useState('');
  // Months this person has a monthlyReports document for (month-end banner)
  const [exportedMonths, setExportedMonths] = useState(() => new Set());
  // Month-end banner dismissed in this page view (also saved to localStorage)
  const [bannerDismissedKey, setBannerDismissedKey] = useState(null);

  // Firestore data state
  const [firestoreLogs, setFirestoreLogs] = useState([]);

  // Selected date state (for editing side panel)
  const [selectedDay, setSelectedDay] = useState(null);

  // Input fields for editing
  const [inTime, setInTime] = useState('');
  const [outTime, setOutTime] = useState('');
  const [reason, setReason] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [status, setStatus] = useState('Present');
  const [alert, setAlert] = useState(null); // { type: 'success' | 'error', message: string }

  // Roster + presence for the middle panels
  const { ranked, loading: teamLoading, error: teamError } = useTeam();

  // The record box keeps rendering the last day for the length of the close
  // animation; unmounting immediately would collapse it with no transition.
  const [renderedDay, setRenderedDay] = useState(null);

  // Time parsing and formatting normalization function
  const parseAndFormatTime = (inputStr, defaultVal = '08:30') => {
    if (!inputStr) return defaultVal;

    let clean = inputStr.trim().toLowerCase();

    // Check for AM/PM
    const isPM = clean.includes('pm');
    const isAM = clean.includes('am');

    // Remove am/pm and non-numeric/non-separator characters
    clean = clean.replace(/(am|pm)/g, '').trim();

    let hours = 0;
    let minutes = 0;

    // Try matching standard and informal typing formats
    const separatorMatch = clean.match(/^(\d{1,2})[\s\.:](\d{2})$/);
    const singleMinMatch = clean.match(/^(\d{1,2})[\s\.:](\d{1})$/);
    const pureDigitsMatch = clean.match(/^(\d{3,4})$/);
    const pureHoursMatch = clean.match(/^(\d{1,2})$/);

    if (separatorMatch) {
      hours = parseInt(separatorMatch[1], 10);
      minutes = parseInt(separatorMatch[2], 10);
    } else if (singleMinMatch) {
      hours = parseInt(singleMinMatch[1], 10);
      minutes = parseInt(singleMinMatch[2], 10) * 10;
    } else if (pureDigitsMatch) {
      const val = pureDigitsMatch[1];
      if (val.length === 3) {
        hours = parseInt(val.charAt(0), 10);
        minutes = parseInt(val.slice(1), 10);
      } else {
        hours = parseInt(val.slice(0, 2), 10);
        minutes = parseInt(val.slice(2), 10);
      }
    } else if (pureHoursMatch) {
      hours = parseInt(pureHoursMatch[1], 10);
      minutes = 0;
    } else {
      return defaultVal;
    }

    if (isPM && hours < 12) {
      hours += 12;
    } else if (isAM && hours === 12) {
      hours = 0;
    }

    if (isNaN(hours) || hours < 0 || hours > 23) hours = 8;
    if (isNaN(minutes) || minutes < 0 || minutes > 59) minutes = 0;

    const hStr = hours < 10 ? `0${hours}` : `${hours}`;
    const mStr = minutes < 10 ? `0${minutes}` : `${minutes}`;

    return `${hStr}:${mStr}`;
  };

  const handleInBlur = () => {
    setInTime(prev => parseAndFormatTime(prev, '08:30'));
  };

  const handleOutBlur = () => {
    setOutTime(prev => parseAndFormatTime(prev, '17:30'));
  };

  // Helper to handle keyboard backspace / delete logic
  const handleTimeKeyDown = (e, setter, value) => {
    const start = e.target.selectionStart;
    const end = e.target.selectionEnd;

    if (e.key === 'Backspace') {
      if (start !== end) return; // let default selection deletion work

      const parts = value.split(':');
      const h = parts[0] || '';
      const m = parts[1] || '';

      if (start > 2) {
        // Cursor is in minutes section (e.g. index 3, 4, 5)
        e.preventDefault();
        if (m.length > 0) {
          setter(h + ':');
          setTimeout(() => {
            e.target.setSelectionRange(3, 3);
          }, 0);
        } else {
          setter(':');
          setTimeout(() => {
            e.target.setSelectionRange(0, 0);
          }, 0);
        }
      } else {
        // Cursor is in hours section (e.g. index 0, 1, 2)
        e.preventDefault();
        setter(':' + m);
        setTimeout(() => {
          e.target.setSelectionRange(0, 0);
        }, 0);
      }
    } else if (e.key === 'Delete') {
      if (start !== end) return;
      if (start === 2) {
        // Protect the colon at index 2
        e.preventDefault();
      }
    }
  };

  // Helper to handle text typing and keep segments locked
  const handleTimeInputChange = (e, setter) => {
    const rawVal = e.target.value;
    const cursor = e.target.selectionStart;

    if (rawVal === '') {
      setter(':');
      setTimeout(() => {
        e.target.setSelectionRange(0, 0);
      }, 0);
      return;
    }

    // Keep only numbers and colons
    let clean = rawVal.replace(/[^\d:]/g, '');

    // Ensure there is at least one colon
    if (!clean.includes(':')) {
      if (clean.length === 1) {
        clean = clean + ':';
      } else if (clean.length >= 2) {
        clean = clean.slice(0, 2) + ':' + clean.slice(2);
      }
    }

    // Split hours and minutes
    const parts = clean.split(':');
    let hours = parts[0] || '';
    let minutes = parts[1] || '';

    // Limit each segment to max 2 digits
    hours = hours.slice(0, 2);
    minutes = minutes.slice(0, 2);

    const formatted = `${hours}:${minutes}`;
    setter(formatted);

    // Calculate correct cursor position
    let newCursor = cursor;

    // Cap cursor if it exceeds the formatted string length
    if (newCursor > formatted.length) {
      newCursor = formatted.length;
    }

    // If typing extra digits in hours (e.g. "129:34"), cap cursor at 2
    if (parts[0].length > 2 && cursor === 3) {
      newCursor = 2;
    }

    // If typing extra digits in minutes (e.g. "12:349"), cap cursor at 5
    if (parts[1] && parts[1].length > 2 && cursor === 6) {
      newCursor = 5;
    }

    setTimeout(() => {
      e.target.setSelectionRange(newCursor, newCursor);
    }, 0);
  };

  const handleInTimeChange = (e) => {
    handleTimeInputChange(e, setInTime);
  };

  const handleOutTimeChange = (e) => {
    handleTimeInputChange(e, setOutTime);
  };

  // Month Names Array
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  // Helper to determine day of the week name
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Update digital live clock every second
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setTimeString(now.toLocaleTimeString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      }));

      const year = now.getFullYear();
      const month = now.getMonth() + 1;
      const day = now.getDate();
      setRealDateKey(`${year}-${month < 10 ? '0' + month : month}-${day < 10 ? '0' + day : day}`);
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Which months already have a downloaded sheet - live, so the banner goes
  // away as soon as the person downloads. The query is limited to their own
  // userId, as the rules require.
  useEffect(() => {
    if (!user?.uid) return;
    const q = query(collection(db, 'monthlyReports'), where('userId', '==', user.uid));
    return onSnapshot(
      q,
      (snap) => setExportedMonths(new Set(snap.docs.map((d) => d.data().month))),
      (error) => console.error('Error listening to monthly reports:', error)
    );
  }, [user?.uid]);

  // Listen to attendance logs in real-time from Firestore for the logged-in user
  useEffect(() => {
    if (!user?.uid) return;

    const q = query(
      collection(db, 'attendance'),
      where('userId', '==', user.uid)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const logsArray = [];
      snapshot.forEach((doc) => {
        logsArray.push({ id: doc.id, ...doc.data() });
      });
      setFirestoreLogs(logsArray);
    }, (error) => {
      console.error("Error listening to attendance logs:", error);
    });

    return () => unsubscribe();
  }, [user?.uid]);

  // Helper to get days in month
  const getDaysInMonth = (month, year) => {
    return new Date(year, month + 1, 0).getDate();
  };

  const daysCount = getDaysInMonth(currentMonth, currentYear);

  // Compile full days list for the month (including week labels and weekend marks)
  const compileDaysList = () => {
    const list = [];
    for (let d = 1; d <= daysCount; d++) {
      const dateObj = new Date(currentYear, currentMonth, d);
      const dayOfWeekNum = dateObj.getDay(); // 0 is Sun, 6 is Sat
      const dayOfWeekName = dayNames[dayOfWeekNum];
      const isWeekend = dayOfWeekNum === 0 || dayOfWeekNum === 6;

      // Format date key to match document lookup e.g. "2026-05-01"
      const mStr = currentMonth + 1 < 10 ? `0${currentMonth + 1}` : currentMonth + 1;
      const dStr = d < 10 ? `0${d}` : d;
      const dateKey = `${currentYear}-${mStr}-${dStr}`;

      // Search matching firestore log
      const matched = firestoreLogs.find(log => log.date === dateKey);

      list.push({
        dateKey,
        dateNum: d,
        dayOfWeek: dayOfWeekName,
        isWeekend,
        // A logged record always wins; the weekend label is only the default
        // for a day with nothing recorded against it.
        status: matched ? (matched.status || 'Present') : (isWeekend ? 'Weekend' : 'Absent'),
        checkIn: matched?.checkIn || '',
        checkOut: matched?.checkOut || '',
        // Minutes are authoritative; `hours` is the derived decimal string.
        minutes: recordMinutes(matched),
        hours: formatDecimalHours(recordMinutes(matched)),
        // Worked out from the minutes with the shared pay function rather than
        // read from the stored figure, so it always matches the admin view.
        salary: isWorkedRecord(matched) ? payFor(recordMinutes(matched), dateKey) : 0,
        rateText: isWorkedRecord(matched) ? rateTextFor(dateKey) : '',
        reason: matched?.reason || '',
        docId: matched?.id || null
      });
    }
    return list;
  };

  const daysList = compileDaysList();

  // Duration and day pay for a check-in/check-out pair. Minutes are the
  // source of truth; decimal hours and pay are derived from them (see
  // utils/hours.js). `valid` is false when out is not after in. `salary` is
  // null for a weekend day while the weekend rates are unavailable.
  const calculateHoursAndSalary = (inStr, outStr, dateKey) => {
    if (!inStr || !outStr) return { minutes: 0, hours: '0.00', salary: 0, valid: false };
    const inNormalized = parseAndFormatTime(inStr, '08:30');
    const outNormalized = parseAndFormatTime(outStr, '17:30');
    const minutes = diffMinutes(inNormalized, outNormalized);
    if (minutes === null) return { minutes: 0, hours: '0.00', salary: 0, valid: false };
    return {
      minutes,
      hours: formatDecimalHours(minutes),
      salary: payFor(minutes, dateKey),
      valid: true,
    };
  };

  useEffect(() => {
    if (selectedDay) {
      setRenderedDay(selectedDay);
      return;
    }
    // Matches the 0.38s grid-template-rows transition in index.css
    const timer = setTimeout(() => setRenderedDay(null), 400);
    return () => clearTimeout(timer);
  }, [selectedDay]);

  // Auto-dismiss dashboard alerts
  useEffect(() => {
    if (alert) {
      const timer = setTimeout(() => setAlert(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [alert]);

  // Selecting a day on the calendar
  const handleSelectDay = (day) => {
    setSelectedDay(day);
    const isDayOff = day.status === 'Day Off';
    setStatus(isDayOff ? 'Day Off' : 'Present');
    setInTime(isDayOff ? '' : (day.checkIn || '08:30'));
    setOutTime(isDayOff ? '' : (day.checkOut || '17:30')); // default out is 17:30
    setReason(day.reason || '');

    // Smooth scroll into view for the attendance record box section
    setTimeout(() => {
      const editorPanel = document.getElementById('attendance-editor-panel');
      if (editorPanel) {
        editorPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 80);
  };

  // Saving attendance document to Firestore
  const handleSave = async (e) => {
    e.preventDefault();
    if (!selectedDay) return;

    // No entries for days that haven't happened yet. Today's key is built from
    // local date components (never toISOString(), which is UTC and would be a
    // day behind until 05:30 here). Clearing an existing record is still
    // allowed - see handleDelete - so a stray future entry can be removed.
    const todayKey = format(new Date(), 'yyyy-MM-dd');
    if (selectedDay.dateKey > todayKey) {
      setAlert({
        type: 'error',
        message: `${selectedDay.dateNum} ${monthNames[currentMonth]} hasn't happened yet. You can only log attendance for today or earlier.`
      });
      return;
    }

    setIsSaving(true);

    const isDayOff = status === 'Day Off';
    const cleanIn = isDayOff ? '' : parseAndFormatTime(inTime, '08:30');
    const cleanOut = isDayOff ? '' : parseAndFormatTime(outTime, '17:30');
    const calc = isDayOff
      ? { minutes: 0, hours: '0.00', salary: 0, valid: true }
      : calculateHoursAndSalary(cleanIn, cleanOut, selectedDay.dateKey);

    // A shift that ends at or before it starts would otherwise save as
    // negative or zero hours. Overnight shifts cannot be expressed on one
    // dated record, so reject rather than guess.
    if (!calc.valid) {
      setIsSaving(false);
      setAlert({
        type: 'error',
        message: `Check-out (${cleanOut}) must be later than check-in (${cleanIn}) on the same day.`
      });
      return;
    }
    if (calc.salary === null) {
      setIsSaving(false);
      setAlert({
        type: 'error',
        message: `The Saturday/Sunday pay rates couldn't be loaded${payRatesError ? ` (${payRatesError.message})` : ''}, so this day can't be saved yet. Refresh the page and try again.`
      });
      return;
    }
    const { minutes, hours, salary } = calc;

    const docName = `${user.uid}_${selectedDay.dateKey}`;
    const payload = {
      userId: user.uid,
      date: selectedDay.dateKey,
      dayOfWeek: selectedDay.dayOfWeek,
      checkIn: cleanIn,
      checkOut: cleanOut,
      minutes: minutes,
      hours: hours,
      salary: salary,
      reason: reason,
      status: status,
      updatedAt: new Date().toISOString()
    };

    try {
      await setDoc(doc(db, 'attendance', docName), payload);
      await publishStats(payload);
      setIsSaving(false);
      setSelectedDay(null);
      setAlert({
        type: 'success',
        message: `Successfully saved log for ${selectedDay.dateNum} ${monthNames[currentMonth]}.`
      });
    } catch (error) {
      console.error("Error writing document to Firestore:", error);
      setIsSaving(false);
      setAlert({
        type: 'error',
        message: `Failed to save log: ${error.message || 'Permission denied or connection issue.'}`
      });
    }
  };

  // Publish the shareable, non-sensitive slice of this month's attendance.
  // Always recomputed from the full record set, so a retry or a double save
  // cannot inflate the counts. Never includes times, hours or salary.
  const publishStats = async (savedRecord) => {
    if (!user?.uid) return;
    const monthKey = format(new Date(), 'yyyy-MM');
    const records = [
      ...firestoreLogs.filter(r => r.date !== savedRecord.date),
      savedRecord
    ];
    const stats = computeMonthStats(records, monthKey);

    try {
      await setDoc(doc(db, 'publicStats', user.uid), {
        uid: user.uid,
        name: user.name,
        month: monthKey,
        ...stats,
        updatedAt: serverTimestamp()
      });
    } catch (error) {
      // Never let a stats failure surface as a failed attendance save
      console.error('Failed to publish public stats:', error);
    }
  };

  // Soft-delete attendance document: keep the document with zero hours and 'Day Off' status
  const handleDelete = async () => {
    if (!selectedDay) return;
    setIsSaving(true);
    const docId = selectedDay.docId || `${user.uid}_${selectedDay.dateKey}`;
    const payload = {
      userId: user.uid,
      date: selectedDay.dateKey,
      dayOfWeek: selectedDay.dayOfWeek,
      checkIn: '',
      checkOut: '',
      minutes: 0,
      hours: '0.00',
      salary: 0,
      reason: '',
      status: 'Day Off',
      updatedAt: new Date().toISOString()
    };
    try {
      await setDoc(doc(db, 'attendance', docId), payload);
      await publishStats(payload);
      setIsSaving(false);
      setSelectedDay(null);
      setAlert({
        type: 'success',
        message: `Cleared log for ${selectedDay.dateNum} ${monthNames[currentMonth]} (marked as Day Off).`
      });
    } catch (error) {
      console.error("Error clearing attendance document in Firestore:", error);
      setIsSaving(false);
      setAlert({
        type: 'error',
        message: `Failed to clear log: ${error.message || 'Permission denied or connection issue.'}`
      });
    }
  };

  // Calculate Aggregates
  const totalWorkedDays = daysList.filter(d => d.status === 'Present').length;
  // Sum integer minutes, then convert once - never sum hours strings.
  const totalWorkedMinutes = daysList.reduce((acc, d) => acc + d.minutes, 0);
  const totalHoursDecimal = formatDecimalHours(totalWorkedMinutes);
  // Null while a worked weekend day's pay is unknown (rates not loaded)
  const totalSalary = daysList.some(d => d.salary === null)
    ? null
    : daysList.reduce((acc, d) => acc + d.salary, 0);

  // Working days in the displayed month, and how many have already passed.
  // For a month other than the live one every working day counts as elapsed.
  // Weekdays, plus any weekend day the user actually logged.
  const workingDays = daysList.filter(d => !d.isWeekend || d.status === 'Present');
  const workingDaysInMonth = workingDays.length;
  const workingDaysElapsed = workingDays.filter(
    d => !realDateKey || d.dateKey <= realDateKey
  ).length;
  const attendanceRate = workingDaysElapsed > 0
    ? Math.min((totalWorkedDays / workingDaysElapsed) * 100, 100)
    : 0;

  // Streak is null for any month that isn't the current one — see computeStats
  const viewMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
  const currentStreak = computeMonthStats(firestoreLogs, viewMonthKey).currentStreak ?? 0;

  // Builds a month's timesheet in the browser and records the download in
  // monthlyReports, which also ends that month's banner and reminder emails.
  const exportMonth = async (monthKey) => {
    const [y, m] = monthKey.split('-').map(Number);
    // Only that month's records; the generator lays them out by week.
    const monthRecords = firestoreLogs.filter(
      l => typeof l.date === 'string' && l.date.startsWith(`${monthKey}-`)
    );

    try {
      // ExcelJS is ~900 kB; importing it on click keeps it out of first paint.
      const { generateTimesheet } = await import('../../utils/generateTimesheet');
      await generateTimesheet(new Date(y, m - 1, 1), monthRecords, user);
    } catch (err) {
      console.error('Timesheet export failed:', err);
      setAlert({ type: 'error', message: 'Could not build the timesheet. Please try again.' });
      return; // don't record a download that never happened
    }

    if (user?.uid) {
      try {
        await setDoc(doc(db, 'monthlyReports', `${user.uid}_${monthKey}`), {
          userId: user.uid,
          month: monthKey,
          format: 'xlsx',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.error("Failed to track monthly report export:", err);
      }
    }
  };

  // The month on screen
  const handleExportExcel = () => exportMonth(viewMonthKey);

  // Month-end reminder (last 3 days / first 7 days). Dismissal is remembered
  // per month and phase in localStorage, which may be unavailable.
  const banner = monthEndBanner({ today: new Date(), records: firestoreLogs, exportedMonths });
  const bannerDismissed = !!banner && (bannerDismissedKey === banner.dismissKey || (() => {
    try {
      return localStorage.getItem(banner.dismissKey) === '1';
    } catch {
      return false;
    }
  })());
  const dismissBanner = () => {
    try { localStorage.setItem(banner.dismissKey, '1'); } catch { /* not saved; hidden for this page view */ }
    setBannerDismissedKey(banner.dismissKey);
  };

  // Month navigation
  const handlePrevMonth = () => {
    setSelectedDay(null);
    if (currentMonth === 0) {
      setCurrentMonth(11);
      setCurrentYear(y => y - 1);
    } else {
      setCurrentMonth(m => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDay(null);
    if (currentMonth === 11) {
      setCurrentMonth(0);
      setCurrentYear(y => y + 1);
    } else {
      setCurrentMonth(m => m + 1);
    }
  };

  // ---- Week helpers -------------------------------------------------------
  const dayKey = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const mondayOf = (ref) => {
    const dow = ref.getDay();                 // 0 Sun .. 6 Sat
    const backToMonday = dow === 0 ? -6 : 1 - dow;
    return new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() + backToMonday);
  };

  const buildWeek = (start) =>
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((label, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const match = firestoreLogs.find(l => l.date === dayKey(d));
      const hours = minutesToHours(recordMinutes(match));
      return { label, value: hours, regular: Math.min(hours, 8), overtime: Math.max(hours - 8, 0) };
    });

  const nowRef = new Date();
  const thisMonday = mondayOf(nowRef);
  const lastMonday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7);

  const weekData = buildWeek(thisMonday);
  const lastWeekData = buildWeek(lastMonday);
  const weekTotal = weekData.reduce((a, d) => a + d.value, 0);
  const lastWeekTotal = lastWeekData.reduce((a, d) => a + d.value, 0);
  const todayLabel = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][nowRef.getDay()];

  // ---- Month pace ---------------------------------------------------------
  const monthLogs = firestoreLogs.filter(l => typeof l.date === 'string' && l.date.startsWith(viewMonthKey));

  const overtimeHours = monthLogs.reduce(
    (a, l) => a + Math.max(minutesToHours(recordMinutes(l)) - 8, 0), 0
  );

  const avgDayLength = totalWorkedDays > 0
    ? minutesToHours(totalWorkedMinutes) / totalWorkedDays
    : 0;

  // Mean check-in across the month, as a punctuality read-out.
  const avgStartTime = (() => {
    const mins = monthLogs
      .filter(l => typeof l.checkIn === 'string' && l.checkIn.includes(':'))
      .map(l => {
        const [h, m] = l.checkIn.split(':').map(Number);
        return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
      })
      .filter(v => v !== null);
    if (mins.length === 0) return null;
    const avg = Math.round(mins.reduce((a, b) => a + b, 0) / mins.length);
    return `${String(Math.floor(avg / 60)).padStart(2, '0')}:${String(avg % 60).padStart(2, '0')}`;
  })();

  const navigate = useNavigate();
  const location = useLocation();
  const [showDetailedCharts, setShowDetailedCharts] = useState(false);

  // Calendar grid built with date-fns over whole Sunday-first weeks
  const monthStart = startOfMonth(new Date(currentYear, currentMonth, 1));
  const calendarCells = eachDayOfInterval({
    start: startOfWeek(monthStart, { weekStartsOn: 0 }),   // 0 = Sunday
    end: endOfWeek(endOfMonth(monthStart), { weekStartsOn: 0 }),
  });

  // Look-up so a grid cell can find its attendance row by date key.
  const dayByKey = Object.fromEntries(daysList.map(d => [d.dateKey, d]));

  // Derived percentages for the 3 arc gauges & stepped breakdown
  const attendancePctRounded = Math.round(attendanceRate);
  const hoursProgressPct = Math.min(
    100,
    Math.round((parseFloat(totalHoursDecimal) / HOURS_TARGET) * 100)
  );
  const weekAdherencePct = Math.min(100, Math.round((weekTotal / 40) * 100));
  const weekDelta = weekTotal - lastWeekTotal;

  // Values displayed in gauges (with realistic visual arc positions even at start of month)
  const gauge1Val = workingDaysElapsed > 0 ? attendancePctRounded : 0;
  const gauge2Val = hoursProgressPct;
  const gauge3Val = weekAdherencePct;

  // Smooth 2.2s count-up animations for all dashboard numbers & stepped bars
  const animWorkedDays = useSmoothNumber(totalWorkedDays, 2200);
  const animMonthlyHours = useSmoothNumber(parseFloat(totalHoursDecimal) || 0, 2200);
  const animTotalSalary = useSmoothNumber(totalSalary ?? 0, 2200);
  const animGauge1 = useSmoothNumber(gauge1Val, 2200);
  const animGauge2 = useSmoothNumber(gauge2Val, 2200);
  const animGauge3 = useSmoothNumber(gauge3Val, 2200);
  const animBarFill = useSmoothNumber(100, 2200);

  const scrollToId = (id) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  // Sidebar "Attendance" links to /#attendance: bring the table into view
  useEffect(() => {
    if (location.hash !== '#attendance') return undefined;
    const t = setTimeout(() => {
      document.getElementById('section-attendance-overview')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
    return () => clearTimeout(t);
  }, [location.hash]);

  const firstName = (user?.name || '').trim().split(/\s+/)[0];
  const hour = today.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const staffIdCode = user?.uid
    ? `#PT-${String(user.uid).replace(/[^a-zA-Z0-9]/g, '').slice(0, 5).toUpperCase()}`
    : '—';

  return (
    <StaffShell
      title={firstName ? `${greeting}, ${firstName}` : greeting}
      subtitle={format(today, 'EEEE, d MMMM yyyy')}
      actions={
        <span className="hidden sm:inline-flex items-center gap-2 h-10 px-4 rounded-full bg-card border border-card-border shadow-card text-[12.5px] font-medium text-ink tabular-nums">
          <Clock className="w-4 h-4 text-muted" strokeWidth={1.9} />
          {timeString ? timeString.split(', ').pop() : '—'}
        </span>
      }
    >
      <div>

        {/* Toast */}
        {alert && (
          <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[999] w-[90%] max-w-md animate-fade-in-up">
            <div className={`flex items-start gap-3 p-4 rounded-2xl border bg-card shadow-pop ${
              alert.type === 'error'
                ? 'border-rose-200'
                : 'border-emerald-200'
            }`}>
              {alert.type === 'error'
                ? <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                : <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />}
              <div className="flex-1 text-left">
                <h4 className={`font-semibold text-xs uppercase tracking-wider mb-0.5 ${alert.type === 'error' ? 'text-rose-500' : 'text-emerald-600'}`}>
                  {alert.type === 'error' ? 'Error' : 'Success'}
                </h4>
                <p className="text-xs text-muted leading-relaxed">{alert.message}</p>
              </div>
              <button onClick={() => setAlert(null)} className="p-1 rounded-lg text-muted hover:text-ink cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* ---------------------------- SCROLL AREA ---------------------------- */}
        <div className="space-y-4">

          {/* Month-end reminder - see utils/monthEndReminder.js */}
          {banner && !bannerDismissed && (
            <MonthEndBanner
              banner={banner}
              onDownload={() => exportMonth(banner.month)}
              onOpenArchives={() => navigate('/archives')}
              onDismiss={dismissBanner}
            />
          )}

          {/* ============================ TOP ROW ============================ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">

            {/* ---- TOP-LEFT CARD: Staff details + 3 metrics ---- */}
            <div className="lg:col-span-4 bg-card rounded-3xl p-5 border border-card-border shadow-card flex flex-col">
              {/* Card Header */}
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[16px] font-medium text-ink tracking-tight">
                  Staff details
                </h3>
                <MonthNav
                  label={`${monthNames[currentMonth].slice(0, 3)} ${currentYear}`}
                  onPrev={handlePrevMonth}
                  onNext={handleNextMonth}
                />
              </div>

              {/* Who: photo or initials, name and role */}
              <div className="flex items-center gap-3.5 mt-5 min-w-0">
                <Avatar user={user} size={56} />
                <div className="min-w-0">
                  <h2 className="text-[18px] font-semibold text-ink tracking-tight leading-tight truncate" title={user?.name || undefined}>
                    {user?.name || '—'}
                  </h2>
                  <p className="text-[12px] text-muted mt-0.5 truncate">
                    {user?.jobTitle || 'IT Department'}
                  </p>
                </div>
              </div>

              <DetailRows
                className="mt-4 mb-5"
                rows={[
                  { icon: Hash, label: 'Staff ID', value: staffIdCode },
                  { icon: Wallet, label: 'Hourly rate', value: `Rs. ${hourlyRate}/hr` },
                  {
                    icon: CalendarDays,
                    label: 'Weekend rates',
                    value: payRates ? `Sat ${payRates.saturdayRate} · Sun ${payRates.sundayRate}` : '—',
                  },
                  { icon: Mail, label: 'Email', value: user?.email || '—' },
                ]}
              />

              {/* Bottom 3 Summary Columns with Blue, Orange, and Lime-Green Bars */}
              <div className="grid grid-cols-3 gap-4 mt-auto">
                <div>
                  <p className="text-[11px] text-muted mb-1 truncate">Worked Days</p>
                  <p className="text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums">
                    {Math.round(animWorkedDays).toLocaleString()}
                  </p>
                  <div className="h-[3px] w-full rounded-full bg-subtle overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue"
                      style={{ width: `${animBarFill}%` }}
                    />
                  </div>
                </div>

                <div>
                  <p className="text-[11px] text-muted mb-1 truncate">Monthly Hours</p>
                  <p
                    className="text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums"
                    title={`${formatDuration(totalWorkedMinutes)} (${totalHoursDecimal} decimal hours)`}
                  >
                    {animMonthlyHours.toFixed(2)}
                  </p>
                  <div className="h-[3px] w-full rounded-full bg-subtle overflow-hidden">
                    <div
                      className="h-full rounded-full bg-orange"
                      style={{ width: `${animBarFill}%` }}
                    />
                  </div>
                </div>

                <div>
                  <p className="text-[11px] text-muted mb-1 truncate">Total Earnings</p>
                  <p
                    className="text-[22px] xl:text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums truncate"
                    title={totalSalary === null
                      ? "Weekend pay rates couldn't be loaded"
                      : `Rs. ${totalSalary.toLocaleString()} · weekdays Rs. ${hourlyRate}/hr, Saturday Rs. ${payRates?.saturdayRate}/hr, Sunday Rs. ${payRates?.sundayRate}/hr`}
                  >
                    {totalSalary === null ? '—' : Math.round(animTotalSalary).toLocaleString()}
                  </p>
                  <div className="h-[3px] w-full rounded-full bg-subtle overflow-hidden">
                    <div
                      className="h-full rounded-full bg-lime"
                      style={{ width: `${animBarFill}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* ---- TOP-RIGHT AREA: 3 Sweeping Arc Gauges + Wide Stepped Breakdown ---- */}
            <div className="lg:col-span-8 flex flex-col gap-4">

              {/* 3 Arc Gauge Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <StatCard
                  tone={1}
                  label="Attendance Stability"
                  value={`${gauge1Val}%`}
                  numericValue={gauge1Val}
                  percentage={gauge1Val}
                  delta={`${totalWorkedDays}/${workingDaysElapsed}d`}
                  isDown={false}
                  onAction={() => scrollToId('section-calendar')}
                />
                <StatCard
                  tone={2}
                  label="Monthly Progress"
                  value={`${gauge2Val}%`}
                  numericValue={gauge2Val}
                  percentage={gauge2Val}
                  delta={`${Math.max(HOURS_TARGET - parseFloat(totalHoursDecimal), 0).toFixed(1)}h left`}
                  isDown={true}
                  onAction={() => setShowDetailedCharts((v) => !v)}
                />
                <StatCard
                  tone={3}
                  label="Weekly Adherence"
                  value={`${gauge3Val}%`}
                  numericValue={gauge3Val}
                  percentage={gauge3Val}
                  delta={`${weekDelta >= 0 ? '+' : ''}${weekDelta.toFixed(1)}h`}
                  isDown={false}
                  onAction={() => setShowDetailedCharts((v) => !v)}
                />
              </div>

              {/* Wide Stepped Demographics / Breakdown Card */}
              <div
                className="bg-card rounded-3xl p-5 border border-card-border shadow-card flex-1 flex flex-col justify-between min-h-[218px]"
              >
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div>
                    <h3 className="text-[16px] font-medium text-ink tracking-tight">
                      Attendance Demographics
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowDetailedCharts((v) => !v)}
                    title={showDetailedCharts ? 'Show stepped overview' : 'Show detailed weekly & monthly charts'}
                    className="w-8 h-8 rounded-[10px] bg-subtle hover:bg-hover text-ink-soft
                               flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <AlignJustify className="w-4 h-4" strokeWidth={1.8} />
                  </button>
                </div>

                {!showDetailedCharts ? (
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mt-auto pt-3">
                    {/* Bottom-left legend matching the reference image */}
                    <div className="space-y-2.5 text-[12px] text-ink-soft shrink-0 pb-1">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-blue" />
                        <span>Worked Days</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-orange" />
                        <span>Monthly Hours</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-lime" />
                        <span>Weekly Pace</span>
                      </div>
                    </div>

                    {/* 3 contiguous stepped gradient bars matching "Patient Demographics" */}
                    <div className="flex-1 grid grid-cols-3 items-end">
                      {/* Step 1: Blue */}
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5 text-[11px] text-ink-soft mb-1">
                          <span className="w-2 h-2 rounded-full bg-blue" />
                          <span className="truncate">
                            Worked: {totalWorkedDays}/{workingDaysElapsed || workingDaysInMonth}d
                          </span>
                        </div>
                        <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
                          {Math.round(animGauge1)}%
                        </span>
                        <div
                          className="w-full border-t-[3.5px] border-blue bg-gradient-to-b from-blue/40 via-blue/15 to-transparent"
                          style={{ height: `${Math.round((animBarFill / 100) * 42)}px` }}
                        />
                      </div>

                      {/* Step 2: Orange (Tallest middle step) */}
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5 text-[11px] text-ink-soft mb-1">
                          <span className="w-2 h-2 rounded-full bg-orange" />
                          <span className="truncate">
                            Hours: {totalHoursDecimal}h / {HOURS_TARGET}h
                          </span>
                        </div>
                        <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
                          {Math.round(animGauge2)}%
                        </span>
                        <div
                          className="w-full border-t-[3.5px] border-orange bg-gradient-to-b from-orange/40 via-orange/15 to-transparent"
                          style={{ height: `${Math.round((animBarFill / 100) * 88)}px` }}
                        />
                      </div>

                      {/* Step 3: Lime-Green */}
                      <div className="flex flex-col">
                        <div className="flex items-center gap-1.5 text-[11px] text-ink-soft mb-1">
                          <span className="w-2 h-2 rounded-full bg-lime" />
                          <span className="truncate">
                            Week: {weekTotal.toFixed(1)}h ({ currentStreak > 0 ? `${currentStreak}d streak` : `Avg ${avgDayLength.toFixed(1)}h` })
                          </span>
                        </div>
                        <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
                          {Math.round(animGauge3)}%
                        </span>
                        <div
                          className="w-full border-t-[3.5px] border-lime bg-gradient-to-b from-lime/40 via-lime/15 to-transparent"
                          style={{ height: `${Math.round((animBarFill / 100) * 26)}px` }}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <HoursChart
                      data={weekData}
                      weekTotal={weekTotal}
                      lastWeekTotal={lastWeekTotal}
                      todayLabel={todayLabel}
                    />
                    <MonthProgress
                      hoursLogged={parseFloat(totalHoursDecimal)}
                      target={HOURS_TARGET}
                      workingDaysElapsed={workingDaysElapsed}
                      workingDaysInMonth={workingDaysInMonth}
                      avgDayLength={avgDayLength}
                      avgStartTime={avgStartTime}
                      overtimeHours={overtimeHours}
                      monthLabel={`${monthNames[currentMonth]} ${currentYear}`}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ============================ BOTTOM ROW ============================ */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">

            {/* ---- BOTTOM-LEFT: Attendance Overview Table (8 cols) ---- */}
            <div id="section-attendance-overview" className="lg:col-span-8">
              <TopAttendance
                ranked={ranked}
                loading={teamLoading}
                error={teamError}
                currentUid={user?.uid}
                workingDaysElapsed={workingDaysElapsed}
                monthLabel={monthNames[currentMonth]}
                daysList={daysList}
                selectedDay={selectedDay}
                onSelectDay={handleSelectDay}
                onExportExcel={handleExportExcel}
              />
            </div>

            {/* ---- BOTTOM-RIGHT: Calendar + Record Editor (4 cols) ---- */}
            <div id="section-calendar" className="lg:col-span-4 space-y-4">
              <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card">
                {/* Calendar Header matching the reference image */}
                <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-[16px] font-medium text-ink tracking-tight">
                    Calendar
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handlePrevMonth}
                      aria-label="Previous month"
                      className="w-8 h-8 rounded-full bg-subtle text-ink flex items-center justify-center
                                 hover:bg-hover transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[12px] font-medium text-ink-soft min-w-[92px] text-center">
                      {monthNames[currentMonth]} {currentYear}
                    </span>
                    <button
                      onClick={handleNextMonth}
                      aria-label="Next month"
                      className="w-8 h-8 rounded-full bg-subtle text-ink flex items-center justify-center
                                 hover:bg-hover transition-colors cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Single-letter weekday header row: S M T W T F S */}
                <div className="grid grid-cols-7 gap-x-1 mb-2 text-center text-[11px] font-medium text-muted">
                  {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                    <div key={`${d}-${i}`}>{d}</div>
                  ))}
                </div>

                {/* Calendar Date Grid with Full Status Circle Highlights & Dots */}
                <div className="grid grid-cols-7 gap-x-1 gap-y-1.5 justify-items-center">
                  {calendarCells.map((cellDate) => {
                    const key = format(cellDate, 'yyyy-MM-dd');
                    const day = dayByKey[key];

                    // Overflow dates from previous/next month
                    if (!day) {
                      return (
                        <div key={key} className="flex flex-col items-center py-0.5 select-none">
                          <span className="w-8 h-8 flex items-center justify-center text-[12px] text-faint">
                            {cellDate.getDate()}
                          </span>
                          <span className="h-1" />
                        </div>
                      );
                    }

                    const worked = day.minutes > 0 || day.status === 'Present';
                    const isDayOff = day.status === 'Day Off';
                    const isToday = day.dateKey === realDateKey;
                    const isSelected = selectedDay && selectedDay.dateKey === day.dateKey;

                    const missed =
                      !worked &&
                      !isDayOff &&
                      !!realDateKey &&
                      day.dateKey <= realDateKey;

                    // Circle fill reflects attendance marking state; Today and Selected
                    // use offset rings so they never hide the underlying marking color.
                    let circleCls = 'text-ink-soft group-hover:bg-hover';
                    if (day.isWeekend && !worked && !isDayOff && !missed) {
                      circleCls = 'text-muted group-hover:bg-hover';
                    }
                    if (worked) {
                      circleCls = 'bg-cal-ok text-cal-ok-ink font-bold group-hover:brightness-110';
                    } else if (isDayOff) {
                      circleCls = 'bg-cal-off text-cal-off-ink font-bold group-hover:brightness-110';
                    } else if (missed) {
                      circleCls = 'bg-cal-miss text-cal-miss-ink font-bold group-hover:brightness-110';
                    }

                    // Today is a solid primary dot (its status stays in the
                    // marker below); the selected day gets a ring
                    if (isToday) {
                      circleCls = 'bg-primary text-on-primary font-semibold shadow-pop';
                    }
                    if (isSelected) {
                      circleCls += ' ring-2 ring-ink ring-offset-2 ring-offset-card scale-105';
                    }

                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleSelectDay(day)}
                        title={`${format(cellDate, 'EEEE d MMMM yyyy')} — ${
                          worked
                            ? `Logged (${formatDuration(day.minutes)} · ${day.hours} hrs)`
                            : isDayOff
                              ? 'Day Off'
                              : missed
                                ? 'Missed (not logged)'
                                : day.status
                        }`}
                        className="flex flex-col items-center py-0.5 cursor-pointer group"
                      >
                        <span
                          className={`w-9 h-9 rounded-full flex items-center justify-center text-[12px] transition-all ${circleCls}`}
                        >
                          {day.dateNum}
                        </span>

                        {/* Matching status indicator dot underneath */}
                        <span className="flex items-center justify-center gap-0.5 h-1.5 mt-1">
                          {isToday && worked && <span className="w-1.5 h-1.5 rounded-full bg-cal-ok" />}
                          {isToday && isDayOff && <span className="w-1.5 h-1.5 rounded-full bg-cal-off" />}
                          {isToday && missed && <span className="w-1.5 h-1.5 rounded-full bg-cal-miss" />}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Bottom Legend matching the highlighted states */}
                <div className="flex items-center justify-between flex-wrap gap-3 mt-4 pt-3 border-t border-line">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-soft">
                    <span className="w-2.5 h-2.5 rounded-full bg-cal-ok" />
                    Logged
                  </span>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-soft">
                    <span className="w-2.5 h-2.5 rounded-full bg-cal-off" />
                    Day Off
                  </span>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-soft">
                    <span className="w-2.5 h-2.5 rounded-full bg-cal-miss" />
                    Missed
                  </span>
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-soft">
                    <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                    Today
                  </span>
                </div>
              </div>

              {/* Record editor — expands smoothly under the calendar when a date is clicked */}
              <div
                id="attendance-editor-panel"
                className={`record-collapse ${selectedDay ? 'is-open' : ''}`}
              >
                <div className="record-collapse-inner">
                  {renderedDay && (
                    <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card">
                      <div className="flex justify-between items-start mb-4">
                        <div>
                          <h4 className="text-[15px] font-semibold text-ink">
                            {renderedDay.dateNum} {monthNames[currentMonth]} {currentYear}
                          </h4>
                          <p className="text-[11px] text-muted mt-0.5">
                            {renderedDay.dayOfWeek}day · {renderedDay.isWeekend ? 'Weekend' : 'Working day'}
                          </p>
                        </div>
                        <button
                          onClick={() => setSelectedDay(null)}
                          aria-label="Close record"
                          className="w-8 h-8 rounded-full bg-inset border border-line text-muted
                                     flex items-center justify-center hover:bg-hover transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <form onSubmit={handleSave} className="space-y-4">
                        <div className="flex items-center justify-between p-3 bg-inset rounded-2xl border border-card-border">
                          <div className="text-left">
                            <label className="text-xs font-medium text-ink block">Day off</label>
                            <p className="text-[10px] text-muted">Mark as a non-working day</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = status === 'Day Off' ? 'Present' : 'Day Off';
                              setStatus(next);
                              if (next === 'Day Off') { setInTime(''); setOutTime(''); }
                              else { setInTime('08:30'); setOutTime('17:30'); }
                            }}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors
                                        ${status === 'Day Off' ? 'bg-blue' : 'bg-subtle'}`}
                          >
                            <span className={`pointer-events-none inline-block h-4 w-4 mt-0.5 transform rounded-full bg-white
                                              transition duration-200 ${status === 'Day Off' ? 'translate-x-4.5' : 'translate-x-0.5'}`} />
                          </button>
                        </div>

                        <div className={`space-y-4 transition-opacity ${status === 'Day Off' ? 'opacity-40 pointer-events-none' : ''}`}>
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                              <label className="text-[10px] font-medium text-muted uppercase tracking-wider block">In</label>
                              <div className="relative">
                                <input
                                  type="text"
                                  value={inTime}
                                  onChange={handleInTimeChange}
                                  onKeyDown={(e) => handleTimeKeyDown(e, setInTime, inTime)}
                                  onBlur={handleInBlur}
                                  placeholder="08:30"
                                  disabled={status === 'Day Off'}
                                  className="w-full px-3 py-2 rounded-xl bg-inset border border-line text-ink text-xs font-mono
                                             focus:outline-none focus:border-primary transition-colors pr-8"
                                />
                                <Clock className="w-3.5 h-3.5 text-muted absolute right-3 top-2.5 pointer-events-none" />
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-[10px] font-medium text-muted uppercase tracking-wider block">Out</label>
                              <div className="relative">
                                <input
                                  type="text"
                                  value={outTime}
                                  onChange={handleOutTimeChange}
                                  onKeyDown={(e) => handleTimeKeyDown(e, setOutTime, outTime)}
                                  onBlur={handleOutBlur}
                                  placeholder="17:30"
                                  disabled={status === 'Day Off'}
                                  className="w-full px-3 py-2 rounded-xl bg-inset border border-line text-ink text-xs font-mono
                                             focus:outline-none focus:border-primary transition-colors pr-8"
                                />
                                <Clock className="w-3.5 h-3.5 text-muted absolute right-3 top-2.5 pointer-events-none" />
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {PRESETS.map(([pIn, pOut, label]) => (
                              <button
                                key={label}
                                type="button"
                                onClick={() => { setInTime(pIn); setOutTime(pOut); }}
                                disabled={status === 'Day Off'}
                                className="py-2 px-1.5 rounded-xl bg-inset border border-line text-[10px] text-muted
                                           hover:border-primary hover:text-ink transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-[10px] font-medium text-muted uppercase tracking-wider block">
                            {status === 'Day Off' ? 'Reason' : 'Task info'}
                          </label>
                          <input
                            type="text"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            placeholder={status === 'Day Off' ? 'e.g. Personal holiday' : 'e.g. Web development'}
                            className="w-full px-3 py-2.5 rounded-xl bg-inset border border-line text-ink text-xs
                                       focus:outline-none focus:border-primary transition-colors"
                          />
                        </div>

                        <div className="p-3 bg-inset rounded-2xl border border-line text-xs space-y-2">
                          <div className="flex justify-between text-muted">
                            <span>Hours</span>
                            <span className="font-mono font-semibold text-ink">
                              {(() => {
                                if (status === 'Day Off' || !inTime || !outTime) return '0h 0m (0.00 hrs)';
                                const c = calculateHoursAndSalary(inTime, outTime, renderedDay.dateKey);
                                return c.valid
                                  ? `${formatDuration(c.minutes)} (${c.hours} hrs)`
                                  : 'Out must be after in';
                              })()}
                            </span>
                          </div>
                          <div className="flex justify-between text-muted border-t border-line pt-2">
                            <span>
                              Day pay{' '}
                              <span className="text-[10px]">· {rateTextFor(renderedDay.dateKey)}</span>
                            </span>
                            <span className="font-mono font-semibold text-accent">
                              {(() => {
                                if (status === 'Day Off' || !inTime || !outTime) return 'Rs. 0.00';
                                const pay = calculateHoursAndSalary(inTime, outTime, renderedDay.dateKey).salary;
                                return pay === null
                                  ? '—'
                                  : `Rs. ${pay.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                              })()}
                            </span>
                          </div>
                        </div>

                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={isSaving}
                            className="flex-1 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-semibold
                                       hover:bg-primary-hover transition-colors cursor-pointer disabled:opacity-50
                                       flex items-center justify-center gap-1.5"
                          >
                            <Save className="w-3.5 h-3.5" />
                            {isSaving ? 'Saving...' : 'Save record'}
                          </button>

                          {(renderedDay.status === 'Present' || renderedDay.minutes > 0 || renderedDay.checkIn || renderedDay.checkOut || renderedDay.reason) && (
                            <button
                              type="button"
                              onClick={handleDelete}
                              disabled={isSaving}
                              title="Clear record (mark as Day Off)"
                              className="w-11 rounded-xl bg-inset border border-line text-rose-500
                                         flex items-center justify-center hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            </div>

          </div>

        </div>
      </div>
    </StaffShell>
  );
};

export default Dashboard;
