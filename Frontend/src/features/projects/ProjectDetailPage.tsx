import { useState, useEffect, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { AppShell } from "../../components/layout/AppShell";
import { useSession } from "../auth/SessionContext";
import { isTaskOverdue } from "../../shared/data-contract";
import { isTaskDueSoon } from "../tasks/task-selectors";
import type { Task, TaskStatus } from "../../shared/data-contract";
import {
  loadProjects,
  loadWork,
  PAGE_SIZE,
  useProjectData,
} from "./project-data";
import { LoadError, ProjectEditor, ProjectSummary } from "./ProjectControls";
import {
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  PaginationBar,
  Input,
  Select,
  StatusBadge,
  PriorityBadge,
  OverdueBadge,
  UserAvatar,
  DataTable,
  EmptyState,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN } from "../../shared/datetime";
import {
  FolderKanban,
  Edit,
  PlusCircle,
  Clock,
  Layers,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { currentUser, isManager, isLeader, users } = useSession();

  const [showEditModal, setShowEditModal] = useState(false);
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "ALL">("ALL");
  const [assignee, setAssignee] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const key = currentUser?.id + "/" + id;

  useEffect(() => {
    const timer = setTimeout(() => {
      if (search !== searchQuery.trim()) {
        setSearch(searchQuery.trim());
        setPage(1);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, search]);
  const load = useCallback(
    () =>
      currentUser && id ? loadProjects(currentUser, id) : Promise.resolve([]),
    [currentUser, id],
  );
  const summary = useProjectData(key, load, "summary", id);
  const project = summary.data?.[0];
  const getTasks = useCallback(() => {
    if (!currentUser || !id) return Promise.resolve(null);
    return loadWork(currentUser, {
      projectId: id,
      status: statusFilter,
      primaryAssigneeId: assignee || undefined,
      page,
      pageSize: PAGE_SIZE,
      search,
    });
  }, [currentUser, id, statusFilter, assignee, search, page]);
  const work = useProjectData(
    JSON.stringify([key, statusFilter, assignee, search, page]),
    getTasks,
    "page",
    id,
  );
  const visibleTasks = work.data?.items ?? [];
  const pages = Math.max(1, Math.ceil((work.data?.total ?? 0) / PAGE_SIZE));
  useEffect(() => {
    if (work.data && page > pages) setPage(pages);
  }, [page, pages, work.data]);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(
    new Set(),
  );

  const toggleExpand = (taskId: string) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  if (!project || !currentUser)
    return (
      <AppShell>
        {summary.failed ? (
          <LoadError retry={summary.retry} />
        ) : !summary.data ? (
          <p role="status">Đang tải dự án…</p>
        ) : (
          <div className="space-y-4">
            <p>Dự án không tồn tại hoặc bạn không còn quyền truy cập.</p>
            <Link
              to="/projects"
              className="font-semibold text-brand-700 underline"
            >
              Về danh sách dự án
            </Link>
          </div>
        )}
      </AppShell>
    );
  const canEdit = isManager || (isLeader && currentUser.id === project.ownerId);
  const owner = users.find((u) => u.id === project.ownerId);

  const columns = [
    {
      key: "code",
      header: "Mã việc",
      width: "110px",
      render: (t: Task) => (
        <span className="font-mono font-bold text-sm bg-slate-100 px-2 py-1 rounded text-text-primary">
          {t.code}
        </span>
      ),
    },
    {
      key: "title",
      header: "Tên công việc & Bàn giao",
      render: (t: Task) => {
        const overdue = isTaskOverdue(t);
        const dueSoon = isTaskDueSoon(t);
        return (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Link
                to={`/tasks/${t.id}`}
                className="font-semibold text-text-primary hover:text-brand-700 hover:underline"
              >
                {t.title}
              </Link>
              {overdue && <OverdueBadge />}
              {!overdue && dueSoon && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1">
                  <Clock className="w-2.5 h-2.5" /> Gần hạn
                </span>
              )}
            </div>
            <div className="text-sm text-text-muted truncate max-w-md">
              {t.deliverable || "Chưa có quy định sản phẩm bàn giao."}
            </div>
          </div>
        );
      },
    },
    {
      key: "assignee",
      header: "Chủ trì",
      width: "160px",
      render: (t: Task) => {
        const u = users.find((user) => user.id === t.primaryAssigneeId);
        return (
          <div className="flex items-center gap-2">
            <UserAvatar name={u?.displayName || "—"} size="sm" />
            <span className="text-sm font-medium text-text-primary truncate">
              {u?.displayName || "Chưa giao"}
            </span>
          </div>
        );
      },
    },
    {
      key: "status",
      header: "Trạng thái",
      width: "120px",
      render: (t: Task) => <StatusBadge status={t.status} />,
    },
    {
      key: "priority",
      header: "Ưu tiên",
      width: "100px",
      render: (t: Task) => <PriorityBadge priority={t.priority} />,
    },
    {
      key: "dueAt",
      header: "Hạn hoàn thành",
      width: "130px",
      render: (t: Task) => (
        <span
          className="text-sm text-text-secondary"
          title={formatDateTimeVN(t.dueAt)}
        >
          {t.dueAt ? formatRelativeVN(t.dueAt) : "—"}
        </span>
      ),
    },
  ];

  return (
    <AppShell>
      <div className="space-y-6">
        <Breadcrumb
          items={[
            { label: "Dự án", href: "/projects" },
            { label: project.name },
          ]}
        />

        {summary.failed && <LoadError retry={summary.retry} />}
        <Card>
          <CardContent className="space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <h1 className="min-w-0 flex-1 basis-64 break-words text-2xl font-bold">
                {project.name}
              </h1>
              <div className="flex flex-wrap gap-2">
                {canEdit && (
                  <Button
                    variant="outline"
                    className="gap-2"
                    onClick={() => setShowEditModal(true)}
                  >
                    <Edit className="h-4 w-4" /> Chỉnh sửa
                  </Button>
                )}
                {isLeader && project.status === "ACTIVE" && (
                  <Link
                    className="inline-flex items-center gap-2 rounded-btn bg-brand-700 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-800"
                    to={
                      "/tasks/create?projectId=" +
                      encodeURIComponent(project.id)
                    }
                  >
                    <PlusCircle className="h-4 w-4" /> Thêm việc vào dự án
                  </Link>
                )}
              </div>
            </div>
            {project.description && (
              <p className="whitespace-pre-line break-words text-text-secondary">
                {project.description}
              </p>
            )}
            <ProjectSummary
              project={project}
              leader={isLeader}
              owner={owner?.displayName}
            />
            {project.status === "ARCHIVED" && (
              <p className="text-sm text-text-secondary">
                Bạn vẫn có thể xử lý các việc đã giao trong dự án này.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="space-y-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers className="h-4 w-4 text-brand-700" /> Công việc trong dự
              án {work.data && "(" + work.data.total + ")"}
            </CardTitle>
            <div className="grid w-full gap-3 md:grid-cols-3">
              <Input
                aria-label="Tìm công việc"
                placeholder="Tìm tên, mã hoặc mô tả"
                maxLength={200}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              <Select
                aria-label="Lọc theo người chủ trì"
                value={assignee}
                onChange={(e) => {
                  setAssignee(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Tất cả người chủ trì</option>
                {users
                  .filter((u) => u.role !== "SYSTEM_ADMIN")
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}
                    </option>
                  ))}
              </Select>
              <Select
                aria-label="Lọc theo trạng thái"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as TaskStatus | "ALL");
                  setPage(1);
                }}
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="TODO">Chưa làm</option>
                <option value="IN_PROGRESS">Đang làm</option>
                <option value="IN_REVIEW">Chờ duyệt</option>
                <option value="DONE">Hoàn thành</option>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {work.failed && <LoadError retry={work.retry} />}
            {!work.data ? (
              !work.failed && (
                <p role="status" className="p-5">
                  Đang tải công việc…
                </p>
              )
            ) : visibleTasks.length === 0 ? (
              <EmptyState
                icon={<FolderKanban className="w-10 h-10 text-slate-400" />}
                title="Không có công việc phù hợp"
                description="Chưa có nhiệm vụ phù hợp với bộ lọc tìm kiếm hiện tại."
              />
            ) : (
              <>
                {/* Desktop View (>= 768px) */}
                <div className="hidden xl:block">
                  <DataTable
                    data={visibleTasks}
                    columns={columns}
                    keyExtractor={(t) => t.id}
                  />
                </div>

                {/* Mobile View (< 768px) */}
                <div className="block xl:hidden p-3 space-y-3">
                  {visibleTasks.map((t) => {
                    const isExpanded = expandedTaskIds.has(t.id);
                    const overdue = isTaskOverdue(t);
                    const dueSoon = isTaskDueSoon(t);
                    const assignee = users.find(
                      (u) => u.id === t.primaryAssigneeId,
                    );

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
                            {overdue && <OverdueBadge />}
                            {!overdue && dueSoon && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 flex items-center gap-0.5">
                                <Clock className="w-2.5 h-2.5" /> Gần hạn
                              </span>
                            )}
                          </div>
                          <StatusBadge status={t.status} />
                        </div>

                        {/* Title */}
                        <Link
                          to={`/tasks/${t.id}`}
                          className="font-bold text-sm text-text-primary hover:text-brand-700 block leading-snug"
                        >
                          {t.title}
                        </Link>

                        {/* Assignee & Due date */}
                        <div className="flex items-center justify-between text-xs text-text-secondary pt-0.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <UserAvatar
                              name={assignee?.displayName || "—"}
                              size="sm"
                            />
                            <span className="font-medium text-text-primary truncate max-w-[120px]">
                              {assignee?.displayName || "Chưa giao"}
                            </span>
                          </div>

                          <div className="text-right shrink-0">
                            <span
                              className={`font-semibold block ${
                                overdue
                                  ? "text-danger"
                                  : dueSoon
                                    ? "text-amber-700"
                                    : "text-text-primary"
                              }`}
                            >
                              {formatDateTimeVN(t.dueAt)}
                            </span>
                            <span className="text-[10px] text-text-muted block">
                              {formatRelativeVN(t.dueAt)}
                            </span>
                          </div>
                        </div>

                        {/* Toggle expand */}
                        <button
                          type="button"
                          onClick={() => toggleExpand(t.id)}
                          className="w-full pt-1.5 border-t border-border/70 flex items-center justify-between text-xs text-brand-700 font-medium hover:text-brand-800 transition-colors"
                        >
                          <span>
                            {isExpanded
                              ? "Thu gọn chi tiết"
                              : "Xem thêm (kết quả, ưu tiên, tiến độ)"}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>

                        {/* Expanded details */}
                        {isExpanded && (
                          <div className="pt-2 border-t border-dashed border-border/70 space-y-2.5 text-xs bg-slate-50 p-2.5 rounded-lg">
                            {t.deliverable && (
                              <div>
                                <span className="font-semibold text-text-secondary block text-sm mb-0.5">
                                  Đầu ra kết quả:
                                </span>
                                <span className="text-text-primary">
                                  {t.deliverable}
                                </span>
                              </div>
                            )}

                            <div>
                              <span className="text-sm text-text-muted block mb-0.5">
                                Ưu tiên:
                              </span>
                              <PriorityBadge priority={t.priority} />
                            </div>

                            <div>
                              <div className="flex items-center justify-between text-sm text-text-muted mb-1">
                                <span>Tiến độ hoàn thành:</span>
                                <span className="font-bold text-text-primary font-mono">
                                  {t.progressPercent}%
                                </span>
                              </div>
                              <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-brand-700 rounded-full"
                                  style={{ width: `${t.progressPercent}%` }}
                                />
                              </div>
                            </div>

                            <Link
                              to={`/tasks/${t.id}`}
                              className="block text-center w-full py-1.5 bg-brand-50 text-brand-700 font-semibold rounded hover:bg-brand-100 transition-colors"
                            >
                              Mở chi tiết đầy đủ →
                            </Link>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {pages > 1 && (
              <PaginationBar
                currentPage={page}
                totalPages={pages}
                pageSize={PAGE_SIZE}
                onPageChange={setPage}
                className="p-4"
              />
            )}
          </CardContent>
        </Card>
        {showEditModal && canEdit && (
          <ProjectEditor
            key={project.id}
            project={project}
            userId={currentUser.id}
            close={() => setShowEditModal(false)}
            onSaved={summary.retry}
          />
        )}
      </div>
    </AppShell>
  );
}
