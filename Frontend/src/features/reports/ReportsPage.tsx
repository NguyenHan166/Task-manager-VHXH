import { useState, useMemo, useEffect } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import { isAbortError } from "../../shared/api-client";
import type {
    Task,
    Project,
    TaskParticipant,
} from "../../shared/data-contract";
import { isTaskOverdue } from "../tasks/task-selectors";
import {
    Breadcrumb,
    PageHeader,
    Button,
    Card,
    CardHeader,
    CardTitle,
    CardDescription,
    CardContent,
    StatCard,
    StatusBadge,
    PriorityBadge,
    OverdueBadge,
    UserAvatar,
    SkeletonCard,
    PaginationBar,
    useToast,
} from "../../components/ui";
import { formatDateTimeVN, formatDateVN } from "../../shared/datetime";
import type { Page, User } from "../../shared/data-contract";
import {
    Download,
    Filter,
    Info,
    Calendar,
    AlertTriangle,
    Clock,
    CheckCircle2,
    ListFilter,
    Users,
    ShieldAlert,
    ArrowUpRight,
    TrendingUp,
    FileSpreadsheet,
} from "lucide-react";

type TimeRangePreset =
    | "ALL"
    | "THIS_WEEK"
    | "THIS_MONTH"
    | "THIS_QUARTER"
    | "THIS_YEAR"
    | "CUSTOM";

const VN_TIMEZONE = "Asia/Ho_Chi_Minh";

function getVnDateParts(date: Date): { year: number; month: number; day: number } {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: VN_TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(date);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return { year: get("year"), month: get("month"), day: get("day") };
}

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

function vnDayStart(year: number, month: number, day: number): Date {
    return new Date(`${year}-${pad2(month)}-${pad2(day)}T00:00:00.000+07:00`);
}

function vnDayEnd(year: number, month: number, day: number): Date {
    return new Date(`${year}-${pad2(month)}-${pad2(day)}T23:59:59.999+07:00`);
}

