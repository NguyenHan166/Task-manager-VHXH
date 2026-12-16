import { useEffect, useState, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import type { RepositoryChange } from "../../shared/http-repository";
import type { Task, TaskPriority, TaskStatus } from "../../shared/data-contract";
import {
  Breadcrumb,
  PageHeader,
  Button,
  StatusBadge,
  PriorityBadge,
  OverdueBadge,
  DataTable,
  EmptyState,
  ConfirmDialog,
  Input,
  Textarea,
  Select,
  useToast,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN, toDateKeyVN, formatTimeVN } from "../../shared/datetime";
import {
  User,
  PlusCircle,
  Lock,
  Edit2,
  EyeOff,
  CheckCircle2,
  Play,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

export function PersonalTasksPage() {
  const { currentUser } = useSession();
  const { showToast } = useToast();

  const [personalTasks, setPersonalTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const loadSequence = useRef(0);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "DONE">("ALL");
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(new Set());

  const toggleExpand = (id: string) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Create Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newDeliverable, setNewDeliverable] = useState("");
  const [newPriority, setNewPriority] = useState<TaskPriority>("NORMAL");
  const [newDueDate, setNewDueDate] = useState("");
  const [newDueTime, setNewDueTime] = useState("17:30");

  // Edit Modal
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editDeliverable, setEditDeliverable] = useState("");
  const [editPriority, setEditPriority] = useState<TaskPriority>("NORMAL");
  const [editDueDate, setEditDueDate] = useState("");
  const [editDueTime, setEditDueTime] = useState("17:30");

  // Delete Dialog
  const [deletingTask, setDeletingTask] = useState<Task | null>(null);

  const loadPersonalTasks = async () => {
    if (!currentUser) return;
    const sequence = ++loadSequence.current;
    try {
      const allTasks = isMockMode ? await workspaceRepository.getTasks() : await workspaceRepository.queryAllTasks({ type: "PERSONAL" });
      const myPersonal = allTasks.filter(
        (t) => t.type === "PERSONAL" && t.createdById === currentUser.id
      );
      if (sequence === loadSequence.current) {
        setPersonalTasks(myPersonal);
        setLoadError(false);
      }
    } catch {
      if (sequence === loadSequence.current) setLoadError(true);
    } finally {
      if (sequence === loadSequence.current) setIsLoading(false);
    }
  };

  useEffect(() => {
    setIsLoading(true);
    setPersonalTasks([]);
    setLoadError(false);
    void loadPersonalTasks();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = workspaceRepository.subscribe((change?: RepositoryChange) => {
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
        if (change.type === "task-progress" && change.task.type !== "PERSONAL") return;
        if (change.type === "task-mutated" && change.taskType && change.taskType !== "PERSONAL") return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => { void loadPersonalTasks(); }, 200);
    });
    return () => {
      ++loadSequence.current;
      clearTimeout(timer);
      unsub();
    };
  }, [currentUser?.id]);

  const filteredTasks = useMemo(() => {
    return personalTasks.filter((t) => {
      if (statusFilter === "ACTIVE") return t.status !== "DONE";
      if (statusFilter === "DONE") return t.status === "DONE";
      return true;
    });
  }, [personalTasks, statusFilter]);

  // Handle Quick Status
  const handleQuickStatus = async (task: Task, newStatus: TaskStatus) => {
    if (!currentUser || busyTaskId) return;
    setBusyTaskId(task.id);
    try {
      if (task.status === "DONE" && newStatus === "IN_PROGRESS") {
        await workspaceRepository.reopenTask(task.id, "Mở lại việc cá nhân", currentUser.id);
      } else if (!isMockMode && newStatus === "DONE") {
        await httpRepository.completeTask(task.id, currentUser.id);
      } else await workspaceRepository.changeTaskStatus(
        task.id,
        newStatus,
        currentUser.id,
        `Chuyển trạng thái việc cá nhân sang ${newStatus}`
      );
      showToast(`Đã ${task.status === "DONE" ? "mở lại" : newStatus === "DONE" ? "hoàn thành" : "bắt đầu"} việc [${task.code}]`, "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Thao tác thất bại";
      showToast(msg, "error");
    } finally {
      setBusyTaskId(null);
    }
  };

  // Handle Create
  const handleCreatePersonalTask = async () => {
    if (!currentUser || isSaving) return;
    if (!newTitle.trim()) {
      showToast("Vui lòng nhập tên công việc cá nhân", "error");
      return;
    }

    setIsSaving(true);
    try {
      let dueAt: string | null = null;
      if (newDueDate) {
        const timePart = newDueTime || "17:30";
        dueAt = new Date(`${newDueDate}T${timePart}:00+07:00`).toISOString();
      }

      const created = await workspaceRepository.createTask(
        {
          type: "PERSONAL",
          title: newTitle.trim(),
          description: newDesc.trim(),
          deliverable: newDeliverable.trim() || "Ghi chú hoàn thành cá nhân",
          priority: newPriority,
          primaryAssigneeId: currentUser.id,
          collaboratorIds: [],
          watcherIds: [],
          dueAt,
          projectId: null,
          parentTaskId: null,
          isDraft: false,
        },
        currentUser.id
      );

      showToast(`Đã tạo việc cá nhân [${created.code}] thành công`, "success");
      setIsCreateOpen(false);
      setNewTitle("");
      setNewDesc("");
      setNewDeliverable("");
      setNewDueDate("");
      setNewDueTime("17:30");
      setNewPriority("NORMAL");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Không thể tạo việc cá nhân";
      showToast(msg, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Open Edit
  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setEditTitle(task.title);
    setEditDesc(task.description || "");
    setEditDeliverable(task.deliverable || "");
    setEditPriority(task.priority);
    setEditDueDate(toDateKeyVN(task.dueAt));
    setEditDueTime(task.dueAt ? formatTimeVN(task.dueAt) : "17:30");
  };

  // Handle Save Edit
  const handleSaveEdit = async () => {
    if (!currentUser || !editingTask || isSaving) return;
    if (!editTitle.trim()) {
      showToast("Vui lòng nhập tên công việc", "error");
      return;
    }

    setIsSaving(true);
    try {
      await workspaceRepository.updateTask(
        editingTask.id,
        {
          title: editTitle.trim(),
          description: editDesc.trim(),
          deliverable: editDeliverable.trim(),
          priority: editPriority,
          dueAt: editDueDate ? new Date(`${editDueDate}T${editDueTime || "17:30"}:00+07:00`).toISOString() : null,
        },
        currentUser.id
      );
      showToast(`Đã cập nhật việc cá nhân [${editingTask.code}]`, "success");
      setEditingTask(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Không thể cập nhật";
      showToast(msg, "error");
    } finally {
      setIsSaving(false);
    }
  };

  // Handle Delete
  const handleDeleteTask = async () => {
    if (!currentUser || !deletingTask || isSaving) return;
    setIsSaving(true);
    try {
      await workspaceRepository.deletePersonalTask(deletingTask.id, currentUser.id);
      showToast(`Đã ẩn việc cá nhân [${deletingTask.code}]`, "success");
      setDeletingTask(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Không thể xóa việc";
      showToast(msg, "error");
    } finally {
      setIsSaving(false);
    }
  };

  const columns = [
    {
      key: "code",
      header: "Mã việc",
      width: "110px",
      render: (t: Task) => (
        <span className="font-mono font-semibold text-text-primary">{t.code}</span>
      ),
    },
    {
      key: "title",
      header: "Nội dung & Ghi chú cá nhân",
      render: (t: Task) => (
        <div className="space-y-0.5 max-w-md">
          <Link
            to={`/tasks/${t.id}`}
            className="font-semibold text-text-primary hover:text-brand-700 hover:underline"
          >
            {t.title}
          </Link>
          {t.description && (
            <div className="text-xs text-text-secondary line-clamp-1">
              {t.description}
            </div>
          )}
          {t.deliverable && (
            <div className="text-xs text-text-muted italic">
              Đầu ra: {t.deliverable}
            </div>
          )}
        </div>
      ),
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
      width: "110px",
      render: (t: Task) => <PriorityBadge priority={t.priority} />,
    },
    {
      key: "dueAt",
      header: "Hạn thực hiện",
      width: "130px",
      render: (t: Task) => (
        <span className="text-text-secondary text-xs" title={formatDateTimeVN(t.dueAt)}>
          {t.dueAt ? formatRelativeVN(t.dueAt) : "Không có hạn"}
        </span>
      ),
    },
    {
      key: "quickActions",
      header: "Thao tác nhanh",
      width: "220px",
      render: (t: Task) => (
        <div className="flex items-center gap-1.5">
          {t.status === "TODO" && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyTaskId !== null}
              className="min-h-11 px-2.5 text-sm gap-1 text-brand-700 hover:bg-brand-50"
              onClick={() => handleQuickStatus(t, "IN_PROGRESS")}
            >
              <Play className="w-3 h-3" /> Bắt đầu
            </Button>
          )}
          {t.status === "IN_PROGRESS" && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyTaskId !== null}
              className="min-h-11 px-2.5 text-sm gap-1 text-emerald-700 hover:bg-emerald-50"
              onClick={() => handleQuickStatus(t, "DONE")}
            >
              <CheckCircle2 className="w-3 h-3" /> Hoàn thành
            </Button>
          )}
          {t.status === "DONE" && (
            <Button
              variant="outline"
              size="sm"
              disabled={busyTaskId !== null}
              className="min-h-11 px-2.5 text-sm gap-1 text-slate-600 hover:bg-slate-50"
              onClick={() => handleQuickStatus(t, "IN_PROGRESS")}
            >
              <RotateCcw className="w-3 h-3" /> Mở lại
            </Button>
          )}

          {t.status !== "DONE" && t.status !== "CANCELLED" && <><button
            onClick={() => openEditModal(t)}
            title="Sửa thông tin" aria-label={"Sửa việc " + t.code}
            className="grid h-11 w-11 shrink-0 place-items-center text-text-secondary hover:text-brand-700 rounded hover:bg-slate-100 transition-colors"
          >
            <Edit2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => setDeletingTask(t)}
            title="Ẩn công việc" aria-label={"Ẩn việc " + t.code}
            className="grid h-11 w-11 shrink-0 place-items-center text-text-secondary hover:text-danger-600 rounded hover:bg-red-50 transition-colors"
          >
            <EyeOff className="w-4 h-4" />
          </button></>}
        </div>
      ),
    },
  ];

  return (
      <div className="space-y-6">
        <Breadcrumb items={[{ label: "Việc cá nhân" }]} />

        <PageHeader
          title="Việc cá nhân"
          subtitle="Chỉ bạn có thể xem các việc này. Việc cá nhân không tính vào kết quả của phòng."
          badge={
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 flex items-center gap-1">
              <Lock className="w-4 h-4" /> Riêng tư
            </span>
          }
          actions={
            <Button
              variant="primary"
              size="sm"
              className="gap-1.5"
              onClick={() => setIsCreateOpen(true)}
            >
              <PlusCircle className="w-4 h-4" /> Thêm việc cá nhân
            </Button>
          }
        />

        {/* Status filter tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-2">
          <button
            onClick={() => setStatusFilter("ALL")}
            className={`min-h-10 px-2.5 py-1.5 text-sm font-semibold rounded-md transition-colors ${
              statusFilter === "ALL"
                ? "bg-brand-50 text-brand-700 font-bold"
                : "text-text-secondary hover:text-text-primary hover:bg-slate-100"
            }`}
          >
            Tất cả ({personalTasks.length})
          </button>
          <button
            onClick={() => setStatusFilter("ACTIVE")}
            className={`min-h-10 px-2.5 py-1.5 text-sm font-semibold rounded-md transition-colors ${
              statusFilter === "ACTIVE"
                ? "bg-brand-50 text-brand-700 font-bold"
                : "text-text-secondary hover:text-text-primary hover:bg-slate-100"
            }`}
          >
            Chưa hoàn thành ({personalTasks.filter((t) => t.status !== "DONE").length})
          </button>
          <button
            onClick={() => setStatusFilter("DONE")}
            className={`min-h-10 px-2.5 py-1.5 text-sm font-semibold rounded-md transition-colors ${
              statusFilter === "DONE"
                ? "bg-brand-50 text-brand-700 font-bold"
                : "text-text-secondary hover:text-text-primary hover:bg-slate-100"
            }`}
          >
            Đã hoàn thành ({personalTasks.filter((t) => t.status === "DONE").length})
          </button>
        </div>

        {loadError && (
          <div role="alert" className="rounded-card border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            Không thể tải danh sách việc cá nhân. {personalTasks.length > 0 && "Danh sách đang hiển thị có thể chưa cập nhật."}{" "}
            <button className="font-semibold underline" onClick={() => { setIsLoading(true); void loadPersonalTasks(); }}>Thử lại</button>
          </div>
        )}
        {filteredTasks.length === 0 && !isLoading && !loadError ? (
          <EmptyState
            title="Chưa có việc cá nhân nào"
            description="Tạo việc cá nhân để ghi chú danh sách công việc cần nhớ hoặc tài liệu riêng của bạn."
            icon={<User className="w-8 h-8 text-slate-400" />}
            action={
              <Button
                variant="primary"
                size="sm"
                onClick={() => setIsCreateOpen(true)}
              >
                <PlusCircle className="w-4 h-4 mr-1" /> Tạo việc cá nhân đầu tiên
              </Button>
            }
          />
        ) : (
          <>
            {/* Desktop Table View */}
            <div className="hidden xl:block">
              <DataTable
                columns={columns}
                data={filteredTasks}
                keyExtractor={(t) => t.id}
                isLoading={isLoading}
              />
            </div>

            {/* Mobile Cards List View */}
            <div className="block xl:hidden space-y-3">
              {filteredTasks.map((t) => {
                const isExpanded = expandedTaskIds.has(t.id);
                const isOverdue = t.dueAt && t.status !== "DONE" && new Date(t.dueAt) < new Date();

                return (
                  <div
                    key={t.id}
                    className="p-3.5 bg-surface rounded-card border border-border shadow-xs space-y-2.5"
                  >
                    {/* Top: Code & Badges */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-mono font-bold text-xs bg-slate-100 text-text-primary px-2 py-0.5 rounded">
                          {t.code}
                        </span>
                        <PriorityBadge priority={t.priority} />
                        {isOverdue && <OverdueBadge className="px-2 py-0.5 text-xs" />}
                      </div>
                      <StatusBadge status={t.status} />
                    </div>

                    {/* Title */}
                    <Link
                      to={`/tasks/${t.id}`}
                      className="font-bold text-base text-text-primary hover:text-brand-700 block leading-snug [overflow-wrap:anywhere]"
                    >
                      {t.title}
                    </Link>

                    {/* Due Date Row */}
                    <div className="flex items-center justify-between text-xs text-text-secondary pt-0.5">
                      <span className="text-xs text-text-muted">Hạn thực hiện:</span>
                      <div className="text-right">
                        <span
                          className={`font-medium ${
                            isOverdue ? "text-danger font-semibold" : "text-text-primary"
                          }`}
                        >
                          {t.dueAt ? formatDateTimeVN(t.dueAt) : "Không có hạn"}
                        </span>
                        {t.dueAt && (
                          <span className="text-xs text-text-muted block">
                            {formatRelativeVN(t.dueAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Expand Button if Description or Deliverable exists */}
                    {(t.description || t.deliverable) && (
                      <button
                        type="button"
                        onClick={() => toggleExpand(t.id)}
                        className="w-full min-h-11 pt-1.5 border-t border-border/70 flex items-center justify-between text-xs text-brand-700 font-medium hover:text-brand-800 transition-colors"
                      >
                        <span>{isExpanded ? "Thu gọn ghi chú" : "Xem chi tiết nội dung & ghi chú"}</span>
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    )}

                    {/* Expanded details */}
                    {isExpanded && (
                      <div className="pt-2 border-t border-dashed border-border/70 space-y-2 text-xs bg-slate-50 p-2.5 rounded-lg">
                        {t.description && (
                          <div>
                            <span className="font-semibold text-text-secondary block text-xs mb-0.5">
                              Mô tả:
                            </span>
                            <span className="text-text-primary whitespace-pre-line">{t.description}</span>
                          </div>
                        )}
                        {t.deliverable && (
                          <div>
                            <span className="font-semibold text-text-secondary block text-xs mb-0.5">
                              Đầu ra cần đạt:
                            </span>
                            <span className="text-text-primary italic">{t.deliverable}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Quick Actions Footer */}
                    <div className="pt-2 border-t border-border/70 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {t.status === "TODO" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyTaskId !== null}
                            className="min-h-11 px-2.5 text-sm gap-1 text-brand-700 hover:bg-brand-50"
                            onClick={() => handleQuickStatus(t, "IN_PROGRESS")}
                          >
                            <Play className="w-4 h-4" /> Bắt đầu
                          </Button>
                        )}
                        {t.status === "IN_PROGRESS" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyTaskId !== null}
                            className="min-h-11 px-2.5 text-sm gap-1 text-emerald-700 hover:bg-emerald-50"
                            onClick={() => handleQuickStatus(t, "DONE")}
                          >
                            <CheckCircle2 className="w-4 h-4" /> Hoàn thành
                          </Button>
                        )}
                        {t.status === "DONE" && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busyTaskId !== null}
                            className="min-h-11 px-2.5 text-sm gap-1 text-slate-600 hover:bg-slate-50"
                            onClick={() => handleQuickStatus(t, "IN_PROGRESS")}
                          >
                            <RotateCcw className="w-4 h-4" /> Mở lại
                          </Button>
                        )}
                      </div>

                      <div className="flex items-center gap-1">
                        {t.status !== "DONE" && t.status !== "CANCELLED" && <><button
                          onClick={() => openEditModal(t)}
                          title="Sửa thông tin" aria-label={"Sửa việc " + t.code}
                          className="grid h-11 w-11 shrink-0 place-items-center text-text-secondary hover:text-brand-700 rounded-btn hover:bg-slate-100 transition-colors"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setDeletingTask(t)}
                          title="Ẩn công việc" aria-label={"Ẩn việc " + t.code}
                          className="grid h-11 w-11 shrink-0 place-items-center text-text-secondary hover:text-danger-600 rounded-btn hover:bg-red-50 transition-colors"
                        >
                          <EyeOff className="w-4 h-4" />
                        </button></>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Modal Thêm việc cá nhân */}
        <ConfirmDialog
          isOpen={isCreateOpen}
          onClose={() => setIsCreateOpen(false)}
          onConfirm={handleCreatePersonalTask}
          isLoading={isSaving}
          title="Thêm việc cá nhân mới"
          confirmText="Lưu việc cá nhân"
          cancelText="Hủy"
        >
          <div className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <label htmlFor="personal-new-title" className="text-sm font-semibold text-text-primary">
                Tiêu đề việc cá nhân <span className="text-danger-600">*</span>
              </label>
              <Input id="personal-new-title"
                placeholder="VD: Chuẩn bị slide báo cáo, ôn tập quy chế..."
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="personal-new-priority" className="text-sm font-semibold text-text-primary">
                  Mức độ ưu tiên
                </label>
                <Select id="personal-new-priority"
                  value={newPriority}
                  onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                >
                  <option value="LOW">Thấp</option>
                  <option value="NORMAL">Bình thường</option>
                  <option value="HIGH">Cao</option>
                  <option value="URGENT">Khẩn cấp</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="personal-new-date" className="text-sm font-semibold text-text-primary">
                  Hạn hoàn thành (Tùy chọn)
                </label>
                <div className="grid gap-2 min-[425px]:grid-cols-[1fr_8rem]">
                  <Input id="personal-new-date"
                    type="date"
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                  />
                  <Input
                    type="time" aria-label="Giờ hoàn thành"
                    className="w-full"
                    value={newDueTime}
                    onChange={(e) => setNewDueTime(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-new-output" className="text-sm font-semibold text-text-primary">
                Kết quả mong đợi / Đầu ra ghi chú
              </label>
              <Input id="personal-new-output"
                placeholder="VD: Slide PPT hoàn chỉnh, tài liệu tổng hợp..."
                value={newDeliverable}
                onChange={(e) => setNewDeliverable(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-new-description" className="text-sm font-semibold text-text-primary">
                Chi tiết ghi chú
              </label>
              <Textarea id="personal-new-description"
                rows={3}
                placeholder="Ghi chú thêm các đường dẫn, tài liệu liên quan..."
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
            </div>
          </div>
        </ConfirmDialog>

        {/* Modal Sửa việc cá nhân */}
        <ConfirmDialog
          isOpen={!!editingTask}
          onClose={() => setEditingTask(null)}
          onConfirm={handleSaveEdit}
          isLoading={isSaving}
          title={`Sửa việc cá nhân [${editingTask?.code || ""}]`}
          confirmText="Cập nhật"
          cancelText="Hủy"
        >
          <div className="space-y-4 pt-1">
            <div className="space-y-1.5">
              <label htmlFor="personal-edit-title" className="text-sm font-semibold text-text-primary">
                Tiêu đề công việc <span className="text-danger-600">*</span>
              </label>
              <Input id="personal-edit-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-edit-priority" className="text-sm font-semibold text-text-primary">
                Mức độ ưu tiên
              </label>
              <Select id="personal-edit-priority"
                value={editPriority}
                onChange={(e) => setEditPriority(e.target.value as TaskPriority)}
              >
                <option value="LOW">Thấp</option>
                <option value="NORMAL">Bình thường</option>
                <option value="HIGH">Cao</option>
                <option value="URGENT">Khẩn cấp</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-edit-output" className="text-sm font-semibold text-text-primary">
                Kết quả mong đợi
              </label>
              <Input id="personal-edit-output"
                value={editDeliverable}
                onChange={(e) => setEditDeliverable(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-edit-date" className="text-sm font-semibold text-text-primary">Hạn hoàn thành (tùy chọn)</label>
              <div className="grid gap-2 min-[425px]:grid-cols-[1fr_8rem]">
                <Input id="personal-edit-date" type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} />
                <Input type="time" aria-label="Giờ hoàn thành" className="w-full" value={editDueTime} onChange={(e) => setEditDueTime(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="personal-edit-description" className="text-sm font-semibold text-text-primary">
                Ghi chú chi tiết
              </label>
              <Textarea id="personal-edit-description"
                rows={3}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
              />
            </div>
          </div>
        </ConfirmDialog>

        {/* Modal Xóa việc cá nhân */}
        <ConfirmDialog
          isOpen={!!deletingTask}
          onClose={() => setDeletingTask(null)}
          onConfirm={handleDeleteTask}
          isLoading={isSaving}
          variant="danger"
          title="Xác nhận ẩn việc cá nhân"
          description={`Bạn có chắc chắn muốn ẩn công việc cá nhân [${deletingTask?.code}] "${deletingTask?.title}"? Công việc sẽ không còn hiển thị trong danh sách.`}
          confirmText="Ẩn công việc"
          cancelText="Giữ lại"
        />
      </div>
  );
}
