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
      className="relative bg-card border border-card-border rounded-3xl p-4 pr-12 sm:pr-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-card"
    >
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </span>
        <div>
          <h4 className="text-sm font-semibold text-ink">{title}</h4>
          <p className="text-[11px] text-muted mt-0.5">{body}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0 empty:hidden sm:empty:flex">
        {banner.phase === 'ready' && (
          <button
            type="button"
            onClick={onDownload}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-primary text-on-primary text-[11px] font-semibold
                       hover:bg-primary-hover transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" />
            Download now
          </button>
        )}
        {banner.phase === 'ready' && banner.archived && (
          <button
            type="button"
            onClick={onOpenArchives}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-card border border-line text-ink text-[11px] font-semibold
                       hover:border-primary hover:text-ink transition-colors cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            Go to Archives
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="absolute top-3 right-3 sm:static p-2 rounded-full text-muted hover:text-ink hover:bg-hover transition-colors cursor-pointer"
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
