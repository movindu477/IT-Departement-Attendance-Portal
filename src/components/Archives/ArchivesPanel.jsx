import React, { useEffect, useMemo, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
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
import { base64ToBlob } from '../../utils/base64ToBlob';
import Avatar from '../Layout/Avatar';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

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

  // The list only loads metadata; the file itself sits in archiveFiles under
  // the same id and is read when someone actually asks for it.
  const handleDownload = async (row) => {
    setDownloadError('');
    setDownloadingId(row.id);

    try {
      // For staff, the rules answer "permission denied" when the document does
      // not exist (there is no userId to check). The row came from their own
      // list, so here that can only mean the file is missing.
      const snap = await getDoc(doc(db, 'archiveFiles', row.id)).catch((err) => {
        if (err.code === 'permission-denied') return null;
        throw err;
      });
      if (!snap?.exists()) {
        throw new Error(`The file for ${formatMonthLabel(row.month)} is missing from the archive. Please tell the admin.`);
      }

      const { base64, contentType, filename } = snap.data();
      const fileSaver = await import('file-saver');
      const saveAs = fileSaver.saveAs ?? fileSaver.default?.saveAs ?? fileSaver.default;
      saveAs(base64ToBlob(base64, contentType), filename);
    } catch (err) {
      console.error('Archive download failed:', err);
      setDownloadError(err.message || 'Download failed. Please try again.');
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-card rounded-3xl p-10 border border-card-border flex flex-col items-center justify-center gap-3 text-muted shadow-card">
        <div className="w-9 h-9 rounded-full border-[3px] border-line border-t-ink animate-spin" />
        <p className="text-xs font-medium">Loading archived timesheets…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-start gap-3 p-4 rounded-3xl bg-card border border-rose-200">
        <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-semibold text-rose-600">Could not load archives</h4>
          <p className="text-xs text-muted mt-0.5">{error.message}</p>
        </div>
      </div>
    );
  }

  const hasAnyArchives = rows.length > 0;

  return (
    <div className="space-y-4">
      {downloadError && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-[16px] bg-card border border-rose-200 text-rose-600 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{downloadError}</span>
        </div>
      )}

      {!hasAnyArchives ? (
        <div className="bg-card rounded-3xl p-8 sm:p-10 border border-card-border shadow-card text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-accent-soft text-accent flex items-center justify-center mx-auto mb-4">
            <Archive className="w-6 h-6" />
          </div>
          <h3 className="text-[16px] font-semibold text-ink">
            No archived months yet
          </h3>
          <p className="text-[12.5px] text-muted mt-2 leading-relaxed">
            Monthly Excel sheets are generated and stored automatically on the 1st of each month, and regenerated on the 4th if anything changed.
            December 2026 will be the first full archived month, generated on 2 January 2027.
          </p>
          <p className="text-[11.5px] text-muted mt-3 pt-3 border-t border-line">
            Months predating automated archiving (including November 2026 records removed before
            archiving was enabled) cannot be recovered here.
          </p>
        </div>
      ) : (
        <>
          {/* Filter controls for Admin (or when multiple months exist) */}
          {(isAdmin || availableMonths.length > 1) && (
            <div className="bg-card rounded-3xl px-5 py-3.5 border border-card-border shadow-card flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11.5px] font-medium text-muted">Month:</span>
                <select
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-[10px] bg-subtle text-[12px] font-medium text-ink focus:outline-none cursor-pointer"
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
                  <Search className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter staff…"
                    className="pl-8 pr-3 py-1.5 rounded-[10px] bg-subtle text-[12px] text-ink placeholder:text-faint focus:outline-none focus:bg-card w-44 transition-colors"
                  />
                </div>
              )}
            </div>
          )}

          {/* Admin-only Team Sheets section */}
          {isAdmin && (
            <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card overflow-hidden">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-[15.5px] font-semibold text-ink tracking-tight flex items-center gap-2">
                    <Users className="w-4 h-4 text-accent" />
                    Team Payment Sheets
                  </h3>
                  <p className="text-[11.5px] text-muted mt-0.5">
                    Frozen org-wide Excel workbooks captured on the 1st of each month.
                  </p>
                </div>
              </div>

              {teamRows.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">
                  No team sheets match the selected month filter.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse md:min-w-[540px]">
                    <thead>
                      <tr className="text-[11px] text-muted font-normal border-b border-line">
                        <th className="py-2.5 px-2 font-normal">Month</th>
                        <th className="hidden sm:table-cell py-2.5 px-3 font-normal text-right">Staff included</th>
                        <th className="hidden md:table-cell py-2.5 px-3 font-normal">Archived on</th>
                        <th className="hidden md:table-cell py-2.5 px-3 font-normal text-right">Size</th>
                        <th className="py-2.5 pl-3 pr-1 font-normal text-right"><span className="sr-only sm:not-sr-only">Download</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {teamRows.map((row) => {
                        const busy = downloadingId === row.id;
                        return (
                          <tr key={row.id} className="text-[12.5px] text-ink hover:bg-hover transition-colors">
                            <td className="py-3 px-2 font-medium flex items-center gap-2.5">
                              <span className="w-8 h-8 rounded-full bg-subtle text-ink flex items-center justify-center shrink-0">
                                <FileSpreadsheet className="w-4 h-4" />
                              </span>
                              <span>{formatMonthLabel(row.month)}</span>
                            </td>
                            <td className="hidden sm:table-cell py-3 px-3 text-right tabular-nums text-ink-soft">
                              {row.staffCount ?? '—'}
                            </td>
                            <td className="hidden md:table-cell py-3 px-3 text-muted">
                              {formatArchiveDate(row.createdAt)}
                            </td>
                            <td className="hidden md:table-cell py-3 px-3 text-right tabular-nums text-muted">
                              {formatBytes(row.bytes)}
                            </td>
                            <td className="py-3 pl-3 pr-1 text-right">
                              <button
                                type="button"
                                onClick={() => handleDownload(row)}
                                disabled={busy}
                                aria-label={busy ? 'Downloading' : 'Download'}
                                className="inline-flex items-center gap-1.5 p-2 sm:px-3.5 sm:py-1.5 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">{busy ? 'Downloading…' : 'Download'}</span>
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
          <div className="bg-card rounded-3xl p-5 border border-card-border shadow-card overflow-hidden">
            <div className="mb-4">
              <h3 className="text-[15.5px] font-semibold text-ink tracking-tight">
                {isAdmin ? 'Individual Staff Sheets' : 'My Archived Timesheets'}
              </h3>
              <p className="text-[11.5px] text-muted mt-0.5">
                {isAdmin
                  ? 'Per-staff monthly Excel exports frozen at archive time.'
                  : 'Download your frozen monthly Excel timesheets from previous months.'}
              </p>
            </div>

            {staffRows.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">
                No archived staff sheets match your current filter.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse md:min-w-[600px]">
                  <thead>
                    <tr className="text-[11px] text-muted font-normal border-b border-line">
                      {isAdmin && <th className="py-2.5 px-2 font-normal">Staff member</th>}
                      <th className="py-2.5 px-2 font-normal">Month</th>
                      <th className="hidden sm:table-cell py-2.5 px-3 font-normal text-right">Days present</th>
                      <th className="py-2.5 px-3 font-normal text-right">Total hours</th>
                      <th className="hidden md:table-cell py-2.5 px-3 font-normal">Archived on</th>
                      <th className="hidden md:table-cell py-2.5 px-3 font-normal text-right">Size</th>
                      <th className="py-2.5 pl-3 pr-1 font-normal text-right"><span className="sr-only sm:not-sr-only">Download</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {staffRows.map((row) => {
                      const busy = downloadingId === row.id;
                      const hours = Number(row.totalHours) || 0;
                      return (
                        <tr key={row.id} className="text-[12.5px] text-ink hover:bg-hover transition-colors">
                          {isAdmin && (
                            <td className="py-3 px-2 max-w-0 w-full md:max-w-none md:w-auto">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <Avatar user={{ name: row.displayName, avatar: row.avatar }} size={32} />
                                <div className="min-w-0">
                                  <p className="font-medium text-ink text-[12.5px] truncate">
                                    {row.displayName}
                                  </p>
                                  {row.jobTitle && (
                                    <p className="text-[10.5px] text-muted truncate">{row.jobTitle}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                          )}
                          <td className="py-3 px-2 font-medium whitespace-nowrap">
                            {formatMonthLabel(row.month)}
                          </td>
                          <td className="hidden sm:table-cell py-3 px-3 text-right tabular-nums text-ink-soft">
                            <span className="inline-flex items-center gap-1 justify-end">
                              <CalendarCheck className="w-3.5 h-3.5 text-accent" />
                              {row.daysPresent ?? 0}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums font-medium text-ink">
                            <span className="inline-flex items-center gap-1 justify-end">
                              <Clock className="w-3.5 h-3.5 text-orange" />
                              {hours.toFixed(2)}h
                            </span>
                          </td>
                          <td className="hidden md:table-cell py-3 px-3 text-muted">
                            {formatArchiveDate(row.createdAt)}
                          </td>
                          <td className="hidden md:table-cell py-3 px-3 text-right tabular-nums text-muted">
                            {formatBytes(row.bytes)}
                          </td>
                          <td className="py-3 pl-3 pr-1 text-right">
                            <button
                              type="button"
                              onClick={() => handleDownload(row)}
                              disabled={busy}
                              aria-label={busy ? 'Downloading' : 'Download'}
                                className="inline-flex items-center gap-1.5 p-2 sm:px-3.5 sm:py-1.5 rounded-full bg-primary hover:bg-primary-hover text-on-primary text-[11.5px] font-semibold transition-colors cursor-pointer disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">{busy ? 'Downloading…' : 'Download'}</span>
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

          <p className="text-[11px] text-muted px-1">
            Note: Archives exist from the first automated monthly run onward. Earlier months predating
            the archive system are not available here.
          </p>
        </>
      )}
    </div>
  );
};

export default ArchivesPanel;
