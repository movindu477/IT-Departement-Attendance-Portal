import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  Archive,
  Download,
  FileSpreadsheet,
  AlertCircle,
  Search,
  Users,
  CalendarCheck,
  Clock,
} from 'lucide-react';
import { db } from '../../firebase';
import { requireSupabase } from '../../supabase';
import { resolveUserPortrait } from '../Layout/AvatarUpload';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMonthLabel(monthKey) {
  if (typeof monthKey !== 'string' || !/^\d{4}-\d{2}$/.test(monthKey)) return monthKey || '—';
  const [year, month] = monthKey.split('-').map(Number);
  return `${MONTH_NAMES[month - 1] || monthKey} ${year}`;
}

function formatArchiveDate(createdAt) {
  if (!createdAt) return '—';
  let date = null;
  if (typeof createdAt?.toDate === 'function') {
    date = createdAt.toDate();
  } else if (typeof createdAt === 'string' || typeof createdAt === 'number') {
    const parsed = new Date(createdAt);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  }
  if (!date) return '—';
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}

function buildDownloadFileName(row, staffName) {
  if (!row?.month || !/^\d{4}-\d{2}$/.test(row.month)) return 'Timesheet.xlsx';
  const [year, month] = row.month.split('-').map(Number);
  if (row.isTeam) {
    return `Team_${MONTH_NAMES[month - 1]}_${year}_Timesheet.xlsx`;
  }
  const safeName = (staffName || 'Staff').trim().replace(/\s+/g, '_');
  return `${safeName}_${SHORT_MONTHS[month - 1]}_${year}_Timesheet.xlsx`;
}

