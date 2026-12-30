import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useAdminShell } from '../AdminLayout';
import { TeamRosterContent } from '../../Team/TeamPage';

const AdminTeamPage = () => {
  const { user } = useAuth();
  const { byActivity, teamLoading, teamError, teamMonthKey } = useAdminShell();

  return (
    <TeamRosterContent
      byActivity={byActivity}
      loading={teamLoading}
      error={teamError}
      monthKey={teamMonthKey}
      currentUid={user?.uid}
    />
  );
};

export default AdminTeamPage;
