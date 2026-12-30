import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Previous / current month / next pill used in card headers. */
const MonthNav = ({ label, onPrev, onNext }) => (
  <div className="flex items-center gap-1 rounded-full bg-subtle p-1">
    <button
      type="button"
      onClick={onPrev}
      title="Previous month"
      aria-label="Previous month"
      className="w-7 h-7 rounded-full flex items-center justify-center text-ink hover:bg-card transition-colors cursor-pointer"
    >
      <ChevronLeft className="w-4 h-4" />
    </button>
    <span className="px-1.5 text-[12px] font-medium text-ink whitespace-nowrap tabular-nums">{label}</span>
    <button
      type="button"
      onClick={onNext}
      title="Next month"
      aria-label="Next month"
      className="w-7 h-7 rounded-full flex items-center justify-center text-ink hover:bg-card transition-colors cursor-pointer"
    >
      <ChevronRight className="w-4 h-4" />
    </button>
  </div>
);

export default MonthNav;
