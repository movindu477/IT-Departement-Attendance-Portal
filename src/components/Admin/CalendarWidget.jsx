import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, CalendarCheck2 } from 'lucide-react';
import { daysInMonth, weekdayIndexOf, weekdayLabelOf } from '../../utils/calendarUtils';
import Avatar from '../Layout/Avatar';
import { recordMinutes, minutesToHours } from '../../utils/hours';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const pad = n => String(n).padStart(2, '0');
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function buildDayMeta(staff, monthDate) {
  const days = daysInMonth(monthDate);
  const today = todayKey();
  const meta = {};

  days.forEach(dateKey => {
    const entries = [];
    let present = 0;
    let dayOffCount = 0;
    let weekendWorked = false;
    const dow = weekdayIndexOf(dateKey);
    const isWeekend = dow === 0 || dow === 6;

    staff.forEach(s => {
      const rec = (s.records || []).find(r => r.date === dateKey);
      if (!rec) return;

      const hours = minutesToHours(recordMinutes(rec));
      const isDayOff =
        hours === 0 &&
        Boolean(rec.isDayOff || rec.status === 'Day Off' || rec.status === 'Leave' || rec.reason);

      if (hours > 0 || isDayOff || rec.checkIn) {
        if (hours > 0) {
          present++;
          if (isWeekend) weekendWorked = true;
        } else {
          dayOffCount++;
        }

        entries.push({
          staff: s,
          record: rec,
          hours,
          checkIn: rec.checkIn || '',
          checkOut: rec.checkOut || '',
          status: hours > 0 ? (isWeekend ? 'Weekend' : rec.status || 'Present') : (rec.status || 'Day Off'),
          reason: rec.reason || '',
          isDayOff: hours === 0,
        });
      }
    });

    const isPast = dateKey <= today;
    meta[dateKey] = {
      entries,
      presentCount: present,
      dayOffCount,
      logged: present > 0,
      hasDayOff: dayOffCount > 0,
      fullAttendance: staff.length > 0 && present === staff.length,
      weekendWorked,
      missed: isPast && staff.length > 0 && entries.length === 0 && !isWeekend,
    };
  });

  return meta;
}

function formatReadableDate(dateKey) {
  if (!dateKey) return '';
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = weekdayLabelOf(dateKey);
  return `${dow}, ${SHORT_MONTHS[(m || 1) - 1]} ${d}, ${y}`;
}

