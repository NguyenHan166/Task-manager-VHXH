import { useState, useMemo, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import { isAbortError } from "../../shared/api-client";
import { setSidebarCounts, type SidebarCounts } from "../../shared/sidebar-counts";
import type {
    Task,
    Project,
    TaskParticipant,
    TaskDeadlineRequest,
} from "../../shared/data-contract";
import {
    getManagerDashboardStats,
    getUserWorkloadStats,
    getPriorityBreakdown,
    getManagerUrgentTasks,
    type ManagerDashboardStats,
    type PriorityBreakdown,
    type UserWorkloadStats,
} from "../tasks/task-selectors";
import {
    StatCard,
    UserAvatar,
    Button,
    Card,
    CardHeader,
    CardTitle,
    CardDescription,
    CardContent,
    DonutChart,
    SkeletonCard,
    ConfirmDialog,
    useToast,
} from "../../components/ui";
import { formatDateTimeVN } from "../../shared/datetime";
import { TaskListItem } from "../tasks/TaskListItem";
import { TaskCreatorName } from "../tasks/TaskCreatorName";
import {
    FolderKanban,
    Clock,
    Layers,
    FileText,
    CheckCircle2,
    AlertTriangle,
    PlusCircle,
    Eye,
    AlertOctagon,
    ArrowRight,
    HelpCircle,
    ShieldCheck,
} from "lucide-react";

export function ManagerDashboard() {
    const { currentUser, users } = useSession();
    const { showToast } = useToast();
    const navigate = useNavigate();

    const [tasks, setTasks] = useState<Task[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [participants, setParticipants] = useState<TaskParticipant[]>([]);
    const [deadlineRequests, setDeadlineRequests] = useState<
        TaskDeadlineRequest[]
    >([]);
    const [apiSummary, setApiSummary] = useState<ManagerDashboardStats | null>(null);
    const [apiWorkloads, setApiWorkloads] = useState<UserWorkloadStats[]>([]);
    const [apiPriorityBreakdown, setApiPriorityBreakdown] = useState<PriorityBreakdown | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    // Deadline decision dialog state
    const [activeReq, setActiveReq] = useState<TaskDeadlineRequest | null>(
        null,
    );
    const [reqDecision, setReqDecision] = useState<"APPROVED" | "REJECTED">(
        "APPROVED",
    );
    const [isDecidingReq, setIsDecidingReq] = useState(false);

    useEffect(() => {
        let active = true;
        let requestId = 0;
        let controller: AbortController | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const loadData = async () => {
            controller?.abort();
            controller = new AbortController();
            const seq = ++requestId;
            try {
                if (isMockMode) {
                    const [allTasks, allProjects, allParticipants, allRequests] = await Promise.all([
                        workspaceRepository.getTasks(),
                        workspaceRepository.getProjects(),
                        workspaceRepository.getParticipants(),
                        workspaceRepository.getDeadlineRequests(),
                    ]);
                    if (!active || seq !== requestId) return;
                    setTasks(allTasks);
                    setProjects(allProjects);
                    setParticipants(allParticipants);
                    setDeadlineRequests(allRequests);
                    return;
                }
                const [report, taskPage] = await Promise.all([
                    httpRepository.getKpiReport({}, controller.signal),
                    httpRepository.queryTasks(
                        { type: "OFFICIAL", activeOnly: true, page: 1, pageSize: 100, sortBy: "DUE_AT", sortDirection: "ASC" },
                        controller.signal,
                    ),
                ]);
                if (!active || seq !== requestId) return;
                setApiSummary(report.summary as unknown as ManagerDashboardStats);
                setApiWorkloads(Array.isArray(report.workloads) ? report.workloads as unknown as UserWorkloadStats[] : []);
                setApiPriorityBreakdown(
                    report.priorityBreakdown && typeof report.priorityBreakdown === "object"
                        ? (report.priorityBreakdown as unknown as PriorityBreakdown)
                        : null,
                );
                if (currentUser && report.sidebarCounts && typeof report.sidebarCounts === "object") {
                    setSidebarCounts(currentUser.id, report.sidebarCounts as SidebarCounts);
                }
                setTasks(taskPage.items);
                setProjects([]);
                setParticipants([]);
                setDeadlineRequests([]);
            } catch (error) {
                if (isAbortError(error)) return;
            } finally {
                if (active && seq === requestId) setIsLoading(false);
            }
        };

        void loadData();
        const unsub = workspaceRepository.subscribe((change) => {
            if (
                !isMockMode &&
                change &&
                change.type !== "task-mutated" &&
                change.type !== "task-updated" &&
                change.type !== "task-progress" &&
                change.type !== "reconnect"
            ) {
                return;
            }
            clearTimeout(timer);
            timer = setTimeout(() => { void loadData(); }, 250);
        });
        return () => {
            active = false;
            clearTimeout(timer);
            controller?.abort();
            unsub();
        };
    }, [currentUser?.id]);

    // Dashboard analytics always cover all official tasks.
    const officialTasks = useMemo(
        () => tasks.filter((task) => task.type === "OFFICIAL"),
        [tasks],
    );

    // Derived metrics from selectors
    const now = useMemo(() => new Date(), []);
    const kpiStats = useMemo(
        () => apiSummary ?? getManagerDashboardStats(officialTasks, now),
        [officialTasks, now, apiSummary],
    );
    const workloadStats = useMemo(
        () => !isMockMode && apiWorkloads.length > 0 ? apiWorkloads : getUserWorkloadStats(tasks, users, participants, now),
        [tasks, users, participants, now, apiWorkloads],
    );
    const priorityBreakdown = useMemo(
        () => (!isMockMode && apiPriorityBreakdown ? apiPriorityBreakdown : getPriorityBreakdown(officialTasks)),
        [officialTasks, apiPriorityBreakdown],
    );
    const urgentTasks = useMemo(
        () => getManagerUrgentTasks(officialTasks, now),
        [officialTasks, now],
    );

    // Tasks in review & pending deadline requests
    const inReviewTasks = useMemo(
        () => officialTasks.filter((task) => task.status === "IN_REVIEW"),
        [officialTasks],
    );
    const pendingRequests = useMemo(
        () => deadlineRequests.filter((r) => r.status === "PENDING"),
        [deadlineRequests],
    );

    const handleDecisionDeadline = async () => {
        if (!activeReq || !currentUser) return;
        setIsDecidingReq(true);
        try {
            await workspaceRepository.decideDeadlineRequest(
                activeReq.id,
                {
                    decision: reqDecision,
                    reason:
                        reqDecision === "APPROVED"
                            ? "Trưởng phòng chấp thuận gia hạn."
                            : "Không đủ lý do gia hạn.",
                },
                currentUser.id,
                activeReq.taskId,
            );
            showToast(
                reqDecision === "APPROVED"
                    ? "Đã chấp thuận đề nghị gia hạn thời hạn."
                    : "Đã từ chối đề nghị gia hạn.",
                reqDecision === "APPROVED" ? "success" : "info",
            );
            setActiveReq(null);
        } catch (err) {
            showToast(
                err instanceof Error ? err.message : "Lỗi xử lý yêu cầu",
                "error",
            );
        } finally {
            setIsDecidingReq(false);
        }
    };

    // Donut chart segments for status distribution
    const statusSegments = [
        {
            key: "TODO",
            label: "Chưa làm",
            value: kpiStats.todoCount,
            color: "#1D4ED8",
        },
        {
            key: "IN_PROGRESS",
            label: "Đang làm",
            value: kpiStats.inProgressCount,
            color: "#B45309",
        },
        {
            key: "IN_REVIEW",
            label: "Chờ duyệt",
            value: kpiStats.inReviewCount,
            color: "#7C3AED",
        },
        {
            key: "DONE",
            label: "Hoàn thành",
            value: kpiStats.doneCount,
            color: "#15803D",
        },
    ];

    if (isLoading) {
        return (
            <div className="space-y-6">
                <div className="h-10 w-64 bg-slate-200 rounded animate-pulse" />
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                    {[...Array(6)].map((_, i) => (
                        <SkeletonCard key={i} />
                    ))}
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-5">
            {/* 1. Header with Greeting & Primary Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/80">
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5" /> Góc nhìn
                            Trưởng phòng
                        </span>
                        <span className="text-xs text-text-muted">
                            {new Intl.DateTimeFormat("vi-VN", {
                                dateStyle: "full",
                            }).format(now)}
                        </span>
                    </div>
                    <h1 className="text-2xl sm:text-[28px] font-bold text-text-primary tracking-tight mt-1">
                        Chào Trưởng phòng, {currentUser?.displayName}
                    </h1>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <Link to="/tasks/create">
                        <Button
                            variant="primary"
                            size="md"
                            className="gap-2 shadow-sm"
                        >
                            <PlusCircle className="w-4 h-4" /> Giao việc mới
                        </Button>
                    </Link>
                </div>
            </div>

            {/* 2. Row of 6 KPI Cards (Interactive, each opens /tasks with filter) */}
            <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-text-muted flex items-center gap-1">
                        <span>Chỉ số công việc chính thức (KPI Đơn vị)</span>
                        <span
                            className="text-text-muted cursor-help"
                            title="Chỉ tính việc chính thức đã phát hành. Không tính bản nháp, việc nhóm và việc cá nhân."
                        >
                            <HelpCircle className="w-3.5 h-3.5" />
                        </span>
                    </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3">
                    {/* Total Active Published */}
                    <StatCard
                        label="Việc chính thức"
                        value={String(kpiStats.totalActivePublished).padStart(
                            2,
                            "0",
                        )}
                        description="Đang có hiệu lực"
                        variant="brand"
                        icon={<FolderKanban className="w-5 h-5" />}
                        onClick={() => navigate("/tasks?type=OFFICIAL")}
                    />

                    {/* TODO */}
                    <StatCard
                        label="Chưa làm"
                        value={String(kpiStats.todoCount).padStart(2, "0")}
                        description="Cần triển khai"
                        variant="info"
                        icon={<Clock className="w-5 h-5" />}
                        onClick={() =>
                            navigate("/tasks?type=OFFICIAL&status=TODO")
                        }
                    />

                    {/* IN_PROGRESS */}
                    <StatCard
                        label="Đang làm"
                        value={String(kpiStats.inProgressCount).padStart(
                            2,
                            "0",
                        )}
                        description="Đang tiến hành"
                        variant="warning"
                        icon={<Layers className="w-5 h-5" />}
                        onClick={() =>
                            navigate("/tasks?type=OFFICIAL&status=IN_PROGRESS")
                        }
                    />

                    {/* IN_REVIEW */}
                    <StatCard
                        label="Chờ duyệt"
                        value={String(kpiStats.inReviewCount).padStart(2, "0")}
                        description="Đã nộp kết quả"
                        variant="review"
                        icon={<FileText className="w-5 h-5" />}
                        onClick={() => navigate("/approvals")}
                    />

                    {/* DONE */}
                    <StatCard
                        label="Hoàn thành"
                        value={String(kpiStats.doneCount).padStart(2, "0")}
                        description={`Đúng hạn: ${kpiStats.completedOnTimeCount}/${kpiStats.doneCount}`}
                        variant="success"
                        icon={<CheckCircle2 className="w-5 h-5" />}
                        onClick={() =>
                            navigate("/tasks?type=OFFICIAL&status=DONE")
                        }
                    />

                    {/* OVERDUE */}
                    <StatCard
                        label="Quá hạn"
                        value={String(kpiStats.overdueCount).padStart(2, "0")}
                        description="Cần đôn đốc khẩn"
                        variant="danger"
                        icon={<AlertTriangle className="w-5 h-5" />}
                        onClick={() => navigate("/tasks?type=OFFICIAL")}
                    />
                </div>
            </div>

            {/* 4. Attention Area: Pending Approvals & Deadline Requests (Alert banner if any) */}
            {pendingRequests.length > 0 && (
                <div className="p-4 rounded-card bg-amber-50 border border-amber-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                            <Clock className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="font-bold text-xs text-amber-900 uppercase tracking-wide">
                                Có {pendingRequests.length} đề nghị gia hạn hạn
                                nộp cần quyết định
                            </div>
                            <div className="text-xs text-amber-800 mt-0.5">
                                {pendingRequests.map((r) => {
                                    const reqUser = users.find(
                                        (u) => u.id === r.requestedById,
                                    );
                                    const reqTask = tasks.find(
                                        (t) => t.id === r.taskId,
                                    );
                                    return (
                                        <span key={r.id} className="block mt-1">
                                            <strong>
                                                {reqUser?.displayName}
                                            </strong>{" "}
                                            đề nghị dời hạn việc{" "}
                                            <em>
                                                [{reqTask?.code}]{" "}
                                                {reqTask?.title}
                                            </em>{" "}
                                            đến{" "}
                                            <strong>
                                                {formatDateTimeVN(
                                                    r.proposedDueAt,
                                                )}
                                            </strong>
                                            . (Lý do: {r.reason})
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => {
                                setActiveReq(pendingRequests[0]);
                                setReqDecision("APPROVED");
                            }}
                            className="bg-amber-800 hover:bg-amber-900 text-white"
                        >
                            Chấp thuận gia hạn
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                                setActiveReq(pendingRequests[0]);
                                setReqDecision("REJECTED");
                            }}
                            className="border-amber-300 text-amber-900 hover:bg-amber-100"
                        >
                            Từ chối
                        </Button>
                    </div>
                </div>
            )}

            {/* 5. Main Analytics Grid (7 cols / 5 cols layout) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left Column (7 cols): Cần xử lý ngay & Chờ duyệt */}
                <div className="lg:col-span-7 space-y-6">
                    {/* Cần xử lý ngay */}
                    <Card>
                        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0">
                                <CardTitle className="flex items-center gap-2">
                                    <AlertOctagon className="w-4 h-4 text-danger" />
                                    Nhiệm vụ cần xử lý ngay (
                                    {urgentTasks.length})
                                </CardTitle>
                                <CardDescription>
                                    Gồm các việc quá hạn, có cờ vướng mắc, ưu
                                    tiên khẩn cấp hoặc chờ duyệt.
                                </CardDescription>
                            </div>
                            <Link to="/tasks?type=OFFICIAL" className="shrink-0 self-start">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-xs text-brand-700"
                                >
                                    Xem tất cả{" "}
                                    <ArrowRight className="w-3.5 h-3.5 ml-1" />
                                </Button>
                            </Link>
                        </CardHeader>
                        <CardContent className="p-0">
                            {urgentTasks.length === 0 ? (
                                <div className="p-8 text-center text-text-muted text-xs">
                                    Không có nhiệm vụ nào cần xử lý khẩn cấp.
                                </div>
                            ) : (
                                <div className="space-y-3 p-4">
                                    {urgentTasks.map((task) => (
                                        <TaskListItem
                                            key={task.id}
                                            task={task}
                                            assignee={users.find((user) => user.id === task.primaryAssigneeId)}
                                            project={projects.find((project) => project.id === task.projectId)}
                                            currentUserId={currentUser?.id}
                                            isLeader
                                            highlightOnHover
                                        />
                                    ))}
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    {/* Chờ duyệt (IN_REVIEW) */}
                    <Card>
                        <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
                            <div>
                                <CardTitle className="flex items-center gap-2">
                                    <FileText className="w-4 h-4 text-purple-600" />
                                    Hồ sơ chờ phê duyệt ({inReviewTasks.length})
                                </CardTitle>
                                <CardDescription>
                                    Chuyên viên đã hoàn thành và nộp kết quả chờ
                                    Trưởng phòng nghiệm thu.
                                </CardDescription>
                            </div>
                            <Link to="/approvals">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    className="text-xs text-brand-700"
                                >
                                    Mở trang duyệt{" "}
                                    <ArrowRight className="w-3.5 h-3.5 ml-1" />
                                </Button>
                            </Link>
                        </CardHeader>
                        <CardContent className="p-0">
                            {inReviewTasks.length === 0 ? (
                                <div className="p-8 text-center text-text-muted text-xs">
                                    Không có báo cáo nào đang chờ duyệt.
                                </div>
                            ) : (
                                <div className="divide-y divide-border/60">
                                    {inReviewTasks.map((t) => {
                                        const assignee = users.find(
                                            (u) => u.id === t.primaryAssigneeId,
                                        );
                                        return (
                                            <div
                                                key={t.id}
                                                className="p-3.5 hover:bg-slate-50 flex items-center justify-between gap-3"
                                            >
                                                <div className="space-y-0.5 min-w-0">
                                                    <div className="font-mono text-xs font-semibold text-text-primary">
                                                        {t.code}
                                                    </div>
                                                    <Link
                                                        to={`/tasks/${t.id}`}
                                                        className="font-bold text-base text-text-primary hover:text-brand-700 line-clamp-2"
                                                    >
                                                        {t.title}
                                                    </Link>
                                                    <div className="text-sm text-text-secondary break-words">
                                                        Người nộp:{" "}
                                                        {assignee?.displayName}{" "}
                                                        • Yêu cầu:{" "}
                                                        {t.deliverable}
                                                    </div>
                                                    <TaskCreatorName task={t} />
                                                </div>

                                                <Link to="/approvals" className="shrink-0">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        className="text-xs shrink-0"
                                                    >
                                                        Xét duyệt{" "}
                                                        <ArrowRight className="w-3.5 h-3.5 ml-1" />
                                                    </Button>
                                                </Link>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>

                {/* Right Column (5 cols): Donut Chart & Priority Breakdown */}
                <div className="lg:col-span-5 space-y-6">
                    {/* Status Distribution Donut Chart */}
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle>Phân bố trạng thái công việc</CardTitle>
                            <CardDescription>
                                Tính trên các nhiệm vụ Chính thức đang có hiệu
                                lực (bỏ Nháp và Hủy).
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="p-5">
                            <DonutChart
                                segments={statusSegments}
                                totalLabel="Có hiệu lực"
                                size={180}
                                thickness={26}
                            />
                        </CardContent>
                    </Card>

                    {/* Priority Breakdown (by task count, not participants) */}
                    <Card>
                        <CardHeader className="pb-3">
                            <CardTitle>Phân bổ theo mức ưu tiên</CardTitle>
                            <CardDescription>
                                Thống kê theo số lượng nhiệm vụ, không nhân đôi
                                theo người phối hợp.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="p-5 space-y-3 text-xs">
                            {/* URGENT */}
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="font-medium text-red-700">
                                        Khẩn cấp
                                    </span>
                                    <span className="font-mono font-bold">
                                        {priorityBreakdown.URGENT} việc
                                    </span>
                                </div>
                                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-red-600 rounded-full"
                                        style={{
                                            width: `${
                                                kpiStats.totalActivePublished >
                                                0
                                                    ? (priorityBreakdown.URGENT /
                                                          kpiStats.totalActivePublished) *
                                                      100
                                                    : 0
                                            }%`,
                                        }}
                                    />
                                </div>
                            </div>

                            {/* HIGH */}
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="font-medium text-amber-700">
                                        Cao
                                    </span>
                                    <span className="font-mono font-bold">
                                        {priorityBreakdown.HIGH} việc
                                    </span>
                                </div>
                                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-amber-500 rounded-full"
                                        style={{
                                            width: `${
                                                kpiStats.totalActivePublished >
                                                0
                                                    ? (priorityBreakdown.HIGH /
                                                          kpiStats.totalActivePublished) *
                                                      100
                                                    : 0
                                            }%`,
                                        }}
                                    />
                                </div>
                            </div>

                            {/* NORMAL */}
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="font-medium text-blue-700">
                                        Bình thường
                                    </span>
                                    <span className="font-mono font-bold">
                                        {priorityBreakdown.NORMAL} việc
                                    </span>
                                </div>
                                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-blue-600 rounded-full"
                                        style={{
                                            width: `${
                                                kpiStats.totalActivePublished >
                                                0
                                                    ? (priorityBreakdown.NORMAL /
                                                          kpiStats.totalActivePublished) *
                                                      100
                                                    : 0
                                            }%`,
                                        }}
                                    />
                                </div>
                            </div>

                            {/* LOW */}
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="font-medium text-slate-600">
                                        Thấp
                                    </span>
                                    <span className="font-mono font-bold">
                                        {priorityBreakdown.LOW} việc
                                    </span>
                                </div>
                                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                                    <div
                                        className="h-full bg-slate-400 rounded-full"
                                        style={{
                                            width: `${
                                                kpiStats.totalActivePublished >
                                                0
                                                    ? (priorityBreakdown.LOW /
                                                          kpiStats.totalActivePublished) *
                                                      100
                                                    : 0
                                            }%`,
                                        }}
                                    />
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                </div>
            </div>

            {/* 6. Workload by Assignee Table (Tách rõ chủ trì & phối hợp, tỷ lệ đúng hạn có mẫu số) */}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <div>
                        <CardTitle>
                            Thống kê tải công việc theo Chuyên viên
                        </CardTitle>
                        <CardDescription>
                            Tách rõ số lượng nhiệm vụ chủ trì chính và tham gia
                            phối hợp; tỷ lệ đúng hạn tính trên các việc đã hoàn
                            thành có mốc thời gian.
                        </CardDescription>
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-[13px] border-collapse">
                            <thead className="bg-[#fafafa] border-b border-[#f0f0f0] text-text-secondary font-medium">
                                <tr className="h-11">
                                    <th className="px-4 py-2">Thành viên</th>
                                    <th className="px-4 py-2">Chức danh</th>
                                    <th className="px-4 py-2 text-center">
                                        Việc chủ trì
                                    </th>
                                    <th className="px-4 py-2 text-center">
                                        Việc phối hợp
                                    </th>
                                    <th className="px-4 py-2 text-center">
                                        Đã hoàn thành
                                    </th>
                                    <th className="px-4 py-2 text-center">
                                        Tỷ lệ đúng hạn
                                    </th>
                                    <th className="px-4 py-2 text-center">
                                        Quá hạn
                                    </th>
                                    <th className="px-4 py-2 text-right">
                                        Chi tiết
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[#f0f0f0] text-text-primary">
                                {workloadStats.map((stat) => (
                                    <tr
                                        key={stat.user.id}
                                        className="h-12 hover:bg-[#fafafa] transition-colors"
                                    >
                                        <td className="px-4 py-2">
                                            <div className="flex items-center gap-2">
                                                <UserAvatar
                                                    user={stat.user}
                                                    size="sm"
                                                    showRoleBadge
                                                />
                                                <span className="font-semibold text-text-primary">
                                                    {stat.user.displayName}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-4 py-2 text-text-secondary">
                                            {stat.user.jobTitle}
                                        </td>
                                        <td className="px-4 py-2 text-center font-mono font-bold">
                                            {stat.primaryCount}
                                        </td>
                                        <td className="px-4 py-2 text-center font-mono text-purple-700 font-semibold">
                                            {stat.collabCount}
                                        </td>
                                        <td className="px-4 py-2 text-center font-mono text-emerald-700 font-semibold">
                                            {stat.doneCount}
                                        </td>
                                        <td className="px-4 py-2 text-center font-mono">
                                            {stat.doneCount > 0 ? (
                                                <span
                                                    className={`font-semibold ${
                                                        stat.onTimeRate >= 80
                                                            ? "text-emerald-700"
                                                            : stat.onTimeRate >=
                                                                50
                                                              ? "text-amber-700"
                                                              : "text-danger"
                                                    }`}
                                                >
                                                    {stat.doneOnTimeCount}/
                                                    {stat.doneCount} (
                                                    {stat.onTimeRate}%)
                                                </span>
                                            ) : (
                                                <span className="text-text-muted">
                                                    —
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-2 text-center font-mono">
                                            {stat.overdueCount > 0 ? (
                                                <span className="text-danger font-bold">
                                                    {stat.overdueCount}
                                                </span>
                                            ) : (
                                                <span className="text-text-muted">
                                                    0
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-4 py-2 text-right">
                                            <Link
                                                to={`/tasks?primaryAssigneeId=${stat.user.id}`}
                                            >
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-7 px-2 text-text-muted hover:text-brand-700"
                                                >
                                                    <Eye className="w-3.5 h-3.5 mr-1" />{" "}
                                                    Việc
                                                </Button>
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </CardContent>
            </Card>

            {/* Deadline Request Decision Confirmation Dialog */}
            <ConfirmDialog
                isOpen={Boolean(activeReq)}
                title={
                    reqDecision === "APPROVED"
                        ? "Chấp thuận gia hạn thời hạn nhiệm vụ?"
                        : "Từ chối đề nghị gia hạn thời hạn?"
                }
                description={
                    reqDecision === "APPROVED"
                        ? `Hạn nộp mới sẽ được cập nhật thành: ${
                              activeReq?.proposedDueAt
                                  ? formatDateTimeVN(activeReq.proposedDueAt)
                                  : ""
                          }.`
                        : "Thời hạn hiện tại của nhiệm vụ sẽ được giữ nguyên không đổi."
                }
                confirmLabel={
                    reqDecision === "APPROVED"
                        ? "Chấp thuận"
                        : "Từ chối đề nghị"
                }
                variant={reqDecision === "APPROVED" ? "primary" : "danger"}
                isLoading={isDecidingReq}
                onConfirm={handleDecisionDeadline}
                onCancel={() => setActiveReq(null)}
            />
        </div>
    );
}
