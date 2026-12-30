import React from 'react';
import { LayoutGrid, CalendarCheck, Users, Archive } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import AppShell from './AppShell';

// "Attendance" is the attendance table on the dashboard: /#attendance
// scrolls to it (see Dashboard.jsx).
const STAFF_NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutGrid, to: '/', isActive: (l) => l.pathname === '/' && l.hash !== '#attendance' },
  { key: 'attendance', label: 'Attendance', icon: CalendarCheck, to: '/#attendance', isActive: (l) => l.pathname === '/' && l.hash === '#attendance' },
  { key: 'team', label: 'Team', icon: Users, to: '/team' },
  { key: 'archives', label: 'Archives', icon: Archive, to: '/archives' },
];

/** AppShell with the staff navigation and the signed-in person. */
const StaffShell = ({ title, subtitle, actions, children }) => {
  const { user, logout } = useAuth();
  return (
    <AppShell
      nav={STAFF_NAV}
      title={title}
      subtitle={subtitle}
      actions={actions}
      user={user}
      roleLabel={user?.jobTitle || 'IT Department'}
      onLogout={logout}
    >
      {children}
    </AppShell>
  );
};

export default StaffShell;
