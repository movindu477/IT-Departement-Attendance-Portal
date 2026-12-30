import React from 'react';

/**
 * A quiet label/value list used on the profile cards. Each row gets the full
 * card width, so values such as email addresses are not squeezed beside a
 * portrait; anything still too long truncates with the full text in a tooltip.
 */
const DetailRows = ({ rows, className = '' }) => (
  <dl className={`rounded-2xl bg-inset divide-y divide-line ${className}`}>
    {rows.map(({ icon: Icon, label, value, title }) => (
      <div key={label} className="flex items-center gap-3 px-3.5 py-2.5 min-w-0">
        <Icon className="w-4 h-4 text-muted shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <dt className="text-[12px] text-muted shrink-0">{label}</dt>
        <dd
          className="ml-auto min-w-0 truncate text-right text-[12.5px] font-medium text-ink tabular-nums"
          title={title ?? (typeof value === 'string' ? value : undefined)}
        >
          {value}
        </dd>
      </div>
    ))}
  </dl>
);

export default DetailRows;
