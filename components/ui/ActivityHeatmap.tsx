import React, { useMemo } from 'react';

export interface HeatmapStat {
  label: string;
  value: string;
}

interface ActivityHeatmapProps {
  /** 7 rows (Mon..Sun) × 24 cols (00..23) of real integer counts */
  matrix: number[][];
  stats?: HeatmapStat[];
  emptyMessage?: string;
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = ['00', '06', '12', '18'];

/**
 * Image-1 7×24 activity heatmap matrix using Image-2 pastel lavender intensity levels.
 */
export const ActivityHeatmap: React.FC<ActivityHeatmapProps> = ({
  matrix,
  stats = [],
  emptyMessage,
}) => {
  const { normalized, maxVal, total } = useMemo(() => {
    const rows = Array.from({ length: 7 }, (_, r) =>
      Array.from({ length: 24 }, (_, c) => Number(matrix?.[r]?.[c] || 0))
    );
    let max = 0;
    let sum = 0;
    for (const row of rows) {
      for (const v of row) {
        if (v > max) max = v;
        sum += v;
      }
    }
    return { normalized: rows, maxVal: max, total: sum };
  }, [matrix]);

  const cellClass = (value: number) => {
    if (value <= 0 || maxVal <= 0) return 'bg-qg-mutedSurface';
    const ratio = value / maxVal;
    if (ratio < 0.34) return 'bg-qg-lavender-soft/65';
    if (ratio < 0.67) return 'bg-qg-lavender/55';
    return 'bg-qg-lavender';
  };

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex items-center justify-end gap-3 text-[11px] text-qg-muted">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-qg-mutedSurface border border-qg-line" />
          None
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-qg-lavender-soft/65" />
          Low
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-qg-lavender/55" />
          Mid
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-[3px] bg-qg-lavender" />
          High
        </span>
      </div>

      <div className="flex flex-col xl:flex-row gap-5 min-w-0">
        <div className="flex-1 min-w-0 overflow-x-auto scrollbar-none">
          <div className="min-w-[360px]">
            <div className="grid grid-cols-[32px_1fr] gap-2 mb-1">
              <div />
              <div className="grid grid-cols-4 text-[10px] text-qg-faint tabular-nums">
                {HOURS.map((h) => (
                  <span key={h}>{h}</span>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              {normalized.map((row, r) => (
                <div key={DAYS[r]} className="grid grid-cols-[32px_1fr] gap-2 items-center">
                  <span className="text-[11px] text-qg-muted">{DAYS[r]}</span>
                  <div className="grid grid-cols-24 gap-[3px]" style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }}>
                    {row.map((val, c) => (
                      <span
                        key={c}
                        title={`${DAYS[r]} ${String(c).padStart(2, '0')}:00 — ${val}`}
                        className={`aspect-square rounded-[3px] ${cellClass(val)}`}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {total === 0 && emptyMessage && (
              <p className="text-xs text-qg-muted mt-3">{emptyMessage}</p>
            )}
          </div>
        </div>

        {stats.length > 0 && (
          <div className="xl:w-44 shrink-0 flex flex-row xl:flex-col flex-wrap gap-x-5 gap-y-3 border-t xl:border-t-0 xl:border-l border-qg-line pt-3 xl:pt-0 xl:pl-4">
            {stats.map((s) => (
              <div key={s.label} className="min-w-[110px]">
                <p className="text-[11px] text-qg-muted">{s.label}</p>
                <p className="text-[12.5px] font-medium text-qg-ink tabular-nums mt-0.5">{s.value}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
