import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'google';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  fullWidth?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-qg-forest text-white hover:bg-qg-forest/90 shadow-qg-pill border border-transparent',
  accent:
    'bg-qg-cobalt text-white hover:bg-qg-cobalt/90 shadow-qg-pill border border-transparent',
  secondary:
    'bg-qg-surface text-qg-ink border border-qg-line-strong/80 hover:bg-qg-mutedSurface hover:border-qg-line-strong',
  ghost:
    'bg-transparent text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink border border-transparent',
  danger:
    'bg-qg-peach-tint text-qg-peach-ink border border-qg-peach-soft hover:bg-qg-peach-soft/60',
  google:
    'bg-qg-surface text-qg-ink border border-qg-line hover:bg-qg-mutedSurface hover:border-qg-line-strong',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-xs rounded-full gap-1.5',
  md: 'h-10 px-4.5 px-[18px] text-[13.5px] rounded-full gap-2',
  lg: 'h-11 px-6 text-sm rounded-full gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  fullWidth = false,
  leftIcon,
  rightIcon,
  className = '',
  disabled,
  type = 'button',
  ...props
}) => {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={[
        'inline-flex items-center justify-center font-medium whitespace-nowrap select-none cursor-pointer',
        'transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-qg-lavender/50 focus-visible:ring-offset-1',
        'disabled:opacity-55 disabled:cursor-not-allowed active:translate-y-px',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth ? 'w-full' : '',
        className,
      ].join(' ')}
      {...props}
    >
      {isLoading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>Processing…</span>
        </>
      ) : (
        <>
          {leftIcon && <span className="shrink-0">{leftIcon}</span>}
          {children}
          {rightIcon && <span className="shrink-0">{rightIcon}</span>}
        </>
      )}
    </button>
  );
};
