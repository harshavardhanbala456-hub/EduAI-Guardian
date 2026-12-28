import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

export interface PaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
}

function buildPageList(current: number, total: number): Array<number | 'ellipsis-l' | 'ellipsis-r'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis-l' | 'ellipsis-r'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) pages.push('ellipsis-l');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('ellipsis-r');
  pages.push(total);
  return pages;
}

/**
 * Reusable indexed pagination control for all Student & Faculty lists/tables.
 * Displays exact item range, numbered page buttons with ellipsis, Prev/Next/First/Last,
 * and an optional rows-per-page selector.
 */
export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [6, 10, 20, 50],
  itemLabel = 'items',
  className = '',
}) => {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const start = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, totalItems);
  const pageList = buildPageList(safePage, totalPages);

  if (totalItems === 0) return null;

  const btnBase =
    'h-8 min-w-[32px] px-2 rounded-[8px] border text-xs font-medium tabular-nums inline-flex items-center justify-center transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <nav
      aria-label={`Pagination for ${itemLabel}`}
      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-qg-line ${className}`}
    >
      <div className="flex flex-wrap items-center gap-3 text-xs text-qg-muted">
        <span className="tabular-nums">
          Showing <strong className="font-semibold text-qg-ink">{start}–{end}</strong> of{' '}
          <strong className="font-semibold text-qg-ink">{totalItems}</strong> {itemLabel}
        </span>

        {onPageSizeChange && (
          <label className="inline-flex items-center gap-1.5">
            <span>Rows</span>
            <select
              aria-label={`Rows per page for ${itemLabel}`}
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-7 px-2 rounded-[7px] border border-qg-line bg-qg-surface text-xs text-qg-ink tabular-nums focus:outline-none focus:border-qg-cobalt cursor-pointer"
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="flex items-center gap-1 flex-wrap">
        <button
          type="button"
          onClick={() => onPageChange(1)}
          disabled={safePage <= 1}
          aria-label="First page"
          className={`${btnBase} bg-qg-surface border-qg-line text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink hidden sm:inline-flex`}
        >
          <ChevronsLeft className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label="Previous page"
          className={`${btnBase} bg-qg-surface border-qg-line text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink px-2.5 gap-1`}
        >
          <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Prev</span>
        </button>

        {pageList.map((entry) =>
          typeof entry === 'string' ? (
            <span key={entry} className="px-1.5 text-xs text-qg-faint select-none" aria-hidden="true">
              …
            </span>
          ) : (
            <button
              key={entry}
              type="button"
              onClick={() => onPageChange(entry)}
              aria-current={entry === safePage ? 'page' : undefined}
              aria-label={`Page ${entry}`}
              className={`${btnBase} ${
                entry === safePage
                  ? 'bg-qg-forest text-white border-qg-forest shadow-qg-pill'
                  : 'bg-qg-surface border-qg-line text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink'
              }`}
            >
              {entry}
            </button>
          )
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= totalPages}
          aria-label="Next page"
          className={`${btnBase} bg-qg-surface border-qg-line text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink px-2.5 gap-1`}
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onPageChange(totalPages)}
          disabled={safePage >= totalPages}
          aria-label="Last page"
          className={`${btnBase} bg-qg-surface border-qg-line text-qg-secondary hover:bg-qg-mutedSurface hover:text-qg-ink hidden sm:inline-flex`}
        >
          <ChevronsRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
};
