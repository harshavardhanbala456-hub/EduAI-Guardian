import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type QgTheme = 'light' | 'dim';

export function applyTheme(theme: QgTheme) {
  const root = document.documentElement;
  if (theme === 'dim') {
    root.setAttribute('data-theme', 'dim');
  } else {
    root.removeAttribute('data-theme');
  }
  const meta = document.getElementById('qg-theme-color');
  if (meta) meta.setAttribute('content', theme === 'dim' ? '#141311' : '#F7F1E8');
  try {
    localStorage.setItem('qg_theme', theme);
  } catch {
    // ignore storage errors
  }
}

export const ThemeToggle: React.FC<{ className?: string }> = ({ className = '' }) => {
  const [theme, setTheme] = useState<QgTheme>('light');

  useEffect(() => {
    setTheme(document.documentElement.getAttribute('data-theme') === 'dim' ? 'dim' : 'light');
  }, []);

  const select = (next: QgTheme) => {
    setTheme(next);
    applyTheme(next);
  };

  return (
    <div
      role="group"
      aria-label="Color theme"
      className={`inline-flex items-center p-0.5 rounded-full bg-qg-mutedSurface border border-qg-line ${className}`}
    >
      <button
        type="button"
        onClick={() => select('light')}
        aria-label="Light pastel theme"
        aria-pressed={theme === 'light'}
        className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
          theme === 'light'
            ? 'bg-qg-ink text-qg-surface shadow-qg-pill'
            : 'text-qg-muted hover:text-qg-ink'
        }`}
      >
        <Sun className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => select('dim')}
        aria-label="Soft slate dim theme"
        aria-pressed={theme === 'dim'}
        className={`w-7 h-7 rounded-full inline-flex items-center justify-center transition-colors duration-150 cursor-pointer ${
          theme === 'dim'
            ? 'bg-qg-ink text-qg-surface shadow-qg-pill'
            : 'text-qg-muted hover:text-qg-ink'
        }`}
      >
        <Moon className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
