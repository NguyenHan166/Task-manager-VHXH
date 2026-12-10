import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  ChevronDown,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { DatePicker, DropdownSelect } from "../../components/ui";
import type {
  Project,
  TaskPriority,
  TaskStatus,
  TaskType,
  User,
} from "../../shared/data-contract";

export type TaskScopeOption = "ALL" | "OWNED" | "COLLABORATING" | "WATCHING";
export type TaskSortByOption = "UPDATED_AT" | "DUE_AT" | "PRIORITY" | "CREATED_AT";
export type TaskSortDirectionOption = "ASC" | "DESC";
type DueDatePreset = "NEXT_7_DAYS" | "THIS_MONTH" | "NEXT_MONTH";

const TYPE_LABELS: Record<TaskType, string> = {
  OFFICIAL: "Việc chính thức",
  TEAM: "Việc nhóm",
  PERSONAL: "Việc cá nhân",
};

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  URGENT: "Khẩn cấp",
  HIGH: "Cao",
  NORMAL: "Bình thường",
  LOW: "Thấp",
};

const DUE_PRESETS: ReadonlyArray<{ id: DueDatePreset; label: string }> = [
  { id: "NEXT_7_DAYS", label: "7 ngày tới" },
  { id: "THIS_MONTH", label: "Tháng này" },
  { id: "NEXT_MONTH", label: "Tháng sau" },
];

const STATUS_OPTIONS: ReadonlyArray<{ value: TaskStatus | "ALL"; label: string }> = [
  { value: "ALL", label: "Tất cả" },
  { value: "TODO", label: "Chưa làm" },
  { value: "IN_PROGRESS", label: "Đang làm" },
  { value: "IN_REVIEW", label: "Chờ duyệt" },
  { value: "DONE", label: "Hoàn thành" },
];

const SORT_OPTIONS = [
  { value: "UPDATED_AT:DESC", label: "Sắp xếp: Mới cập nhật" },
  { value: "DUE_AT:ASC", label: "Sắp xếp: Hạn gần nhất" },
  { value: "PRIORITY:DESC", label: "Sắp xếp: Ưu tiên cao nhất" },
  { value: "CREATED_AT:DESC", label: "Sắp xếp: Mới tạo" },
];

function getVNDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDateString(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function getDueDatePresetRange(preset: DueDatePreset): { from: string; to: string } {
  const today = getVNDateString();
  const [year, month] = today.split("-").map(Number);
  if (preset === "NEXT_7_DAYS") {
    return { from: today, to: shiftDateString(today, 6) };
  }
  if (preset === "THIS_MONTH") {
    return {
      from: `${year}-${String(month).padStart(2, "0")}-01`,
      to: `${year}-${String(month).padStart(2, "0")}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0")}`,
    };
  }
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return {
    from: `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`,
    to: `${nextYear}-${String(nextMonth).padStart(2, "0")}-${String(new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate()).padStart(2, "0")}`,
  };
}

function formatShortDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
}

export interface TaskFilterBarProps {
  viewMode: "list" | "kanban";
  isLeader: boolean;
  search: string;
  scope: TaskScopeOption;
  statusFilter: TaskStatus | "ALL";
  isOverdue: boolean;
  typeFilter: TaskType | "ALL";
  priorityFilter: TaskPriority | "ALL";
  projectId: string;
  primaryAssigneeId: string;
  dueFrom: string;
  dueTo: string;
  sortBy: TaskSortByOption;
  sortDirection: TaskSortDirectionOption;
  projects: Project[];
  users: User[];
  activeFiltersCount: number;
  onUpdateParams: (updates: Record<string, string | undefined>) => void;
  onClearAll: () => void;
}

