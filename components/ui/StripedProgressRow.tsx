import React from 'react';

type BarTone = 'lavender' | 'sky' | 'mint' | 'peach' | 'amber';

const FILL_MAP: Record<BarTone, string> = {
  lavender: 'bg-qg-lavender',
  sky: 'bg-qg-sky',
  mint: 'bg-qg-mint',
  peach: 'bg-qg-peach',
  amber: 'bg-qg-amber',
};

interface StripedProgressRowProps {
  label: string;
  meta: string;
  percent: number;
  tone?: BarTone;
  onClick?: () => void;
}

/**
 * Image-1 style pill progress row with diagonal-striped empty track
 * paired with Image-2 pastel fills.
 */
export const StripedProgressRow: React.FC<StripedProgressRowProps> = ({
  label,
  meta,
  percent,
  tone = 'lavender',
  onClick,
}) => {
  const safePct = Math.max(0, Math.min(100, Math.round(percent)));
  const Row = onClick ? 'button' : 'div';

  return (
    <Row
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`w-full text-left flex flex-col gap-1.5 min-w-0 ${
        onClick ? 'cursor-pointer group' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-3 min-w-0">
        <span className="text-[13px] font-medium text-qg-ink truncate group-hover:text-qg-lavender-ink transition-colors duration-150">
          {label}
        </span>
        <span className="text-[12px] text-qg-muted tabular-nums whitespace-nowrap shrink-0">
          {meta}
        </span>
      </div>
      <div className="w-full h-2.5 rounded-full overflow-hidden qg-striped-track bg-qg-mutedSurface/60 border border-qg-line/60">
        {safePct > 0 && (
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${FILL_MAP[tone]}`}
            style={{ width: `${Math.max(4, safePct)}%` }}
          />
        )}
      </div>
    </Row>
  );
};
