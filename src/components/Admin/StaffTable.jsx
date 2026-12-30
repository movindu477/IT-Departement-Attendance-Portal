import React, { useMemo, useState } from 'react';
import { ChevronRight, Download, AlertCircle, Search } from 'lucide-react';
import Avatar from '../Layout/Avatar';
import { daysInMonth, weekdayIndexOf, weekdayLabelOf, isWeekendIndex } from '../../utils/calendarUtils';
import { recordMinutes, minutesToHours, formatDuration } from '../../utils/hours';

const BADGE_TONE = {
  green: 'bg-ok-soft text-emerald-700',
  violet: 'bg-warn-soft text-warn',
  blue: 'bg-subtle text-ink-soft',
  gray: 'bg-subtle text-muted',
};

function dayState(dateKey, record) {
  const weekend = isWeekendIndex(weekdayIndexOf(dateKey));
  const minutes = recordMinutes(record);
  const hours = minutesToHours(minutes);
  const checkIn = record?.checkIn || '';
  const checkOut = record?.checkOut || '';
  const unclosed = !!checkIn && !checkOut;

  let badge;
  let muted = false;

  if (!record) {
    muted = true;
    badge = { label: weekend ? 'Weekend' : 'No entry', tone: 'gray' };
  } else if (hours > 0) {
    badge = weekend ? { label: 'Weekend', tone: 'violet' } : { label: record.status || 'Present', tone: 'green' };
  } else {
    badge = { label: record.status || 'Day off', tone: 'blue' };
  }

  return { weekend, minutes, hours, checkIn, checkOut, unclosed, badge, muted, remarks: record?.reason || '' };
}

