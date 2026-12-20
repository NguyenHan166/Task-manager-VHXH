import React, { useEffect } from "react";
import { cn } from "../../shared/utils";
import { Button } from "./Button";
import { AlertTriangle, Info, X } from "lucide-react";

export interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  confirmText?: string;
  cancelLabel?: string;
  cancelText?: string;
  hideCancel?: boolean;
  variant?: "danger" | "primary";
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
  onClose?: () => void;
  children?: React.ReactNode;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "2xl";
  className?: string;
}

export function ConfirmDialog({
  isOpen,
  title,
  description,
  confirmLabel,
  confirmText,
  cancelLabel,
  cancelText,
  hideCancel = false,
  variant = "primary",
  isLoading = false,
  onConfirm,
  onCancel,
  onClose,
  children,
  maxWidth = "md",
  className,
}: ConfirmDialogProps) {
  const handleClose = onCancel || onClose || (() => {});
  const finalConfirmLabel = confirmText || confirmLabel || "Xác nhận";
  const finalCancelLabel = cancelText || cancelLabel || "Hủy bỏ";
  const dialogRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement;
    if (previous && dialogRef.current?.contains(previous)) return;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !isLoading) {
        handleClose();
      }
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isLoading, onCancel, onClose]);

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity animate-fade-in"
        onClick={() => {
          if (!isLoading) handleClose();
        }}
      />

      {/* Modal Dialog */}
      <div
        className={cn(
          "relative bg-surface rounded-card border border-border shadow-2xl w-full p-5 sm:p-6 z-10 animate-scale-up max-h-[90vh] overflow-y-auto",
          maxWidth === "sm"
            ? "max-w-sm"
            : maxWidth === "lg"
            ? "max-w-lg"
            : maxWidth === "xl"
            ? "max-w-xl"
            : maxWidth === "2xl"
            ? "max-w-2xl"
            : "max-w-md",
          className
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2 [overflow-wrap:anywhere] sm:gap-3.5">
            <div
              className={cn(
                "w-10 h-10 rounded-full hidden sm:flex items-center justify-center shrink-0 shadow-xs",
                variant === "danger"
                  ? "bg-red-100 text-danger"
                  : "bg-brand-100 text-brand-700"
              )}
            >
              {variant === "danger" ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <Info className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-base font-bold text-text-primary tracking-tight">
                {title}
              </h3>
              {description && (
                <p className="text-sm leading-relaxed text-text-secondary mt-1">
                  {description}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isLoading}
            aria-label="Đóng hộp thoại"
            className="grid h-10 w-10 shrink-0 place-items-center text-text-secondary hover:bg-slate-100 hover:text-text-primary rounded-md transition-colors focus:outline-none focus:ring-2 focus:ring-brand-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {children && <div className="mt-4">{children}</div>}

        <div className="flex flex-wrap items-center justify-end gap-2.5 mt-6 pt-3 border-t border-border/80">
          {!hideCancel && (
            <Button
              variant="outline"
              size="md"
              disabled={isLoading}
              onClick={handleClose}
            >
              {finalCancelLabel}
            </Button>
          )}
          <Button
            variant={variant === "danger" ? "danger" : "primary"}
            size="md"
            isLoading={isLoading}
            onClick={onConfirm}
          >
            {finalConfirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