export function TaskFilterBar({
  viewMode,
  isLeader,
  search,
  scope,
  statusFilter,
  isOverdue,
  typeFilter,
  priorityFilter,
  projectId,
  primaryAssigneeId,
  dueFrom,
  dueTo,
  sortBy,
  sortDirection,
  projects,
  users,
  activeFiltersCount,
  onUpdateParams,
  onClearAll,
}: TaskFilterBarProps) {
  const [searchInput, setSearchInput] = useState(search);
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);

  const [draftType, setDraftType] = useState<TaskType | "ALL">(typeFilter);
  const [draftPriority, setDraftPriority] = useState<TaskPriority | "ALL">(priorityFilter);
  const [draftProjectId, setDraftProjectId] = useState<string>(projectId);
  const [draftAssigneeId, setDraftAssigneeId] = useState<string>(primaryAssigneeId);
  const [draftDueFrom, setDraftDueFrom] = useState<string>(dueFrom);
  const [draftDueTo, setDraftDueTo] = useState<string>(dueTo);

  const onUpdateParamsRef = useRef(onUpdateParams);
  onUpdateParamsRef.current = onUpdateParams;

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const trimmedDraft = searchInput.trim();
    const trimmedActive = search.trim();
    if (trimmedDraft === trimmedActive) return;

    const timer = window.setTimeout(() => {
      onUpdateParamsRef.current({
        search: trimmedDraft || undefined,
        page: "1",
      });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    setDraftType(typeFilter);
    setDraftPriority(priorityFilter);
    setDraftProjectId(projectId);
    setDraftAssigneeId(primaryAssigneeId);
    setDraftDueFrom(dueFrom);
    setDraftDueTo(dueTo);
  }, [typeFilter, priorityFilter, projectId, primaryAssigneeId, dueFrom, dueTo]);

  const scopeOptions: ReadonlyArray<{ value: TaskScopeOption; label: string }> = isLeader
    ? [
        { value: "ALL", label: "Toàn phòng" },
        { value: "OWNED", label: "Việc của tôi" },
        { value: "COLLABORATING", label: "Cùng thực hiện" },
        { value: "WATCHING", label: "Theo dõi" },
      ]
    : [
        { value: "OWNED", label: "Việc của tôi" },
        { value: "COLLABORATING", label: "Cùng thực hiện" },
        { value: "WATCHING", label: "Theo dõi" },
      ];

  const matchedDuePreset = useMemo(() => {
    if (!dueFrom || !dueTo) return null;
    for (const preset of DUE_PRESETS) {
      const range = getDueDatePresetRange(preset.id);
      if (dueFrom === range.from && dueTo === range.to) {
        return preset;
      }
    }
    return null;
  }, [dueFrom, dueTo]);

  const dueSummaryLabel = useMemo(() => {
    if (!dueFrom && !dueTo) return null;
    if (matchedDuePreset) return matchedDuePreset.label;
    if (dueFrom && dueTo) return `${formatShortDate(dueFrom)} – ${formatShortDate(dueTo)}`;
    if (dueFrom) return `Từ ${formatShortDate(dueFrom)}`;
    return `Đến ${formatShortDate(dueTo)}`;
  }, [dueFrom, dueTo, matchedDuePreset]);

  const advancedChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (dueSummaryLabel) {
      chips.push({
        key: "due",
        label: `Hạn: ${dueSummaryLabel}`,
        onRemove: () => onUpdateParams({ dueFrom: undefined, dueTo: undefined, page: "1" }),
      });
    }
    if (typeFilter !== "ALL") {
      chips.push({
        key: "type",
        label: `Loại: ${TYPE_LABELS[typeFilter]}`,
        onRemove: () => onUpdateParams({ type: undefined, page: "1" }),
      });
    }
    if (priorityFilter !== "ALL") {
      chips.push({
        key: "priority",
        label: `Ưu tiên: ${PRIORITY_LABELS[priorityFilter]}`,
        onRemove: () => onUpdateParams({ priority: undefined, page: "1" }),
      });
    }
    if (projectId !== "ALL") {
      const projectName = projects.find((project) => project.id === projectId)?.name ?? "Dự án đã chọn";
      chips.push({
        key: "project",
        label: `Dự án: ${projectName}`,
        onRemove: () => onUpdateParams({ projectId: undefined, page: "1" }),
      });
    }
    if (isLeader && primaryAssigneeId !== "ALL") {
      const assigneeName = users.find((user) => user.id === primaryAssigneeId)?.displayName ?? "Người nhận";
      chips.push({
        key: "assignee",
        label: `Người nhận: ${assigneeName}`,
        onRemove: () => onUpdateParams({ primaryAssigneeId: undefined, page: "1" }),
      });
    }
    return chips;
  }, [
    dueSummaryLabel,
    typeFilter,
    priorityFilter,
    projectId,
    projects,
    isLeader,
    primaryAssigneeId,
    users,
    onUpdateParams,
  ]);

  const advancedFilterCount = advancedChips.length;

  const hasDraftChanges =
    draftType !== typeFilter ||
    draftPriority !== priorityFilter ||
    draftProjectId !== projectId ||
    draftAssigneeId !== primaryAssigneeId ||
    draftDueFrom !== dueFrom ||
    draftDueTo !== dueTo;

  const hasAnyDraftValue =
    draftType !== "ALL" ||
    draftPriority !== "ALL" ||
    draftProjectId !== "ALL" ||
    draftAssigneeId !== "ALL" ||
    Boolean(draftDueFrom) ||
    Boolean(draftDueTo);

  const handleToggleAdvanced = () => {
    setIsAdvancedOpen((open) => {
      const next = !open;
      if (next) {
        setDraftType(typeFilter);
        setDraftPriority(priorityFilter);
        setDraftProjectId(projectId);
        setDraftAssigneeId(primaryAssigneeId);
        setDraftDueFrom(dueFrom);
        setDraftDueTo(dueTo);
      }
      return next;
    });
  };

  const handleToggleDraftPreset = (presetId: DueDatePreset) => {
    const range = getDueDatePresetRange(presetId);
    const isAlreadyActive = draftDueFrom === range.from && draftDueTo === range.to;
    if (isAlreadyActive) {
      setDraftDueFrom("");
      setDraftDueTo("");
    } else {
      setDraftDueFrom(range.from);
      setDraftDueTo(range.to);
    }
  };

  const handleResetDraft = () => {
    setDraftType("ALL");
    setDraftPriority("ALL");
    setDraftProjectId("ALL");
    setDraftAssigneeId("ALL");
    setDraftDueFrom("");
    setDraftDueTo("");
  };

  const handleApplyAdvanced = () => {
    if (hasDraftChanges) {
      onUpdateParams({
        type: draftType,
        priority: draftPriority,
        projectId: draftProjectId,
        primaryAssigneeId: draftAssigneeId,
        dueFrom: draftDueFrom || undefined,
        dueTo: draftDueTo || undefined,
        page: "1",
      });
    }
    setIsAdvancedOpen(false);
  };

  const matchedDraftPreset = useMemo(() => {
    if (!draftDueFrom || !draftDueTo) return null;
    for (const preset of DUE_PRESETS) {
      const range = getDueDatePresetRange(preset.id);
      if (draftDueFrom === range.from && draftDueTo === range.to) {
        return preset;
      }
    }
    return null;
  }, [draftDueFrom, draftDueTo]);

  return (
    <section
      aria-label="Bộ lọc công việc"
      className="rounded-xl border border-border bg-white shadow-sm"
    >
      {/* Row 1: Search + Sort + Advanced Filter Trigger */}
      <div className="flex flex-col gap-2.5 p-3 sm:px-4 sm:py-3 lg:flex-row lg:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <input
            type="text"
            aria-label="Tìm công việc"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                const trimmed = searchInput.trim();
                if (trimmed !== search.trim()) {
                  onUpdateParams({ search: trimmed || undefined, page: "1" });
                }
              }
            }}
            placeholder="Tìm theo tên hoặc mã công việc…"
            className="h-9 w-full rounded-lg border border-border bg-slate-50/70 pl-9 pr-8 text-sm text-text-primary placeholder:text-text-muted outline-none transition focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-brand-700/15"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Xóa từ khóa tìm kiếm"
              onClick={() => {
                setSearchInput("");
                if (search) {
                  onUpdateParams({ search: undefined, page: "1" });
                }
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-text-muted transition hover:bg-slate-100 hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <DropdownSelect
            ariaLabel="Sắp xếp công việc"
            size="sm"
            align="right"
            value={`${sortBy}:${sortDirection}`}
            onChange={(value) => {
              const [nextSortBy, nextDirection] = value.split(":");
              onUpdateParams({ sortBy: nextSortBy, sortDirection: nextDirection, page: "1" });
            }}
            options={SORT_OPTIONS}
            className="min-w-0 flex-1 sm:w-[195px] sm:flex-none"
          />

          <button
            type="button"
            aria-expanded={isAdvancedOpen}
            aria-controls="task-advanced-filters"
            onClick={handleToggleAdvanced}
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition ${
              isAdvancedOpen || advancedFilterCount > 0
                ? "border-brand-700/60 bg-brand-50 text-brand-800"
                : "border-border bg-white text-text-primary hover:border-brand-700/40 hover:bg-slate-50"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>Bộ lọc</span>
            {advancedFilterCount > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-700 px-1 text-[10px] font-bold text-white tabular-nums">
                {advancedFilterCount}
              </span>
            )}
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
                isAdvancedOpen ? "rotate-180" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {/* Row 2: Scope Tabs + Single-Select Status / Overdue Pills */}
      <div className="flex flex-col gap-2.5 border-t border-border/80 bg-slate-50/50 px-3 py-2.5 text-[13px] sm:px-4 xl:flex-row xl:items-center xl:justify-between">
        <div
          role="tablist"
          aria-label="Phạm vi công việc"
          className={`grid w-full gap-1 rounded-lg bg-slate-200/60 p-1 text-[13px] sm:inline-flex sm:w-fit ${
            isLeader ? "grid-cols-2" : "grid-cols-3"
          }`}
        >
          {scopeOptions.map((option) => {
            const isSelected = scope === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => onUpdateParams({ scope: option.value, page: "1" })}
                className={`min-w-0 rounded-md px-2.5 py-1.5 text-center text-[13px] font-semibold transition sm:shrink-0 sm:whitespace-nowrap ${
                  isSelected
                    ? "bg-white text-brand-700 shadow-sm"
                    : "text-text-secondary hover:text-text-primary"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div
          role={viewMode === "list" ? "radiogroup" : undefined}
          aria-label={viewMode === "list" ? "Trạng thái công việc" : undefined}
          className="flex items-center gap-1.5 overflow-x-auto pb-0.5 text-[13px] sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          {viewMode === "list" && (
            <>
              {STATUS_OPTIONS.map((option) => {
                const isSelected = !isOverdue && statusFilter === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() =>
                      onUpdateParams({
                        status: option.value,
                        isOverdue: undefined,
                        page: "1",
                      })
                    }
                    className={`h-8 shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-semibold transition ${
                      isSelected
                        ? "bg-brand-700 text-white shadow-sm"
                        : "text-text-secondary hover:bg-white hover:text-text-primary"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
              <span className="mx-0.5 hidden h-4 w-px bg-border sm:inline-block" aria-hidden="true" />
            </>
          )}

          <button
            type="button"
            role={viewMode === "list" ? "radio" : undefined}
            aria-checked={viewMode === "list" ? isOverdue : undefined}
            aria-pressed={viewMode === "kanban" ? isOverdue : undefined}
            onClick={() =>
              onUpdateParams({
                status: undefined,
                isOverdue: isOverdue ? undefined : "true",
                page: "1",
              })
            }
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[13px] font-semibold transition ${
              isOverdue
                ? "border-red-300 bg-red-50 text-red-700 shadow-sm"
                : "border-transparent text-text-secondary hover:border-red-200 hover:bg-red-50/70 hover:text-red-700"
            }`}
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>Quá hạn</span>
          </button>

          {activeFiltersCount > 0 && advancedFilterCount === 0 && (
            <button
              type="button"
              onClick={onClearAll}
              className="ml-auto inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 text-[13px] font-semibold text-brand-700 transition hover:bg-brand-50 hover:text-brand-800"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Đặt lại</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Advanced Filters Panel (Draft-only until clicking Áp dụng lọc) */}
      {isAdvancedOpen && (
        <div
          id="task-advanced-filters"
          className="space-y-3.5 border-t border-border bg-white px-3 py-3.5 sm:px-4"
        >
          {/* Attribute Dropdowns */}
          <div
            className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 ${
              isLeader ? "lg:grid-cols-4" : "lg:grid-cols-3"
            }`}
          >
            <div className="min-w-0">
              <span className="mb-1 block text-[11px] font-medium text-text-secondary">
                Loại công việc
              </span>
              <DropdownSelect
                ariaLabel="Lọc loại công việc"
                size="sm"
                value={draftType}
                onChange={(value) => setDraftType(value as TaskType | "ALL")}
                options={[
                  { value: "ALL", label: "Tất cả loại" },
                  { value: "OFFICIAL", label: "Việc chính thức" },
                  { value: "TEAM", label: "Việc nhóm" },
                  { value: "PERSONAL", label: "Việc cá nhân" },
                ]}
              />
            </div>

            <div className="min-w-0">
              <span className="mb-1 block text-[11px] font-medium text-text-secondary">
                Mức ưu tiên
              </span>
              <DropdownSelect
                ariaLabel="Lọc mức ưu tiên"
                size="sm"
                value={draftPriority}
                onChange={(value) => setDraftPriority(value as TaskPriority | "ALL")}
                options={[
                  { value: "ALL", label: "Tất cả mức" },
                  { value: "URGENT", label: "Khẩn cấp" },
                  { value: "HIGH", label: "Cao" },
                  { value: "NORMAL", label: "Bình thường" },
                  { value: "LOW", label: "Thấp" },
                ]}
              />
            </div>

            <div className="min-w-0">
              <span className="mb-1 block text-[11px] font-medium text-text-secondary">
                Dự án
              </span>
              <DropdownSelect
                ariaLabel="Lọc dự án"
                size="sm"
                value={draftProjectId}
                onChange={(value) => setDraftProjectId(value)}
                options={[
                  { value: "ALL", label: "Tất cả dự án" },
                  ...projects.map((project) => ({ value: project.id, label: project.name })),
                ]}
              />
            </div>

            {isLeader && (
              <div className="min-w-0">
                <span className="mb-1 block text-[11px] font-medium text-text-secondary">
                  Người nhận
                </span>
                <DropdownSelect
                  ariaLabel="Lọc người nhận"
                  size="sm"
                  align="right"
                  value={draftAssigneeId}
                  onChange={(value) => setDraftAssigneeId(value)}
                  options={[
                    { value: "ALL", label: "Tất cả nhân sự" },
                    ...users.map((user) => ({ value: user.id, label: user.displayName })),
                  ]}
                />
              </div>
            )}
          </div>

          {/* Due Date Presets + Custom Range */}
          <div className="flex flex-col gap-3 border-t border-dashed border-border/80 pt-3 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 sm:justify-start">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-text-secondary">
                  <CalendarDays className="h-3.5 w-3.5 text-brand-700" />
                  Hạn công việc
                </span>
                {(draftDueFrom || draftDueTo) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftDueFrom("");
                      setDraftDueTo("");
                    }}
                    className="text-[11px] font-semibold text-brand-700 hover:underline"
                  >
                    Xóa hạn
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {DUE_PRESETS.map((preset) => {
                  const isSelected = matchedDraftPreset?.id === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleToggleDraftPreset(preset.id)}
                      className={`h-9 rounded-lg border px-3 text-xs font-semibold transition ${
                        isSelected
                          ? "border-brand-700 bg-brand-50 text-brand-800"
                          : "border-border bg-white text-text-secondary hover:border-brand-700/40 hover:bg-slate-50 hover:text-text-primary"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:w-[22rem] lg:shrink-0">
              <div className="min-w-0 space-y-1 text-[11px] font-medium text-text-secondary">
                <span className="block">Từ ngày</span>
                <DatePicker
                  value={draftDueFrom}
                  onChange={(value) => setDraftDueFrom(value)}
                  label="Hạn công việc từ ngày"
                  maxDate={draftDueTo || undefined}
                  clearable
                  size="sm"
                />
              </div>
              <div className="min-w-0 space-y-1 text-[11px] font-medium text-text-secondary">
                <span className="block">Đến ngày</span>
                <DatePicker
                  value={draftDueTo}
                  onChange={(value) => setDraftDueTo(value)}
                  label="Hạn công việc đến ngày"
                  minDate={draftDueFrom || undefined}
                  clearable
                  size="sm"
                  align="right"
                />
              </div>
            </div>
          </div>

          {/* Explicit Apply / Reset Bar */}
          <div className="flex flex-col gap-2 border-t border-border/80 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-text-secondary">
              {hasDraftChanges
                ? "Bạn đã thay đổi tiêu chí. Nhấn Áp dụng lọc để tải kết quả."
                : "Chọn các tiêu chí mong muốn rồi nhấn Áp dụng lọc."}
            </p>
            <div className="flex items-center justify-end gap-2">
              {hasAnyDraftValue && (
                <button
                  type="button"
                  onClick={handleResetDraft}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-white px-3 text-xs font-semibold text-text-secondary transition hover:bg-slate-50 hover:text-text-primary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Xóa chọn</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleApplyAdvanced}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-700 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-1"
              >
                <Search className="h-3.5 w-3.5" />
                <span>Áp dụng lọc</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Advanced Filter Chips (visible even when panel is collapsed) */}
      {advancedFilterCount > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/80 bg-brand-50/35 px-3 py-2 sm:px-4">
          <span className="text-[11px] font-medium text-text-secondary">Đang lọc:</span>
          {advancedChips.map((chip) => (
            <span
              key={chip.key}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-brand-200 bg-white py-0.5 pl-2.5 pr-1.5 text-xs font-medium text-text-primary"
            >
              <span className="truncate">{chip.label}</span>
              <button
                type="button"
                aria-label={`Bỏ lọc ${chip.label}`}
                onClick={chip.onRemove}
                className="rounded-full p-0.5 text-text-muted transition hover:bg-slate-100 hover:text-text-primary"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={onClearAll}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-100/60 hover:text-brand-800"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Xóa tất cả</span>
          </button>
        </div>
      )}
    </section>
  );
}