const DailyDetailPanel = ({ staff, monthDate }) => {
  const days = useMemo(() => daysInMonth(monthDate), [monthDate]);
  const byDate = useMemo(() => new Map((staff.records || []).map(r => [r.date, r])), [staff.records]);
  const hasAnyRecord = (staff.records || []).length > 0;

  return (
    <div className="bg-inset border-t border-line px-5 py-4">
      {staff.statsMismatch && (
        <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-3 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          <span>
            Consistency mismatch: <code>publicStats</code> reports {staff.claimedDaysPresent} worked day(s) for {staff.name},
            but only {staff.daysPresent} worked-day record(s) exist in Firestore.
          </span>
        </p>
      )}
      {!hasAnyRecord && !staff.statsMismatch && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
          Nothing submitted for {staff.name} this month — every day below is unlogged.
        </p>
      )}

      <div className="overflow-x-auto rounded-xl border border-line bg-inset">
        <table className="w-full text-left border-collapse min-w-[520px]">
          <thead>
            <tr className="text-[10px] text-muted font-semibold uppercase tracking-wider border-b border-line">
              <th className="px-4 py-2.5">Date</th>
              <th className="px-3 py-2.5">Day</th>
              <th className="px-3 py-2.5">In</th>
              <th className="px-3 py-2.5">Out</th>
              <th className="px-3 py-2.5 text-right">Hours</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-4 py-2.5">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {days.map(dateKey => {
              const record = byDate.get(dateKey);
              const s = dayState(dateKey, record);
              const dateNum = Number(dateKey.slice(-2));

              return (
                <tr
                  key={dateKey}
                  className={`text-[12px] ${s.muted ? 'text-faint' : 'text-ink-soft'} ${s.weekend && s.hours > 0 ? 'bg-amber-50/40' : ''}`}
                >
                  <td className="px-4 py-2 font-medium">{dateNum}</td>
                  <td className="px-3 py-2">{weekdayLabelOf(dateKey)}</td>
                  <td className="px-3 py-2 font-mono">{s.checkIn || '—'}</td>
                  <td className="px-3 py-2 font-mono">
                    <span className="inline-flex items-center gap-1">
                      {s.checkOut || '—'}
                      {s.unclosed && (
                        <AlertCircle className="w-3 h-3 text-amber-500" aria-label="Unclosed entry" />
                      )}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono" title={s.minutes > 0 ? formatDuration(s.minutes) : undefined}>{s.hours > 0 ? s.hours.toFixed(2) : ''}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-medium ${BADGE_TONE[s.badge.tone]}`}>
                      {s.badge.label}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-muted max-w-[180px] truncate" title={s.remarks || undefined}>
                    {s.remarks || '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="text-[12px] border-t border-line bg-inset">
              <td colSpan={4} className="px-4 py-2 font-semibold text-ink">Total</td>
              <td className="px-3 py-2 text-right font-mono font-semibold text-ink">
                {staff.totalHours.toFixed(2)}
              </td>
              <td colSpan={2} className="px-4 py-2 text-[11px] text-muted">
                {staff.weekdayHours.toFixed(2)}h weekday at Rs. {staff.weekdayRate}/hr
                {' · '}{staff.saturdayHours.toFixed(2)}h Saturday at Rs. {staff.saturdayRate}/hr
                {' · '}{staff.sundayHours.toFixed(2)}h Sunday at Rs. {staff.sundayRate}/hr
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

const StaffRow = ({ staff, index, monthDate, onExport }) => {
  const [expanded, setExpanded] = useState(false);

  const toggle = () => setExpanded(e => !e);
  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  };

  const status = staff.statsMismatch
    ? { label: `Mismatch (${staff.daysPresent}/${staff.claimedDaysPresent}d)`, tone: 'bg-rose-100 text-rose-700' }
    : staff.daysPresent > 0
      ? { label: 'Active', tone: 'bg-ok-soft text-emerald-700' }
      : { label: 'No activity', tone: 'bg-warn-soft text-warn' };

  return (
    <>
      <tr
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={toggle}
        onKeyDown={onKeyDown}
        className="text-[12.5px] text-ink cursor-pointer hover:bg-hover transition-colors outline-none focus-visible:bg-hover"
      >
        <td className="py-3 pl-1 pr-2 w-8">
          <ChevronRight className={`w-3.5 h-3.5 text-muted transition-transform ${expanded ? 'rotate-90' : ''}`} />
        </td>
        <td className="hidden md:table-cell py-3 px-2 text-ink-soft tabular-nums">{String(index + 1).padStart(2, '0')}</td>
        <td className="py-3 px-2 max-w-0 w-full md:max-w-none md:w-auto">
          <div className="flex items-center gap-3 min-w-0">
            <Avatar user={staff} size={36} />
            <div className="min-w-0">
              <p className="text-ink font-medium text-[13px] truncate">{staff.name || '—'}</p>
              <p className="text-[10.5px] text-muted truncate">
                {staff.jobTitle || '—'}
              </p>
            </div>
          </div>
        </td>
        <td className="hidden md:table-cell py-3 px-3 text-right text-ink-soft tabular-nums">{staff.daysPresent}</td>
        <td className="hidden sm:table-cell py-3 px-3 text-right text-ink font-medium tabular-nums whitespace-nowrap">{staff.totalHours.toFixed(2)}</td>
        <td className="py-3 px-3 text-right text-accent font-semibold tabular-nums whitespace-nowrap">
          <span title={`Weekdays Rs. ${staff.weekdayRate}/hr, Saturday Rs. ${staff.saturdayRate}/hr, Sunday Rs. ${staff.sundayRate}/hr`}>
            Rs. {staff.estPay.toLocaleString(undefined, { maximumFractionDigits: 0 })}
          </span>
        </td>
        <td className="hidden md:table-cell py-3 px-3">
          <span className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap ${status.tone}`}>
            {status.label}
          </span>
        </td>
        <td className="py-3 pl-2 pr-1 text-right w-10">
          <button
            type="button"
            title={`Export ${staff.name}'s sheet`}
            onClick={(e) => { e.stopPropagation(); onExport(staff); }}
            className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-hover transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </td>
      </tr>

      {expanded && (
        <tr>
          <td colSpan={8} className="p-0">
            <DailyDetailPanel staff={staff} monthDate={monthDate} />
          </td>
        </tr>
      )}
    </>
  );
};

const StaffTable = ({ staff, totals, monthDate, monthKey }) => {
  const [search, setSearch] = useState('');
  const money = n => `Rs. ${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

  const visible = useMemo(() => {
    if (!search.trim()) return staff;
    const q = search.trim().toLowerCase();
    return staff.filter(s => s.name.toLowerCase().includes(q));
  }, [staff, search]);

  const visibleTotals = useMemo(() => visible.reduce((acc, s) => ({
    daysPresent: acc.daysPresent + s.daysPresent,
    weekdayHours: acc.weekdayHours + s.weekdayHours,
    weekendHours: acc.weekendHours + s.weekendHours,
    totalHours: acc.totalHours + s.totalHours,
    estPay: acc.estPay + s.estPay,
  }), { daysPresent: 0, weekdayHours: 0, weekendHours: 0, totalHours: 0, estPay: 0 }), [visible]);

  const handleExport = async (member) => {
    const { generateTimesheet } = await import('../../utils/generateTimesheet');
    await generateTimesheet(monthDate, member.records, member);
  };

  return (
    <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card overflow-hidden">
      <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
        <div>
          <h3 className="text-[16px] font-medium text-ink tracking-tight">Staff Overview</h3>
          <p className="text-[11.5px] text-muted mt-0.5">
            Manage and monitor all staff attendance profiles from a single dashboard.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search staff..."
              className="pl-8 pr-3 py-2 rounded-[12px] bg-subtle text-[12px] text-ink
                         placeholder:text-faint focus:outline-none focus:bg-card w-44 transition-colors"
            />
          </div>
        </div>
      </div>

      {staff.some(s => s.statsMismatch) && (
        <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11.5px] text-rose-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          <span>
            <strong>Record mismatch:</strong>{' '}
            {staff
              .filter(s => s.statsMismatch)
              .map(s => `${s.name} (${s.daysPresent} found vs ${s.claimedDaysPresent} in publicStats)`)
              .join(', ')}
            .
          </span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse md:min-w-[700px]">
          <thead>
            <tr className="text-[11px] text-muted font-normal border-b border-line">
              <th className="py-2.5 pl-1 pr-2 w-8" />
              <th className="hidden md:table-cell py-2.5 px-2 font-normal">No</th>
              <th className="py-2.5 px-2 font-normal">Name</th>
              <th className="hidden md:table-cell py-2.5 px-3 font-normal text-right">Days present</th>
              <th className="hidden sm:table-cell py-2.5 px-3 font-normal text-right whitespace-nowrap">Total hrs</th>
              <th className="py-2.5 px-3 font-normal text-right whitespace-nowrap">Est. pay</th>
              <th className="hidden md:table-cell py-2.5 px-3 font-normal">Status</th>
              <th className="py-2.5 pl-2 pr-1 font-normal text-right w-10"><span className="sr-only md:not-sr-only">Action</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {visible.map((s, i) => (
              <StaffRow key={`${monthKey}-${s.uid}`} staff={s} index={i} monthDate={monthDate} onExport={handleExport} />
            ))}

            {visible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-5 py-10 text-center text-muted text-xs">
                  No staff attendance for this month yet.
                </td>
              </tr>
            )}
          </tbody>
          {totals && visible.length > 0 && (
            <tfoot>
              <tr className="text-[12.5px] border-t border-line">
                <td colSpan={2} className="md:hidden py-3 px-2 text-ink font-semibold">Total</td>
                <td colSpan={3} className="hidden md:table-cell py-3 px-2 text-ink font-semibold">Total</td>
                <td className="hidden md:table-cell py-3 px-3 text-right text-ink font-semibold tabular-nums">{visibleTotals.daysPresent}</td>
                <td className="hidden sm:table-cell py-3 px-3 text-right text-ink font-semibold tabular-nums">{visibleTotals.totalHours.toFixed(2)}</td>
                <td className="py-3 px-3 text-right text-accent font-bold tabular-nums whitespace-nowrap">{money(visibleTotals.estPay)}</td>
                <td className="hidden md:table-cell py-3 px-2" />
                <td className="py-3 px-2" />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
};

export default StaffTable;
