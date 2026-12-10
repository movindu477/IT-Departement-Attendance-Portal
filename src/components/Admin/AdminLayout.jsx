import React, { useMemo, useState } from 'react';
import { NavLink, Outlet, useOutletContext } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useAdminData } from '../../hooks/useAdminData';
import { useTeam } from '../../hooks/useTeam';
import ThemeToggle from '../Layout/ThemeToggle';
import logo2 from '../../assets/images/logo2.png';
import { LogOut, RefreshCw } from 'lucide-react';

const PILL_TABS = [
  { label: 'Dashboard', to: '/admin', end: true },
  { label: 'Payroll', to: '/admin/payroll' },
  { label: 'Reports', to: '/admin/reports' },
  { label: 'Archives', to: '/admin/archives' },
  { label: 'Team', to: '/admin/team' },
];

/**
 * Top-nav shell shared by every /admin/* page: centered tab bar, refresh,
 * theme toggle, and always-accessible sign-out button in the header.
 */
const AdminLayout = () => {
  const { logout } = useAuth();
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
    <div className="h-full w-full flex flex-col overflow-hidden bg-[#E2E5EC] text-[#1A1D21]">
      <header className="shrink-0 px-4 sm:px-6 pt-3.5 pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 shrink-0">
          <img src={logo2} alt="APIIT" className="w-8 h-8 object-contain" />
          <span className="hidden lg:inline text-[11px] font-medium text-[#6B7280]">
            Admin Portal
          </span>
        </div>

        <nav className="flex items-center gap-2 overflow-x-auto no-scrollbar mx-auto">
          {PILL_TABS.map(tab => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `px-4 sm:px-5 py-2.5 rounded-[12px] text-[12.5px] font-medium transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-[#4A90E2] text-white shadow-[0_4px_12px_rgba(74,144,226,0.28)]'
                    : 'bg-[#F2F4F7] text-[#4B5563] border border-white/80 hover:bg-white'
                }`
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0 justify-end">
          <ThemeToggle />
          <button
            type="button"
            onClick={reload}
            title="Refresh"
            aria-label="Refresh"
            className="w-10 h-10 rounded-[12px] bg-[#F2F4F7] border border-white/80 hover:bg-white flex items-center justify-center text-[#1A1D21] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" strokeWidth={1.9} />
          </button>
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

      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6 space-y-4">
        {exportError && (
          <div className="flex items-center gap-2 p-3 rounded-[16px] bg-[#F2F4F7] border border-rose-200 text-rose-600 text-xs">
            {exportError}
          </div>
        )}

        {error ? (
          <div className="flex items-start gap-3 p-4 rounded-[20px] bg-[#F2F4F7] border border-rose-200">
            <div>
              <h4 className="text-sm font-semibold text-rose-600">Could not load admin data</h4>
              <p className="text-xs text-[#6B7280] mt-0.5">{error.message}</p>
            </div>
          </div>
        ) : (
          <Outlet context={context} />
        )}
      </div>
    </div>
  );
};

export const useAdminShell = () => useOutletContext();

export default AdminLayout;
