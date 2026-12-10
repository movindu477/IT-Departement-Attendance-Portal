import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useAdminShell } from '../AdminLayout';
import { TeamRosterContent } from '../../Team/TeamPage';

const AdminTeamPage = () => {
  const { user } = useAuth();
  const { byActivity, online, teamLoading, teamError, teamMonthKey } = useAdminShell();

  return (
    <div className="space-y-4">
      <div className="bg-[#F2F4F7] rounded-[20px] px-6 py-4 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)] flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-[#1A1D21] tracking-tight">Team</h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5">
            Live online status, last seen activity, and current-month attendance counts.
          </p>
        </div>
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-100/80 px-3 py-1.5 rounded-[10px]">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          {online.length} Active Now
        </span>
      </div>

      <div>
        <TeamRosterContent
          byActivity={byActivity}
          loading={teamLoading}
          error={teamError}
          monthKey={teamMonthKey}
          currentUid={user?.uid}
        />
      </div>
    </div>
  );
};

export default AdminTeamPage;
