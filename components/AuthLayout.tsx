import React from 'react';
import { BrandMark } from './Layout/Sidebar';
import { ThemeToggle } from './ui/ThemeToggle';

interface AuthLayoutProps {
  children: React.ReactNode;
  headline?: string;
  subline?: string;
}

/**
 * Oura-derived editorial warm-paper authentication layout.
 * Deep Forest left panel with Newsreader serif typography + Warm Linen paper form side.
 */
export const AuthLayout: React.FC<AuthLayoutProps> = ({
  children,
  headline = 'Calm focus for learning. Integrity for every exam.',
  subline = 'Courses, study notes, speaking practice, and dual-camera exam proctoring inside one quiet workspace.',
}) => {
  return (
    <div className="min-h-screen qg-canvas-student flex flex-col">
      <header className="px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <BrandMark size={30} />
          <span className="font-display text-lg font-medium tracking-tight text-qg-ink">
            EduAI-Guardian
          </span>
        </div>
        <ThemeToggle />
      </header>

      <main className="flex-1 flex items-center justify-center px-4 pb-10 pt-2">
        <div className="w-full max-w-[980px] grid grid-cols-1 lg:grid-cols-12 rounded-shell bg-qg-surface border border-qg-line shadow-qg-shell overflow-hidden">
          {/* Oura Deep Forest editorial panel */}
          <div className="hidden lg:flex lg:col-span-5 flex-col justify-between p-10 bg-[#224228] text-[#F7F1E8] relative overflow-hidden">
            <div
              aria-hidden="true"
              className="absolute -top-24 -right-20 w-72 h-72 rounded-full bg-[#3D6B46]/50 blur-3xl pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute -bottom-24 -left-20 w-64 h-64 rounded-full bg-[#AF751B]/20 blur-3xl pointer-events-none"
            />

            <div className="relative z-10">
              <span className="inline-flex items-center px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-medium tracking-wide text-[#E5E0D5]">
                Academic Workspace
              </span>
              <h2 className="font-display text-[32px] font-normal leading-[1.18] tracking-tight text-[#FAF6EF] mt-7">
                {headline}
              </h2>
              <p className="text-[13.5px] text-[#D7D2C6] mt-4 leading-relaxed">
                {subline}
              </p>
            </div>

            <div className="relative z-10 border-t border-white/15 pt-5 space-y-2.5 text-[13px] text-[#ECE7DC]">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-[#DDAA61] shrink-0" />
                <span>AI courses, OCR smart notes &amp; practice labs</span>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-[#9BC49C] shrink-0" />
                <span>Verified dual-camera live exam proctoring</span>
              </div>
            </div>
          </div>

          {/* Warm crisp form panel */}
          <div className="lg:col-span-7 p-7 sm:p-11 flex flex-col justify-center bg-qg-surface">
            <div className="max-w-[390px] w-full mx-auto qg-page-enter">{children}</div>
          </div>
        </div>
      </main>
    </div>
  );
};
