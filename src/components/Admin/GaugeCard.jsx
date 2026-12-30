import React from 'react';
import StatCard from '../Dashboard/StatCard';

const TONE_INDEX = { blue: 1, orange: 2, green: 3 };

/** Admin overview metric: the same tile as the staff dashboard, without an action. */
const GaugeCard = ({ label, value = 0, delta, tone = 'blue' }) => {
  const pct = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <StatCard
      label={label}
      value={`${pct}%`}
      numericValue={pct}
      percentage={pct}
      delta={delta !== undefined && delta !== null ? String(delta) : undefined}
      tone={TONE_INDEX[tone] || 1}
    />
  );
};

export default GaugeCard;
