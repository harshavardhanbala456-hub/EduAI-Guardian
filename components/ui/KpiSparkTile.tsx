import React from 'react';
import { LucideIcon } from 'lucide-react';

interface KpiSparkTileProps {
  icon: LucideIcon;
  label: string;
  value: string | number;
  unit?: string;
  delta?: string;
  deltaTone?: 'mint' | 'peach' | 'neutral' | 'lavender';
  sparkValues?: number[];
  highlight?: boolean;
  onClick?: () => void;
}

const DELTA_CLS = {
  mint: 'bg-qg-mint-tint text-qg-mint-ink',
  peach: 'bg-qg-peach-tint text-qg-peach-ink',
  lavender: 'bg-qg-lavender-tint text-qg-lavender-ink',
  neutral: 'bg-qg-mutedSurface text-qg-muted',
};

/**
 * Image-1 style KPI cell with 15-bar micro sparkline (first tile highlighted in Image-2 lavender).
 * Shows real data only — if sparkValues is empty, renders calm hairline bars reflecting zero baseline.
 */
export const KpiSparkTile: React.FC<KpiSparkTileProps> = ({
  icon: Icon,
  label,
  value,
  unit,
  delta,
  deltaTone = 'neutral',
  sparkValues = [],
  highlight = false,
  onClick,
}) => {
  const padded = (() => {
    if (sparkValues.length === 0) return Array(15).fill(0);
    if (sparkValues.length >= 15) return sparkValues.slice(-15);
    return [...Array(15 - sparkValues.length).fill(0), ...sparkValues];
  })();
  const maxVal = Math.max(1, ...padded);
  const hasRealSeries = sparkValues.some((v) => v > 0);

  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={[
        'text-left w-full p-5 flex flex-col justify-between gap-4 min-w-0 transition-colors duration-150',
        onClick ? 'cursor-pointer hover:bg-qg-mutedSurface/40' : '',
      ].join(' ')}
    >
      <div className="flex items-center gap-1.5 text-[13px] font-medium text-qg-muted min-w-0">
        <Icon className="w-3.5 h-3.5 shrink-0 text-qg-faint" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>

      <div className="flex items-baseline justify-between gap-2 flex-wrap">
        <div className="flex items-baseline gap-1 min-w-0">
          <span className="font-display text-[26px] font-semibold tracking-tight text-qg-ink tabular-nums leading-none">
            {value}
          </span>
          {unit && <span className="text-sm font-medium text-qg-muted">{unit}</span>}
        </div>
        {delta && (
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums whitespace-nowrap ${DELTA_CLS[deltaTone]}`}
          >
            {delta}
          </span>
        )}
      </div>

      <div className="flex items-end gap-[3px] h-7" aria-hidden="true">
        {padded.map((v, i) => {
          const pct = hasRealSeries ? Math.max(16, Math.round((v / maxVal) * 100)) : 22;
          return (
            <span
              key={i}
              className={[
                'flex-1 rounded-[3px] transition-colors duration-150',
                highlight
                  ? hasRealSeries && v > 0
                    ? 'bg-qg-lavender'
                    : 'bg-qg-lavender-soft'
                  : 'bg-qg-line',
              ].join(' ')}
              style={{ height: `${pct}%` }}
            />
          );
        })}
      </div>
    </Wrapper>
  );
};