const CalendarWidget = ({ monthDate, shiftMonth, staff }) => {
  const dayMeta = useMemo(() => buildDayMeta(staff, monthDate), [staff, monthDate]);
  const allMonthDays = useMemo(() => daysInMonth(monthDate), [monthDate]);
  const today = todayKey();

  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const monthPrefix = `${year}-${pad(month + 1)}`;

  // Pick a smart default date in the month: today if marked, or latest day with markings, or today/1st
  const defaultDateForMonth = useMemo(() => {
    const markedDays = allMonthDays.filter(dk => (dayMeta[dk]?.entries?.length || 0) > 0);
    if (today.startsWith(monthPrefix) && dayMeta[today]?.entries?.length > 0) {
      return today;
    }
    if (markedDays.length > 0) {
      return markedDays[markedDays.length - 1];
    }
    if (today.startsWith(monthPrefix)) {
      return today;
    }
    return `${monthPrefix}-01`;
  }, [allMonthDays, dayMeta, monthPrefix, today]);

  const [selectedDate, setSelectedDate] = useState(defaultDateForMonth);

  useEffect(() => {
    setSelectedDate(prev => {
      if (!prev || !prev.startsWith(monthPrefix)) {
        return defaultDateForMonth;
      }
      return defaultDateForMonth || prev;
    });
  }, [monthPrefix, defaultDateForMonth]);

  const stepSelectedDay = (delta) => {
    const idx = allMonthDays.indexOf(selectedDate);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx >= 0 && nextIdx < allMonthDays.length) {
      setSelectedDate(allMonthDays[nextIdx]);
    }
  };

  const firstDow = new Date(year, month, 1).getDay();
  const count = new Date(year, month + 1, 0).getDate();

  const cells = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: count }, (_, i) => i + 1),
  ];

  const selectedMeta = dayMeta[selectedDate] || { entries: [], presentCount: 0, dayOffCount: 0 };
  const selectedEntries = selectedMeta.entries || [];

  return (
    <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card h-full flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 mb-3.5">
        <div>
          <h3 className="text-[16px] font-medium text-ink tracking-tight">Calendar</h3>
          <p className="text-[10.5px] text-muted">Click any date to inspect staff markings</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => shiftMonth(-1)}
            aria-label="Previous month"
            className="w-8 h-8 rounded-full bg-subtle text-ink flex items-center justify-center hover:bg-hover transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="text-[12px] font-medium text-ink-soft min-w-[92px] text-center">
            {MONTHS[month]} {year}
          </span>
          <button
            onClick={() => shiftMonth(1)}
            aria-label="Next month"
            className="w-8 h-8 rounded-full bg-subtle text-ink flex items-center justify-center hover:bg-hover transition-colors cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Day of week headers */}
      <div className="grid grid-cols-7 gap-x-1 mb-1.5 text-center text-[11px] font-medium text-muted">
        {DOW.map((d, i) => (
          <div key={`${d}-${i}`}>{d}</div>
        ))}
      </div>

      {/* Interactive Date Grid */}
      <div className="grid grid-cols-7 gap-x-1 gap-y-1 justify-items-center">
        {cells.map((d, i) => {
          if (d === null) {
            return <span key={`e-${i}`} className="w-9 h-9" />;
          }
          const dateKey = `${year}-${pad(month + 1)}-${pad(d)}`;
          const meta = dayMeta[dateKey] || {};
          const isToday = dateKey === today;
          const isSelected = dateKey === selectedDate;
          const totalMarked = meta.entries?.length || 0;

          let circleCls = 'text-ink-soft hover:bg-hover';
          if (meta.logged) {
            circleCls = 'bg-cal-ok text-cal-ok-ink font-bold';
          } else if (meta.hasDayOff || meta.weekendWorked) {
            circleCls = 'bg-cal-off text-cal-off-ink font-bold';
          } else if (meta.missed) {
            circleCls = 'bg-cal-miss text-cal-miss-ink font-bold';
          }

          // Today: solid primary dot. Selected: ring.
          if (isToday) circleCls = 'bg-primary text-on-primary font-semibold shadow-pop';
          if (isSelected) circleCls += ' ring-2 ring-ink ring-offset-2 ring-offset-card';

          return (
            <button
              key={dateKey}
              type="button"
              onClick={() => setSelectedDate(dateKey)}
              title={
                totalMarked > 0
                  ? `${totalMarked} staff marked on ${formatReadableDate(dateKey)}`
                  : formatReadableDate(dateKey)
              }
              className="flex flex-col items-center py-0.5 cursor-pointer group focus:outline-none"
            >
              <span
                className={`w-9 h-9 rounded-full flex items-center justify-center text-[12px] transition-all ${circleCls}`}
              >
                {d}
              </span>
              <span className="flex items-center justify-center gap-0.5 h-1.5 mt-1">
                {isToday && meta.logged && <span className="w-1.5 h-1.5 rounded-full bg-cal-ok" />}
                {isToday && meta.hasDayOff && <span className="w-1.5 h-1.5 rounded-full bg-cal-off" />}
                {isToday && meta.missed && <span className="w-1.5 h-1.5 rounded-full bg-cal-miss" />}
              </span>
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex items-center justify-between flex-wrap gap-2 mt-3 pt-2.5 border-t border-line">
        <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-ink-soft">
          <span className="w-2.5 h-2.5 rounded-full bg-cal-ok" /> Logged
        </span>
        <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-ink-soft">
          <span className="w-2.5 h-2.5 rounded-full bg-cal-off" /> Day Off
        </span>
        <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-ink-soft">
          <span className="w-2.5 h-2.5 rounded-full bg-cal-miss" /> Missed
        </span>
        <span className="flex items-center gap-1.5 text-[10.5px] font-medium text-ink-soft">
          <span className="w-2.5 h-2.5 rounded-full bg-primary" /> Today
        </span>
      </div>

      {/* Day-by-Day Marked Users Inspector */}
      <div className="mt-3 pt-3 border-t border-line flex-1 flex flex-col min-h-[150px]">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <CalendarCheck2 className="w-3.5 h-3.5 text-accent shrink-0" />
            <span className="text-[12px] font-semibold text-ink truncate">
              {formatReadableDate(selectedDate)}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="px-2 py-0.5 rounded-[6px] bg-accent-soft text-accent text-[10.5px] font-semibold">
              {selectedEntries.length} {selectedEntries.length === 1 ? 'User' : 'Users'} Marked
            </span>
            <button
              type="button"
              onClick={() => stepSelectedDay(-1)}
              disabled={allMonthDays.indexOf(selectedDate) <= 0}
              title="Previous day"
              className="w-5 h-5 rounded-md bg-inset hover:bg-hover text-ink-soft flex items-center justify-center disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => stepSelectedDay(1)}
              disabled={allMonthDays.indexOf(selectedDate) >= allMonthDays.length - 1}
              title="Next day"
              className="w-5 h-5 rounded-md bg-inset hover:bg-hover text-ink-soft flex items-center justify-center disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {selectedEntries.length === 0 ? (
          <div className="flex-1 rounded-[12px] bg-inset border border-card-border px-3 py-4 flex flex-col items-center justify-center text-center">
            <p className="text-[11.5px] font-medium text-muted">
              No users marked attendance on this date
            </p>
            <p className="text-[10.5px] text-muted mt-0.5">
              Select a highlighted green or amber date above to view staff logs.
            </p>
          </div>
        ) : (
          <div className="space-y-1.5 max-h-[175px] overflow-y-auto pr-0.5">
            {selectedEntries.map(item => (
              <div
                key={item.staff.uid}
                className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-[12px] bg-inset border border-card-border shadow-card"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar user={item.staff} size={32} />
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-ink truncate leading-tight">
                      {item.staff.name}
                    </p>
                    <p className="text-[10.5px] text-muted flex items-center gap-1 truncate mt-0.5">
                      <Clock className="w-2.5 h-2.5 text-accent shrink-0" />
                      {item.checkIn
                        ? `${item.checkIn}${item.checkOut ? ` – ${item.checkOut}` : ' (Active)'}`
                        : item.reason || item.status}
                    </p>
                  </div>
                </div>

                <span
                  className={`shrink-0 px-2.5 py-1 rounded-[7px] text-[10.5px] font-semibold tabular-nums ${item.hours > 0
                      ? 'bg-emerald-500/15 text-emerald-700'
                      : 'bg-amber-500/15 text-amber-700'
                    }`}
                >
                  {item.hours > 0 ? `${item.hours.toFixed(1)}h` : item.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default CalendarWidget;
