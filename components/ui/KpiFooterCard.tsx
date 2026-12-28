import React from 'react';
import { LucideIcon, MoreVertical } from 'lucide-react';

type BadgeTone = 'lavender' | 'sky' | 'mint' | 'amber' | 'peach' | 'neutral';

const ICON_TONE: Record<BadgeTone, string> = {
  lavender: 'bg-qg-lavender-tint text-qg-lavender-ink border-qg-lavender-soft',
  sky: 'bg-qg-sky-tint text-qg-sky-ink border-qg-sky-soft',
  mint: 'bg-qg-mint-tint text-qg-mint-ink border-qg-mint-soft',
  amber: 'bg-qg-amber-tint text-qg-amber-ink border-qg-amber-soft',
  peach: 'bg-qg-peach-tint text-qg-peach-ink border-qg-peach-soft',
  neutral: 'bg-qg-mutedSurface text-qg-secondary border-qg-line',
};

interface KpiFooterCardProps {
  icon: LucideIcon;
  tone?: BadgeTone;
  value: string | number;
  label: string;
  hint?: string;
  hintTone?: 'mint' | 'peach' | 'amber' | 'muted';
  footerLeft?: React.ReactNode;
  footerRight?: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
  menuLabel?: string;
}

const HINT_COLOR = {
  mint: 'text-qg-mint-ink',
  peach: 'text-qg-peach-ink',
  amber: 'text-qg-amber-ink',
  muted: 'text-qg-muted',
};

/**
 * Image-3 style Admin KPI card: tinted square icon badge, crisp tabular metric,
 * 1-line label, optional trend line, menu button, and calm bottom footer strip.
 */
export const KpiFooterCard: React.FC<KpiFooterCardProps> = ({
  icon: Icon,
  tone = 'lavender',
  value,
  label,
  hint,
  hintTone = 'muted',
  footerLeft,
  footerRight,
  active = false,
  onClick,
  menuLabel = 'View details',
}) => {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={[
        'bg-qg-surface rounded-card border flex flex-col min-w-0 transition-colors duration-150',
        active
          ? 'border-qg-lavender ring-2 ring-qg-lavender/15'
          : 'border-qg-line hover:border-qg-line-strong',
        onClick ? 'cursor-pointer' : '',
      ].join(' ')}
    >
      <div className="p-4 flex items-start gap-3.5 min-w-0">
        <div
          className={`w-10 h-10 rounded-[11px] border flex items-center justify-center shrink-0 ${ICON_TONE[tone]}`}
        >
          <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <span className="font-display text-[22px] font-semibold leading-tight text-qg-ink tabular-nums">
              {value}
            </span>
            {onClick && (
              <span
                aria-label={menuLabel}
                className="w-6 h-6 rounded-md border border-qg-line text-qg-faint inline-flex items-center justify-center shrink-0"
              >
                <MoreVertical className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
            )}
          </div>
          <p className="text-[12.5px] font-medium text-qg-secondary mt-0.5 truncate">{label}</p>
          {hint && (
            <p className={`text-[11.5px] font-medium mt-1 truncate ${HINT_COLOR[hintTone]}`}>
              {hint}
            </p>
          )}
        </div>
      </div>
      {(footerLeft || footerRight) && (
        <div className="px-4 py-2.5 border-t border-qg-line flex items-center justify-between gap-2 text-[11.5px] text-qg-muted">
          <div className="min-w-0 truncate flex items-center gap-2">{footerLeft}</div>
          <div className="shrink-0">{footerRight}</div>
        </div>
      )}
    </div>
  );
};
