import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { EmptyState } from './EmptyState';

export interface AreaTrendSeries {
  id: string;
  label: string;
  color: string; // hex/rgb string e.g. '#224228'
  fillOpacity?: number;
  values: number[];
}

interface AreaTrendChartProps {
  labels: string[];
  series: AreaTrendSeries[];
  unit?: string;
  height?: number;
  emptyTitle?: string;
  emptyDescription?: string;
}

function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = (p0.x + p1.x) / 2;
    d += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

/**
 * Image-1 smooth dual-area line chart + Image-2 floating charcoal tooltip chip.
 * Renders an honest EmptyState when there are no non-zero data points.
 */
export const AreaTrendChart: React.FC<AreaTrendChartProps> = ({
  labels,
  series,
  unit = '',
  height = 220,
  emptyTitle = 'No activity recorded yet',
  emptyDescription = 'Real study and assessment trends appear here as you progress.',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hasData = useMemo(
    () => labels.length > 0 && series.some((s) => s.values.some((v) => v > 0)),
    [labels, series]
  );

  const width = 760;
  const padL = 38;
  const padR = 14;
  const padT = 18;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxY = useMemo(() => {
    let raw = 0;
    for (const s of series) for (const v of s.values) if (v > raw) raw = v;
    if (raw <= 0) return 4;
    if (raw <= 4) return Math.ceil(raw);
    if (raw <= 10) return Math.ceil(raw / 2) * 2;
    if (raw <= 100 && unit === '%') return 100;
    return Math.ceil(raw / 4) * 4;
  }, [series, unit]);

  const ticks = [maxY, maxY * 0.75, maxY * 0.5, maxY * 0.25, 0];

  const xAt = (idx: number) =>
    labels.length <= 1 ? padL + innerW / 2 : padL + (idx / (labels.length - 1)) * innerW;
  const yAt = (val: number) => padT + innerH - Math.min(1, Math.max(0, val / maxY)) * innerH;

  if (!hasData) {
    return (
      <EmptyState
        icon={BarChart3}
        title={emptyTitle}
        description={emptyDescription}
        compact
        className="min-h-[190px]"
      />
    );
  }

  const labelStep = Math.max(1, Math.ceil(labels.length / 7));
  const activeIdx = hoverIdx !== null ? hoverIdx : null;

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center gap-4">
        {series.map((s) => (
          <div key={s.id} className="inline-flex items-center gap-1.5 text-xs text-qg-secondary">
            <span
              aria-hidden="true"
              className="w-2.5 h-2.5 rounded-[3px]"
              style={{ backgroundColor: s.color }}
            />
            <span>{s.label}</span>
          </div>
        ))}
      </div>

      <div className="relative w-full" style={{ height }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-full overflow-visible"
          role="img"
          aria-label="Activity trend chart"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            {series.map((s) => (
              <linearGradient key={s.id} id={`qg-area-${s.id}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={s.fillOpacity ?? 0.22} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.01} />
              </linearGradient>
            ))}
          </defs>

          {/* Horizontal dashed gridlines & Y ticks */}
          {ticks.map((t, i) => {
            const y = yAt(t);
            const label = Number.isInteger(t) ? `${t}${unit}` : `${t.toFixed(1)}${unit}`;
            return (
              <g key={i}>
                <line
                  x1={padL}
                  x2={width - padR}
                  y1={y}
                  y2={y}
                  stroke="rgb(var(--qg-line))"
                  strokeDasharray={i === ticks.length - 1 ? undefined : '3 4'}
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="rgb(var(--qg-muted))"
                  fontSize="11"
                  className="tabular-nums"
                >
                  {label}
                </text>
              </g>
            );
          })}

          {/* Area & curve layers */}
          {series.map((s) => {
            const pts = labels.map((_, idx) => ({ x: xAt(idx), y: yAt(s.values[idx] || 0) }));
            const lineD = buildSmoothPath(pts);
            const baseY = yAt(0);
            const areaD = `${lineD} L ${pts[pts.length - 1].x} ${baseY} L ${pts[0].x} ${baseY} Z`;
            return (
              <g key={s.id}>
                <path d={areaD} fill={`url(#qg-area-${s.id})`} />
                <path
                  d={lineD}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Hover vertical guideline & dot */}
          {activeIdx !== null && (
            <g>
              <line
                x1={xAt(activeIdx)}
                x2={xAt(activeIdx)}
                y1={padT}
                y2={yAt(0)}
                stroke="rgb(var(--qg-lavender))"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {series.map((s) => (
                <circle
                  key={s.id}
                  cx={xAt(activeIdx)}
                  cy={yAt(s.values[activeIdx] || 0)}
                  r="4.5"
                  fill="rgb(var(--qg-surface))"
                  stroke={s.color}
                  strokeWidth="2.5"
                />
              ))}
            </g>
          )}

          {/* X-axis ticks */}
          {labels.map((lbl, idx) => {
            const show = idx === 0 || idx === labels.length - 1 || idx % labelStep === 0;
            if (!show) return null;
            return (
              <text
                key={`${lbl}-${idx}`}
                x={xAt(idx)}
                y={height - 6}
                textAnchor="middle"
                fill="rgb(var(--qg-muted))"
                fontSize="11"
              >
                {lbl}
              </text>
            );
          })}

          {/* Interactive hit bands */}
          {labels.map((_, idx) => {
            const bandW = innerW / Math.max(1, labels.length);
            return (
              <rect
                key={idx}
                x={xAt(idx) - bandW / 2}
                y={padT}
                width={bandW}
                height={innerH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>

        {/* Image-2 floating charcoal tooltip chip */}
        {activeIdx !== null && (
          <div
            className="absolute z-20 pointer-events-none bg-qg-ink text-qg-surface rounded-xl px-3 py-2 shadow-qg-popover text-xs whitespace-nowrap"
            style={{
              left: `${Math.min(86, Math.max(14, (xAt(activeIdx) / width) * 100))}%`,
              top: 4,
              transform: 'translateX(-50%)',
            }}
          >
            <p className="font-medium opacity-75 text-[10.5px] mb-1">{labels[activeIdx]}</p>
            <div className="flex flex-col gap-0.5 tabular-nums">
              {series.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: s.color }} />
                    {s.label}
                  </span>
                  <span className="font-semibold">
                    {s.values[activeIdx] ?? 0}
                    {unit}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
