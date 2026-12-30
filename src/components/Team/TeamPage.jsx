import React from 'react';
import { Navigate } from 'react-router-dom';
import { format } from 'date-fns';
import { Flame, CalendarCheck, AlertCircle, Clock3 } from 'lucide-react';
import { useTeam } from '../../hooks/useTeam';
import { useAuth } from '../../context/AuthContext';
import Avatar from '../Layout/Avatar';
import StaffShell from '../Layout/StaffShell';

const Stat = ({ icon: Icon, tone, value, label }) => (
  <div className="rounded-2xl bg-inset px-3 py-2.5 min-w-0">
    <div className="flex items-center gap-1.5 text-[10.5px] text-muted">
      <Icon className={`w-3.5 h-3.5 shrink-0 ${tone}`} strokeWidth={1.9} />
      <span className="truncate">{label}</span>
    </div>
    <p className="mt-1 text-[16px] font-semibold text-ink tabular-nums truncate">{value}</p>
  </div>
);

const TeamMemberCard = ({ member, isSelf }) => {
  const { stats } = member;

  return (
    <div className="p-5 rounded-3xl bg-card border border-card-border shadow-card flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="relative shrink-0">
          <Avatar user={member} size={52} />
          <span
            className={`absolute bottom-0.5 right-0.5 w-3 h-3 rounded-full border-2 border-card ${
              member.isOnline ? 'bg-emerald-500' : 'bg-faint'
            }`}
          />
        </div>
        <span
          className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium ${
            member.isOnline ? 'bg-ok-soft text-emerald-700' : 'bg-subtle text-muted'
          }`}
        >
          {member.isOnline && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
          {member.isOnline ? 'Online' : 'Offline'}
        </span>
      </div>

      <div className="mt-3.5 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-semibold text-ink text-[15px] truncate" title={member.name || undefined}>
            {member.name || '—'}
          </h3>
          {isSelf && (
            <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary text-on-primary">
              You
            </span>
          )}
        </div>
        <p className="text-[12px] mt-0.5 text-muted truncate">{member.lastSeenLabel ?? 'Never seen'}</p>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2">
        <Stat icon={CalendarCheck} tone="text-blue" value={stats.daysPresent} label="Days" />
        <Stat icon={Flame} tone="text-orange" value={stats.currentStreak > 0 ? stats.currentStreak : '—'} label="Streak" />
        <Stat icon={Clock3} tone="text-violet" value={stats.lastMarked ? stats.lastMarked.slice(5) : '—'} label="Last" />
      </div>
    </div>
  );
};

export const TeamRosterContent = ({ byActivity, loading, error, monthKey, currentUid }) => {
  const [y, m] = (monthKey || format(new Date(), 'yyyy-MM')).split('-').map(Number);
  const monthLabel = format(new Date(y, (m || 1) - 1, 1), 'MMMM yyyy');

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-4 text-muted">
        <div className="w-9 h-9 rounded-full border-[3px] border-line border-t-ink animate-spin" />
        <p className="text-sm font-medium tracking-wide">Loading team...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-3 p-4 rounded-3xl bg-card border border-rose-200">
        <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
        <div>
          <h4 className="font-semibold text-xs uppercase tracking-wider mb-0.5 text-rose-500">
            Could not load team
          </h4>
          <p className="text-xs text-ink-soft">{error.message}</p>
        </div>
      </div>
    );
  }

  const onlineCount = byActivity.filter((mbr) => mbr.isOnline).length;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="inline-flex items-center h-9 px-4 rounded-full bg-card border border-card-border shadow-card text-[12px] text-muted">
          <strong className="text-ink font-semibold mr-1">{byActivity.length}</strong>
          member{byActivity.length === 1 ? '' : 's'}
        </span>
        <span className="inline-flex items-center gap-2 h-9 px-4 rounded-full bg-card border border-card-border shadow-card text-[12px] text-muted">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <strong className="text-ink font-semibold">{onlineCount}</strong> online now
        </span>
        <span className="inline-flex items-center h-9 px-4 rounded-full bg-primary text-on-primary text-[12px] font-medium">
          {monthLabel}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {byActivity.map((member) => (
          <TeamMemberCard key={member.uid} member={member} isSelf={member.uid === currentUid} />
        ))}
      </div>
    </>
  );
};

const TeamPage = () => {
  const { user, isAdmin } = useAuth();
  const monthKey = format(new Date(), 'yyyy-MM');
  const { byActivity, loading, error } = useTeam(monthKey);

  if (isAdmin) {
    return <Navigate to="/admin/team" replace />;
  }

  return (
    <StaffShell title="Team" subtitle="Who's online, when they were last seen, and this month's attendance.">
      <TeamRosterContent
        byActivity={byActivity}
        loading={loading}
        error={error}
        monthKey={monthKey}
        currentUid={user?.uid}
      />
    </StaffShell>
  );
};

export default TeamPage;
