import React from 'react';
import { AuthImage } from '../Proctoring/AuthImage';

type AvatarTone = 'lavender' | 'sky' | 'mint' | 'peach' | 'amber' | 'ink';

const TONE_MAP: Record<AvatarTone, string> = {
  lavender: 'bg-qg-lavender-tint text-qg-lavender-ink border-qg-lavender-soft',
  sky: 'bg-qg-sky-tint text-qg-sky-ink border-qg-sky-soft',
  mint: 'bg-qg-mint-tint text-qg-mint-ink border-qg-mint-soft',
  peach: 'bg-qg-peach-tint text-qg-peach-ink border-qg-peach-soft',
  amber: 'bg-qg-amber-tint text-qg-amber-ink border-qg-amber-soft',
  ink: 'bg-qg-ink text-qg-surface border-transparent',
};

const TONES: AvatarTone[] = ['lavender', 'sky', 'mint', 'peach', 'amber'];

function pickTone(seed: string): AvatarTone {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return TONES[hash % TONES.length];
}

export function getInitials(name?: string): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'U';
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface InitialsAvatarProps {
  name?: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  tone?: AvatarTone;
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-6 h-6 text-[10px]',
  sm: 'w-8 h-8 text-[11px]',
  md: 'w-9 h-9 text-xs',
  lg: 'w-14 h-14 text-base',
};

export const InitialsAvatar: React.FC<InitialsAvatarProps> = ({
  name,
  src,
  size = 'sm',
  tone,
  className = '',
}) => {
  const resolvedTone = tone || pickTone(name || 'user');
  const initials = getInitials(name);

  if (src) {
    return (
      <span
        className={[
          'inline-flex items-center justify-center rounded-full border overflow-hidden shrink-0 select-none bg-qg-mutedSurface',
          SIZE_MAP[size],
          'border-qg-line-strong',
          className,
        ].join(' ')}
      >
        <AuthImage
          src={src}
          alt={name || 'Profile photo'}
          className="w-full h-full object-cover"
          fallback={
            <span
              aria-hidden="true"
              className={`w-full h-full inline-flex items-center justify-center font-semibold tracking-tight ${TONE_MAP[resolvedTone]}`}
            >
              {initials}
            </span>
          }
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={[
        'inline-flex items-center justify-center rounded-full border font-semibold shrink-0 select-none tracking-tight',
        SIZE_MAP[size],
        TONE_MAP[resolvedTone],
        className,
      ].join(' ')}
    >
      {initials}
    </span>
  );
};
