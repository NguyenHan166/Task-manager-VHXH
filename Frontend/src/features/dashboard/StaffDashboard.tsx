import { useState, useMemo, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import { isAbortError } from "../../shared/api-client";
import { setSidebarCounts, type SidebarCounts } from "../../shared/sidebar-counts";
import type { Task, TaskParticipant } from "../../shared/data-contract";
import { TaskCreatorName } from "../tasks/TaskCreatorName";
import {
  getStaffDashboardStats,
  getStaffTodoList,
  getStaffWeekCalendar,
  isTaskOverdue,
  isTaskDueSoon,
} from "../tasks/task-selectors";
import {
  StatCard,
  StatusBadge,
  DueSoonBadge,
  OverdueBadge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  SkeletonCard,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN } from "../../shared/datetime";
import {
  CheckSquare,
  Users,
  Clock,
  AlertTriangle,
  FileText,
  User,
  PlusCircle,
  Calendar,
  Lock,
  ArrowRight,
  ChevronRight,
} from "lucide-react";

function getCurrentWeekWindowIso(): { from: string; to: string } {
  const base = new Date();
  const day = base.getDay();
  const diff = (day + 6) % 7;
  const monday = new Date(base);
  monday.setDate(base.getDate() - diff);
  const nextMonday = new Date(monday);
  nextMonday.setDate(monday.getDate() + 7);
  const toVnMidnightIso = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const dayNum = String(date.getDate()).padStart(2, "0");
    return new Date(`${year}-${month}-${dayNum}T00:00:00.000+07:00`).toISOString();
  };
  return { from: toVnMidnightIso(monday), to: toVnMidnightIso(nextMonday) };
}

