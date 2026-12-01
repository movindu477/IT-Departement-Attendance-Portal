import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useAdminShell } from '../AdminLayout';
import ArchivesPanel from '../../Archives/ArchivesPanel';

const AdminArchivesPage = () => {
  const { user } = useAuth();
  const { staffByUid } = useAdminShell();

  return (
    <div className="space-y-4">
      <div className="bg-[#F2F4F7] rounded-[20px] px-6 py-4 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <h2 className="text-[17px] font-semibold text-[#1A1D21] tracking-tight">
          Monthly Timesheet Archives
        </h2>
        <p className="text-[11.5px] text-[#6B7280] mt-0.5">
          Frozen team and individual Excel sheets stored permanently in Supabase Storage on the 2nd of each month.
        </p>
      </div>

      <ArchivesPanel isAdmin={true} currentUser={user} staffByUid={staffByUid} />
    </div>
  );
};

export default AdminArchivesPage;
