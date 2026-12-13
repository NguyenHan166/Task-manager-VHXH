import React from "react";
import { cn } from "../../shared/utils";

export type StatVariant = "brand" | "info" | "warning" | "danger" | "success" | "review" | "neutral";

export interface StatCardProps {
  label: string;
  value: number | string;
  description?: string;
  icon?: React.ReactNode;
  variant?: StatVariant;
  onClick?: () => void;
  className?: string;
  badge?: React.ReactNode;
}

export function StatCard({
  label,
  value,
  description,
  icon,
  variant = "brand",
  onClick,
  className,
  badge,
}: StatCardProps) {
  const variantStyles: Record<
    StatVariant,
    { iconBg: string; iconColor: string; valueColor: string; borderAccent?: string }
  > = {
    brand: {
      iconBg: "bg-brand-50",
      iconColor: "text-brand-700",
      valueColor: "text-brand-700",
      borderAccent: "border-l-4 border-l-brand-700",
    },
    info: {
      iconBg: "bg-blue-50",
      iconColor: "text-info",
      valueColor: "text-info",
      borderAccent: "border-l-4 border-l-info",
    },
    warning: {
      iconBg: "bg-amber-50",
      iconColor: "text-warning",
      valueColor: "text-warning",
      borderAccent: "border-l-4 border-l-warning",
    },
    danger: {
      iconBg: "bg-red-50",
      iconColor: "text-danger",
      valueColor: "text-danger",
      borderAccent: "border-l-4 border-l-danger",
    },
    success: {
      iconBg: "bg-emerald-50",
      iconColor: "text-success",
      valueColor: "text-success",
      borderAccent: "border-l-4 border-l-success",
    },
    review: {
      iconBg: "bg-purple-50",
      iconColor: "text-review",
      valueColor: "text-review",
      borderAccent: "border-l-4 border-l-review",
    },
    neutral: {
      iconBg: "bg-slate-100",
      iconColor: "text-text-secondary",
      valueColor: "text-text-primary",
      borderAccent: "border-l-4 border-l-slate-400",
    },
  };

  const style = variantStyles[variant];
  const isClickable = Boolean(onClick);

  return (
    <div
      onClick={onClick}
      onKeyDown={onClick ? (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onClick();
        }
      } : undefined}
      role={isClickable ? "button" : undefined}
      tabIndex={isClickable ? 0 : undefined}
      className={cn(
        "rounded-card bg-surface border border-border shadow-card px-3 py-2.5 sm:p-3.5 transition-colors select-none flex flex-col h-full min-w-0",
        style.borderAccent,
        isClickable && "cursor-pointer hover:shadow-md hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-700 active:scale-[0.98]",
        className
      )}
    >
      {/* Top Row: Label & Icon */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
          <span
            className="text-sm font-semibold text-text-primary leading-snug [overflow-wrap:anywhere]"
            title={label}
          >
            {label}
          </span>
          {badge}
        </div>

        {icon && (
          <div
            className={cn(
              "w-7 h-7 rounded-lg hidden sm:flex items-center justify-center shrink-0 shadow-xs",
              style.iconBg,
              style.iconColor
            )}
          >
            <span className="[&>svg]:w-3.5 [&>svg]:h-3.5 sm:[&>svg]:w-5 sm:[&>svg]:h-5 flex items-center justify-center">
              {icon}
            </span>
          </div>
        )}
      </div>

      {/* Middle: Big Value */}
      <div
        className={cn(
          "text-2xl leading-tight font-bold tabular-nums tracking-tight mt-1",
          style.valueColor
        )}
      >
        {value}
      </div>

      {/* Bottom: Description (Full Width) */}
      {description && (
        <div
          className="text-xs leading-snug text-text-secondary mt-0.5 [overflow-wrap:anywhere]"
          title={description}
        >
          {description}
        </div>
      )}
    </div>
  );
}