export function ReportsPage() {
    const { currentUser, users, isLeader } = useSession();
    const { showToast } = useToast();

    const [tasks, setTasks] = useState<Task[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [participants, setParticipants] = useState<TaskParticipant[]>([]);
    const [apiReportKpi, setApiReportKpi] = useState<Record<string, unknown> | null>(null);
    const [apiTabPage, setApiTabPage] = useState<Page<Task>>({
        items: [],
        total: 0,
        page: 1,
        pageSize: 10,
    });
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingTab, setIsLoadingTab] = useState(false);
    const [isExporting, setIsExporting] = useState<"CSV" | "XLSX" | null>(null);
    const [reloadTick, setReloadTick] = useState(0);

    // Filter states
    const [timeRange, setTimeRange] = useState<TimeRangePreset>("ALL");
    const [customFrom, setCustomFrom] = useState<string>("");
    const [customTo, setCustomTo] = useState<string>("");
    const [filterAssigneeId, setFilterAssigneeId] = useState<string>("ALL");
    const [filterProjectId, setFilterProjectId] = useState<string>("ALL");
    const [filterPriority, setFilterPriority] = useState<string>("ALL");
    const [filterStatus, setFilterStatus] = useState<string>("ALL");
    const [includeTeam, setIncludeTeam] = useState<boolean>(false);
    const [includeArchivedCompleted, setIncludeArchivedCompleted] =
        useState<boolean>(true);

    // Tab & pagination for detail tables
    const [activeTab, setActiveTab] = useState<
        "WORKLOAD" | "OVERDUE" | "IN_REVIEW" | "ALL_TASKS"
    >("WORKLOAD");
    const [tabPage, setTabPage] = useState(1);
    const [tabPageSize, setTabPageSize] = useState(10);

    const assignableUsers = useMemo(
        () => users.filter((u) => u.role !== "SYSTEM_ADMIN"),
        [users],
    );

    const invalidDateRange =
        timeRange === "CUSTOM" &&
        Boolean(customFrom && customTo && customFrom > customTo);

    // Load projects once for Project filter (cached 30s in HttpRepository)
    useEffect(() => {
        if (isMockMode) return;
        let active = true;
        workspaceRepository
            .getProjects(false)
            .then((list) => {
                if (active) setProjects(list);
            })
            .catch(() => {
                if (active) setProjects([]);
            });
        return () => {
            active = false;
        };
    }, []);

    const now = useMemo(
        () =>
            typeof apiReportKpi?.serverNow === "string"
                ? new Date(apiReportKpi.serverNow)
                : new Date(),
        [apiReportKpi?.serverNow],
    );

    // Compute time boundaries for presets explicitly in Asia/Ho_Chi_Minh (+07:00)
    const timeBounds = useMemo(() => {
        const { year, month, day } = getVnDateParts(new Date());

        const anchorUtc = new Date(Date.UTC(year, month - 1, day));
        const weekDay = anchorUtc.getUTCDay();
        const diffToMonday = weekDay === 0 ? -6 : 1 - weekDay;
        const weekStartUtc = new Date(anchorUtc);
        weekStartUtc.setUTCDate(anchorUtc.getUTCDate() + diffToMonday);
        const weekEndUtc = new Date(weekStartUtc);
        weekEndUtc.setUTCDate(weekStartUtc.getUTCDate() + 6);

        const startOfWeek = vnDayStart(
            weekStartUtc.getUTCFullYear(),
            weekStartUtc.getUTCMonth() + 1,
            weekStartUtc.getUTCDate(),
        );
        const endOfWeek = vnDayEnd(
            weekEndUtc.getUTCFullYear(),
            weekEndUtc.getUTCMonth() + 1,
            weekEndUtc.getUTCDate(),
        );

        const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const startOfMonth = vnDayStart(year, month, 1);
        const endOfMonth = vnDayEnd(year, month, lastDayOfMonth);

        const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
        const quarterEndMonth = quarterStartMonth + 2;
        const lastDayOfQuarter = new Date(
            Date.UTC(year, quarterEndMonth, 0),
        ).getUTCDate();
        const startOfQuarter = vnDayStart(year, quarterStartMonth, 1);
        const endOfQuarter = vnDayEnd(year, quarterEndMonth, lastDayOfQuarter);

        const startOfYear = vnDayStart(year, 1, 1);
        const endOfYear = vnDayEnd(year, 12, 31);

        return {
            startOfWeek,
            endOfWeek,
            startOfMonth,
            endOfMonth,
            startOfQuarter,
            endOfQuarter,
            startOfYear,
            endOfYear,
        };
    }, []);

    const reportFilters = useMemo(() => {
        let start: Date | undefined;
        let end: Date | undefined;
        if (timeRange === "THIS_WEEK") {
            start = timeBounds.startOfWeek;
            end = timeBounds.endOfWeek;
        } else if (timeRange === "THIS_MONTH") {
            start = timeBounds.startOfMonth;
            end = timeBounds.endOfMonth;
        } else if (timeRange === "THIS_QUARTER") {
            start = timeBounds.startOfQuarter;
            end = timeBounds.endOfQuarter;
        } else if (timeRange === "THIS_YEAR") {
            start = timeBounds.startOfYear;
            end = timeBounds.endOfYear;
        } else if (timeRange === "CUSTOM" && !invalidDateRange) {
            if (customFrom) start = new Date(`${customFrom}T00:00:00.000+07:00`);
            if (customTo) end = new Date(`${customTo}T23:59:59.999+07:00`);
        }
        return {
            ...(start ? { dueFrom: start.toISOString() } : {}),
            ...(end ? { dueTo: end.toISOString() } : {}),
            ...(filterAssigneeId !== "ALL"
                ? { primaryAssigneeId: filterAssigneeId }
                : {}),
            ...(filterProjectId !== "ALL" ? { projectId: filterProjectId } : {}),
            ...(filterPriority !== "ALL" ? { priority: filterPriority } : {}),
            ...(filterStatus !== "ALL" ? { status: filterStatus } : {}),
            includeArchivedCompleted,
        };
    }, [
        timeRange,
        customFrom,
        customTo,
        invalidDateRange,
        filterAssigneeId,
        filterProjectId,
        filterPriority,
        filterStatus,
        includeArchivedCompleted,
        timeBounds,
    ]);

    // Reset task list page whenever filters or active tab change
    useEffect(() => {
        setTabPage(1);
    }, [reportFilters, activeTab]);

    // Load KPI summary (and full dataset only in mock mode)
    useEffect(() => {
        if (invalidDateRange) {
            setIsLoading(false);
            return;
        }
        let active = true;
        let requestId = 0;
        let controller: AbortController | null = null;
        let debounceTimer: ReturnType<typeof setTimeout> | undefined;
        let subTimer: ReturnType<typeof setTimeout> | undefined;

        const runLoad = async () => {
            controller?.abort();
            controller = new AbortController();
            const seq = ++requestId;
            setIsLoading(true);
            try {
                if (isMockMode) {
                    const [allTasks, allProjects, allParticipants] =
                        await Promise.all([
                            workspaceRepository.getTasks(),
                            workspaceRepository.getProjects(),
                            workspaceRepository.getParticipants(),
                        ]);
                    if (!active || seq !== requestId) return;
                    setTasks(allTasks);
                    setProjects(allProjects);
                    setParticipants(allParticipants);
                    setApiReportKpi(null);
                    return;
                }
                const reportKpi = await httpRepository.getReportKpi(
                    { ...reportFilters, type: "OFFICIAL" },
                    controller.signal,
                );
                if (!active || seq !== requestId) return;
                setApiReportKpi(reportKpi);
            } catch (error) {
                if (isAbortError(error)) return;
                if (active && seq === requestId) {
                    showToast(
                        error instanceof Error
                            ? error.message
                            : "Không thể tải báo cáo từ máy chủ.",
                        "error",
                    );
                }
            } finally {
                if (active && seq === requestId) setIsLoading(false);
            }
        };

        if (timeRange === "CUSTOM") {
            debounceTimer = setTimeout(() => {
                void runLoad();
            }, 200);
        } else {
            void runLoad();
        }

        const unsub = workspaceRepository.subscribe((change) => {
            if (!isMockMode && change) {
                if (
                    change.type === "notifications" ||
                    change.type === "settings" ||
                    change.type === "users" ||
                    change.type === "projects" ||
                    change.type === "recurrence" ||
                    change.type === "files"
                ) {
                    return;
                }
                if (
                    change.type === "task-progress" &&
                    change.task.type !== "OFFICIAL"
                ) {
                    return;
                }
                if (
                    change.type === "task-mutated" &&
                    change.taskType &&
                    change.taskType !== "OFFICIAL"
                ) {
                    return;
                }
            }
            clearTimeout(subTimer);
            subTimer = setTimeout(() => {
                void runLoad();
                setReloadTick((v) => v + 1);
            }, 250);
        });

        return () => {
            active = false;
            clearTimeout(debounceTimer);
            clearTimeout(subTimer);
            controller?.abort();
            unsub();
        };
    }, [reportFilters, timeRange, invalidDateRange, showToast]);

    // Load ONLY the active task tab's current page in API mode (eliminates allPages storm)
    useEffect(() => {
        if (isMockMode || activeTab === "WORKLOAD" || invalidDateRange) return;
        if (
            activeTab === "IN_REVIEW" &&
            filterStatus !== "ALL" &&
            filterStatus !== "IN_REVIEW"
        ) {
            setApiTabPage({ items: [], total: 0, page: 1, pageSize: tabPageSize });
            setIsLoadingTab(false);
            return;
        }
        let active = true;
        const controller = new AbortController();
        setIsLoadingTab(true);
        const tabQuery: Record<string, string | number | boolean | undefined> = {
            ...reportFilters,
            type: "OFFICIAL",
            ...(!isLeader ? { scope: "OWNED" } : {}),
            page: tabPage,
            pageSize: tabPageSize,
            ...(activeTab === "OVERDUE" ? { isOverdue: true } : {}),
            ...(activeTab === "IN_REVIEW" ? { status: "IN_REVIEW" } : {}),
        };
        httpRepository
            .getReportTasks(tabQuery, controller.signal)
            .then((pageData) => {
                if (active && !controller.signal.aborted) {
                    setApiTabPage(pageData);
                }
            })
            .catch((error) => {
                if (!isAbortError(error) && active) {
                    showToast(
                        error instanceof Error
                            ? error.message
                            : "Không thể tải danh sách công việc báo cáo.",
                        "error",
                    );
                }
            })
            .finally(() => {
                if (active && !controller.signal.aborted) {
                    setIsLoadingTab(false);
                }
            });
        return () => {
            active = false;
            controller.abort();
        };
    }, [
        activeTab,
        filterStatus,
        invalidDateRange,
        isLeader,
        reloadTick,
        reportFilters,
        showToast,
        tabPage,
        tabPageSize,
    ]);

    // Filter tasks (used directly in mock mode)
    const filteredTasks = useMemo(() => {
        if (!isMockMode) return [] as Task[];
        return tasks.filter((task) => {
            // Rule 1: PERSONAL tasks are NEVER in department reports
            if (task.type === "PERSONAL") {
                return false;
            }

            // Rule 2: Exclude DRAFT and CANCELLED from official KPIs
            if (task.status === "DRAFT" || task.status === "CANCELLED") {
                return false;
            }

            // Rule 2b: Archived tasks (only completed OFFICIAL allowed when toggled on)
            if (task.archivedAt) {
                if (
                    !includeArchivedCompleted ||
                    task.type !== "OFFICIAL" ||
                    task.status !== "DONE"
                ) {
                    return false;
                }
            }

            // Rule 3: Official vs Team
            if (task.type === "TEAM" && !includeTeam) {
                return false;
            }

            // Rule 4: Staff viewer isolation (primary assignee only, matching KPI cards)
            if (!isLeader && currentUser) {
                if (task.primaryAssigneeId !== currentUser.id) return false;
            }

            // Project filter
            if (
                filterProjectId !== "ALL" &&
                task.projectId !== filterProjectId
            ) {
                return false;
            }

            // Assignee filter
            if (
                filterAssigneeId !== "ALL" &&
                task.primaryAssigneeId !== filterAssigneeId
            ) {
                return false;
            }

            // Priority filter
            if (filterPriority !== "ALL" && task.priority !== filterPriority) {
                return false;
            }

            // Status filter
            if (filterStatus !== "ALL" && task.status !== filterStatus) {
                return false;
            }

            // Time range filter (by dueAt, fallback to createdAt if no dueAt)
            if (timeRange !== "ALL") {
                const targetDate = task.dueAt
                    ? new Date(task.dueAt)
                    : new Date(task.createdAt);
                const targetTime = targetDate.getTime();

                if (timeRange === "THIS_WEEK") {
                    if (
                        targetTime < timeBounds.startOfWeek.getTime() ||
                        targetTime > timeBounds.endOfWeek.getTime()
                    ) {
                        return false;
                    }
                } else if (timeRange === "THIS_MONTH") {
                    if (
                        targetTime < timeBounds.startOfMonth.getTime() ||
                        targetTime > timeBounds.endOfMonth.getTime()
                    ) {
                        return false;
                    }
                } else if (timeRange === "THIS_QUARTER") {
                    if (
                        targetTime < timeBounds.startOfQuarter.getTime() ||
                        targetTime > timeBounds.endOfQuarter.getTime()
                    ) {
                        return false;
                    }
                } else if (timeRange === "THIS_YEAR") {
                    if (
                        targetTime < timeBounds.startOfYear.getTime() ||
                        targetTime > timeBounds.endOfYear.getTime()
                    ) {
                        return false;
                    }
                } else if (timeRange === "CUSTOM") {
                    if (customFrom) {
                        const fromTime = new Date(
                            `${customFrom}T00:00:00.000+07:00`,
                        ).getTime();
                        if (targetTime < fromTime) return false;
                    }
                    if (customTo) {
                        const toTime = new Date(
                            `${customTo}T23:59:59.999+07:00`,
                        ).getTime();
                        if (targetTime > toTime) return false;
                    }
                }
            }

            return true;
        });
    }, [
        tasks,
        includeTeam,
        includeArchivedCompleted,
        isLeader,
        currentUser,
        filterProjectId,
        filterAssigneeId,
        filterPriority,
        filterStatus,
        timeRange,
        customFrom,
        customTo,
        timeBounds,
    ]);

    // Overall KPIs calculation
    const stats = useMemo(() => {
        let todo = 0;
        let inProgress = 0;
        let inReview = 0;
        let done = 0;
        let overdue = 0;
        let onTime = 0;

        filteredTasks.forEach((t) => {
            if (t.status === "TODO") todo++;
            else if (t.status === "IN_PROGRESS") inProgress++;
            else if (t.status === "IN_REVIEW") inReview++;
            else if (t.status === "DONE") {
                done++;
                const targetDue = t.completionDueAtSnapshot ?? t.dueAt;
                if (t.completedAt && targetDue) {
                    const cTime = new Date(t.completedAt).getTime();
                    const dTime = new Date(targetDue).getTime();
                    if (cTime <= dTime) {
                        onTime++;
                    }
                }
            }

            if (isTaskOverdue(t, now)) {
                overdue++;
            }
        });

        const late = done - onTime;
        const onTimeRate = done > 0 ? Math.round((onTime / done) * 100) : 0;
        const archivedCompleted = filteredTasks.filter(
            (t) => Boolean(t.archivedAt) && t.status === "DONE",
        ).length;

        const localStats = {
            total: filteredTasks.length,
            todo,
            inProgress,
            inReview,
            done,
            archivedCompleted,
            overdue,
            onTime,
            late,
            onTimeRate,
        };
        if (isMockMode || !apiReportKpi || !apiReportKpi.summary || typeof apiReportKpi.summary !== "object") return localStats;
        const summary = apiReportKpi.summary as Record<string, unknown>;
        const remoteDone = Number(summary.doneCount ?? localStats.done);
        const remoteOnTime = Number(summary.completedOnTimeCount ?? localStats.onTime);
        return {
            total: Number(summary.totalActivePublished ?? summary.totalAssigned ?? localStats.total),
            todo: Number(summary.todoCount ?? localStats.todo),
            inProgress: Number(summary.inProgressCount ?? localStats.inProgress),
            inReview: Number(summary.inReviewCount ?? localStats.inReview),
            done: remoteDone,
            archivedCompleted: Number(summary.archivedCompletedCount ?? 0),
            overdue: Number(summary.overdueCount ?? localStats.overdue),
            onTime: remoteOnTime,
            late: Math.max(remoteDone - remoteOnTime, 0),
            onTimeRate: remoteDone > 0 ? Math.round((remoteOnTime / remoteDone) * 100) : 0,
        };
    }, [filteredTasks, now, apiReportKpi, isMockMode]);

    // Staff Workload Breakdown
    const staffWorkload = useMemo(() => {
        if (!isMockMode) {
            const remoteRows = Array.isArray(apiReportKpi?.workloads)
                ? (apiReportKpi.workloads as Array<Record<string, unknown>>)
                : [];
            return remoteRows.map((remote) => {
                const rawUser = (remote.user ?? {}) as Record<string, unknown>;
                const matched = users.find((u) => u.id === String(rawUser.id ?? ""));
                const resolvedUser: User = matched ?? {
                    id: String(rawUser.id ?? ""),
                    email: String(rawUser.email ?? ""),
                    username: String(rawUser.username ?? rawUser.email ?? ""),
                    displayName: String(rawUser.displayName ?? "—"),
                    jobTitle: String(rawUser.jobTitle ?? ""),
                    role: (typeof rawUser.role === "string"
                        ? rawUser.role
                        : "STAFF") as User["role"],
                    status: (typeof rawUser.status === "string"
                        ? rawUser.status
                        : "ACTIVE") as User["status"],
                    avatarUrl:
                        typeof rawUser.avatarUrl === "string"
                            ? rawUser.avatarUrl
                            : null,
                    createdAt:
                        typeof rawUser.createdAt === "string"
                            ? rawUser.createdAt
                            : "",
                };
                const done = Number(remote.doneCount ?? 0);
                const onTime = Number(remote.doneOnTimeCount ?? 0);
                return {
                    user: resolvedUser,
                    primaryCount: Number(remote.primaryCount ?? 0),
                    todo: Number(remote.todoCount ?? 0),
                    inProgress: Number(remote.inProgressCount ?? 0),
                    inReview: Number(remote.inReviewCount ?? 0),
                    done,
                    onTime,
                    late: Math.max(done - onTime, 0),
                    onTimeRate: Number(
                        remote.onTimeRate ??
                            (done > 0 ? Math.round((onTime / done) * 100) : 0),
                    ),
                    collabCount: Number(remote.collabCount ?? 0),
                };
            });
        }

        const activeUsers = users.filter(
            (u) => u.status === "ACTIVE" && u.role !== "SYSTEM_ADMIN",
        );

        return activeUsers.map((user) => {
            const userPrimary = filteredTasks.filter(
                (t) => t.primaryAssigneeId === user.id,
            );

            const todo = userPrimary.filter((t) => t.status === "TODO").length;
            const inProgress = userPrimary.filter(
                (t) => t.status === "IN_PROGRESS",
            ).length;
            const inReview = userPrimary.filter(
                (t) => t.status === "IN_REVIEW",
            ).length;
            const done = userPrimary.filter((t) => t.status === "DONE").length;

            let onTime = 0;
            userPrimary
                .filter((t) => t.status === "DONE")
                .forEach((t) => {
                    const targetDue = t.completionDueAtSnapshot ?? t.dueAt;
                    if (t.completedAt && targetDue) {
                        if (
                            new Date(t.completedAt).getTime() <=
                            new Date(targetDue).getTime()
                        ) {
                            onTime++;
                        }
                    }
                });
            const onTimeRate = done > 0 ? Math.round((onTime / done) * 100) : 0;

            const userCollabTaskIds = new Set(
                participants
                    .filter(
                        (p) =>
                            p.userId === user.id &&
                            p.role === "COLLABORATOR" &&
                            p.invitationStatus === "ACCEPTED",
                    )
                    .map((p) => p.taskId),
            );

            const collabCount = tasks.filter(
                (t) =>
                    userCollabTaskIds.has(t.id) &&
                    t.primaryAssigneeId !== user.id &&
                    t.status !== "DRAFT" &&
                    t.status !== "CANCELLED",
            ).length;

            return {
                user,
                primaryCount: userPrimary.length,
                todo,
                inProgress,
                inReview,
                done,
                onTime,
                late: Math.max(done - onTime, 0),
                onTimeRate,
                collabCount,
            };
        });
    }, [users, filteredTasks, participants, tasks, apiReportKpi]);

    // Lists & tab counts
    const overdueTasks = useMemo(() => {
        if (!isMockMode) return activeTab === "OVERDUE" ? apiTabPage.items : [];
        return filteredTasks.filter((t) => isTaskOverdue(t, now));
    }, [activeTab, apiTabPage.items, filteredTasks, now]);

    const inReviewTasks = useMemo(() => {
        if (!isMockMode) return activeTab === "IN_REVIEW" ? apiTabPage.items : [];
        return filteredTasks.filter((t) => t.status === "IN_REVIEW");
    }, [activeTab, apiTabPage.items, filteredTasks]);

    const allTabTasks = useMemo(() => {
        if (!isMockMode) return activeTab === "ALL_TASKS" ? apiTabPage.items : [];
        return filteredTasks;
    }, [activeTab, apiTabPage.items, filteredTasks]);

    const overdueBadgeCount = isMockMode ? overdueTasks.length : stats.overdue;
    const inReviewBadgeCount = isMockMode ? inReviewTasks.length : stats.inReview;
    const allTasksBadgeCount = isMockMode ? filteredTasks.length : stats.total;

    // Export (CSV / XLSX)
    const handleExport = async (format: "CSV" | "XLSX") => {
        if (!isLeader) {
            showToast(
                "Chỉ Lãnh đạo phòng (Trưởng/Phó phòng) mới có quyền xuất báo cáo toàn phòng",
                "warning",
            );
            return;
        }
        if (invalidDateRange) {
            showToast(
                "Vui lòng chỉnh khoảng ngày hợp lệ trước khi xuất báo cáo.",
                "warning",
            );
            return;
        }

        try {
            setIsExporting(format);
            if (!isMockMode) {
                const { blob, filename } = await httpRepository.exportReport(
                    { ...reportFilters, type: "OFFICIAL" },
                    format,
                );
                const ext = format === "XLSX" ? "xlsx" : "csv";
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = url;
                link.download =
                    filename ||
                    `bao-cao-cong-viec-${new Date().toISOString().slice(0, 10)}.${ext}`;
                document.body.append(link);
                link.click();
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
                showToast(`Xuất báo cáo ${format} thành công`, "success");
                return;
            }
            const exportTime = formatDateTimeVN(new Date().toISOString());
            const exporterName = currentUser?.displayName || "Quản trị viên";
            const exporterRole =
                currentUser?.role === "MANAGER"
                    ? "Trưởng phòng"
                    : currentUser?.role === "DEPUTY_MANAGER"
                      ? "Phó phòng"
                      : "Chuyên viên";

            let timeLabel = "Toàn thời gian";
            if (timeRange === "THIS_WEEK") timeLabel = "Tuần này";
            else if (timeRange === "THIS_MONTH") timeLabel = "Tháng này";
            else if (timeRange === "THIS_QUARTER") timeLabel = "Quý này";
            else if (timeRange === "THIS_YEAR") timeLabel = "Năm nay";
            else if (timeRange === "CUSTOM")
                timeLabel = `Tùy chọn (${customFrom || "..."} đến ${customTo || "..."})`;

            const lines: string[] = [];

            // Metadata section
            lines.push(
                "BÁO CÁO TIẾN ĐỘ VÀ CHỈ SỐ KPI ĐƠN VỊ - HANTASK",
            );
            lines.push(`Thời điểm xuất báo cáo:,"${exportTime}"`);
            lines.push(`Người xuất:,"${exporterName} (${exporterRole})"`);
            lines.push(`Phạm vi thời gian:,"${timeLabel}"`);
            lines.push(
                `Bao gồm việc nhóm (TEAM):,"${includeTeam ? "Có" : "Không (Chỉ việc chính thức OFFICIAL)"}"`,
            );
            lines.push("");

            // KPI Summary
            lines.push("TỔNG HỢP CHỈ SỐ KPI");
            lines.push(
                "Tổng nhiệm vụ,Chưa làm (TODO),Đang làm (IN_PROGRESS),Chờ duyệt (IN_REVIEW),Đã hoàn thành (DONE),Đúng hạn,Trễ hạn,Tỷ lệ đúng hạn (%),Quá hạn hiện tại",
            );
            lines.push(
                `${stats.total},${stats.todo},${stats.inProgress},${stats.inReview},${stats.done},${stats.onTime},${stats.late},${stats.onTimeRate}%,${stats.overdue}`,
            );
            lines.push("");

            // Workload Table
            lines.push(
                "BẢNG 1: PHÂN BỔ KHỐI LƯỢNG CÔNG VIỆC THEO NGƯỜI CHỦ TRÌ",
            );
            lines.push(
                "STT,Họ và tên,Tài khoản,Chức vụ,Tổng việc chủ trì,Chưa làm,Đang làm,Chờ duyệt,Đã xong,Đúng hạn,Trễ hạn,Tỷ lệ đúng hạn (%),Số việc phối hợp (Cột riêng)",
            );
            staffWorkload.forEach((item, index) => {
                lines.push(
                    `${index + 1},"${item.user.displayName}","${item.user.username}","${item.user.jobTitle}",${item.primaryCount},${item.todo},${item.inProgress},${item.inReview},${item.done},${item.onTime},${item.late},${item.onTimeRate}%,${item.collabCount}`,
                );
            });
            lines.push("");

            // Task Details Table
            lines.push("BẢNG 2: DANH SÁCH CHI TIẾT CÁC CÔNG VIỆC THEO BỘ LỌC");
            lines.push(
                "STT,Mã công việc,Tên công việc,Loại việc,Người chủ trì,Ưu tiên,Trạng thái,Hạn hoàn thành,Ngày nộp/hoàn thành,Đúng hạn/Trễ hạn,Dự án",
            );
            filteredTasks.forEach((t, index) => {
                const assignee =
                    users.find((u) => u.id === t.primaryAssigneeId)
                        ?.displayName || "—";
                const project =
                    projects.find((p) => p.id === t.projectId)?.name || "—";
                let onTimeStatus = "—";
                if (t.status === "DONE") {
                    const targetDue = t.completionDueAtSnapshot ?? t.dueAt;
                    if (
                        t.completedAt &&
                        targetDue &&
                        new Date(t.completedAt) <= new Date(targetDue)
                    ) {
                        onTimeStatus = "Đúng hạn";
                    } else {
                        onTimeStatus = "Trễ hạn";
                    }
                } else if (isTaskOverdue(t, now)) {
                    onTimeStatus = "Đang quá hạn";
                }

                const safeTitle = t.title.replace(/"/g, '""');
                lines.push(
                    `${index + 1},"${t.code}","${safeTitle}","${t.type}","${assignee}","${t.priority}","${t.status}","${formatDateVN(t.dueAt)}","${formatDateVN(t.completedAt)}","${onTimeStatus}","${project}"`,
                );
            });

            const csvContent = lines.join("\r\n");
            // Prepend UTF-8 BOM (\uFEFF) for Microsoft Excel compatibility
            const blob = new Blob(["\uFEFF" + csvContent], {
                type: "text/csv;charset=utf-8;",
            });
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            const cleanDate = new Date().toISOString().slice(0, 10);
            link.setAttribute("href", url);
            link.setAttribute(
                "download",
                `Bao_Cao_KPI_HanTask_${cleanDate}.csv`,
            );
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            showToast("Xuất tệp CSV báo cáo thành công", "success");
        } catch (err) {
            showToast(
                err instanceof Error ? err.message : "Lỗi khi xuất báo cáo",
                "error",
            );
        } finally {
            setIsExporting(null);
        }
    };

    const activeFiltersCount =
        (timeRange !== "ALL" ? 1 : 0) +
        (filterProjectId !== "ALL" ? 1 : 0) +
        (filterAssigneeId !== "ALL" ? 1 : 0) +
        (filterPriority !== "ALL" ? 1 : 0) +
        (filterStatus !== "ALL" ? 1 : 0) +
        (includeTeam ? 1 : 0) +
        (!includeArchivedCompleted ? 1 : 0);

    const resetFilters = () => {
        setTimeRange("ALL");
        setCustomFrom("");
        setCustomTo("");
        setFilterAssigneeId("ALL");
        setFilterProjectId("ALL");
        setFilterPriority("ALL");
        setFilterStatus("ALL");
        setIncludeTeam(false);
        setIncludeArchivedCompleted(true);
    };

    const canOpenReportTask = (task: Task): boolean => {
        if (!task.archivedAt) return true;
        if (currentUser?.role === "MANAGER") return true;
        return (
            currentUser?.role === "DEPUTY_MANAGER" &&
            task.createdById === currentUser.id
        );
    };

    return (
            <div className="space-y-6">
                <Breadcrumb items={[{ label: "Báo cáo" }]} />

                {/* Page Header */}
                <PageHeader
                    title="Báo cáo quản trị & Thống kê KPI"
                    subtitle="Đánh giá tiến độ hoàn thành, tỷ lệ đúng hạn và phân tích khối lượng công việc toàn đơn vị."
                    actions={
                        isLeader ? (
                            <div className="flex flex-wrap items-center gap-2">
                                {!isMockMode && (
                                    <Button
                                        variant="primary"
                                        disabled={isExporting !== null || invalidDateRange}
                                        onClick={() => void handleExport("XLSX")}
                                        className="gap-2 shadow-sm font-medium"
                                    >
                                        <FileSpreadsheet className="w-4 h-4" />
                                        {isExporting === "XLSX" ? "Đang xuất..." : "Xuất Excel (.xlsx)"}
                                    </Button>
                                )}
                                <Button
                                    variant={isMockMode ? "primary" : "outline"}
                                    disabled={isExporting !== null || invalidDateRange}
                                    onClick={() => void handleExport("CSV")}
                                    className="gap-2 shadow-sm font-medium"
                                >
                                    <Download className="w-4 h-4" />
                                    {isExporting === "CSV" ? "Đang xuất..." : "Xuất CSV"}
                                </Button>
                            </div>
                        ) : undefined
                    }
                />

                {/* Staff view notification banner */}
                {!isLeader && (
                    <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-start gap-3">
                        <Info className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                        <div>
                            <p className="font-semibold text-sm">
                                Chế độ xem cá nhân dành cho Chuyên viên
                            </p>
                            <p className="mt-0.5 text-blue-800">
                                Bạn đang xem số liệu thống kê các nhiệm vụ chính
                                thức (OFFICIAL) do bạn làm người chủ trì (số
                                việc phối hợp được thống kê ở cột riêng). Báo
                                cáo phân bổ toàn phòng và chức năng xuất tệp
                                tổng hợp chỉ dành cho Lãnh đạo phòng (Trưởng/Phó
                                phòng).
                            </p>
                        </div>
                    </div>
                )}

                {/* Filter Toolbar Card */}
                <Card className="p-4 sm:p-5">
                    <div className="flex flex-col gap-4">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                            <div className="flex items-center gap-2 text-xs font-bold text-text-primary uppercase tracking-wider">
                                <Filter className="w-4 h-4 text-brand-700" />
                                Bộ lọc báo cáo & kỳ đánh giá
                                {activeFiltersCount > 0 && (
                                    <span className="px-2 py-0.5 rounded-full text-[10px] bg-brand-100 text-brand-800 font-semibold">
                                        {activeFiltersCount} đang chọn
                                    </span>
                                )}
                            </div>

                            {activeFiltersCount > 0 && (
                                <button
                                    onClick={resetFilters}
                                    className="text-xs text-brand-700 hover:text-brand-800 font-medium hover:underline"
                                >
                                    Xóa tất cả bộ lọc
                                </button>
                            )}
                        </div>

                        {/* Filter controls row */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                            {/* Time Range */}
                            <div>
                                <label className="block text-xs font-semibold text-text-secondary mb-1">
                                    Kỳ theo hạn hoàn thành
                                </label>
                                <select
                                    value={timeRange}
                                    onChange={(e) =>
                                        setTimeRange(
                                            e.target.value as TimeRangePreset,
                                        )
                                    }
                                    className="w-full h-9 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                                >
                                    <option value="ALL">Toàn thời gian</option>
                                    <option value="THIS_WEEK">Tuần này</option>
                                    <option value="THIS_MONTH">
                                        Tháng này
                                    </option>
                                    <option value="THIS_QUARTER">
                                        Quý này
                                    </option>
                                    <option value="THIS_YEAR">Năm nay</option>
                                    <option value="CUSTOM">
                                        Tùy chọn khoảng ngày
                                    </option>
                                </select>
                            </div>

                            {/* Assignee (Leaders) */}
                            {isLeader && (
                                <div>
                                    <label className="block text-xs font-semibold text-text-secondary mb-1">
                                        Người chủ trì
                                    </label>
                                    <select
                                        value={filterAssigneeId}
                                        onChange={(e) =>
                                            setFilterAssigneeId(e.target.value)
                                        }
                                        className="w-full h-9 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                                    >
                                        <option value="ALL">
                                            Tất cả người chủ trì
                                        </option>
                                        {assignableUsers.map((u) => (
                                            <option key={u.id} value={u.id}>
                                                {u.displayName} ({u.jobTitle})
                                                {u.status === "LOCKED"
                                                    ? " — Đã khóa"
                                                    : ""}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {/* Project */}
                            <div>
                                <label className="block text-xs font-semibold text-text-secondary mb-1">
                                    Dự án / Chuyên đề
                                </label>
                                <select
                                    value={filterProjectId}
                                    onChange={(e) =>
                                        setFilterProjectId(e.target.value)
                                    }
                                    className="w-full h-9 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                                >
                                    <option value="ALL">Tất cả dự án</option>
                                    {projects.map((p) => (
                                        <option key={p.id} value={p.id}>
                                            {p.name}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* Priority */}
                            <div>
                                <label className="block text-xs font-semibold text-text-secondary mb-1">
                                    Mức độ ưu tiên
                                </label>
                                <select
                                    value={filterPriority}
                                    onChange={(e) =>
                                        setFilterPriority(e.target.value)
                                    }
                                    className="w-full h-9 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                                >
                                    <option value="ALL">Tất cả ưu tiên</option>
                                    <option value="URGENT">Khẩn cấp</option>
                                    <option value="HIGH">Cao</option>
                                    <option value="NORMAL">Bình thường</option>
                                    <option value="LOW">Thấp</option>
                                </select>
                            </div>

                            {/* Status */}
                            <div>
                                <label className="block text-xs font-semibold text-text-secondary mb-1">
                                    Trạng thái
                                </label>
                                <select
                                    value={filterStatus}
                                    onChange={(e) =>
                                        setFilterStatus(e.target.value)
                                    }
                                    className="w-full h-9 px-2.5 rounded-btn bg-surface border border-border text-xs focus:ring-2 focus:ring-brand-700 outline-none"
                                >
                                    <option value="ALL">
                                        Tất cả trạng thái
                                    </option>
                                    <option value="TODO">Chưa thực hiện</option>
                                    <option value="IN_PROGRESS">
                                        Đang thực hiện
                                    </option>
                                    <option value="IN_REVIEW">
                                        Chờ phê duyệt
                                    </option>
                                    <option value="DONE">Đã hoàn thành</option>
                                </select>
                            </div>
                        </div>

                        {/* Custom Date Inputs if CUSTOM selected */}
                        {timeRange === "CUSTOM" && (
                            <div className="flex flex-wrap items-center gap-3 pt-2 bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs">
                                <span className="font-medium text-text-secondary flex items-center gap-1.5">
                                    <Calendar className="w-4 h-4 text-brand-700" />
                                    Khoảng hạn hoàn thành:
                                </span>
                                <div className="flex items-center gap-2">
                                    <span>Từ ngày:</span>
                                    <input
                                        type="date"
                                        value={customFrom}
                                        onChange={(e) =>
                                            setCustomFrom(e.target.value)
                                        }
                                        className="h-8 px-2 rounded border border-border bg-surface text-xs"
                                    />
                                </div>
                                <div className="flex items-center gap-2">
                                    <span>Đến ngày:</span>
                                    <input
                                        type="date"
                                        value={customTo}
                                        onChange={(e) =>
                                            setCustomTo(e.target.value)
                                        }
                                        className="h-8 px-2 rounded border border-border bg-surface text-xs"
                                    />
                                </div>
                                {invalidDateRange && (
                                    <span className="text-danger font-semibold">
                                        Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.
                                    </span>
                                )}
                            </div>
                        )}

                        {/* Archive & Scope Toggles + Time Filter Explanation */}
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-border/60">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                                <label
                                    htmlFor="includeArchivedCompleted"
                                    className="text-xs text-text-primary font-medium cursor-pointer flex items-center gap-2"
                                >
                                    <input
                                        type="checkbox"
                                        id="includeArchivedCompleted"
                                        checked={includeArchivedCompleted}
                                        onChange={(e) =>
                                            setIncludeArchivedCompleted(
                                                e.target.checked,
                                            )
                                        }
                                        className="rounded text-brand-700 focus:ring-brand-700 w-4 h-4 cursor-pointer"
                                    />
                                    <span>
                                        Bao gồm việc đã lưu trữ hoàn thành
                                        <span className="text-[11px] text-text-muted font-normal italic ml-1">
                                            (giữ số liệu việc đã duyệt và cất vào Kho lưu trữ)
                                        </span>
                                    </span>
                                </label>

                                {isLeader && isMockMode && (
                                    <label
                                        htmlFor="includeTeamTasks"
                                        className="text-xs text-text-primary font-medium cursor-pointer flex items-center gap-2"
                                    >
                                        <input
                                            type="checkbox"
                                            id="includeTeamTasks"
                                            checked={includeTeam}
                                            onChange={(e) =>
                                                setIncludeTeam(e.target.checked)
                                            }
                                            className="rounded text-brand-700 focus:ring-brand-700 w-4 h-4 cursor-pointer"
                                        />
                                        <span>
                                            Bao gồm nhiệm vụ nhóm (TEAM)
                                            <span className="text-[11px] text-text-muted font-normal italic ml-1">
                                                (ngoài chỉ tiêu KPI chính thức)
                                            </span>
                                        </span>
                                    </label>
                                )}
                            </div>
                            <span className="text-[11px] text-text-muted flex items-center gap-1">
                                <Info className="w-3.5 h-3.5 shrink-0" />
                                Kỳ báo cáo lọc theo hạn hoàn thành (UTC+7); việc chưa đặt hạn chỉ hiện ở Toàn thời gian.
                            </span>
                        </div>
                    </div>
                </Card>

                {/* KPI Cards Row */}
                {isLoading ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-3">
                        {[1, 2, 3, 4, 5, 6].map((i) => (
                            <SkeletonCard key={i} />
                        ))}
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-2.5 sm:gap-3">
                        <StatCard
                            label="Tổng công việc"
                            value={stats.total}
                            variant="brand"
                            icon={
                                <ListFilter className="w-5 h-5 text-brand-700" />
                            }
                            description={
                                includeTeam
                                    ? "Bao gồm OFFICIAL & TEAM"
                                    : "Chính thức (OFFICIAL) hợp lệ"
                            }
                        />
                        <StatCard
                            label="Chưa thực hiện"
                            value={stats.todo}
                            variant="neutral"
                            icon={<Clock className="w-5 h-5 text-slate-500" />}
                            description="Trạng thái TODO"
                        />
                        <StatCard
                            label="Đang thực hiện"
                            value={stats.inProgress}
                            variant="info"
                            icon={
                                <TrendingUp className="w-5 h-5 text-blue-600" />
                            }
                            description="Trạng thái IN_PROGRESS"
                        />
                        <StatCard
                            label="Chờ phê duyệt"
                            value={stats.inReview}
                            variant="warning"
                            icon={
                                <AlertTriangle className="w-5 h-5 text-amber-500" />
                            }
                            description="Trạng thái IN_REVIEW"
                        />
                        <StatCard
                            label="Đã hoàn thành"
                            value={stats.done}
                            variant="success"
                            icon={
                                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                            }
                            description={
                                stats.archivedCompleted > 0
                                    ? `Đúng: ${stats.onTime} • Trễ: ${stats.late} • Lưu trữ: ${stats.archivedCompleted}`
                                    : `Đúng: ${stats.onTime} • Trễ: ${stats.late}`
                            }
                        />
                        <StatCard
                            label="Đang quá hạn"
                            value={stats.overdue}
                            variant="danger"
                            icon={
                                <ShieldAlert className="w-5 h-5 text-danger" />
                            }
                            description="Chưa xong & quá hạn"
                            badge={
                                stats.overdue > 0 ? (
                                    <span className="text-[10px] text-danger font-bold">
                                        Khẩn
                                    </span>
                                ) : undefined
                            }
                        />
                    </div>
                )}

                {/* Quality & On-time Rate Banner */}
                <div className="p-4 sm:p-5 rounded-card bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 border border-emerald-200/80 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="space-y-1">
                        <div className="flex items-center gap-2">
                            <span className="font-bold text-base text-emerald-950 flex items-center gap-1.5">
                                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                                Tỷ lệ hoàn thành đúng hạn:
                            </span>
                            <span className="text-2xl font-black text-emerald-800 tracking-tight">
                                {stats.onTimeRate}%
                            </span>
                            <span className="text-xs text-emerald-700 font-medium">
                                ({stats.onTime} / {stats.done} việc hoàn thành)
                            </span>
                        </div>
                        <p className="text-xs text-text-secondary leading-relaxed">
                            Công thức: Số nhiệm vụ hoàn thành có thời điểm nộp{" "}
                            <code className="bg-white/80 px-1 py-0.5 rounded text-emerald-900 font-mono">
                                completedAt ≤ hạn chốt nghiệm thu
                            </code>{" "}
                            chia cho Tổng số nhiệm vụ đã hoàn thành (
                            <code className="bg-white/80 px-1 py-0.5 rounded text-emerald-900 font-mono">
                                DONE
                            </code>
                            ).
                        </p>
                    </div>

                    <div className="flex items-center gap-4 text-xs font-semibold bg-white/80 px-4 py-2.5 rounded-lg border border-emerald-200 shadow-2xs">
                        <div className="text-center">
                            <div className="text-emerald-700 text-lg font-bold">
                                {stats.onTime}
                            </div>
                            <div className="text-[11px] text-text-muted">
                                Đúng hạn
                            </div>
                        </div>
                        <div className="h-6 w-px bg-emerald-200" />
                        <div className="text-center">
                            <div className="text-amber-700 text-lg font-bold">
                                {stats.late}
                            </div>
                            <div className="text-[11px] text-text-muted">
                                Trễ hạn
                            </div>
                        </div>
                        <div className="h-6 w-px bg-emerald-200" />
                        <div className="text-center">
                            <div className="text-danger text-lg font-bold">
                                {stats.overdue}
                            </div>
                            <div className="text-[11px] text-text-muted">
                                Quá hạn chưa xong
                            </div>
                        </div>
                    </div>
                </div>

                {/* Detailed Sections Tabs */}
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border">
                        <div className="flex items-center gap-1 sm:gap-2">
                            <button
                                onClick={() => setActiveTab("WORKLOAD")}
                                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all flex items-center gap-1.5 ${
                                    activeTab === "WORKLOAD"
                                        ? "border-brand-700 text-brand-700"
                                        : "border-transparent text-text-secondary hover:text-text-primary"
                                }`}
                            >
                                <Users className="w-4 h-4" />
                                Khối lượng theo Chủ trì ({staffWorkload.length})
                            </button>
                            <button
                                onClick={() => setActiveTab("OVERDUE")}
                                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all flex items-center gap-1.5 ${
                                    activeTab === "OVERDUE"
                                        ? "border-danger text-danger"
                                        : "border-transparent text-text-secondary hover:text-text-primary"
                                }`}
                            >
                                <AlertTriangle className="w-4 h-4 text-danger" />
                                Việc đang quá hạn ({overdueBadgeCount})
                            </button>
                            <button
                                onClick={() => setActiveTab("IN_REVIEW")}
                                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all flex items-center gap-1.5 ${
                                    activeTab === "IN_REVIEW"
                                        ? "border-amber-600 text-amber-700"
                                        : "border-transparent text-text-secondary hover:text-text-primary"
                                }`}
                            >
                                <Clock className="w-4 h-4 text-amber-600" />
                                Việc chờ duyệt ({inReviewBadgeCount})
                            </button>
                            <button
                                onClick={() => setActiveTab("ALL_TASKS")}
                                className={`px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-all flex items-center gap-1.5 ${
                                    activeTab === "ALL_TASKS"
                                        ? "border-brand-700 text-brand-700"
                                        : "border-transparent text-text-secondary hover:text-text-primary"
                                }`}
                            >
                                <FileSpreadsheet className="w-4 h-4" />
                                Chi tiết toàn bộ ({allTasksBadgeCount})
                            </button>
                        </div>

                        <div className="text-[11px] text-text-muted flex items-center gap-1">
                            <Info className="w-3.5 h-3.5" />
                            {isMockMode
                                ? "Dữ liệu mô phỏng cục bộ"
                                : "Số liệu tổng hợp trực tiếp từ hệ thống"}
                        </div>
                    </div>

                    {/* TAB 1: Workload Table */}
                    {activeTab === "WORKLOAD" && (
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-sm">
                                    Bảng phân bổ khối lượng công việc theo Người
                                    chủ trì
                                </CardTitle>
                                <CardDescription className="text-xs">
                                    Mỗi nhiệm vụ chỉ ghi nhận 01 người chủ trì.
                                    Số lượng nhiệm vụ phối hợp được thống kê ở
                                    cột riêng biệt để tránh cộng dồn sai lệch.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                                {/* Desktop View (>= 768px) */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-[13px] text-left border-collapse">
                                        <thead>
                                            <tr className="bg-[#fafafa] border-y border-[#f0f0f0] text-text-secondary font-medium">
                                                <th className="py-2.5 px-3">
                                                    Thành viên
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Việc chủ trì
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Chưa làm
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Đang làm
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Chờ duyệt
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Đã xong
                                                </th>
                                                <th className="py-2.5 px-3 text-center text-emerald-700">
                                                    Đúng hạn
                                                </th>
                                                <th className="py-2.5 px-3 text-center text-amber-700">
                                                    Trễ hạn
                                                </th>
                                                <th className="py-2.5 px-3 text-center">
                                                    Tỷ lệ đúng hạn
                                                </th>
                                                <th className="py-2.5 px-3 text-center bg-blue-50/60 text-blue-900 border-l border-border">
                                                    Việc phối hợp
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-[#f0f0f0]">
                                            {staffWorkload.map((row) => (
                                                <tr
                                                    key={row.user.id}
                                                    className="hover:bg-[#fafafa] transition-colors"
                                                >
                                                    <td className="py-3 px-3">
                                                        <div className="flex items-center gap-2.5">
                                                            <UserAvatar
                                                                user={row.user}
                                                                size="sm"
                                                                showRoleBadge
                                                            />
                                                            <div>
                                                                <div className="font-semibold text-text-primary flex items-center gap-1.5">
                                                                    <span>
                                                                        {
                                                                            row
                                                                                .user
                                                                                .displayName
                                                                        }
                                                                    </span>
                                                                    {row.user
                                                                        .status ===
                                                                        "LOCKED" && (
                                                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                                                            Đã khóa
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div className="text-[11px] text-text-muted">
                                                                    {
                                                                        row.user
                                                                            .jobTitle
                                                                    }{" "}
                                                                    •{" "}
                                                                    <code className="font-mono text-brand-700">
                                                                        {
                                                                            row
                                                                                .user
                                                                                .username
                                                                        }
                                                                    </code>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="py-3 px-3 text-center font-bold text-sm text-text-primary">
                                                        {row.primaryCount}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-slate-600">
                                                        {row.todo > 0 ? (
                                                            <span className="font-medium">
                                                                {row.todo}
                                                            </span>
                                                        ) : (
                                                            <span className="text-text-muted">
                                                                0
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-blue-700">
                                                        {row.inProgress > 0 ? (
                                                            <span className="font-medium">
                                                                {row.inProgress}
                                                            </span>
                                                        ) : (
                                                            <span className="text-text-muted">
                                                                0
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-amber-700">
                                                        {row.inReview > 0 ? (
                                                            <span className="font-medium">
                                                                {row.inReview}
                                                            </span>
                                                        ) : (
                                                            <span className="text-text-muted">
                                                                0
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-emerald-700">
                                                        {row.done > 0 ? (
                                                            <span className="font-semibold">
                                                                {row.done}
                                                            </span>
                                                        ) : (
                                                            <span className="text-text-muted">
                                                                0
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-emerald-800 font-semibold">
                                                        {row.onTime}
                                                    </td>
                                                    <td className="py-3 px-3 text-center text-amber-800 font-semibold">
                                                        {row.late}
                                                    </td>
                                                    <td className="py-3 px-3 text-center">
                                                        {row.done > 0 ? (
                                                            <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                                                {row.onTimeRate}
                                                                %
                                                            </div>
                                                        ) : (
                                                            <span className="text-text-muted text-[11px]">
                                                                Chưa có
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td className="py-3 px-3 text-center bg-blue-50/40 border-l border-border font-bold text-blue-900">
                                                        {row.collabCount}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile View (< 768px) */}
                                <div className="block md:hidden p-3 space-y-3">
                                    {staffWorkload.map((row) => (
                                        <div
                                            key={row.user.id}
                                            className="p-3.5 bg-surface rounded-card border border-border shadow-xs space-y-2.5"
                                        >
                                            {/* Top: User info */}
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <UserAvatar
                                                        user={row.user}
                                                        size="md"
                                                        showRoleBadge
                                                    />
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-sm text-text-primary flex items-center gap-1.5 min-w-0">
                                                            <span className="truncate">
                                                                {
                                                                    row.user
                                                                        .displayName
                                                                }
                                                            </span>
                                                            {row.user.status ===
                                                                "LOCKED" && (
                                                                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                                                                    Đã khóa
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-[11px] text-text-muted truncate">
                                                            {row.user.jobTitle}
                                                        </div>
                                                    </div>
                                                </div>

                                                {row.done > 0 ? (
                                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 shrink-0">
                                                        Đúng hạn:{" "}
                                                        {row.onTimeRate}%
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 rounded-full text-[10px] text-text-muted bg-slate-100 shrink-0">
                                                        Chưa có nộp
                                                    </span>
                                                )}
                                            </div>

                                            {/* Workload summary pill grid */}
                                            <div className="grid grid-cols-4 gap-1.5 text-center text-xs pt-1">
                                                <div className="bg-slate-50 p-1.5 rounded-lg border border-slate-200/60">
                                                    <div className="text-[10px] text-text-muted uppercase font-bold">
                                                        Chủ trì
                                                    </div>
                                                    <div className="font-bold text-text-primary text-sm mt-0.5">
                                                        {row.primaryCount}
                                                    </div>
                                                </div>
                                                <div className="bg-blue-50/60 p-1.5 rounded-lg border border-blue-200/60">
                                                    <div className="text-[10px] text-blue-700 uppercase font-bold">
                                                        Đang làm
                                                    </div>
                                                    <div className="font-bold text-blue-900 text-sm mt-0.5">
                                                        {row.inProgress}
                                                    </div>
                                                </div>
                                                <div className="bg-amber-50/60 p-1.5 rounded-lg border border-amber-200/60">
                                                    <div className="text-[10px] text-amber-700 uppercase font-bold">
                                                        Chờ duyệt
                                                    </div>
                                                    <div className="font-bold text-amber-900 text-sm mt-0.5">
                                                        {row.inReview}
                                                    </div>
                                                </div>
                                                <div className="bg-emerald-50/60 p-1.5 rounded-lg border border-emerald-200/60">
                                                    <div className="text-[10px] text-emerald-700 uppercase font-bold">
                                                        Đã xong
                                                    </div>
                                                    <div className="font-bold text-emerald-900 text-sm mt-0.5">
                                                        {row.done}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Detail row */}
                                            <div className="flex items-center justify-between text-[11px] text-text-secondary pt-1 border-t border-border/70">
                                                <span>
                                                    Đúng hạn:{" "}
                                                    <strong className="text-emerald-700">
                                                        {row.onTime}
                                                    </strong>{" "}
                                                    • Trễ hạn:{" "}
                                                    <strong className="text-amber-700">
                                                        {row.late}
                                                    </strong>
                                                </span>
                                                <span className="text-blue-800 bg-blue-50 px-2 py-0.5 rounded font-medium">
                                                    Phối hợp: {row.collabCount}{" "}
                                                    việc
                                                </span>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </CardContent>
                        </Card>
                    )}

                    {/* TAB 2: Overdue Tasks List */}
                    {activeTab === "OVERDUE" && (
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-sm text-danger flex items-center gap-2">
                                    <AlertTriangle className="w-4 h-4 text-danger" />
                                    Danh sách nhiệm vụ đang quá hạn (
                                    {overdueBadgeCount})
                                </CardTitle>
                                <CardDescription className="text-xs">
                                    Các công việc chưa hoàn thành và thời hạn đã
                                    qua thời điểm hiện tại.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                                {!isMockMode && isLoadingTab ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Đang tải danh sách công việc quá hạn...
                                    </div>
                                ) : overdueTasks.length === 0 ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Hiện tại không có nhiệm vụ nào bị quá
                                        hạn.
                                    </div>
                                ) : (
                                    <div className="divide-y divide-border">
                                        {overdueTasks.map((t) => {
                                            const assignee = users.find(
                                                (u) =>
                                                    u.id ===
                                                    t.primaryAssigneeId,
                                            );
                                            return (
                                                <div
                                                    key={t.id}
                                                    className="p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                                                >
                                                    <div className="space-y-1 min-w-0">
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-mono text-xs font-bold text-brand-700">
                                                                {t.code}
                                                            </span>
                                                            <OverdueBadge />
                                                            <StatusBadge
                                                                status={
                                                                    t.status
                                                                }
                                                            />
                                                            <PriorityBadge
                                                                priority={
                                                                    t.priority
                                                                }
                                                            />
                                                        </div>
                                                        <h4 className="font-semibold text-sm text-text-primary hover:text-brand-700 transition-colors">
                                                            <Link
                                                                to={`/tasks/${t.id}`}
                                                            >
                                                                {t.title}
                                                            </Link>
                                                        </h4>
                                                        <div className="text-xs text-text-muted flex items-center gap-3">
                                                            <span>
                                                                Hạn chót:{" "}
                                                                <strong className="text-danger">
                                                                    {formatDateTimeVN(
                                                                        t.dueAt,
                                                                    )}
                                                                </strong>
                                                            </span>
                                                            <span>•</span>
                                                            <span>
                                                                XLC:{" "}
                                                                <strong>
                                                                    {assignee?.displayName ||
                                                                        "—"}
                                                                </strong>
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <Link to={`/tasks/${t.id}`}>
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            className="gap-1 shrink-0 text-xs"
                                                        >
                                                            Mở chi tiết
                                                            <ArrowUpRight className="w-3.5 h-3.5" />
                                                        </Button>
                                                    </Link>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                                {!isMockMode && apiTabPage.total > 0 && (
                                    <div className="border-t border-border p-3">
                                        <PaginationBar
                                            currentPage={tabPage}
                                            totalPages={Math.max(1, Math.ceil(apiTabPage.total / tabPageSize))}
                                            pageSize={tabPageSize}
                                            pageSizeOptions={[10, 20, 50, 100]}
                                            onPageChange={setTabPage}
                                            onPageSizeChange={(next) => {
                                                setTabPageSize(next);
                                                setTabPage(1);
                                            }}
                                            className="border-0 p-0 shadow-none bg-transparent"
                                        />
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* TAB 3: In Review Tasks List */}
                    {activeTab === "IN_REVIEW" && (
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-sm text-amber-800 flex items-center gap-2">
                                    <Clock className="w-4 h-4 text-amber-600" />
                                    Danh sách nhiệm vụ đang chờ phê duyệt (
                                    {inReviewBadgeCount})
                                </CardTitle>
                                <CardDescription className="text-xs">
                                    Báo cáo kết quả đã được chuyên viên nộp và
                                    đang chờ Lãnh đạo phòng xem xét duyệt hoặc trả
                                    lại.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                                {!isMockMode && isLoadingTab ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Đang tải danh sách công việc chờ duyệt...
                                    </div>
                                ) : inReviewTasks.length === 0 ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Hiện tại không có nhiệm vụ nào đang chờ
                                        phê duyệt.
                                    </div>
                                ) : (
                                    <div className="divide-y divide-border">
                                        {inReviewTasks.map((t) => {
                                            const assignee = users.find(
                                                (u) =>
                                                    u.id ===
                                                    t.primaryAssigneeId,
                                            );
                                            return (
                                                <div
                                                    key={t.id}
                                                    className="p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                                                >
                                                    <div className="space-y-1 min-w-0">
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-mono text-xs font-bold text-brand-700">
                                                                {t.code}
                                                            </span>
                                                            <StatusBadge
                                                                status={
                                                                    t.status
                                                                }
                                                            />
                                                            <PriorityBadge
                                                                priority={
                                                                    t.priority
                                                                }
                                                            />
                                                        </div>
                                                        <h4 className="font-semibold text-sm text-text-primary hover:text-brand-700 transition-colors">
                                                            <Link
                                                                to={`/tasks/${t.id}`}
                                                            >
                                                                {t.title}
                                                            </Link>
                                                        </h4>
                                                        <div className="text-xs text-text-muted flex items-center gap-3">
                                                            <span>
                                                                Chủ trì nộp:{" "}
                                                                <strong>
                                                                    {assignee?.displayName ||
                                                                        "—"}
                                                                </strong>
                                                            </span>
                                                            <span>•</span>
                                                            <span>
                                                                Hạn ban đầu:{" "}
                                                                {formatDateTimeVN(
                                                                    t.dueAt,
                                                                )}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    <Link to={`/tasks/${t.id}`}>
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            className="gap-1 shrink-0 text-xs"
                                                        >
                                                            Xem xét duyệt
                                                            <ArrowUpRight className="w-3.5 h-3.5" />
                                                        </Button>
                                                    </Link>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                                {!isMockMode && apiTabPage.total > 0 && (
                                    <div className="border-t border-border p-3">
                                        <PaginationBar
                                            currentPage={tabPage}
                                            totalPages={Math.max(1, Math.ceil(apiTabPage.total / tabPageSize))}
                                            pageSize={tabPageSize}
                                            pageSizeOptions={[10, 20, 50, 100]}
                                            onPageChange={setTabPage}
                                            onPageSizeChange={(next) => {
                                                setTabPageSize(next);
                                                setTabPage(1);
                                            }}
                                            className="border-0 p-0 shadow-none bg-transparent"
                                        />
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    )}

                    {/* TAB 4: All Filtered Tasks */}
                    {activeTab === "ALL_TASKS" && (
                        <Card>
                            <CardHeader>
                                <CardTitle className="text-sm">
                                    Danh sách chi tiết ({allTasksBadgeCount}{" "}
                                    nhiệm vụ)
                                </CardTitle>
                                <CardDescription className="text-xs">
                                    Các nhiệm vụ thỏa mãn bộ lọc hiện tại. Bấm
                                    vào tiêu đề để xem toàn bộ hồ sơ.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-0">
                                {!isMockMode && isLoadingTab ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Đang tải danh sách công việc...
                                    </div>
                                ) : allTabTasks.length === 0 ? (
                                    <div className="p-8 text-center text-xs text-text-muted">
                                        Không có nhiệm vụ nào thỏa mãn bộ lọc hiện tại.
                                    </div>
                                ) : (
                                <>
                                {/* Desktop View (>= 768px) */}
                                <div className="hidden md:block overflow-x-auto">
                                    <table className="w-full text-[13px] text-left border-collapse">
                                        <thead>
                                            <tr className="bg-[#fafafa] border-y border-[#f0f0f0] text-text-secondary font-medium">
                                                <th className="py-2.5 px-3">
                                                    Mã
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Tiêu đề nhiệm vụ
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Chủ trì
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Ưu tiên
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Trạng thái
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Hạn hoàn thành
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Ngày hoàn thành
                                                </th>
                                                <th className="py-2.5 px-3">
                                                    Đúng / Trễ hạn
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-[#f0f0f0]">
                                            {allTabTasks.map((t) => {
                                                const assignee = users.find(
                                                    (u) =>
                                                        u.id ===
                                                        t.primaryAssigneeId,
                                                );
                                                let onTimeLabel = "—";
                                                let onTimeClass =
                                                    "text-text-muted";

                                                if (t.status === "DONE") {
                                                    const targetDue =
                                                        t.completionDueAtSnapshot ??
                                                        t.dueAt;
                                                    if (
                                                        t.completedAt &&
                                                        targetDue &&
                                                        new Date(
                                                            t.completedAt,
                                                        ) <= new Date(targetDue)
                                                    ) {
                                                        onTimeLabel =
                                                            "Đúng hạn";
                                                        onTimeClass =
                                                            "text-emerald-700 font-semibold";
                                                    } else {
                                                        onTimeLabel = "Trễ hạn";
                                                        onTimeClass =
                                                            "text-amber-700 font-semibold";
                                                    }
                                                } else if (
                                                    isTaskOverdue(t, now)
                                                ) {
                                                    onTimeLabel =
                                                        "Đang quá hạn";
                                                    onTimeClass =
                                                        "text-danger font-semibold";
                                                }

                                                const openable =
                                                    canOpenReportTask(t);
                                                return (
                                                    <tr
                                                        key={t.id}
                                                        className="hover:bg-[#fafafa] transition-colors"
                                                    >
                                                        <td className="py-2.5 px-3 font-mono font-bold text-brand-700">
                                                            {t.code}
                                                        </td>
                                                        <td className="py-2.5 px-3 font-medium text-text-primary max-w-xs">
                                                            {openable ? (
                                                                <Link
                                                                    to={`/tasks/${t.id}`}
                                                                    className="hover:underline"
                                                                >
                                                                    {t.title}
                                                                </Link>
                                                            ) : (
                                                                <span
                                                                    title="Công việc đã lưu trữ hoàn thành — hồ sơ lưu trữ chỉ mở bởi Lãnh đạo giao việc hoặc Trưởng phòng"
                                                                    className="text-text-secondary"
                                                                >
                                                                    {t.title}
                                                                </span>
                                                            )}
                                                        </td>
                                                        <td className="py-2.5 px-3 text-text-secondary">
                                                            {assignee?.displayName ||
                                                                "—"}
                                                        </td>
                                                        <td className="py-2.5 px-3">
                                                            <PriorityBadge
                                                                priority={
                                                                    t.priority
                                                                }
                                                            />
                                                        </td>
                                                        <td className="py-2.5 px-3">
                                                            <div className="flex flex-wrap items-center gap-1">
                                                                <StatusBadge
                                                                    status={
                                                                        t.status
                                                                    }
                                                                />
                                                                {t.archivedAt && (
                                                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                                                        Đã lưu trữ
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </td>
                                                        <td className="py-2.5 px-3 text-text-secondary">
                                                            {formatDateVN(
                                                                t.dueAt,
                                                            )}
                                                        </td>
                                                        <td className="py-2.5 px-3 text-text-secondary">
                                                            {formatDateVN(
                                                                t.completedAt,
                                                            )}
                                                        </td>
                                                        <td
                                                            className={`py-2.5 px-3 ${onTimeClass}`}
                                                        >
                                                            {onTimeLabel}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile View (< 768px) */}
                                <div className="block md:hidden p-3 space-y-3">
                                    {allTabTasks.map((t) => {
                                        const assignee = users.find(
                                            (u) => u.id === t.primaryAssigneeId,
                                        );
                                        let onTimeLabel = "—";
                                        let onTimeBadgeClass =
                                            "bg-slate-100 text-slate-700 border-slate-200";

                                        if (t.status === "DONE") {
                                            const targetDue =
                                                t.completionDueAtSnapshot ??
                                                t.dueAt;
                                            if (
                                                t.completedAt &&
                                                targetDue &&
                                                new Date(t.completedAt) <=
                                                    new Date(targetDue)
                                            ) {
                                                onTimeLabel = "Đúng hạn";
                                                onTimeBadgeClass =
                                                    "bg-emerald-100 text-emerald-800 border-emerald-300";
                                            } else {
                                                onTimeLabel = "Trễ hạn";
                                                onTimeBadgeClass =
                                                    "bg-amber-100 text-amber-800 border-amber-300";
                                            }
                                        } else if (isTaskOverdue(t, now)) {
                                            onTimeLabel = "Đang quá hạn";
                                            onTimeBadgeClass =
                                                "bg-red-100 text-danger border-red-300";
                                        }

                                        const openable = canOpenReportTask(t);
                                        return (
                                            <div
                                                key={t.id}
                                                className="p-3.5 bg-surface rounded-card border border-border shadow-xs space-y-2.5"
                                            >
                                                {/* Top: Code & Badges */}
                                                <div className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                                        <span className="font-mono font-bold text-xs bg-slate-100 text-brand-800 px-2 py-0.5 rounded">
                                                            {t.code}
                                                        </span>
                                                        <PriorityBadge
                                                            priority={
                                                                t.priority
                                                            }
                                                        />
                                                        {t.archivedAt && (
                                                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                                                Đã lưu trữ
                                                            </span>
                                                        )}
                                                        {onTimeLabel !==
                                                            "—" && (
                                                            <span
                                                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${onTimeBadgeClass}`}
                                                            >
                                                                {onTimeLabel}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <StatusBadge
                                                        status={t.status}
                                                    />
                                                </div>

                                                {/* Title */}
                                                {openable ? (
                                                    <Link
                                                        to={`/tasks/${t.id}`}
                                                        className="font-bold text-sm text-text-primary hover:text-brand-700 block leading-snug"
                                                    >
                                                        {t.title}
                                                    </Link>
                                                ) : (
                                                    <div className="font-bold text-sm text-text-secondary block leading-snug">
                                                        {t.title}
                                                    </div>
                                                )}

                                                {/* Detail rows */}
                                                <div className="text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200/70 space-y-1.5">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-text-muted text-[11px]">
                                                            XLC:
                                                        </span>
                                                        <span className="font-semibold text-text-primary">
                                                            {assignee?.displayName ||
                                                                "—"}
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-text-muted text-[11px]">
                                                            Hạn hoàn thành:
                                                        </span>
                                                        <span className="text-text-primary font-medium">
                                                            {formatDateVN(
                                                                t.dueAt,
                                                            )}
                                                        </span>
                                                    </div>
                                                    {t.completedAt && (
                                                        <div className="flex items-center justify-between">
                                                            <span className="text-text-muted text-[11px]">
                                                                Ngày hoàn thành:
                                                            </span>
                                                            <span className="text-emerald-800 font-medium">
                                                                {formatDateVN(
                                                                    t.completedAt,
                                                                )}
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>

                                                <Link
                                                    to={`/tasks/${t.id}`}
                                                    className="block text-center w-full py-1.5 bg-brand-50 text-brand-700 font-semibold rounded hover:bg-brand-100 transition-colors text-xs"
                                                >
                                                    Xem chi tiết công việc →
                                                </Link>
                                            </div>
                                        );
                                    })}
                                </div>
                                </>
                                )}
                                {!isMockMode && apiTabPage.total > 0 && (
                                    <div className="border-t border-border p-3">
                                        <PaginationBar
                                            currentPage={tabPage}
                                            totalPages={Math.max(1, Math.ceil(apiTabPage.total / tabPageSize))}
                                            pageSize={tabPageSize}
                                            pageSizeOptions={[10, 20, 50, 100]}
                                            onPageChange={setTabPage}
                                            onPageSizeChange={(next) => {
                                                setTabPageSize(next);
                                                setTabPage(1);
                                            }}
                                            className="border-0 p-0 shadow-none bg-transparent"
                                        />
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    )}
                </div>
            </div>
    );
}
