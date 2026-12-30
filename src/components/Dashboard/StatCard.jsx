import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useSmoothNumber } from '../../hooks/useSmoothNumber';

// Each tone: a tinted tile, the accent used for the bar and glow
const TONES = {
  1: { tile: 'bg-tile-2', bar: 'bg-blue', glow: 'bg-blue/20', isDown: false },
  2: { tile: 'bg-tile-4', bar: 'bg-orange', glow: 'bg-orange/20', isDown: true },
  3: { tile: 'bg-tile-3', bar: 'bg-lime', glow: 'bg-lime/20', isDown: false },
};

/**
 * Metric tile: label and an optional action at the top, a large value that
 * counts up, a dark chip with the change, and a progress bar for `percentage`.
 * Used on the staff dashboard and (through GaugeCard) the admin overview.
 */
const StatCard = ({
  label,
  value,
  numericValue,
  suffix = '%',
  unit,
  delta,
  percentage = 75,
  tone = 1,
  isDown,
  onAction,
  actionLabel,
}) => {
  const t = TONES[tone] ?? TONES[1];
  const targetPct = Math.max(0, Math.min(100, Number(percentage) || 0));
  const animatedPct = useSmoothNumber(targetPct, 2200);

  const parsedNum =
    numericValue !== undefined
      ? Number(numericValue)
      : typeof value === 'number'
        ? value
        : parseFloat(String(value).replace(/[^0-9.-]/g, '')) || 0;
  const isPercentDisplay = String(value).trim().endsWith('%') || numericValue !== undefined;
  const animatedNum = useSmoothNumber(parsedNum, 2200);
  const downArrow = isDown !== undefined ? isDown : t.isDown;
  const formattedDisplay = isPercentDisplay ? `${Math.round(animatedNum)}${suffix}` : value;

  return (
    <div className={`relative overflow-hidden rounded-3xl p-5 border border-card-border shadow-card min-h-[174px] flex flex-col ${t.tile}`}>
      <span aria-hidden="true" className={`pointer-events-none absolute -right-12 -top-12 w-40 h-40 rounded-full blur-3xl ${t.glow}`} />

      <div className="relative flex items-start justify-between gap-3">
        <h4 className="text-[14px] font-medium text-ink-soft tracking-tight">{label}</h4>
        {onAction && (
          <button
            type="button"
            onClick={onAction}
            aria-label={actionLabel || `View ${label}`}
            className="shrink-0 w-9 h-9 rounded-full bg-card/80 border border-card-border hover:bg-card text-ink flex items-center justify-center cursor-pointer"
          >
            <ArrowUpRight className="w-4 h-4" strokeWidth={1.9} />
          </button>
        )}
      </div>

      <div className="relative mt-auto pt-5">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[34px] font-semibold tracking-tight tabular-nums text-ink leading-none">
            {formattedDisplay}
          </span>
          {unit && <span className="text-xs font-medium text-muted">{unit}</span>}
        </div>

        {delta && (
          <span className="mt-3 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary text-on-primary text-[11px] font-medium tabular-nums">
            <span className="text-[8px] leading-none">{downArrow ? '▼' : '▲'}</span>
            {delta}
          </span>
        )}

        <div className="mt-3.5 h-1.5 w-full rounded-full bg-ink/8 overflow-hidden" role="presentation">
          <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${animatedPct}%` }} />
        </div>
      </div>
    </div>
  );
};

export default StatCard;
