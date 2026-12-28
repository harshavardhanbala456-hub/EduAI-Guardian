import React from 'react';

interface ToggleProps {
  label?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
  disabled?: boolean;
}

export const Toggle: React.FC<ToggleProps> = ({
  label,
  checked,
  onChange,
  description,
  disabled = false,
}) => {
  return (
    <div className="flex items-center justify-between gap-4">
      {(label || description) && (
        <div className="flex flex-col min-w-0">
          {label && <span className="text-sm font-medium text-qg-ink">{label}</span>}
          {description && <span className="text-xs text-qg-muted mt-0.5">{description}</span>}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label || 'Toggle setting'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={[
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border border-transparent',
          'transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-qg-lavender/50 focus-visible:ring-offset-1',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          checked ? 'bg-qg-lavender' : 'bg-qg-line-strong',
        ].join(' ')}
      >
        <span
          className={[
            'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-150 mt-[1px]',
            checked ? 'translate-x-5' : 'translate-x-[1px]',
          ].join(' ')}
        />
      </button>
    </div>
  );
};
