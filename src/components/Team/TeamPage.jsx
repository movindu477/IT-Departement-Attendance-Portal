import React from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { ArrowLeft, Flame, CalendarCheck, AlertCircle, LogOut } from 'lucide-react';
import { useTeam } from '../../hooks/useTeam';
import { useAuth } from '../../context/AuthContext';
import ThemeToggle from '../Layout/ThemeToggle';
import AvatarUpload, { resolveUserPortrait } from '../Layout/AvatarUpload';
import logo2 from '../../assets/images/logo2.png';

const TeamMemberCard = ({ member, isSelf }) => {
  const { stats } = member;

  return (
    <div
      className={`p-5 rounded-[20px] bg-[#F2F4F7] border border-white/80 transition-all ${
        member.isOnline
          ? 'shadow-[0_4px_16px_rgba(74,144,226,0.1)]'
          : 'shadow-[0_2px_10px_rgba(15,23,42,0.03)]'
      }`}
    >
      <div className="flex items-start gap-4">
        <div className="relative w-12 h-12 rounded-[10px] overflow-hidden bg-[#DCE8F8] border border-white shrink-0">
          <img
            src={resolveUserPortrait(member.avatar)}
            alt={member.name || 'Team member'}
            className="w-full h-full rounded-[10px] object-cover object-top"
          />
          <span
            className={`absolute bottom-0.5 right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
              member.isOnline ? 'bg-[#84CC16]' : 'bg-slate-400'
            }`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-[#1A1D21] text-sm truncate">
              {member.name || '—'}
            </h3>
            {isSelf && (
              <span className="text-[9px] uppercase tracking-wider font-semibold px-2 py-0.5 rounded-md bg-[#CFE3FF] text-[#2563EB]">
                You
              </span>
            )}
          </div>
          <p
            className={`text-[11px] mt-1 font-medium ${
              member.isOnline ? 'text-[#4A90E2]' : 'text-[#6B7280]'
            }`}
          >
            {member.lastSeenLabel ?? 'Never seen'}
          </p>
        </div>
      </div>

      <div className="mt-4 pt-3.5 border-t border-[#E2E6EC] flex items-center gap-5 text-xs">
        <span className="flex items-center gap-1.5 text-[#6B7280]">
          <CalendarCheck className="w-3.5 h-3.5 text-[#4A90E2]" />
          <span className="font-semibold text-[#1A1D21]">{stats.daysPresent}</span>
          <span className="text-[#6B7280]">days</span>
        </span>

        {stats.currentStreak !== null && stats.currentStreak > 0 && (
          <span className="flex items-center gap-1.5 text-[#6B7280]">
            <Flame className="w-3.5 h-3.5 text-[#F5A623]" />
            <span className="font-semibold text-[#1A1D21]">{stats.currentStreak}</span>
            <span className="text-[#6B7280]">streak</span>
          </span>
        )}

        {stats.lastMarked && (
          <span className="ml-auto text-[#6B7280] text-[11px] hidden sm:block">
            last {stats.lastMarked.slice(5)}
          </span>
        )}
      </div>
    </div>
  );
};

export const TeamRosterContent = ({ byActivity, loading, error, monthKey, currentUid }) => {
  const [y, m] = (monthKey || format(new Date(), 'yyyy-MM')).split('-').map(Number);
  const monthLabel = format(new Date(y, (m || 1) - 1, 1), 'MMMM yyyy');

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-4 text-[#6B7280]">
        <div className="w-10 h-10 rounded-full border-4 border-blue-100 border-t-[#4A90E2] animate-spin" />
        <p className="text-sm font-medium tracking-wide">Loading team...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-3 p-4 rounded-[20px] bg-[#F2F4F7] border border-rose-200">
        <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
        <div>
          <h4 className="font-semibold text-xs uppercase tracking-wider mb-0.5 text-rose-500">
            Could not load team
          </h4>
          <p className="text-xs text-slate-600">{error.message}</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between mb-4">
        <p className="text-[12px] text-[#6B7280]">
          <strong className="text-[#1A1D21] font-medium">{byActivity.length}</strong>{' '}
          member{byActivity.length === 1 ? '' : 's'} · {monthLabel}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {byActivity.map((member) => (
          <TeamMemberCard key={member.uid} member={member} isSelf={member.uid === currentUid} />
        ))}
      </div>
    </>
  );
};

const TeamPage = () => {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const monthKey = format(new Date(), 'yyyy-MM');
  const { byActivity, online, loading, error } = useTeam(monthKey);

  if (isAdmin) {
    return <Navigate to="/admin/team" replace />;
  }

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[#E2E5EC] text-[#1A1D21]">
      <header className="shrink-0 px-4 sm:px-6 pt-3.5 pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 shrink-0">
          <img src={logo2} alt="APIIT" className="w-8 h-8 object-contain" />
          <Link
            to="/"
            className="w-9 h-9 rounded-[12px] bg-[#F2F4F7] border border-white/80 hover:bg-white text-[#2C3137] flex items-center justify-center transition-colors"
            title="Back to Dashboard"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <span className="text-[13px] font-medium text-[#1A1D21] hidden sm:inline">
            Team
          </span>
        </div>

        <nav className="flex items-center gap-2 overflow-x-auto no-scrollbar mx-auto">
          {[
            { key: 'dashboard', label: 'Dashboard', to: '/' },
            { key: 'attendance', label: 'Attendance', to: '/' },
            { key: 'team', label: 'Team', to: '/team' },
            { key: 'archives', label: 'Archives', to: '/archives' },
          ].map((tab) => {
            const isActive = tab.key === 'team';
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => navigate(tab.to)}
                className={`px-4 sm:px-5 py-2.5 rounded-[12px] text-[12.5px] font-medium transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[#4A90E2] text-white shadow-[0_4px_12px_rgba(74,144,226,0.28)]'
                    : 'bg-[#F2F4F7] text-[#4B5563] border border-white/80 hover:bg-white'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 text-xs shrink-0 justify-end">
          <span className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#F2F4F7] border border-white/80 text-[#374151]">
            <span className="w-2 h-2 rounded-full bg-[#84CC16]" />
            {online.length} online
          </span>
          <ThemeToggle />
          <AvatarUpload size={40} />
          <button
            type="button"
            onClick={logout}
            title="Sign out"
            aria-label="Sign out"
            className="w-10 h-10 rounded-[12px] bg-[#F2F4F7] border border-white/80 hover:bg-white hover:text-rose-600 hover:border-rose-200 flex items-center justify-center text-[#1A1D21] transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.9} />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6">
        <TeamRosterContent
          byActivity={byActivity}
          loading={loading}
          error={error}
          monthKey={monthKey}
          currentUid={user?.uid}
        />
      </div>
    </div>
  );
};

export default TeamPage;
