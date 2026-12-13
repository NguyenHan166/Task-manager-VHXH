import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

type DatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  required?: boolean;
  onValidationChange?: (valid: boolean) => void;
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
  return value
    ? `${value.charAt(0).toLocaleUpperCase("vi-VN")}${value.slice(1)}`
    : value;
}

function formatDate(
  value: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return capitalizeFirst(
    new Date(`${value}T12:00:00`).toLocaleDateString("vi-VN", options),
  );
}

function parseDateInput(value: string): string | null {
  const trimmed = value.trim();
  const localMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(trimmed);
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const year = Number(localMatch?.[3] ?? isoMatch?.[1]);
  const month = Number(localMatch?.[2] ?? isoMatch?.[2]);
  const day = Number(localMatch?.[1] ?? isoMatch?.[3]);
  if (!localMatch && !isoMatch) return null;
  if (!year || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31)
    return null;

  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatInputDate(value: string): string {
  const isoDate = parseDateInput(value);
  if (!isoDate) return value;
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
}

function buildCalendarDays(month: Date) {
  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const mondayOffset = (firstOfMonth.getDay() + 6) % 7;
  const firstCell = new Date(
    month.getFullYear(),
    month.getMonth(),
    1 - mondayOffset,
  );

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
  placeholder = "dd/mm/yyyy",
  required = false,
  onValidationChange,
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
  const [inputValue, setInputValue] = useState(() => formatInputDate(value));
  const [inputError, setInputError] = useState("");
  const [placement, setPlacement] = useState<"bottom" | "top">("bottom");
  const [popupMaxHeight, setPopupMaxHeight] = useState<number | null>(null);
  const [popupCoords, setPopupCoords] = useState<{ top: number; left: number } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const dialogId = useId();
  const isOpen = controlledOpen ?? internalOpen;
  const today = toDateString(new Date());
  const selectedLabel = value
    ? formatDate(value, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "Chưa chọn ngày";
  const calendarDays = buildCalendarDays(calendarMonth);
  const calendarMonthLabel = capitalizeFirst(
    new Intl.DateTimeFormat("vi-VN", {
      month: "long",
      year: "numeric",
    }).format(calendarMonth),
  );
  const minimumMonth = minDate ? monthStart(minDate) : null;
  const maximumMonth = maxDate ? monthStart(maxDate) : null;
  const canGoToPreviousMonth = !minimumMonth || calendarMonth > minimumMonth;
  const canGoToNextMonth = !maximumMonth || calendarMonth < maximumMonth;
  const todayIsInRange =
    (!minDate || today >= minDate) && (!maxDate || today <= maxDate);

  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  useEffect(() => {
    setInputValue(formatInputDate(value));
    setInputError("");
    inputRef.current?.setCustomValidity("");
    onValidationChange?.(true);
  }, [value, onValidationChange]);

  useEffect(() => {
    if (!isOpen) return;
    setCalendarMonth(monthStart(value || today));
  }, [isOpen, value, today]);

  useEffect(() => {
    if (!isOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!pickerRef.current?.contains(target) && !popupRef.current?.contains(target)) {
        setOpen(false);
      }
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

  useLayoutEffect(() => {
    if (!isOpen) {
      setPopupMaxHeight(null);
      setPopupCoords(null);
      setPlacement("bottom");
      return;
    }

    const updatePosition = () => {
      const trigger = triggerRef.current;
      const popup = popupRef.current;
      if (!trigger || !popup) return;

      const viewportTop = window.visualViewport?.offsetTop ?? 0;
      const viewportLeft = window.visualViewport?.offsetLeft ?? 0;
      const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
      const viewportHeight =
        window.visualViewport?.height ?? window.innerHeight;
      const viewportBottom = viewportTop + viewportHeight;
      const triggerRect = trigger.getBoundingClientRect();
      const gap = 8;
      const margin = 12;
      const availableBelow = Math.max(
        0,
        viewportBottom - triggerRect.bottom - gap,
      );
      const availableAbove = Math.max(0, triggerRect.top - viewportTop - gap);
      const popupHeight = Math.min(
        popup.scrollHeight,
        viewportHeight * 0.8,
        544,
      );
      const fitsBelow = popupHeight <= availableBelow;
      const fitsAbove = popupHeight <= availableAbove;
      const nextPlacement = fitsBelow
        ? "bottom"
        : fitsAbove
          ? "top"
          : availableAbove > availableBelow
            ? "top"
            : "bottom";
      const availableSpace =
        nextPlacement === "top" ? availableAbove : availableBelow;
      const nextMaxHeight = Math.max(
        120,
        Math.min(viewportHeight * 0.8, 544, availableSpace),
      );
      const renderedHeight = Math.min(popup.scrollHeight, nextMaxHeight);
      const popupWidth = popup.offsetWidth || Math.min(352, viewportWidth - 48);

      const rawLeft =
        align === "right" ? triggerRect.right - popupWidth : triggerRect.left;
      const clampedLeft = Math.max(
        viewportLeft + margin,
        Math.min(rawLeft, viewportLeft + viewportWidth - popupWidth - margin),
      );
      const nextTop =
        nextPlacement === "top"
          ? Math.max(viewportTop + margin, triggerRect.top - gap - renderedHeight)
          : triggerRect.bottom + gap;

      setPlacement(nextPlacement);
      setPopupMaxHeight(nextMaxHeight);
      setPopupCoords({ top: nextTop, left: clampedLeft });
    };

    updatePosition();
    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    window.visualViewport?.addEventListener("resize", updatePosition);
    window.visualViewport?.addEventListener("scroll", updatePosition);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      window.visualViewport?.removeEventListener("resize", updatePosition);
      window.visualViewport?.removeEventListener("scroll", updatePosition);
    };
  }, [isOpen, calendarMonth, align]);

  const selectDate = (dateValue: string) => {
    if ((minDate && dateValue < minDate) || (maxDate && dateValue > maxDate))
      return;
    setInputValue(formatInputDate(dateValue));
    setInputError("");
    inputRef.current?.setCustomValidity("");
    onValidationChange?.(true);
    onChange(dateValue);
    setOpen(false);
  };

  const updateInput = (nextValue: string) => {
    setInputValue(nextValue);
    setInputError("");
    inputRef.current?.setCustomValidity("");
    onValidationChange?.(!required && !nextValue.trim());
  };

  const commitInput = () => {
    const rawValue = inputValue.trim();
    if (!rawValue) {
      if (required) {
        const message = "Nhập ngày theo định dạng dd/mm/yyyy.";
        setInputError(message);
        inputRef.current?.setCustomValidity(message);
        onValidationChange?.(false);
        return false;
      }
      setInputError("");
      inputRef.current?.setCustomValidity("");
      onValidationChange?.(true);
      if (clearable) {
        if (value !== "") onChange("");
      } else {
        setInputValue(formatInputDate(value));
      }
      return true;
    }

    const parsed = parseDateInput(rawValue);
    if (!parsed) {
      const message = "Ngày không hợp lệ. Nhập dd/mm/yyyy hoặc yyyy-mm-dd.";
      setInputError(message);
      inputRef.current?.setCustomValidity(message);
      onValidationChange?.(false);
      return false;
    }
    if ((minDate && parsed < minDate) || (maxDate && parsed > maxDate)) {
      const message = "Ngày nhập nằm ngoài khoảng cho phép.";
      setInputError(message);
      inputRef.current?.setCustomValidity(message);
      onValidationChange?.(false);
      return false;
    }

    setInputValue(formatInputDate(parsed));
    setInputError("");
    inputRef.current?.setCustomValidity("");
    onValidationChange?.(true);
    if (parsed !== value) onChange(parsed);
    return true;
  };

  const isSmall = size === "sm";
  const controlId = useId();
  const errorId = `${controlId}-error`;

  return (
    <div className="relative min-w-0" ref={pickerRef}>
      <div
        ref={triggerRef}
        className={`flex w-full min-w-0 items-center gap-2 rounded-lg border bg-white shadow-sm transition hover:border-brand-300 focus-within:border-brand-700 focus-within:ring-4 focus-within:ring-brand-100 ${inputError ? "border-danger" : "border-border"} ${isSmall ? "h-10 px-2.5 text-xs" : "h-11 px-2.5 text-sm sm:px-3"}`}
      >
        <CalendarDays className="h-4 w-4 shrink-0 text-brand-700" />
        <input
          ref={inputRef}
          id={controlId}
          type="text"
          inputMode="text"
          autoComplete="off"
          maxLength={10}
          required={required}
          value={inputValue}
          placeholder={placeholder}
          aria-label={`${label}, nhập theo định dạng ngày/tháng/năm`}
          aria-invalid={Boolean(inputError)}
          aria-describedby={inputError ? errorId : undefined}
          onChange={(event) => updateInput(event.target.value)}
          onBlur={() => commitInput()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitInput();
            }
            if (event.key === "Escape") {
              setInputValue(formatInputDate(value));
              setInputError("");
              inputRef.current?.setCustomValidity("");
              onValidationChange?.(true);
              setOpen(false);
            }
          }}
          className={`h-full min-w-0 flex-1 border-0 bg-transparent p-0 font-medium text-text-primary outline-none placeholder:font-normal placeholder:text-text-muted focus:ring-0 ${isSmall ? "text-sm" : "text-base sm:text-sm"}`}
        />
        <button
          type="button"
          aria-label={`${isOpen ? "Đóng" : "Mở"} lịch ${label.toLocaleLowerCase("vi-VN")}`}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-controls={dialogId}
          onClick={() => setOpen(!isOpen)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-muted transition hover:bg-brand-50 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-200"
        >
          <ChevronDown
            className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>
      {inputError && (
        <p
          id={errorId}
          role="alert"
          className="mt-1 text-xs font-medium text-danger"
        >
          {inputError}
        </p>
      )}

      {isOpen &&
        createPortal(
          <div
            ref={popupRef}
            id={dialogId}
            role="dialog"
            aria-label={`Chọn ${label.toLocaleLowerCase("vi-VN")}`}
            data-placement={placement}
            style={{
              position: "fixed",
              top: popupCoords ? `${popupCoords.top}px` : "-9999px",
              left: popupCoords ? `${popupCoords.left}px` : "-9999px",
              visibility: popupCoords ? "visible" : "hidden",
              ...(popupMaxHeight ? { maxHeight: `${popupMaxHeight}px` } : {}),
            }}
            className="z-[90] max-h-[min(80dvh,34rem)] w-[min(22rem,calc(100vw-1.5rem))] touch-pan-y overscroll-y-auto overflow-y-auto rounded-2xl border border-border bg-white p-3.5 font-normal shadow-xl sm:p-4"
          >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              aria-label="Tháng trước"
              disabled={!canGoToPreviousMonth}
              onClick={() =>
                setCalendarMonth(
                  new Date(
                    calendarMonth.getFullYear(),
                    calendarMonth.getMonth() - 1,
                    1,
                  ),
                )
              }
              className="flex h-10 w-10 items-center justify-center rounded-lg text-text-secondary transition hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 text-center">
              <p className="text-sm font-semibold text-text-primary">
                {calendarMonthLabel}
              </p>
              <p className="mt-0.5 text-xs text-text-muted">
                Chọn {label.toLocaleLowerCase("vi-VN")}
              </p>
            </div>
            <button
              type="button"
              aria-label="Tháng sau"
              disabled={!canGoToNextMonth}
              onClick={() =>
                setCalendarMonth(
                  new Date(
                    calendarMonth.getFullYear(),
                    calendarMonth.getMonth() + 1,
                    1,
                  ),
                )
              }
              className="flex h-10 w-10 items-center justify-center rounded-lg text-text-secondary transition hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-1 flex justify-end">
            <button
              type="button"
              disabled={!todayIsInRange}
              onClick={() => selectDate(today)}
              className="rounded-md min-h-10 px-2 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Hôm nay
            </button>
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1 text-center">
            {WEEKDAY_LABELS.map((weekday) => (
              <span
                key={weekday}
                className={`py-1 text-xs font-semibold ${weekday === "CN" ? "text-danger" : "text-text-muted"}`}
              >
                {weekday}
              </span>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {calendarDays.map((day) => {
              const isDisabled =
                (minDate && day.value < minDate) ||
                (maxDate && day.value > maxDate);
              const isSelected = day.value === value;
              const isToday = day.value === today;
              const accessibleDate = formatDate(day.value, {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              });
              return (
                <button
                  key={day.value}
                  type="button"
                  aria-label={accessibleDate}
                  aria-pressed={isSelected}
                  disabled={Boolean(isDisabled)}
                  onClick={() => selectDate(day.value)}
                  className={`aspect-square min-h-9 rounded-lg text-sm transition focus:outline-none focus:ring-2 focus:ring-brand-500 ${isSelected ? "bg-brand-700 font-semibold text-white shadow-sm" : isToday ? "border border-brand-300 bg-brand-50 font-semibold text-brand-800 hover:bg-brand-100" : day.isCurrentMonth ? "text-text-primary hover:bg-brand-50 hover:text-brand-800" : "text-text-muted/60 hover:bg-slate-50"} ${isDisabled ? "cursor-not-allowed opacity-30" : ""}`}
                >
                  {day.day}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-2.5 text-xs text-text-secondary">
            <span className="min-w-0 truncate">
              <span className="font-medium text-text-muted">Đang chọn:</span>{" "}
              {value ? selectedLabel : "Chưa chọn ngày"}
            </span>
            {clearable && value && (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className="shrink-0 rounded-md min-h-10 px-2 py-1 font-semibold text-brand-700 transition hover:bg-brand-50"
              >
                Xóa ngày
              </button>
            )}
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
}