const ArchivesPanel = ({ isAdmin = false, currentUser, staffByUid = {} }) => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadError, setDownloadError] = useState('');
  const [monthFilter, setMonthFilter] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!isAdmin && !currentUser?.uid) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const q = isAdmin
          ? collection(db, 'monthlyArchives')
          : query(collection(db, 'monthlyArchives'), where('userId', '==', currentUser.uid));

        const snap = await getDocs(q);
        if (cancelled) return;

        const mapped = snap.docs.map((d) => {
          const data = d.data();
          const isTeam = d.id.startsWith('_team_') || !data.userId;
          return {
            id: d.id,
            isTeam,
            ...data,
          };
        });

        setRows(mapped);
      } catch (err) {
        if (!cancelled) setError(err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, currentUser?.uid]);

  const availableMonths = useMemo(() => {
    const set = new Set(rows.map((r) => r.month).filter(Boolean));
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [rows]);

  const teamRows = useMemo(() => {
    return rows
      .filter((r) => r.isTeam && (monthFilter === 'all' || r.month === monthFilter))
      .sort((a, b) => (b.month || '').localeCompare(a.month || ''));
  }, [rows, monthFilter]);

  const staffRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((r) => !r.isTeam)
      .map((r) => {
        const profile = staffByUid[r.userId];
        const displayName =
          profile?.name ||
          r.userName ||
          (r.userId === currentUser?.uid ? currentUser?.name : null) ||
          r.userId;
        return {
          ...r,
          displayName,
          avatar: profile?.avatar || null,
          jobTitle: profile?.jobTitle || '',
        };
      })
      .filter((r) => {
        if (monthFilter !== 'all' && r.month !== monthFilter) return false;
        if (isAdmin && q && !r.displayName.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        const monthCmp = (b.month || '').localeCompare(a.month || '');
        if (monthCmp !== 0) return monthCmp;
        return (a.displayName || '').localeCompare(b.displayName || '');
      });
  }, [rows, staffByUid, currentUser?.uid, currentUser?.name, monthFilter, isAdmin, search]);

  const handleDownload = async (row) => {
    if (!row?.path) return;
    setDownloadError('');
    setDownloadingId(row.id);

    try {
      const staffName = row.isTeam ? null : (row.displayName || currentUser?.name || 'Staff');
      const fileName = buildDownloadFileName(row, staffName);

      const { data, error: signErr } = await requireSupabase().storage
        .from('archives')
        .createSignedUrl(row.path, 60, { download: fileName });

      if (signErr || !data?.signedUrl) {
        throw new Error(signErr?.message || 'Could not generate a signed download link.');
      }

      const link = document.createElement('a');
      link.href = data.signedUrl;
      link.download = fileName;
      link.rel = 'noopener';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error('Archive download failed:', err);
      setDownloadError(err.message || 'Download failed. Please sign out and back in to refresh your session.');
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-[#F2F4F7] rounded-[20px] p-10 border border-white/80 flex flex-col items-center justify-center gap-3 text-[#6B7280] shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
        <div className="w-9 h-9 rounded-full border-4 border-blue-100 border-t-[#4A90E2] animate-spin" />
        <p className="text-xs font-medium">Loading archived timesheets…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-3 p-4 rounded-[20px] bg-[#F2F4F7] border border-rose-200">
        <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-semibold text-rose-600">Could not load archives</h4>
          <p className="text-xs text-[#6B7280] mt-0.5">{error.message}</p>
        </div>
      </div>
    );
  }

  const hasAnyArchives = rows.length > 0;

  return (
    <div className="space-y-4">
      {downloadError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[16px] bg-[#F2F4F7] border border-rose-200 text-rose-600 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{downloadError}</span>
        </div>
      )}

      {!hasAnyArchives ? (
        <div className="bg-[#F2F4F7] rounded-[20px] p-8 sm:p-10 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)] text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-[#DCE8F8] text-[#4A90E2] flex items-center justify-center mx-auto mb-4">
            <Archive className="w-6 h-6" />
          </div>
          <h3 className="text-[16px] font-semibold text-[#1A1D21]">
            No archived months yet
          </h3>
          <p className="text-[12.5px] text-[#4B5563] mt-2 leading-relaxed">
            Monthly Excel sheets are generated and stored automatically on the 2nd of each month.
            December 2026 will be the first full archived month, generated on 2 January 2027.
          </p>
          <p className="text-[11.5px] text-[#6B7280] mt-3 pt-3 border-t border-[#E2E6EC]">
            Months predating automated archiving (including November 2026 records removed before
            archiving was enabled) cannot be recovered here.
          </p>
        </div>
      ) : (
        <>
          {/* Filter controls for Admin (or when multiple months exist) */}
          {(isAdmin || availableMonths.length > 1) && (
            <div className="bg-[#F2F4F7] rounded-[20px] px-5 py-3.5 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)] flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-medium text-[#6B7280]">Month:</span>
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-[10px] bg-[#E4E7EC] text-[12px] font-medium text-[#1A1D21] focus:outline-none cursor-pointer"
                >
                  <option value="all">All archived months</option>
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {formatMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              {isAdmin && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter staff…"
                    className="pl-8 pr-3 py-1.5 rounded-[10px] bg-[#E4E7EC] text-[12px] text-[#1A1D21] placeholder:text-[#6B7280] focus:outline-none focus:bg-white w-44 transition-colors"
                  />
                </div>
              )}
            </div>
          )}

          {/* Admin-only Team Sheets section */}
          {isAdmin && (
            <div className="bg-[#F2F4F7] rounded-[20px] p-5 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)] overflow-hidden">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-[15.5px] font-semibold text-[#1A1D21] tracking-tight flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#4A90E2]" />
                    Team Payment Sheets
                  </h3>
                  <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                    Frozen org-wide Excel workbooks captured on the 2nd of each month.
                  </p>
                </div>
              </div>

              {teamRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#6B7280]">
                  No team sheets match the selected month filter.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[540px]">
                    <thead>
                      <tr className="text-[11px] text-[#6B7280] font-normal border-b border-[#E2E6EC]">
                        <th className="py-2.5 px-2 font-normal">Month</th>
                        <th className="py-2.5 px-3 font-normal text-right">Staff included</th>
                        <th className="py-2.5 px-3 font-normal">Archived on</th>
                        <th className="py-2.5 px-3 font-normal text-right">Size</th>
                        <th className="py-2.5 pl-3 pr-1 font-normal text-right">Download</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6E9EF]/70">
                      {teamRows.map((row) => {
                        const busy = downloadingId === row.id;
                        return (
                          <tr key={row.id} className="text-[12.5px] text-[#1A1D21] hover:bg-white/50 transition-colors">
                            <td className="py-3 px-2 font-medium flex items-center gap-2.5">
                              <span className="w-8 h-8 rounded-[9px] bg-[#DCE8F8] text-[#4A90E2] flex items-center justify-center shrink-0">
                                <FileSpreadsheet className="w-4 h-4" />
                              </span>
                              <span>{formatMonthLabel(row.month)}</span>
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-[#374151]">
                              {row.staffCount ?? '—'}
                            </td>
                            <td className="py-3 px-3 text-[#6B7280]">
                              {formatArchiveDate(row.createdAt)}
                            </td>
                            <td className="py-3 px-3 text-right tabular-nums text-[#6B7280]">
                              {formatBytes(row.bytes)}
                            </td>
                            <td className="py-3 pl-3 pr-1 text-right">
                              <button
                                type="button"
                                onClick={() => handleDownload(row)}
                                disabled={busy}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[10px] bg-[#4A90E2] hover:bg-[#3A7FD5] text-white text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                {busy ? 'Signing…' : 'Download'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Individual Staff Sheets section */}
          <div className="bg-[#F2F4F7] rounded-[20px] p-5 border border-white/80 shadow-[0_2px_10px_rgba(15,23,42,0.03)] overflow-hidden">
            <div className="mb-4">
              <h3 className="text-[15.5px] font-semibold text-[#1A1D21] tracking-tight">
                {isAdmin ? 'Individual Staff Sheets' : 'My Archived Timesheets'}
              </h3>
              <p className="text-[11.5px] text-[#6B7280] mt-0.5">
                {isAdmin
                  ? 'Per-staff monthly Excel exports frozen at archive time.'
                  : 'Download your frozen monthly Excel timesheets from previous months.'}
              </p>
            </div>

            {staffRows.length === 0 ? (
              <p className="py-8 text-center text-xs text-[#6B7280]">
                No archived staff sheets match your current filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[600px]">
                  <thead>
                    <tr className="text-[11px] text-[#6B7280] font-normal border-b border-[#E2E6EC]">
                      {isAdmin && <th className="py-2.5 px-2 font-normal">Staff member</th>}
                      <th className="py-2.5 px-2 font-normal">Month</th>
                      <th className="py-2.5 px-3 font-normal text-right">Days present</th>
                      <th className="py-2.5 px-3 font-normal text-right">Total hours</th>
                      <th className="py-2.5 px-3 font-normal">Archived on</th>
                      <th className="py-2.5 px-3 font-normal text-right">Size</th>
                      <th className="py-2.5 pl-3 pr-1 font-normal text-right">Download</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6E9EF]/70">
                    {staffRows.map((row) => {
                      const busy = downloadingId === row.id;
                      const hours = Number(row.totalHours) || 0;
                      return (
                        <tr key={row.id} className="text-[12.5px] text-[#1A1D21] hover:bg-white/50 transition-colors">
                          {isAdmin && (
                            <td className="py-3 px-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-[9px] overflow-hidden bg-[#DCE8F8] shrink-0 border border-white">
                                  <img
                                    src={resolveUserPortrait(row.avatar)}
                                    alt={row.displayName}
                                    className="w-full h-full object-cover object-top"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <p className="font-medium text-[#1A1D21] text-[12.5px] truncate">
                                    {row.displayName}
                                  </p>
                                  {row.jobTitle && (
                                    <p className="text-[10.5px] text-[#6B7280] truncate">{row.jobTitle}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                          )}
                          <td className="py-3 px-2 font-medium">
                            {formatMonthLabel(row.month)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-[#374151]">
                            <span className="inline-flex items-center gap-1 justify-end">
                              <CalendarCheck className="w-3.5 h-3.5 text-[#4A90E2]" />
                              {row.daysPresent ?? 0}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-medium text-[#1A1D21]">
                            <span className="inline-flex items-center gap-1 justify-end">
                              <Clock className="w-3.5 h-3.5 text-[#F5A623]" />
                              {hours.toFixed(2)}h
                            </span>
                          </td>
                          <td className="py-3 px-3 text-[#6B7280]">
                            {formatArchiveDate(row.createdAt)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-[#6B7280]">
                            {formatBytes(row.bytes)}
                          </td>
                          <td className="py-3 pl-3 pr-1 text-right">
                            <button
                              type="button"
                              onClick={() => handleDownload(row)}
                              disabled={busy}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[10px] bg-[#4A90E2] hover:bg-[#3A7FD5] text-white text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {busy ? 'Signing…' : 'Download'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#6B7280] px-1">
            Note: Archives exist from the first automated monthly run onward. Earlier months predating
            the archive system are not available here.
          </p>
        </>
      )}
    </div>
  );
};

export default ArchivesPanel;
