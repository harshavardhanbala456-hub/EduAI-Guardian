import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalShellProps {
  open: boolean;
  onClose?: () => void;
  title?: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  hideClose?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const MAX_W = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

export const ModalShell: React.FC<ModalShellProps> = ({
  open,
  onClose,
  title,
  description,
  size = 'md',
  hideClose = false,
  children,
  footer,
}) => {
  useEffect(() => {
    if (!open || !onClose || hideClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, hideClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-[3px] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Dialog'}
      onClick={!hideClose && onClose ? onClose : undefined}
    >
      <div
        className={`w-full ${MAX_W[size]} bg-qg-surface rounded-shell border border-qg-line shadow-qg-popover max-h-[90vh] flex flex-col overflow-hidden overscroll-contain`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || (!hideClose && onClose)) && (
          <div className="px-6 pt-5 pb-4 border-b border-qg-line flex items-start justify-between gap-4 shrink-0">
            <div className="min-w-0">
              {title && (
                <h2 className="font-display text-lg font-semibold text-qg-ink leading-snug">
                  {title}
                </h2>
              )}
              {description && (
                <p className="text-[13px] text-qg-muted mt-1 leading-relaxed">{description}</p>
              )}
            </div>
            {!hideClose && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-qg-muted hover:text-qg-ink hover:bg-qg-mutedSurface transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <div className="p-6 overflow-y-auto custom-scrollbar overscroll-contain flex-1 min-h-0">
          {children}
        </div>
        {footer && (
          <div className="px-6 py-4 border-t border-qg-line bg-qg-sidebar/60 flex items-center justify-end gap-2.5 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};