export function StaffDashboard() {
  const { currentUser } = useSession();
  const navigate = useNavigate();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [participants, setParticipants] = useState<TaskParticipant[]>([]);
  const [apiStaffStats, setApiStaffStats] = useState<Awaited<ReturnType<typeof httpRepository.getDashboardStats>> | null>(null);
  const [isLoading, setIsLoading] = useState(true);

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
          const [allTasks, allParts] = await Promise.all([
            workspaceRepository.getTasks(),
            workspaceRepository.getParticipants(),
          ]);
          if (!active || seq !== requestId) return;
          setTasks(allTasks);
          setParticipants(allParts);
        } else {
          const weekWindow = getCurrentWeekWindowIso();
          const [stats, upcomingPage, weekTasks, personalPage] = await Promise.all([
            httpRepository.getDashboardStats("STAFF", controller.signal),
            httpRepository.queryTasks({ activeOnly: true, page: 1, pageSize: 50, sortBy: "DUE_AT", sortDirection: "ASC" }, controller.signal),
            httpRepository.getCalendarTasks(weekWindow.from, weekWindow.to, controller.signal),
            httpRepository.queryTasks({ type: "PERSONAL", page: 1, pageSize: 10, sortBy: "UPDATED_AT", sortDirection: "DESC" }, controller.signal),
          ]);
          if (!active || seq !== requestId) return;
          const merged = new Map<string, Task>();
          for (const item of [...upcomingPage.items, ...weekTasks, ...personalPage.items]) {
            merged.set(item.id, item);
          }
          if (currentUser && stats.sidebarCounts && typeof stats.sidebarCounts === "object") {
            setSidebarCounts(currentUser.id, stats.sidebarCounts as SidebarCounts);
          }
          setApiStaffStats(stats);
          setTasks(Array.from(merged.values()));
          setParticipants([]);
        }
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

  const now = useMemo(() => new Date(), []);

  // Compute staff metrics
  const staffStats = useMemo(() => {
    if (!currentUser) return null;
    if (!isMockMode && apiStaffStats) return apiStaffStats as unknown as ReturnType<typeof getStaffDashboardStats>;
    return getStaffDashboardStats(tasks, currentUser, participants, now);
  }, [tasks, currentUser, participants, now, apiStaffStats]);

  // Compute todo list sorted by urgency
  const todoList = useMemo(() => {
    if (!currentUser) return [];
    return getStaffTodoList(tasks, currentUser, participants, now, !isMockMode);
  }, [tasks, currentUser, participants, now]);

  // Compute week calendar
  const weekCalendar = useMemo(() => {
    if (!currentUser) return [];
    return getStaffWeekCalendar(tasks, currentUser, participants, now, !isMockMode);
  }, [tasks, currentUser, participants, now]);

  // Personal tasks
  const personalTasks = useMemo(() => {
    if (!currentUser) return [];
    return tasks.filter(
      (t) => t.type === "PERSONAL" && t.createdById === currentUser.id && t.status !== "CANCELLED"
    );
  }, [tasks, currentUser]);

  if (isLoading || !currentUser || !staffStats) {
    return (
      <div className="space-y-6">
        <div className="h-12 w-64 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {[...Array(5)].map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    );
  }

  const dueSoonHours = staffStats.dueSoonHours ?? 24;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 1. Header with dynamic greeting based on current session */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-border/80">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 flex items-center gap-1">
              <User className="w-3.5 h-3.5" /> Bàn làm việc Chuyên viên
            </span>
            <span className="text-xs text-text-muted">
              {new Intl.DateTimeFormat("vi-VN", { dateStyle: "full" }).format(now)}
            </span>
          </div>
          <h1 className="text-2xl sm:text-[28px] font-bold text-text-primary tracking-tight mt-1">
            Chào {currentUser.displayName}!
          </h1>
        </div>

        {isMockMode && (
          <div className="flex items-center gap-2.5 shrink-0">
            <Link to="/tasks/create">
              <Button variant="primary" size="md" className="gap-2 shadow-sm">
                <PlusCircle className="w-4 h-4" /> Tạo việc mới
              </Button>
            </Link>
          </div>
        )}
      </div>

      {/* 2. Row of 5 Staff KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 sm:gap-3">
        {/* Assigned */}
        <StatCard
          label="Tôi chủ trì"
          value={String(staffStats.totalAssigned).padStart(2, "0")}
          description="Tôi phụ trách chính"
          variant="brand"
          icon={<CheckSquare className="w-5 h-5" />}
          onClick={() => navigate("/tasks?scope=OWNED")}
        />

        {/* Collaborating */}
        <StatCard
          label="Việc phối hợp"
          value={String(staffStats.collaboratingCount).padStart(2, "0")}
          description="Đã nhận lời mời"
          variant="review"
          icon={<Users className="w-5 h-5" />}
          onClick={() => navigate("/tasks?scope=COLLABORATING")}
        />

        {/* Due soon */}
        <StatCard
          label="Sắp đến hạn"
          value={String(staffStats.dueSoonCount).padStart(2, "0")}
          description={`Trong ${dueSoonHours} giờ tới`}
          variant="warning"
          icon={<Clock className="w-5 h-5" />}
          onClick={() => navigate("/tasks")}
        />

        {/* Overdue */}
        <StatCard
          label="Quá hạn"
          value={String(staffStats.overdueCount).padStart(2, "0")}
          description="Cần xử lý ngay"
          variant="danger"
          icon={<AlertTriangle className="w-5 h-5" />}
          onClick={() => navigate("/tasks")}
        />

        {/* In review */}
        <StatCard
          label="Chờ duyệt"
          value={String(staffStats.inReviewCount).padStart(2, "0")}
          description="Đã gửi báo cáo"
          variant="info"
          icon={<FileText className="w-5 h-5" />}
          className="col-span-2 sm:col-span-1 max-sm:flex-row max-sm:items-center max-sm:justify-between max-sm:gap-2"
          onClick={() => navigate("/tasks?status=IN_REVIEW")}
        />
      </div>

      {/* 3. Main Grid: Todo List (Left 8 cols) & Mini Calendar + Personal Tasks (Right 4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left Column (8 cols): Danh sách việc cần làm sắp xếp theo độ khẩn */}
        <div className="xl:col-span-8 min-w-0 space-y-6">
          <Card>
            <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2 text-lg">
                  <CheckSquare className="w-4 h-4 text-brand-700" />
                  Việc cần xử lý <span className="text-text-muted">({todoList.length})</span>
                </CardTitle>
                <CardDescription className="mt-1">Ưu tiên việc quá hạn và sắp đến hạn.</CardDescription>
              </div>
              <Link to="/tasks" className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                  Tất cả công việc <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-2 p-3 sm:p-4">
              {todoList.length === 0 ? (
                <div className="p-8 text-center text-text-muted text-xs">
                  Hiện bạn không có công việc nào đang tồn đọng.
                </div>
              ) : (
                <div className="space-y-2">
                  {todoList.slice(0, 5).map((t) => {
                    const isAssignee = t.primaryAssigneeId === currentUser.id;
                    const overdue = isTaskOverdue(t, now);
                    const dueSoon = !overdue && isTaskDueSoon(t, dueSoonHours, now);

                    return (
                      <Link
                        key={t.id}
                        to={`/tasks/${t.id}`}
                        className={`flex flex-col gap-2 rounded-xl border px-3 py-3 transition-colors hover:bg-brand-50 sm:flex-row sm:items-center sm:gap-4 sm:px-4 ${overdue ? "border-red-200 border-l-4 border-l-danger" : "border-border"}`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-sm font-semibold text-text-muted">{t.code}</span>
                            <StatusBadge status={t.status} />
                            {overdue && <OverdueBadge className="px-2 py-0.5 text-xs" />}
                            {dueSoon && <DueSoonBadge className="px-2 py-0.5 text-xs" />}
                          </div>
                          <div className="text-base font-semibold text-text-primary [overflow-wrap:anywhere]">{t.title}</div>
                          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-text-secondary">
                            <span>{isAssignee ? "Chủ trì" : "Phối hợp"}</span>
                            <span className={overdue ? "font-semibold text-danger" : dueSoon ? "font-semibold text-amber-700" : ""}>
                              {t.dueAt ? "Hạn " + formatDateTimeVN(t.dueAt) : "Chưa có hạn"}
                            </span>
                            <TaskCreatorName task={t} />
                          </div>
                        </div>
                        <div className="flex items-center gap-2 sm:block sm:w-20 sm:shrink-0 sm:text-right">
                          <div className="text-sm font-semibold tabular-nums text-text-primary"><span className="sm:sr-only">Tiến độ </span>{t.progressPercent}%</div>
                          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 sm:mt-1.5">
                            <div className="h-full rounded-full bg-brand-700" style={{ width: `${t.progressPercent}%` }} />
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column (4 cols): Mini Week Calendar & Khu vực việc cá nhân */}
        <div className="xl:col-span-4 min-w-0 space-y-6">
          {/* Lịch tuần này (Mini 7-day Week Calendar) */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-brand-700" />
                Lịch tuần này
              </CardTitle>
              <CardDescription>
                Hạn hoàn thành các công việc trong tuần hiện tại.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 space-y-2">
              <div className="grid grid-cols-7 gap-1 text-center select-none">
                {weekCalendar.map((day) => (
                  <div
                    key={day.dateKey}
                    className={`min-w-0 py-2 rounded-btn border text-xs transition-colors ${
                      day.isToday
                        ? "bg-brand-50 border-brand-700 font-bold text-brand-800 ring-1 ring-brand-700"
                        : day.tasks.length > 0
                        ? "bg-surface border-border hover:bg-slate-50 text-text-primary"
                        : "bg-slate-50/50 border-transparent text-text-muted"
                    }`}
                  >
                    <div className="text-xs font-medium" aria-label={day.dayLabel}>{day.dayLabel.replace("Thứ ", "T").replace("Chủ nhật", "CN")}</div>
                    <div className="text-sm font-mono mt-0.5">{day.formattedDate.split("/")[0]}</div>
                    <div className="mt-1">
                      {day.tasks.length > 0 ? (
                        <span className="inline-block min-w-5 h-5 rounded-full bg-brand-700 text-white text-xs font-bold leading-5">
                          {day.tasks.length}
                        </span>
                      ) : (
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-slate-200" />
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Tasks due today or nearby in calendar */}
              <div className="pt-2 space-y-1.5 border-t border-border/70 text-xs">
                <div className="font-semibold text-text-secondary text-xs uppercase tracking-wide">
                  Chi tiết hạn tuần này:
                </div>
                {weekCalendar.filter((d) => d.tasks.length > 0).length === 0 ? (
                  <div className="text-text-muted text-xs py-2">
                    Không có nhiệm vụ nào đến hạn trong tuần này.
                  </div>
                ) : (
                  weekCalendar
                    .filter((d) => d.tasks.length > 0)
                    .map((d) => (
                      <div key={d.dateKey} className="space-y-1">
                        <div className="font-semibold text-brand-700 text-xs">
                          {d.dayLabel} ({d.formattedDate}):
                        </div>
                        {d.tasks.map((task) => (
                          <Link
                            key={task.id} to={`/tasks/${task.id}`}
                            className="flex cursor-pointer items-center justify-between gap-2 rounded bg-slate-50 p-1.5 transition-colors hover:bg-brand-50/60"
                          >
                            <div className="min-w-0">
                              <div className="line-clamp-2 text-sm font-medium text-text-primary [overflow-wrap:anywhere]">
                                [{task.code}] {task.title}
                              </div>
                              <TaskCreatorName task={task} />
                            </div>
                            <StatusBadge status={task.status} />
                          </Link>
                        ))}
                      </div>
                    ))
                )}
              </div>
            </CardContent>
          </Card>

          {/* Khu vực Việc cá nhân (Tách riêng có nhãn Riêng tư) */}
          <Card className="border-slate-300">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <User className="w-4 h-4 text-slate-700" />
                  Việc cá nhân của tôi ({personalTasks.length})
                </CardTitle>
                <CardDescription className="flex items-center gap-1 text-xs text-slate-600">
                  <Lock className="w-3 h-3 text-slate-500" /> Riêng tư, không tính vào báo cáo của phòng
                </CardDescription>
              </div>
              <Link to="/personal-tasks">
                <Button variant="ghost" size="sm" className="text-xs text-slate-700">
                  Xem tất cả <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </Link>
            </CardHeader>
            <CardContent className="p-4">
              {personalTasks.length === 0 ? (
                <div className="text-center py-4 text-text-muted text-xs space-y-2">
                  <p>Chưa có ghi chú việc cá nhân nào.</p>
                  {isMockMode && (
                    <Link to="/tasks/create">
                      <Button variant="outline" size="sm" className="h-7 text-xs">
                        <PlusCircle className="w-3 h-3 mr-1" /> Thêm việc cá nhân
                      </Button>
                    </Link>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {personalTasks.slice(0, 3).map((pt) => (
                    <Link
                      key={pt.id} to={`/tasks/${pt.id}`}
                      className="p-2.5 rounded-btn bg-slate-50 border border-border/80 hover:bg-slate-100 cursor-pointer flex items-center justify-between transition-colors text-xs"
                    >
                      <div className="min-w-0 flex-1 mr-2">
                        <div className="font-semibold text-text-primary truncate">
                          {pt.title}
                        </div>
                        <div className="text-xs text-text-muted">
                          {pt.dueAt ? formatRelativeVN(pt.dueAt) : "Không có hạn"}
                        </div>
                      </div>
                      <StatusBadge status={pt.status} />
                    </Link>
                  ))}

                  <div className="pt-2 text-center">
                    <Link to="/personal-tasks">
                      <Button variant="outline" size="sm" className="w-full text-xs">
                        Quản lý toàn bộ việc cá nhân
                      </Button>
                    </Link>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
