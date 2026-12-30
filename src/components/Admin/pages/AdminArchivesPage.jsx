import React from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useAdminShell } from '../AdminLayout';
import ArchivesPanel from '../../Archives/ArchivesPanel';

const AdminArchivesPage = () => {
  const { user } = useAuth();
  const { staffByUid } = useAdminShell();

  return <ArchivesPanel isAdmin={true} currentUser={user} staffByUid={staffByUid} />;
};

export default AdminArchivesPage;
