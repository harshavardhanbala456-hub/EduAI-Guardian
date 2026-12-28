import React, { useId } from 'react';
import { Check, AlertCircle } from 'lucide-react';
import { ValidationStatus } from '../../types';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  status?: ValidationStatus;
  errorMessage?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
  rightSlot?: React.ReactNode;
}

export const Input: React.FC<InputProps> = ({
  status = ValidationStatus.Idle,
  errorMessage,
  hint,
  leftIcon,
  rightSlot,
  className = '',
  label,
  id,
  ...props
}) => {
  const autoId = useId();
  const inputId = id || autoId;

  const borderClass =
    status === ValidationStatus.Valid
      ? 'border-qg-mint focus:border-qg-mint focus:ring-qg-mint/20'
      : status === ValidationStatus.Invalid || errorMessage
        ? 'border-qg-peach focus:border-qg-peach focus:ring-qg-peach/20'
        : 'border-qg-line focus:border-qg-lavender focus:ring-qg-lavender/20';

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-[13px] font-medium text-qg-ink mb-1.5"
        >
          {label}
        </label>
      )}
      <div className="relative">
        {leftIcon && (
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-qg-faint pointer-events-none">
            {leftIcon}
          </div>
        )}
        <input
          id={inputId}
          className={[
            'w-full h-11 rounded-[11px] bg-qg-surface border text-sm text-qg-ink placeholder:text-qg-faint',
            'transition-colors duration-150 focus:outline-none focus:ring-2',
            borderClass,
            leftIcon ? 'pl-10' : 'pl-3.5',
            rightSlot || status !== ValidationStatus.Idle ? 'pr-10' : 'pr-3.5',
            className,
          ].join(' ')}
          {...props}
        />
        {(rightSlot || status === ValidationStatus.Valid || status === ValidationStatus.Invalid) && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {rightSlot}
            {!rightSlot && status === ValidationStatus.Valid && (
              <Check className="w-4 h-4 text-qg-mint" aria-hidden="true" />
            )}
            {!rightSlot && status === ValidationStatus.Invalid && (
              <AlertCircle className="w-4 h-4 text-qg-peach" aria-hidden="true" />
            )}
          </div>
        )}
      </div>
      {(errorMessage || hint) && (
        <p
          className={`text-xs mt-1.5 ${
            errorMessage ? 'text-qg-peach-ink' : 'text-qg-muted'
          }`}
          role={errorMessage ? 'alert' : undefined}
        >
          {errorMessage || hint}
        </p>
      )}
    </div>
  );
};
