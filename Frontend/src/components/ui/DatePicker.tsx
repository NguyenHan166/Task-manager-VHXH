import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

type DatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  minDate?: string;
  maxDate?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  clearable?: boolean;
  size?: "sm" | "md";
  align?: "left" | "right";
};

function toDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function capitalizeFirst(value: string): string {
  return value ? `${value.charAt(0).toLocaleUpperCase("vi-VN")}${value.slice(1)}` : value;
}

function formatDate(value: string, options: Intl.DateTimeFormatOptions): string {
  return capitalizeFirst(new Date(`${value}T12:00:00`).toLocaleDateString("vi-VN", options));
}

function buildCalendarDays(month: Date) {
  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const mondayOffset = (firstOfMonth.getDay() + 6) % 7;
  const firstCell = new Date(month.getFullYear(), month.getMonth(), 1 - mondayOffset);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(firstCell);
    date.setDate(firstCell.getDate() + index);
    return {
      value: toDateString(date),
      day: date.getDate(),
      isCurrentMonth: date.getMonth() === month.getMonth(),
    };
  });
}

function monthStart(value: string): Date {
  const date = value ? new Date(`${value}T12:00:00`) : new Date();
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function DatePicker({
  value,
  onChange,
  label,
  placeholder = "Chọn ngày",
  minDate,
  maxDate,
  open: controlledOpen,
  onOpenChange,
  clearable = false,
  size = "md",
  align = "left",
}: DatePickerProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => monthStart(value));
  const pickerRef = useRef<HTMLDivElement>(null);
  const dialogId = useId();
  const isOpen = controlledOpen ?? internalOpen;
  const today = toDateString(new Date());
  const selectedLabel = value
    ? formatDate(value, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : "Chưa chọn ngày";
  const calendarDays = buildCalendarDays(calendarMonth);
  const calendarMonthLabel = capitalizeFirst(new Intl.DateTimeFormat("vi-VN", {
    month: "long",
    year: "numeric",
  }).format(calendarMonth));
  const minimumMonth = minDate ? monthStart(minDate) : null;
  const maximumMonth = maxDate ? monthStart(maxDate) : null;
  const canGoToPreviousMonth = !minimumMonth || calendarMonth > minimumMonth;
  const canGoToNextMonth = !maximumMonth || calendarMonth < maximumMonth;
  const todayIsInRange = (!minDate || today >= minDate) && (!maxDate || today <= maxDate);

  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  useEffect(() => {
    if (!isOpen) return;
    setCalendarMonth(monthStart(value || today));
  }, [isOpen, value, today]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isOpen]);

  const selectDate = (dateValue: string) => {
    if ((minDate && dateValue < minDate) || (maxDate && dateValue > maxDate)) return;
    onChange(dateValue);
    setOpen(false);
  };

  const isSmall = size === "sm";

  return (
    <div className="relative min-w-0" ref={pickerRef}>
      <button
        type="button"
        aria-label={`${label}: ${value ? selectedLabel : placeholder}`}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={dialogId}
        onClick={() => setOpen(!isOpen)}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-white text-left font-medium text-text-primary shadow-sm transition hover:border-brand-300 focus:border-brand-700 focus:outline-none focus:ring-4 focus:ring-brand-100 ${isSmall ? "h-10 px-2.5 text-xs" : "h-11 px-2.5 text-sm sm:px-3"}`}
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-brand-700" />
        <span className={`min-w-0 flex-1 truncate ${!value ? "text-text-muted" : ""}`}>{value ? selectedLabel : placeholder}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-text-muted transition-transform ${isOpen ? "rotate-180" : ""}`} />
      </button>

      {isOpen && (
        <div id={dialogId} role="dialog" aria-label={`Chọn ${label.toLocaleLowerCase("vi-VN")}`} className={`absolute ${align === "right" ? "right-0" : "left-0"} top-full z-30 mt-2 max-h-[min(80dvh,34rem)] w-[min(22rem,calc(100vw-3rem))] touch-pan-y overscroll-y-auto overflow-y-auto rounded-2xl border border-border bg-white p-3.5 font-normal shadow-xl sm:p-4`}>
          <div className="flex items-center justify-between gap-2">
            <button type="button" aria-label="Tháng trước" disabled={!canGoToPreviousMonth} onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1))} className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary transition hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-30">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 text-center">
              <p className="text-sm font-semibold text-text-primary">{calendarMonthLabel}</p>
              <p className="mt-0.5 text-[10px] text-text-muted">Chọn {label.toLocaleLowerCase("vi-VN")}</p>
            </div>
            <button type="button" aria-label="Tháng sau" disabled={!canGoToNextMonth} onClick={() => setCalendarMonth(new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1))} className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary transition hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-30">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1 flex justify-end">
            <button type="button" disabled={!todayIsInRange} onClick={() => selectDate(today)} className="rounded-md px-2 py-1 text-[11px] font-semibold text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-40">Hôm nay</button>
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1 text-center">
            {WEEKDAY_LABELS.map((weekday) => <span key={weekday} className={`py-1 text-[10px] font-semibold ${weekday === "CN" ? "text-danger" : "text-text-muted"}`}>{weekday}</span>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {calendarDays.map((day) => {
              const isDisabled = (minDate && day.value < minDate) || (maxDate && day.value > maxDate);
              const isSelected = day.value === value;
              const isToday = day.value === today;
              const accessibleDate = formatDate(day.value, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
              return (
                <button
                  key={day.value}
                  type="button"
                  aria-label={accessibleDate}
                  aria-pressed={isSelected}
                  disabled={Boolean(isDisabled)}
                  onClick={() => selectDate(day.value)}
                  className={`aspect-square rounded-lg text-xs transition focus:outline-none focus:ring-2 focus:ring-brand-500 ${isSelected ? "bg-brand-700 font-semibold text-white shadow-sm" : isToday ? "border border-brand-300 bg-brand-50 font-semibold text-brand-800 hover:bg-brand-100" : day.isCurrentMonth ? "text-text-primary hover:bg-brand-50 hover:text-brand-800" : "text-text-muted/60 hover:bg-slate-50"} ${isDisabled ? "cursor-not-allowed opacity-30" : ""}`}
                >
                  {day.day}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-[11px] text-text-secondary">
            <span className="min-w-0 truncate"><span className="font-medium text-text-muted">Đang chọn:</span> {value ? selectedLabel : "Chưa chọn ngày"}</span>
            {clearable && value && <button type="button" onClick={() => { onChange(""); setOpen(false); }} className="shrink-0 rounded-md px-2 py-1 font-semibold text-brand-700 transition hover:bg-brand-50">Xóa ngày</button>}
          </div>
        </div>
      )}
    </div>
  );
}
