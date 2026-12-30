import React from 'react';
import { format } from 'date-fns';
import { Mail, ShieldCheck, Clock, Wallet } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSmoothNumber } from '../../hooks/useSmoothNumber';
import Avatar from '../Layout/Avatar';
import DetailRows from '../Layout/DetailRows';
import MonthNav from '../Layout/MonthNav';

const TeamOverviewCard = ({ totals, online, adminEmail, loading, monthDate, shiftMonth }) => {
  const { user } = useAuth();
  const staffCount = totals?.staffCount ?? 0;
  const daysPresent = totals?.daysPresent ?? 0;
  const onlineCount = online?.length ?? 0;

  const animStaff = useSmoothNumber(loading ? 0 : staffCount, 2200);
  const animDays = useSmoothNumber(loading ? 0 : daysPresent, 2200);
  const animOnline = useSmoothNumber(onlineCount, 2200);
  const animBarFill = useSmoothNumber(100, 2200);

  return (
    <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card flex flex-col h-full">
      {/* Card Header */}
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[16px] font-medium text-ink tracking-tight">
          Team details
        </h3>
        {shiftMonth && monthDate && (
          <MonthNav
            label={format(monthDate, 'MMM yyyy')}
            onPrev={() => shiftMonth(-1)}
            onNext={() => shiftMonth(1)}
          />
        )}
      </div>

      {/* Who: the signed-in admin */}
      <div className="flex items-center gap-3.5 mt-5 min-w-0">
        <Avatar user={user} size={56} />
        <div className="min-w-0">
          <h4 className="text-[18px] font-semibold text-ink tracking-tight leading-tight truncate" title={user?.name || undefined}>
            {user?.name || '—'}
          </h4>
          <p className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary text-on-primary text-[10.5px] font-medium">
            <ShieldCheck className="w-3 h-3" aria-hidden="true" />
            Administrator
          </p>
        </div>
      </div>

      <DetailRows
        className="mt-4 mb-5"
        rows={[
          { icon: Clock, label: 'Hours logged', value: loading || !totals ? '—' : `${totals.totalHours.toFixed(2)}h` },
          { icon: Wallet, label: 'Est. payroll', value: loading || !totals ? '—' : `Rs. ${Math.round(totals.estPay).toLocaleString()}` },
          { icon: Mail, label: 'Email', value: adminEmail || '—' },
        ]}
      />

      {/* Bottom 3 Summary Columns with Blue, Orange, and Lime-Green Bars */}
      <div className="grid grid-cols-3 gap-4 mt-auto">
        <div>
          <p className="text-[11px] text-muted mb-1 truncate">Total Staff</p>
          <p className="text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums">
            {Math.round(animStaff).toLocaleString()}
          </p>
          <div className="h-[3px] w-full rounded-full bg-subtle overflow-hidden">
            <div
              className="h-full rounded-full bg-blue"
              style={{ width: `${animBarFill}%` }}
            />
          </div>
        </div>

        <div>
          <p className="text-[11px] text-muted mb-1 truncate">Days Present</p>
          <p className="text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums">
            {Math.round(animDays).toLocaleString()}
          </p>
          <div className="h-[3px] w-full rounded-full bg-subtle overflow-hidden">
            <div
              className="h-full rounded-full bg-orange"
              style={{ width: `${animBarFill}%` }}
            />
          </div>
        </div>

        <div>
          <p className="text-[11px] text-muted mb-1 truncate">Online Now</p>
          <p className="text-[25px] font-normal text-ink tracking-tight leading-none mb-2.5 tabular-nums">
            {Math.round(animOnline).toLocaleString()}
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
  );
};

export default TeamOverviewCard;
