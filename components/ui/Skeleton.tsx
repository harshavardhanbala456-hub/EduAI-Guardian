import React from 'react';

export const SkeletonLine: React.FC<{ className?: string }> = ({ className = 'h-3.5 w-full' }) => (
  <div className={`qg-skeleton rounded-md ${className}`} aria-hidden="true" />
);

export const SkeletonKpiRow: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div
    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
    aria-label="Loading metrics…"
    role="status"
  >
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="bg-qg-surface rounded-card border border-qg-line p-5 space-y-3"
      >
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-[10px] qg-skeleton shrink-0" />
          <SkeletonLine className="h-3 w-24" />
        </div>
        <SkeletonLine className="h-7 w-20" />
        <SkeletonLine className="h-2.5 w-32" />
      </div>
    ))}
  </div>
);

export const SkeletonTable: React.FC<{ rows?: number; cols?: number }> = ({
  rows = 6,
  cols = 5,
}) => (
  <div
    className="bg-qg-surface rounded-card border border-qg-line overflow-hidden"
    aria-label="Loading table…"
    role="status"
  >
    <div className="px-5 py-3.5 bg-qg-sidebar border-b border-qg-line flex items-center gap-6">
      {Array.from({ length: cols }).map((_, i) => (
        <SkeletonLine key={i} className="h-3 flex-1 max-w-[120px]" />
      ))}
    </div>
    <div className="divide-y divide-qg-line">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="px-5 py-4 flex items-center gap-6">
          <div className="flex items-center gap-3 flex-[1.5]">
            <div className="w-8 h-8 rounded-full qg-skeleton shrink-0" />
            <div className="space-y-1.5 flex-1">
              <SkeletonLine className="h-3.5 w-36" />
              <SkeletonLine className="h-2.5 w-24" />
            </div>
          </div>
          {Array.from({ length: Math.max(1, cols - 1) }).map((_, c) => (
            <SkeletonLine key={c} className="h-3 flex-1 max-w-[100px]" />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const SkeletonCardGrid: React.FC<{ count?: number }> = ({ count = 6 }) => (
  <div
    className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5"
    aria-label="Loading items…"
    role="status"
  >
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="bg-qg-surface rounded-card border border-qg-line overflow-hidden flex flex-col"
      >
        <div className="aspect-[16/9] qg-skeleton" />
        <div className="p-5 space-y-3">
          <SkeletonLine className="h-4 w-3/4" />
          <SkeletonLine className="h-3 w-1/2" />
          <SkeletonLine className="h-2.5 w-full mt-2" />
        </div>
      </div>
    ))}
  </div>
);

export const PageSkeleton: React.FC = () => (
  <div className="flex flex-col gap-5 pb-8" aria-label="Loading page…" role="status">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="space-y-2">
        <SkeletonLine className="h-8 w-48" />
        <SkeletonLine className="h-3.5 w-72" />
      </div>
      <div className="flex items-center gap-2">
        <div className="h-9 w-24 rounded-full qg-skeleton" />
        <div className="h-9 w-28 rounded-full qg-skeleton" />
      </div>
    </div>
    <SkeletonKpiRow />
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-8 h-64 rounded-card border border-qg-line bg-qg-surface p-5 space-y-4">
        <SkeletonLine className="h-4 w-40" />
        <div className="h-44 qg-skeleton rounded-tile" />
      </div>
      <div className="lg:col-span-4 h-64 rounded-card border border-qg-line bg-qg-surface p-5 space-y-3">
        <SkeletonLine className="h-4 w-32" />
        <SkeletonLine className="h-12 w-full rounded-tile" />
        <SkeletonLine className="h-12 w-full rounded-tile" />
        <SkeletonLine className="h-12 w-full rounded-tile" />
      </div>
    </div>
  </div>
);
