import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import StaffShell from '../Layout/StaffShell';
import ArchivesPanel from './ArchivesPanel';

const ArchivesPage = () => {
  const { user, isAdmin } = useAuth();

  if (isAdmin) {
    return <Navigate to="/admin/archives" replace />;
  }

  return (
    <StaffShell title="Archives" subtitle="Permanent Excel snapshots of your timesheet, archived on the 2nd of each month.">
      <ArchivesPanel isAdmin={false} currentUser={user} />
    </StaffShell>
  );
};

export default ArchivesPage;
