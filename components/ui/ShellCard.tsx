import React from 'react';

interface ShellCardProps {
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  footer?: React.ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  className?: string;
  children: React.ReactNode;
}

const PAD_MAP = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6',
};

export const ShellCard: React.FC<ShellCardProps> = ({
  title,
  subtitle,
  action,
  footer,
  padding = 'md',
  className = '',
  children,
}) => {
  return (
    <section
      className={`bg-qg-surface rounded-card border border-qg-line shadow-[0_1px_2px_rgba(15,23,42,0.025)] flex flex-col min-w-0 ${className}`}
    >
      {(title || action) && (
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0">
            {title && (
              <h3 className="font-display text-[15px] font-semibold text-qg-ink leading-snug truncate">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="text-xs text-qg-muted mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      <div className={`flex-1 min-w-0 ${title || action ? 'px-5 pb-5' : PAD_MAP[padding]}`}>
        {children}
      </div>
      {footer && (
        <div className="px-5 py-3 border-t border-qg-line text-xs text-qg-muted flex items-center justify-between gap-2">
          {footer}
        </div>
      )}
    </section>
  );
};
