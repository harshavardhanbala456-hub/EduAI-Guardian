import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface DrawerShellProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  widthClass?: string;
  headerActions?: React.ReactNode;
  children: React.ReactNode;
}

export const DrawerShell: React.FC<DrawerShellProps> = ({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-2xl',
  headerActions,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex justify-end bg-slate-950/35 backdrop-blur-[2px] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Details panel'}
      onClick={onClose}
    >
      <aside
        className={`w-full ${widthClass} h-full bg-qg-surface border-l border-qg-line shadow-qg-popover flex flex-col overscroll-contain`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-qg-line flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            {title && (
              <h2 className="font-display text-base font-semibold text-qg-ink truncate">{title}</h2>
            )}
            {subtitle && <p className="text-xs text-qg-muted mt-0.5 truncate">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-mutedSurface transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar overscroll-contain p-6 min-h-0">
          {children}
        </div>
      </aside>
    </div>,
    document.body
  );
};
