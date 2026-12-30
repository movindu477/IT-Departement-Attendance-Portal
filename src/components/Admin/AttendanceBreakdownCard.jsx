import React, { useMemo } from 'react';
import { daysInMonth, weekdayIndexOf, isWeekendIndex } from '../../utils/calendarUtils';
import { useSmoothNumber } from '../../hooks/useSmoothNumber';
import { recordMinutes, minutesToHours } from '../../utils/hours';

/**
 * "Patient Demographics" equivalent on the Admin dashboard - stepped gradient
 * skyline breakdown of Weekday attendance, Weekend attendance, and Unlogged
 * days with smooth 2.2s count-up and bar growth animations.
 */
function computeBreakdown(staff, monthDate) {
  const days = daysInMonth(monthDate);
  let weekdayPresent = 0;
  let weekendPresent = 0;

  staff.forEach(s => {
    const byDate = new Map((s.records || []).map(r => [r.date, r]));
    days.forEach(dateKey => {
      const rec = byDate.get(dateKey);
      const hours = minutesToHours(recordMinutes(rec));
      if (hours <= 0) return;
      if (isWeekendIndex(weekdayIndexOf(dateKey))) weekendPresent++;
      else weekdayPresent++;
    });
  });

  const totalSlots = staff.length * days.length;
  const remaining = Math.max(0, totalSlots - weekdayPresent - weekendPresent);

  return { weekdayPresent, weekendPresent, remaining, totalSlots };
}

const AttendanceBreakdownCard = ({ staff, monthDate }) => {
  const { weekdayPresent, weekendPresent, remaining, totalSlots } = useMemo(
    () => computeBreakdown(staff, monthDate),
    [staff, monthDate]
  );

  const pct = n => (totalSlots > 0 ? Math.round((n / totalSlots) * 100) : 0);

  const animWeekday = useSmoothNumber(pct(weekdayPresent), 2200);
  const animWeekend = useSmoothNumber(pct(weekendPresent), 2200);
  const animRemaining = useSmoothNumber(pct(remaining), 2200);
  const animBarFill = useSmoothNumber(100, 2200);

  return (
    <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card flex flex-col justify-between min-h-[218px] h-full">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="text-[16px] font-medium text-ink tracking-tight">
          Staff Demographics
        </h3>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 mt-auto pt-3">
        {/* Bottom-left legend matching the reference image */}
        <div className="space-y-2.5 text-[12px] text-ink-soft shrink-0 pb-1">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-blue" />
            <span>Weekday</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-orange" />
            <span>No Entry</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-lime" />
            <span>Weekend</span>
          </div>
        </div>

        {/* 3 contiguous stepped gradient bars matching "Patient Demographics" */}
        <div className="flex-1 grid grid-cols-3 items-end">
          {/* Step 1: Blue (Weekday) */}
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-soft mb-1">
              <span className="w-2 h-2 rounded-full bg-blue" />
              <span className="truncate">Weekday: {weekdayPresent}d</span>
            </div>
            <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
              {Math.round(animWeekday)}%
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
              <span className="truncate">No Entry: {remaining}d</span>
            </div>
            <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
              {Math.round(animRemaining)}%
            </span>
            <div
              className="w-full border-t-[3.5px] border-orange bg-gradient-to-b from-orange/40 via-orange/15 to-transparent"
              style={{ height: `${Math.round((animBarFill / 100) * 88)}px` }}
            />
          </div>

          {/* Step 3: Lime-Green (Weekend) */}
          <div className="flex flex-col">
            <div className="flex items-center gap-1.5 text-[11px] text-ink-soft mb-1">
              <span className="w-2 h-2 rounded-full bg-lime" />
              <span className="truncate">Weekend: {weekendPresent}d</span>
            </div>
            <span className="text-[24px] font-normal text-ink leading-none mb-2.5 tabular-nums">
              {Math.round(animWeekend)}%
            </span>
            <div
              className="w-full border-t-[3.5px] border-lime bg-gradient-to-b from-lime/40 via-lime/15 to-transparent"
              style={{ height: `${Math.round((animBarFill / 100) * 26)}px` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default AttendanceBreakdownCard;
