import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { cn } from "../../shared/utils";
import { DropdownSelect } from "./DropdownSelect";

export interface PaginationBarProps {
  currentPage: number;
  totalPages: number;
  pageSize: number;
  pageSizeOptions?: number[];
  onPageChange: (nextPage: number) => void;
  onPageSizeChange?: (nextPageSize: number) => void;
  className?: string;
}

type PageToken = number | "ellipsis-left" | "ellipsis-right";

function buildPageTokens(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const tokens: PageToken[] = [1];
  const windowStart = Math.max(2, currentPage - 1);
  const windowEnd = Math.min(totalPages - 1, currentPage + 1);

  if (windowStart > 2) tokens.push("ellipsis-left");
  for (let p = windowStart; p <= windowEnd; p += 1) {
    tokens.push(p);
  }
  if (windowEnd < totalPages - 1) tokens.push("ellipsis-right");

  tokens.push(totalPages);
  return tokens;
}

export function PaginationBar({
  currentPage,
  totalPages,
  pageSize,
  pageSizeOptions = [10, 20, 50, 100],
  onPageChange,
  onPageSizeChange,
  className,
}: PaginationBarProps) {
  const safeTotalPages = Math.max(1, totalPages);
  const safeCurrentPage = Math.min(Math.max(1, currentPage), safeTotalPages);
  const pageTokens = buildPageTokens(safeCurrentPage, safeTotalPages);
  const normalizedOptions = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b);

  return (
    <nav
      aria-label="Phân trang danh sách"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-xs sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div>
        {onPageSizeChange && (
          <div className="inline-flex items-center gap-2.5 text-sm text-text-secondary">
            <span className="whitespace-nowrap font-medium">Hiển thị:</span>
            <DropdownSelect
              ariaLabel="Số lượng hiển thị mỗi trang"
              value={String(pageSize)}
              options={normalizedOptions.map((option) => ({
                value: String(option),
                label: `${option} / trang`,
              }))}
              onChange={(nextValue) => onPageSizeChange(Number(nextValue))}
              className="min-w-[118px]"
            />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
        <span className="text-sm font-medium text-text-muted mr-1">
          Trang <strong className="text-text-primary">{safeCurrentPage}</strong> / {safeTotalPages}
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {safeTotalPages > 3 && (
            <button
              type="button"
              disabled={safeCurrentPage <= 1}
              onClick={() => onPageChange(1)}
              aria-label="Trang đầu"
              title="Trang đầu"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-white px-2.5 text-sm font-medium text-text-secondary transition hover:bg-slate-50 hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronsLeft className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            disabled={safeCurrentPage <= 1}
            onClick={() => onPageChange(safeCurrentPage - 1)}
            aria-label="Trang trước"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-white px-3 text-sm font-medium text-text-primary transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-4 w-4" />
            <span>Trang trước</span>
          </button>

          <div className="hidden sm:flex items-center gap-1">
            {pageTokens.map((token) =>
              typeof token === "number" ? (
                <button
                  key={token}
                  type="button"
                  onClick={() => onPageChange(token)}
                  aria-current={token === safeCurrentPage ? "page" : undefined}
                  aria-label={`Trang ${token}`}
                  className={cn(
                    "inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm font-semibold transition",
                    token === safeCurrentPage
                      ? "border-brand-700 bg-brand-700 text-white shadow-2xs"
                      : "border-border bg-white text-text-primary hover:bg-slate-50"
                  )}
                >
                  {token}
                </button>
              ) : (
                <span
                  key={token}
                  aria-hidden="true"
                  className="inline-flex h-9 min-w-7 items-center justify-center text-sm font-semibold text-text-muted"
                >
                  …
                </span>
              )
            )}
          </div>

          <button
            type="button"
            disabled={safeCurrentPage >= safeTotalPages}
            onClick={() => onPageChange(safeCurrentPage + 1)}
            aria-label="Trang sau"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-border bg-white px-3 text-sm font-medium text-text-primary transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>Trang sau</span>
            <ChevronRight className="h-4 w-4" />
          </button>

          {safeTotalPages > 3 && (
            <button
              type="button"
              disabled={safeCurrentPage >= safeTotalPages}
              onClick={() => onPageChange(safeTotalPages)}
              aria-label="Trang cuối"
              title="Trang cuối"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-white px-2.5 text-sm font-medium text-text-secondary transition hover:bg-slate-50 hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronsRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
