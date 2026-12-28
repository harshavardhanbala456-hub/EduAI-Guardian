import React from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { StatMetric } from '../../types';

interface StatCardProps {
  stat: StatMetric;
}

/**
 * Zero fake/random visualizations — renders real stat.data sparklines only.
 */
export const StatCard: React.FC<StatCardProps> = ({ stat }) => {
  const points = Array.isArray(stat.data) ? stat.data : [];
  const hasSpark = points.length >= 2 && points.some((v) => v > 0);
  const max = Math.max(1, ...points);
  const min = Math.min(0, ...points);
  const range = max - min || 1;
  const width = 64;
  const height = 28;

  return (
    <div className="bg-qg-surface p-4 rounded-card border border-qg-line flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="font-display text-2xl font-semibold text-qg-ink tabular-nums leading-none">
          {stat.value}
        </p>
        <p className="text-xs text-qg-muted mt-1.5 truncate">{stat.label}</p>
      </div>
      <div className="shrink-0 flex items-center pt-1">
        {hasSpark ? (
          <svg width={width} height={height} className="overflow-visible" aria-hidden="true">
            <path
              d={points
                .map((p, i) => {
                  const x = (i / (points.length - 1)) * width;
                  const y = height - ((p - min) / range) * height;
                  return `${i === 0 ? 'M' : 'L'} ${x},${y}`;
                })
                .join(' ')}
              fill="none"
              stroke="rgb(var(--qg-lavender))"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        ) : stat.trend === 'up' ? (
          <ArrowUp className="w-4 h-4 text-qg-mint" aria-hidden="true" />
        ) : stat.trend === 'down' ? (
          <ArrowDown className="w-4 h-4 text-qg-peach" aria-hidden="true" />
        ) : null}
      </div>
    </div>
  );
};
