import React from 'react';
import { CalendarClock, FileText, Archive, X } from 'lucide-react';

/** Month-end reminder card. `banner` comes from utils/monthEndReminder.js. */
const MonthEndBanner = ({ banner, onDownload, onOpenArchives, onDismiss }) => {
  let title;
  let body;
  if (banner.phase === 'closing') {
    const when = banner.daysLeft === 0 ? 'today' : banner.daysLeft === 1 ? 'tomorrow' : `in ${banner.daysLeft} days`;
    title = `${banner.monthName} closes ${when}.`;
    body = 'Check your entries are complete. Your sheet is archived automatically on the 2nd.';
  } else if (banner.archived) {
    title = `${banner.monthName} is ready to download.`;
    body = 'Your timesheet has been archived automatically — download it from Archives whenever you need it.';
  } else {
    title = `${banner.monthName} has closed.`;
    body = 'Your timesheet is archived automatically tomorrow — download a copy now if you need one.';
  }

  const Icon = banner.phase === 'closing' ? CalendarClock : FileText;

  return (
    <div
      role="status"
      className="bg-[#F2F4F7] border border-white/80 rounded-[20px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
    >
      <div className="flex items-start gap-3">
        <Icon className="w-5 h-5 text-[#4A90E2] shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-semibold text-[#1A1D21]">{title}</h4>
          <p className="text-[11px] text-[#6B7280] mt-0.5">{body}</p>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {banner.phase === 'ready' && (
          <button
            type="button"
            onClick={onDownload}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4A90E2] text-white text-[11px] font-semibold
                       hover:bg-[#3A7FD5] transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Download now
          </button>
        )}
        {banner.phase === 'ready' && banner.archived && (
          <button
            type="button"
            onClick={onOpenArchives}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-[#1A1D21] text-[11px] font-semibold
                       border border-slate-200/70 hover:border-[#4A90E2] hover:text-[#4A90E2] transition-colors cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            Go to Archives
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="p-2 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-white transition-colors cursor-pointer"
          title="Dismiss"
          aria-label="Dismiss"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export default MonthEndBanner;
