import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../shared/utils";

export interface DropdownSelectOption {
  value: string;
  label: string;
}

export interface DropdownSelectProps {
  value: string;
  options: DropdownSelectOption[];
  onChange: (nextValue: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  size?: "sm" | "md";
  align?: "left" | "right";
  className?: string;
  buttonClassName?: string;
}

export function DropdownSelect({
  value,
  options,
  onChange,
  placeholder = "Chọn…",
  ariaLabel,
  id,
  size = "md",
  align = "left",
  className,
  buttonClassName,
}: DropdownSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedOption = options.find((option) => option.value === value);
  const displayLabel = selectedOption?.label ?? placeholder;

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleToggle = () => {
    if (!isOpen && containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      setOpenUpward(spaceBelow < 220);
    }
    setIsOpen((prev) => !prev);
  };

  const sizeStyles =
    size === "sm" ? "h-9 px-3 text-xs" : "h-9 px-3 text-sm";

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel}
        onClick={handleToggle}
        className={cn(
          "inline-flex w-full items-center justify-between gap-2 rounded-lg border bg-white font-medium text-text-primary shadow-2xs transition",
          sizeStyles,
          isOpen
            ? "border-brand-700 ring-2 ring-brand-700/15"
            : "border-border hover:border-brand-700/50 hover:bg-slate-50/70",
          buttonClassName
        )}
      >
        <span className="truncate text-left">{displayLabel}</span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-text-secondary transition-transform duration-150",
            isOpen && "rotate-180 text-brand-700"
          )}
        />
      </button>

      {isOpen && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className={cn(
            "absolute z-30 max-h-60 min-w-full w-max max-w-[min(280px,90vw)] overflow-y-auto rounded-xl border border-border bg-white p-1 shadow-lg",
            align === "right" ? "right-0" : "left-0",
            openUpward ? "bottom-full mb-1.5" : "top-full mt-1.5"
          )}
        >
          {options.map((option) => {
            const isSelected = option.value === value;
            return (
              <li key={option.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    if (option.value !== value) {
                      onChange(option.value);
                    }
                  }}
                  className={cn(
                    "flex min-h-9 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition whitespace-nowrap",
                    size === "sm" ? "text-xs" : "text-sm",
                    isSelected
                      ? "bg-brand-50 font-semibold text-brand-800"
                      : "font-medium text-text-primary hover:bg-slate-50"
                  )}
                >
                  <span className="truncate">{option.label}</span>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-brand-700" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
