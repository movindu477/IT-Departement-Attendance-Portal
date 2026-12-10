import React from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import ThemeToggle from '../Layout/ThemeToggle';
import AvatarUpload from '../Layout/AvatarUpload';
import ArchivesPanel from './ArchivesPanel';
import logo2 from '../../assets/images/logo2.png';

const ArchivesPage = () => {
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();

  if (isAdmin) {
    return <Navigate to="/admin/archives" replace />;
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
            Archives
          </span>
        </div>

        <nav className="flex items-center gap-2 overflow-x-auto no-scrollbar mx-auto">
          {[
            { key: 'dashboard', label: 'Dashboard', to: '/' },
            { key: 'attendance', label: 'Attendance', to: '/' },
            { key: 'team', label: 'Team', to: '/team' },
            { key: 'archives', label: 'Archives', to: '/archives' },
          ].map((tab) => {
            const isActive = tab.key === 'archives';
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

        <div className="flex items-center gap-2 shrink-0 justify-end">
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

      <div className="flex-1 overflow-y-auto px-4 sm:px-6 pb-6 space-y-4">
        <div className="bg-[#F2F4F7] rounded-[20px] px-6 py-4 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
          <h2 className="text-[17px] font-semibold text-[#1A1D21] tracking-tight">
            Monthly Timesheet Archives
          </h2>
          <p className="text-[11.5px] text-[#6B7280] mt-0.5">
            Permanent Excel snapshots archived automatically on the 2nd of each month.
          </p>
        </div>

        <ArchivesPanel isAdmin={false} currentUser={user} />
      </div>
    </div>
  );
};

export default ArchivesPage;
