import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { cn } from "../../shared/utils";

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
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(true);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const safeTotalPages = Math.max(1, totalPages);
  const safeCurrentPage = Math.min(Math.max(1, currentPage), safeTotalPages);
  const pageTokens = buildPageTokens(safeCurrentPage, safeTotalPages);
  const normalizedOptions = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMenuOpen]);

  const handleToggleMenu = () => {
    if (!isMenuOpen && menuContainerRef.current) {
      const rect = menuContainerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUpward(spaceBelow < 200);
    }
    setIsMenuOpen((prev) => !prev);
  };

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
            <div ref={menuContainerRef} className="relative">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={isMenuOpen}
                aria-label="Số lượng hiển thị mỗi trang"
                onClick={handleToggleMenu}
                className={cn(
                  "inline-flex h-9 min-w-[118px] items-center justify-between gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-text-primary shadow-2xs transition",
                  isMenuOpen
                    ? "border-brand-700 ring-2 ring-brand-700/15"
                    : "border-border hover:border-brand-700/50 hover:bg-slate-50/70"
                )}
              >
                <span>{pageSize} / trang</span>
                <ChevronDown
                  className={cn(
                    "h-4 w-4 shrink-0 text-text-secondary transition-transform duration-150",
                    isMenuOpen && "rotate-180 text-brand-700"
                  )}
                />
              </button>

              {isMenuOpen && (
                <ul
                  role="listbox"
                  aria-label="Chọn số lượng hiển thị mỗi trang"
                  className={cn(
                    "absolute left-0 z-30 min-w-full overflow-hidden rounded-xl border border-border bg-white p-1 shadow-lg",
                    openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
                  )}
                >
                  {normalizedOptions.map((option) => {
                    const isSelected = option === pageSize;
                    return (
                      <li key={option} role="option" aria-selected={isSelected}>
                        <button
                          type="button"
                          onClick={() => {
                            setIsMenuOpen(false);
                            if (option !== pageSize) {
                              onPageSizeChange(option);
                            }
                          }}
                          className={cn(
                            "flex h-9 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-sm transition whitespace-nowrap",
                            isSelected
                              ? "bg-brand-50 font-semibold text-brand-800"
                              : "font-medium text-text-primary hover:bg-slate-50"
                          )}
                        >
                          <span>{option} / trang</span>
                          {isSelected && <Check className="h-4 w-4 shrink-0 text-brand-700" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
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
