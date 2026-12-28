/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './index.tsx',
    './App.tsx',
    './screens/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './hooks/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['Newsreader', 'Georgia', 'Cambria', 'Times New Roman', 'serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        /* Oura-derived QuantumGuard tokens (theme-aware via CSS RGB triplets) */
        qg: {
          outer: 'rgb(var(--qg-outer) / <alpha-value>)',
          canvas: 'rgb(var(--qg-canvas) / <alpha-value>)',
          'canvas-alt': 'rgb(var(--qg-canvas-alt) / <alpha-value>)',
          sidebar: 'rgb(var(--qg-sidebar) / <alpha-value>)',
          surface: 'rgb(var(--qg-surface) / <alpha-value>)',
          mutedSurface: 'rgb(var(--qg-surface-muted) / <alpha-value>)',
          line: 'rgb(var(--qg-line) / <alpha-value>)',
          'line-strong': 'rgb(var(--qg-line-strong) / <alpha-value>)',
          ink: 'rgb(var(--qg-ink) / <alpha-value>)',
          secondary: 'rgb(var(--qg-secondary) / <alpha-value>)',
          muted: 'rgb(var(--qg-muted) / <alpha-value>)',
          faint: 'rgb(var(--qg-faint) / <alpha-value>)',
          /* Native Oura brand roles */
          forest: 'rgb(var(--qg-forest) / <alpha-value>)',
          cobalt: 'rgb(var(--qg-cobalt) / <alpha-value>)',
          ochre: 'rgb(var(--qg-ochre) / <alpha-value>)',
          clay: 'rgb(var(--qg-clay) / <alpha-value>)',
          sage: 'rgb(var(--qg-sage) / <alpha-value>)',
          /* Semantic slots kept consistent across components */
          lavender: 'rgb(var(--qg-lavender) / <alpha-value>)',
          'lavender-soft': 'rgb(var(--qg-lavender-soft) / <alpha-value>)',
          'lavender-tint': 'rgb(var(--qg-lavender-tint) / <alpha-value>)',
          'lavender-ink': 'rgb(var(--qg-lavender-ink) / <alpha-value>)',
          sky: 'rgb(var(--qg-sky) / <alpha-value>)',
          'sky-soft': 'rgb(var(--qg-sky-soft) / <alpha-value>)',
          'sky-tint': 'rgb(var(--qg-sky-tint) / <alpha-value>)',
          'sky-ink': 'rgb(var(--qg-sky-ink) / <alpha-value>)',
          mint: 'rgb(var(--qg-mint) / <alpha-value>)',
          'mint-soft': 'rgb(var(--qg-mint-soft) / <alpha-value>)',
          'mint-tint': 'rgb(var(--qg-mint-tint) / <alpha-value>)',
          'mint-ink': 'rgb(var(--qg-mint-ink) / <alpha-value>)',
          peach: 'rgb(var(--qg-peach) / <alpha-value>)',
          'peach-soft': 'rgb(var(--qg-peach-soft) / <alpha-value>)',
          'peach-tint': 'rgb(var(--qg-peach-tint) / <alpha-value>)',
          'peach-ink': 'rgb(var(--qg-peach-ink) / <alpha-value>)',
          amber: 'rgb(var(--qg-amber) / <alpha-value>)',
          'amber-soft': 'rgb(var(--qg-amber-soft) / <alpha-value>)',
          'amber-tint': 'rgb(var(--qg-amber-tint) / <alpha-value>)',
          'amber-ink': 'rgb(var(--qg-amber-ink) / <alpha-value>)',
        },
        /* Legacy aliases remapped to Oura Deep Forest & Action Cobalt */
        primary: {
          DEFAULT: 'rgb(var(--qg-forest) / <alpha-value>)',
          dark: 'rgb(var(--qg-lavender-ink) / <alpha-value>)',
          light: 'rgb(var(--qg-lavender-soft) / <alpha-value>)',
        },
        secondary: {
          DEFAULT: 'rgb(var(--qg-ink) / <alpha-value>)',
        },
        success: '#3D6B46',
        warning: '#AF751B',
        error: '#C93B25',
        charcoal: {
          DEFAULT: 'rgb(var(--qg-ink) / <alpha-value>)',
          light: 'rgb(var(--qg-surface-muted) / <alpha-value>)',
          border: 'rgb(var(--qg-line) / <alpha-value>)',
          canvas: 'rgb(var(--qg-canvas) / <alpha-value>)',
        },
        slate: {
          850: '#1C1B1A',
        },
      },
      boxShadow: {
        'qg-card': 'var(--qg-shadow-card)',
        'qg-pill': 'var(--qg-shadow-pill)',
        'qg-shell': 'var(--qg-shadow-shell)',
        'qg-popover': 'var(--qg-shadow-popover)',
      },
      borderRadius: {
        shell: '18px',
        card: '14px',
        tile: '10px',
      },
      animation: {
        'fade-in': 'fadeIn 0.22s ease-out',
        'slide-up': 'slideUp 0.26s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { transform: 'translateY(6px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
