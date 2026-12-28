import React, { useMemo } from 'react';
import { BarChart2 } from 'lucide-react';
import { EmptyState } from './EmptyState';

export interface StackedBarSegment {
  key: string;
  label: string;
  color: string;
}

export interface StackedBarDatum {
  label: string;
  values: Record<string, number>;
}

interface StackedBarChartProps {
  data: StackedBarDatum[];
  segments: StackedBarSegment[];
  mode?: 'count' | 'percentage';
  emptyTitle?: string;
  emptyDescription?: string;
}

/**
 * Image-1 rounded vertical stacked bars with Count / Percentage display mode.
 */
export const StackedBarChart: React.FC<StackedBarChartProps> = ({
  data,
  segments,
  mode = 'count',
  emptyTitle = 'No completed items yet',
  emptyDescription = 'Complete lessons, quizzes, coding tasks, or exams to populate this chart.',
}) => {
  const { maxTotal, hasData } = useMemo(() => {
    let max = 0;
    for (const d of data) {
      const total = segments.reduce((sum, s) => sum + Number(d.values[s.key] || 0), 0);
      if (total > max) max = total;
    }
    return { maxTotal: max, hasData: max > 0 };
  }, [data, segments]);

  if (!hasData) {
    return <EmptyState icon={BarChart2} title={emptyTitle} description={emptyDescription} compact />;
  }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex flex-wrap items-center gap-3.5 text-xs text-qg-secondary">
        {segments.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>

      <div className="flex items-end justify-between gap-2 sm:gap-3 h-44 pt-2 pb-1">
        {data.map((d, i) => {
          const total = segments.reduce((sum, s) => sum + Number(d.values[s.key] || 0), 0);
          const colHeightPct =
            mode === 'percentage' ? (total > 0 ? 100 : 0) : Math.round((total / maxTotal) * 100);
          const isLast = i === data.length - 1;

          return (
            <div
              key={`${d.label}-${i}`}
              className={`flex-1 flex flex-col items-center gap-2 h-full min-w-0 rounded-xl px-1 pt-2 ${
                isLast ? 'bg-qg-mutedSurface/60' : ''
              }`}
              title={`${d.label}: ${total}`}
            >
              <div className="w-full max-w-[26px] flex-1 flex flex-col-reverse justify-start gap-[2px]">
                {total > 0 && (
                  <div
                    className="w-full flex flex-col-reverse gap-[2px] overflow-hidden rounded-[6px]"
                    style={{ height: `${Math.max(10, colHeightPct)}%` }}
                  >
                    {segments.map((s) => {
                      const val = Number(d.values[s.key] || 0);
                      if (val <= 0) return null;
                      const share = (val / total) * 100;
                      return (
                        <div
                          key={s.key}
                          className="w-full rounded-[3px]"
                          style={{ height: `${share}%`, backgroundColor: s.color }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
              <span
                className={`text-[11px] truncate max-w-full tabular-nums ${
                  isLast ? 'font-semibold text-qg-ink' : 'text-qg-muted'
                }`}
              >
                {d.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
