import React, { useMemo, useState } from 'react';
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useAdminData } from '../../hooks/useAdminData';
import { useTeam } from '../../hooks/useTeam';
import AppShell from '../Layout/AppShell';
import { LayoutGrid, Wallet, FileBarChart2, Archive, Users, RefreshCw } from 'lucide-react';

const ADMIN_NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutGrid, to: '/admin' },
  { key: 'payroll', label: 'Payroll', icon: Wallet, to: '/admin/payroll' },
  { key: 'reports', label: 'Reports', icon: FileBarChart2, to: '/admin/reports' },
  { key: 'archives', label: 'Archives', icon: Archive, to: '/admin/archives' },
  { key: 'team', label: 'Team', icon: Users, to: '/admin/team' },
];

const PAGE_HEADINGS = {
  '/admin': ['Overview', "The whole department's attendance, hours and exports at a glance."],
  '/admin/payroll': ['Payroll', 'Hours and pay for every staff member this month.'],
  '/admin/reports': ['Reports', 'Monthly report activity and team timesheet exports.'],
  '/admin/archives': ['Archives', 'Frozen team and individual Excel sheets, stored on the 1st of each month.'],
  '/admin/team': ['Team', 'Live online status, last seen activity and this month\'s attendance.'],
};

/**
 * Shell shared by every /admin/* page: the app sidebar with the admin
 * sections, a refresh action, and the page's heading.
 */
const AdminLayout = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [title, subtitle] = PAGE_HEADINGS[location.pathname.replace(/\/$/, '')] || PAGE_HEADINGS['/admin'];
  const today = new Date();
  const [monthDate, setMonthDate] = useState(new Date(today.getFullYear(), today.getMonth(), 1));
  const [exportError, setExportError] = useState('');

  const { staff, totals, rates, loading, error, monthKey, reload } = useAdminData(monthDate);
  const { online, byActivity, loading: teamLoading, error: teamError, monthKey: teamMonthKey } = useTeam();

  const staffByUid = useMemo(() => Object.fromEntries(staff.map(s => [s.uid, s])), [staff]);
  const shiftMonth = (delta) => setMonthDate(d => new Date(d.getFullYear(), d.getMonth() + delta, 1));

  const context = {
    monthDate, monthKey, shiftMonth,
    staff, totals, rates, loading, error, reload,
    online, byActivity, teamLoading, teamError, teamMonthKey, staffByUid,
    exportError, setExportError,
  };

  return (
    <AppShell
      nav={ADMIN_NAV}
      title={title}
      subtitle={subtitle}
      user={user}
      roleLabel="Administrator"
      onLogout={logout}
      actions={
        <button
          type="button"
          onClick={reload}
          title="Refresh"
          aria-label="Refresh"
          className="w-10 h-10 rounded-full bg-card border border-card-border shadow-card hover:bg-hover flex items-center justify-center text-ink cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" strokeWidth={1.9} />
        </button>
      }
    >
      <div className="space-y-4">
        {exportError && (
          <div className="flex items-center gap-2 p-3 rounded-2xl bg-card border border-rose-200 text-rose-600 text-xs">
            {exportError}
          </div>
        )}

        {error ? (
          <div className="flex items-start gap-3 p-4 rounded-3xl bg-card border border-rose-200">
            <div>
              <h4 className="text-sm font-semibold text-rose-600">Could not load admin data</h4>
              <p className="text-xs text-muted mt-0.5">{error.message}</p>
            </div>
          </div>
        ) : (
          <Outlet context={context} />
        )}
      </div>
    </AppShell>
  );
};

export const useAdminShell = () => useOutletContext();

export default AdminLayout;
