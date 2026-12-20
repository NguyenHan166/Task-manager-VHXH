import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Breadcrumb,
  Button,
  EmptyState,
  PageHeader,
  PaginationBar,
  PriorityBadge,
  StatusBadge,
} from "../../components/ui";
import { useSession } from "../auth/SessionContext";
import { taskService } from "./task-service";
import type { Page, Project, Task, TaskPriority } from "../../shared/data-contract";
import { formatDateTimeVN } from "../../shared/datetime";
import { workspaceRepository } from "../../shared/repository";
import {
  Archive,
  CheckCircle2,
  Clock3,
  FileCheck2,
  Search,
} from "lucide-react";

const DEFAULT_PAGE_SIZE = 10;

export function ArchivedTasksPage() {
  const { currentUser, users } = useSession();
  const [search, setSearch] = useState("");
  const [filterAssigneeId, setFilterAssigneeId] = useState<string>("ALL");
  const [filterProjectId, setFilterProjectId] = useState<string>("ALL");
  const [filterPriority, setFilterPriority] = useState<TaskPriority | "ALL">("ALL");
  const [projects, setProjects] = useState<Project[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [retryCount, setRetryCount] = useState(0);
  const [result, setResult] = useState<Page<Task>>({
    items: [],
    total: 0,
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const trimmedSearch = search.trim();
  const hasFilters =
    Boolean(trimmedSearch) ||
    filterAssigneeId !== "ALL" ||
    filterProjectId !== "ALL" ||
    filterPriority !== "ALL";
  const assignableUsers = users.filter((user) => user.role !== "SYSTEM_ADMIN");

  useEffect(() => {
    let live = true;
    workspaceRepository
      .getProjects(false)
      .then((list) => {
        if (live) setProjects(list);
      })
      .catch(() => {
        if (live) setProjects([]);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    return workspaceRepository.subscribe((event) => {
      if (
        !event ||
        event.type === "task-mutated" ||
        event.type === "task-updated" ||
        event.type === "reconnect"
      ) {
        setRetryCount((value) => value + 1);
      }
    });
  }, []);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      if (!currentUser) {
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setError(null);
      try {
        const next = await taskService.queryTasks(
          {
            archived: true,
            search: trimmedSearch || undefined,
            primaryAssigneeId: filterAssigneeId !== "ALL" ? filterAssigneeId : undefined,
            projectId: filterProjectId !== "ALL" ? filterProjectId : undefined,
            priority: filterPriority !== "ALL" ? filterPriority : undefined,
            page,
            pageSize,
            sortBy: "ARCHIVED_AT",
            sortDirection: "DESC",
          },
          currentUser,
        );
        if (live) setResult(next);
      } catch (loadError) {
        if (live) setError(loadError instanceof Error ? loadError.message : "Không thể tải danh sách lưu trữ.");
      } finally {
        if (live) setIsLoading(false);
      }
    }, trimmedSearch ? 220 : 0);

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [
    currentUser?.id,
    filterAssigneeId,
    filterPriority,
    filterProjectId,
    page,
    pageSize,
    retryCount,
    trimmedSearch,
  ]);

  const totalPages = Math.max(1, Math.ceil(result.total / pageSize));

  const resetFilters = () => {
    setSearch("");
    setFilterAssigneeId("ALL");
    setFilterProjectId("ALL");
    setFilterPriority("ALL");
    setPage(1);
  };

  return (
      <div className="mx-auto max-w-6xl space-y-5 pb-8">
        <Breadcrumb
          items={[
            { label: "Tất cả công việc", href: "/tasks" },
            { label: "Lưu trữ" },
          ]}
        />

        <PageHeader
          title="Công việc đã lưu trữ"
          subtitle="Tra cứu các công việc chính thức đã được duyệt hoàn thành và chuyển vào lưu trữ."
          badge={
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-100 bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-800">
              <Archive className="h-3.5 w-3.5" /> {result.total} công việc
            </span>
          }
        />

        <section className="flex flex-col gap-4 rounded-2xl border border-brand-100 bg-gradient-to-r from-brand-50 via-white to-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white text-brand-700 shadow-sm ring-1 ring-brand-100">
              <Archive className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-text-primary">Kho lưu trữ của phòng</h2>
              <p className="mt-1 max-w-2xl text-xs leading-5 text-text-secondary">
                Trưởng phòng xem toàn bộ kho lưu trữ; Phó phòng xem các công việc đã lưu trữ do mình tạo. Lưu ý: công việc lưu trữ ở chế độ chỉ đọc (không thể khôi phục) và không còn tính vào KPI hoặc Báo cáo đang hiệu lực.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:min-w-60">
            <div className="rounded-xl border border-white bg-white/85 px-3 py-2.5 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] font-medium text-text-muted">
                <FileCheck2 className="h-3.5 w-3.5 text-emerald-600" /> Kết quả lọc
              </div>
              <div className="mt-1 text-lg font-semibold leading-none text-text-primary">
                {result.total}
              </div>
            </div>
            <div className="rounded-xl border border-white bg-white/85 px-3 py-2.5 shadow-sm">
              <div className="flex items-center gap-2 text-[11px] font-medium text-text-muted">
                <CheckCircle2 className="h-3.5 w-3.5 text-brand-700" /> Đang xem
              </div>
              <div className="mt-1 text-lg font-semibold leading-none text-text-primary">
                {result.items.length}
              </div>
            </div>
          </div>
        </section>

        <section className="overflow-hidden rounded-2xl border border-border/70 bg-surface shadow-sm">
          <div className="space-y-3 border-b border-border/60 p-4 sm:px-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-text-primary">Danh sách lưu trữ</h2>
                <p className="mt-0.5 text-xs text-text-muted">Sắp xếp theo thời điểm lưu trữ gần nhất</p>
              </div>
              <label className="relative block w-full sm:max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder="Tìm theo mã, tên hoặc nội dung công việc"
                  className="h-10 w-full rounded-lg border border-border bg-white pl-9 pr-3 text-sm text-text-primary outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                  aria-label="Tìm công việc đã lưu trữ"
                />
              </label>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
              <select
                value={filterAssigneeId}
                onChange={(event) => {
                  setFilterAssigneeId(event.target.value);
                  setPage(1);
                }}
                aria-label="Lọc theo người chủ trì"
                className="h-9 rounded-lg border border-border bg-white px-2.5 text-xs text-text-primary outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              >
                <option value="ALL">Tất cả người chủ trì</option>
                {assignableUsers.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.displayName}
                  </option>
                ))}
              </select>
              <select
                value={filterProjectId}
                onChange={(event) => {
                  setFilterProjectId(event.target.value);
                  setPage(1);
                }}
                aria-label="Lọc theo dự án"
                className="h-9 rounded-lg border border-border bg-white px-2.5 text-xs text-text-primary outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              >
                <option value="ALL">Tất cả dự án</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
              <select
                value={filterPriority}
                onChange={(event) => {
                  setFilterPriority(event.target.value as TaskPriority | "ALL");
                  setPage(1);
                }}
                aria-label="Lọc theo mức ưu tiên"
                className="h-9 rounded-lg border border-border bg-white px-2.5 text-xs text-text-primary outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              >
                <option value="ALL">Tất cả ưu tiên</option>
                <option value="URGENT">Khẩn cấp</option>
                <option value="HIGH">Cao</option>
                <option value="NORMAL">Bình thường</option>
                <option value="LOW">Thấp</option>
              </select>
              {hasFilters && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetFilters}
                  className="h-9 text-xs"
                >
                  Xóa bộ lọc
                </Button>
              )}
            </div>
          </div>

          <div className="min-h-64 p-3 sm:p-5">
            {isLoading ? (
              <div className="space-y-3" aria-label="Đang tải lưu trữ">
                {[0, 1, 2].map((item) => (
                  <div
                    key={item}
                    className="h-32 animate-pulse rounded-xl border border-border/60 bg-slate-50"
                  />
                ))}
              </div>
            ) : error ? (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-5 text-sm text-red-800"
              >
                <div className="font-semibold">Không tải được danh sách lưu trữ</div>
                <p className="mt-1">{error}</p>
                <Button
                  className="mt-3"
                  size="sm"
                  variant="outline"
                  onClick={() => setRetryCount((value) => value + 1)}
                >
                  Thử tải lại
                </Button>
              </div>
            ) : result.items.length === 0 ? (
              <EmptyState
                icon={<Archive className="h-6 w-6" />}
                title={hasFilters ? "Không tìm thấy công việc phù hợp" : "Chưa có công việc được lưu trữ"}
                description={
                  hasFilters
                    ? "Thử thay đổi từ khóa hoặc xóa bớt bộ lọc để xem thêm kết quả."
                    : "Khi Lãnh đạo phòng lưu trữ công việc đã duyệt hoàn thành, công việc sẽ xuất hiện tại đây."
                }
                className="my-7"
              />
            ) : (
              <div className="space-y-3">
                {result.items.map((task) => {
                  const assignee = users.find((user) => user.id === task.primaryAssigneeId);
                  return (
                    <article
                      key={task.id}
                      className="rounded-xl border border-border/70 bg-white p-4 transition hover:border-brand-200 hover:shadow-sm sm:p-5"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold tracking-wide text-brand-800">
                              {task.code}
                            </span>
                            <StatusBadge status={task.status} />
                            <PriorityBadge priority={task.priority} />
                          </div>
                          <h3 className="text-base font-semibold leading-6 text-text-primary">
                            <Link to={`/tasks/${task.id}`} className="hover:text-brand-700 hover:underline">
                              {task.title}
                            </Link>
                          </h3>
                          {task.description && (
                            <p className="mt-1 line-clamp-2 text-sm leading-5 text-text-secondary">
                              {task.description}
                            </p>
                          )}
                          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-text-muted">
                            <span>
                              Người thực hiện: <strong className="font-medium text-text-secondary">{assignee?.displayName || "Chưa xác định"}</strong>
                            </span>
                            {task.completedAt && (
                              <span className="inline-flex items-center gap-1">
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                Hoàn thành {formatDateTimeVN(task.completedAt)}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-text-secondary sm:min-w-44 sm:justify-end">
                          <Clock3 className="h-4 w-4 text-brand-700" />
                          <span>
                            <span className="block text-[10px] text-text-muted">Ngày lưu trữ</span>
                            <strong className="font-semibold text-text-primary">
                              {formatDateTimeVN(task.archivedAt)}
                            </strong>
                          </span>
                        </div>
                        <Link
                          to={`/tasks/${task.id}`}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 py-2 text-xs font-semibold text-brand-800 transition hover:bg-brand-50"
                        >
                          Xem chi tiết <span aria-hidden="true">→</span>
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>

          {!isLoading && !error && result.total > 0 && (
            <footer className="border-t border-border/60 p-4 sm:px-5">
              <PaginationBar
                currentPage={page}
                totalPages={totalPages}
                pageSize={pageSize}
                pageSizeOptions={[10, 20, 50, 100]}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
                className="border-0 p-0 shadow-none bg-transparent"
              />
            </footer>
          )}
        </section>
      </div>
  );
}
