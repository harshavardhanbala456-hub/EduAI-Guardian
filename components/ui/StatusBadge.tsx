import React from 'react';

export type StatusTone = 'lavender' | 'sky' | 'mint' | 'amber' | 'peach' | 'neutral' | 'ink';

const BADGE_MAP: Record<StatusTone, string> = {
  lavender: 'bg-qg-lavender-tint text-qg-lavender-ink border-qg-lavender-soft',
  sky: 'bg-qg-sky-tint text-qg-sky-ink border-qg-sky-soft',
  mint: 'bg-qg-mint-tint text-qg-mint-ink border-qg-mint-soft',
  amber: 'bg-qg-amber-tint text-qg-amber-ink border-qg-amber-soft',
  peach: 'bg-qg-peach-tint text-qg-peach-ink border-qg-peach-soft',
  neutral: 'bg-qg-mutedSurface text-qg-secondary border-qg-line',
  ink: 'bg-qg-ink text-qg-surface border-transparent',
};

const DOT_MAP: Record<StatusTone, string> = {
  lavender: 'bg-qg-lavender',
  sky: 'bg-qg-sky',
  mint: 'bg-qg-mint',
  amber: 'bg-qg-amber',
  peach: 'bg-qg-peach',
  neutral: 'bg-qg-faint',
  ink: 'bg-qg-surface',
};

interface StatusBadgeProps {
  tone?: StatusTone;
  dot?: boolean;
  pulse?: boolean;
  children: React.ReactNode;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'neutral',
  dot = false,
  pulse = false,
  children,
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap ${BADGE_MAP[tone]} ${className}`}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${DOT_MAP[tone]} ${
            pulse ? 'animate-pulse' : ''
          }`}
        />
      )}
      {children}
    </span>
  );
};
