import React from 'react';
import { Award } from 'lucide-react';
import { EmptyState } from '../ui/EmptyState';

/**
 * Removed hardcoded "2,400 XP / Top 10%" demo widget.
 * Displays real values only when provided via props; otherwise renders an honest empty state.
 */
interface XPWidgetProps {
  xp?: number;
  rankLabel?: string;
}

export const XPWidget: React.FC<XPWidgetProps> = ({ xp, rankLabel }) => {
  if (typeof xp !== 'number' || xp <= 0) {
    return (
      <div className="bg-qg-surface rounded-card border border-qg-line p-5">
        <EmptyState
          icon={Award}
          title="No points recorded yet"
          description="Points appear after you complete real lessons and graded assessments."
          compact
        />
      </div>
    );
  }

  return (
    <div className="bg-qg-surface rounded-card border border-qg-line p-5 flex items-center gap-4">
      <div className="w-11 h-11 rounded-[12px] bg-qg-lavender-tint border border-qg-lavender-soft text-qg-lavender-ink flex items-center justify-center shrink-0">
        <Award className="w-5 h-5" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <p className="font-display text-2xl font-semibold text-qg-ink tabular-nums leading-none">
          {new Intl.NumberFormat().format(xp)} XP
        </p>
        {rankLabel && <p className="text-xs text-qg-muted mt-1">{rankLabel}</p>}
      </div>
    </div>
  );
};
