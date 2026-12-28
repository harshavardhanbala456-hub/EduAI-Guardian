import React from 'react';

export interface UnderlineTabItem<T extends string> {
  value: T;
  label: string;
  count?: number;
}

interface UnderlineTabsProps<T extends string> {
  items: UnderlineTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

export function UnderlineTabs<T extends string>({
  items,
  value,
  onChange,
  className = '',
}: UnderlineTabsProps<T>) {
  return (
    <div
      role="tablist"
      className={`flex items-center gap-5 border-b border-qg-line overflow-x-auto scrollbar-none ${className}`}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={[
              'relative pb-2.5 text-[13.5px] font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer shrink-0 flex items-center gap-1.5',
              active ? 'text-qg-ink' : 'text-qg-muted hover:text-qg-ink',
            ].join(' ')}
          >
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={`text-[11px] font-medium tabular-nums px-1.5 py-0.5 rounded-full ${
                  active
                    ? 'bg-qg-lavender-tint text-qg-lavender-ink'
                    : 'bg-qg-mutedSurface text-qg-muted'
                }`}
              >
                {item.count}
              </span>
            )}
            {active && (
              <span
                aria-hidden="true"
                className="absolute left-0 right-0 -bottom-px h-[2px] rounded-full bg-qg-ink"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
