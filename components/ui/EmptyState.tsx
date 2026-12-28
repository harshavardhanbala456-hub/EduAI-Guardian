import React from 'react';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center rounded-tile border border-dashed border-qg-line bg-qg-mutedSurface/45 ${
        compact ? 'py-7 px-4' : 'py-12 px-6'
      } ${className}`}
    >
      <div className="w-10 h-10 rounded-xl bg-qg-surface border border-qg-line flex items-center justify-center mb-3 text-qg-faint">
        <Icon className="w-5 h-5" aria-hidden="true" />
      </div>
      <p className="text-sm font-medium text-qg-ink">{title}</p>
      {description && (
        <p className="text-xs text-qg-muted mt-1 max-w-xs leading-relaxed">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};
