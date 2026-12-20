import { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import { isAbortError } from "../../shared/api-client";
import type { FileObject, FileWithContext, FileLink, Task, TaskSubmission, Id } from "../../shared/data-contract";
import {
  Breadcrumb,
  PageHeader,
  Button,
  ConfirmDialog,
  Input,
  Select,
  UserAvatar,
  DataTable,
  PaginationBar,
  EmptyState,
  useToast,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN } from "../../shared/datetime";
import {
  setSessionFile,
  getSessionFileUrl,
  normalizeFileForUpload,
  validateSelectedFile,
  formatFileSize,
  getFileCategoryIcon,
} from "./file-session-store";
import { downloadFile } from "./file-download";
import { DocumentPreview, supportsInlinePreview } from "./DocumentPreview";
import {
  FileText,
  FileSpreadsheet,
  FileImage,
  FileCode,
  Upload,
  Trash2,
  Eye,
  ExternalLink,
  Download,
  Info,
  ShieldAlert,
  Search,
  Cloud,
  CheckCircle2,
} from "lucide-react";

const FILE_STATUS_LABELS: Record<FileObject["status"], string> = {
  READY: "Sẵn sàng",
  UPLOADING: "Đang tải lên",
  MOCK_LOCAL: "Tệp mẫu",
  REMOVED: "Đã gỡ",
};

export function FilesPage() {
  const { currentUser, isLeader, users } = useSession();
  const { showToast } = useToast();

  const [files, setFiles] = useState<FileWithContext[]>([]);
  const [links, setLinks] = useState<FileLink[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalFiles, setTotalFiles] = useState(0);
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(20);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [entityFilter, setEntityFilter] = useState<"ALL" | "TASK" | "SUBMISSION" | "COMMENT">("ALL");

  // Upload Modal
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mockFileName, setMockFileName] = useState("");
  const [mockFileSizeMb, setMockFileSizeMb] = useState("1.5");
  const [linkTaskId, setLinkTaskId] = useState<Id>("");
  const [isUploading, setIsUploading] = useState(false);
  const [isLoadingUploadTasks, setIsLoadingUploadTasks] = useState(false);
  const [uploadTasksError, setUploadTasksError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Preview Modal
  const [previewFile, setPreviewFile] = useState<FileObject | null>(null);
  const [isDocumentPreviewOpen, setIsDocumentPreviewOpen] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<Id | null>(null);

  // Delete/Unlink Modal
  const [deletingFile, setDeletingFile] = useState<FileObject | null>(null);

  useEffect(() => {
    if (isMockMode) return;
    const timer = setTimeout(() => {
      const trimmed = searchQuery.trim();
      setDebouncedSearch((prev) => {
        if (prev !== trimmed) setPage(1);
        return trimmed;
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const loadFiles = async () => {
      controller?.abort();
      controller = new AbortController();
      const seq = ++requestId;
      try {
        if (isMockMode) {
          const [allFiles, allLinks, allTasks, allSubs] = await Promise.all([
            workspaceRepository.getFiles(),
            workspaceRepository.getFileLinks(),
            workspaceRepository.getTasks(),
            workspaceRepository.getSubmissions(),
          ]);
          if (!active || seq !== requestId) return;
          setFiles(allFiles);
          setLinks(allLinks);
          setTasks(allTasks);
          setSubmissions(allSubs);
          setTotalFiles(allFiles.length);
          return;
        }
        const pageData = await httpRepository.queryFiles(
          {
            page,
            pageSize,
            search: debouncedSearch || undefined,
            entityType: entityFilter === "ALL" ? undefined : entityFilter,
            includeContext: true,
          },
          controller.signal,
        );
        if (!active || seq !== requestId) return;
        setFiles(pageData.items);
        setTotalFiles(pageData.total);
      } catch (error) {
        if (isAbortError(error)) return;
        if (active && seq === requestId) showToast("Không thể tải danh sách tệp đính kèm", "error");
      } finally {
        if (active && seq === requestId) setIsLoading(false);
      }
    };

    setIsLoading(true);
    void loadFiles();
    const unsub = workspaceRepository.subscribe((change) => {
      if (
        !isMockMode &&
        change &&
        change.type !== "files" &&
        change.type !== "task-mutated" &&
        change.type !== "task-updated" &&
        change.type !== "reconnect"
      ) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => { void loadFiles(); }, 180);
    });
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
      unsub();
    };
  }, [page, pageSize, debouncedSearch, entityFilter, showToast]);

  useEffect(() => {
    if (isMockMode) return;
    const controller = new AbortController();
    void workspaceRepository
      .getSettings(controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted && typeof settings?.maxFileSizeMb === "number" && settings.maxFileSizeMb > 0) {
          setMaxFileSizeMb(settings.maxFileSizeMb);
        }
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  // Refresh uploadable tasks whenever the Upload modal opens in API mode.
  useEffect(() => {
    if (isMockMode || !isUploadOpen) return;
    const controller = new AbortController();
    setIsLoadingUploadTasks(true);
    setUploadTasksError(null);
    void httpRepository
      .queryTasks(
        { activeOnly: true, page: 1, pageSize: 100, sortBy: "UPDATED_AT", sortDirection: "DESC" },
        controller.signal,
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const uploadable = res.items.filter(
          (t) => t.status === "DRAFT" || t.status === "TODO" || t.status === "IN_PROGRESS",
        );
        setTasks(uploadable);
      })
      .catch((err) => {
        if (!controller.signal.aborted && !isAbortError(err)) {
          setUploadTasksError(err instanceof Error ? err.message : "Không tải được danh sách công việc.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingUploadTasks(false);
      });
    return () => controller.abort();
  }, [isUploadOpen]);

  const closeUploadModal = () => {
    setIsUploadOpen(false);
    setSelectedFile(null);
    setMockFileName("");
    setMockFileSizeMb("1.5");
    setLinkTaskId("");
    setUploadTasksError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const canDeleteFile = (f: FileWithContext): boolean => {
    if (!(currentUser?.id === f.uploadedById || isLeader)) return false;
    if (!isMockMode) {
      if (f.task?.archivedAt) return false;
      if (f.task?.status === "DONE") return false;
      if (
        f.entityType === "SUBMISSION" &&
        (f.submissionStatus === "PENDING" ||
          f.submissionStatus === "APPROVED" ||
          f.task?.status === "IN_REVIEW")
      ) {
        return false;
      }
    }
    return true;
  };

  const handleDownloadFile = async (file: FileObject) => {
    try {
      setDownloadingFileId(file.id);
      await downloadFile(file);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Không thể tải tệp", "error");
    } finally {
      setDownloadingFileId(null);
    }
  };

  const handleSelectRealFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const validation = validateSelectedFile(f, maxFileSizeMb);
    if (!validation.valid) {
      showToast(validation.error || "Tệp không hợp lệ", "error");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setSelectedFile(f);
    setMockFileName(f.name);
    setMockFileSizeMb((f.size / (1024 * 1024)).toFixed(2));
  };

  const handleExecuteUpload = async () => {
    if (!currentUser) return;
    if (!isMockMode && (!selectedFile || !linkTaskId)) {
      showToast("Vui lòng chọn tệp và công việc cần đính kèm.", "error");
      return;
    }
    const fileName = selectedFile ? selectedFile.name : mockFileName.trim();
    if (!fileName) {
      showToast("Vui lòng chọn hoặc nhập tên tệp đính kèm", "error");
      return;
    }

    try {
      setIsUploading(true);
      let sizeBytes = selectedFile ? selectedFile.size : Math.round(parseFloat(mockFileSizeMb || "1.0") * 1024 * 1024);
      let mimeType = selectedFile ? selectedFile.type : "application/octet-stream";

      if (!selectedFile) {
        const ext = fileName.split(".").pop()?.toLowerCase();
        if (ext === "pdf") mimeType = "application/pdf";
        else if (ext === "docx" || ext === "doc") mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        else if (ext === "xlsx" || ext === "xls") mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        else if (ext === "png") mimeType = "image/png";
        else if (ext === "jpg" || ext === "jpeg") mimeType = "image/jpeg";
      }

      const fileToUpload = selectedFile ? normalizeFileForUpload(selectedFile) : null;
      const uploaded = isMockMode
        ? await workspaceRepository.uploadMockFile({ originalName: fileName, mimeType, sizeBytes }, currentUser.id)
        : await httpRepository.uploadFile(fileToUpload!, "TASK", linkTaskId);

      // If user provided a real File object in browser, cache Object URL for session preview
      if (selectedFile && isMockMode) {
        setSessionFile(uploaded.id, selectedFile);
      }

      // Link to selected task if any
      if (linkTaskId && isMockMode) {
        await workspaceRepository.createFileLink(uploaded.id, "TASK", linkTaskId);
      }

      showToast(
        isMockMode
          ? `Đã lưu metadata tệp [${uploaded.originalName}] thành công`
          : `Đã tải tệp [${uploaded.originalName}] lên thành công`,
        "success",
      );
      closeUploadModal();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Tải lên thất bại";
      showToast(msg, "error");
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeleteFile = async () => {
    if (!currentUser || !deletingFile) return;
    try {
      await workspaceRepository.deleteFile(deletingFile.id, currentUser.id);
      showToast(`Đã xóa tệp [${deletingFile.originalName}]`, "success");
      setDeletingFile(null);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Không thể xóa tệp";
      showToast(msg, "error");
    }
  };

  // Filtered files (server-side in API mode, client-side in mock mode)
  const filteredFiles = useMemo(() => {
    if (!isMockMode) return files;
    return files.filter((f) => {
      // Search text
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesName = f.originalName.toLowerCase().includes(q) || f.id.toLowerCase().includes(q);
        if (!matchesName) return false;
      }

      // Filter by linked entity
      if (entityFilter !== "ALL") {
        const fileLinks = links.filter((l) => l.fileId === f.id);
        const hasEntityType = fileLinks.some((l) => l.entityType === entityFilter);
        if (!hasEntityType) return false;
      }

      return true;
    });
  }, [files, links, searchQuery, entityFilter]);

  const renderFileIcon = (fileName: string) => {
    const cat = getFileCategoryIcon(fileName);
    switch (cat) {
      case "pdf":
        return <FileText className="w-5 h-5 text-red-600 shrink-0" />;
      case "word":
        return <FileText className="w-5 h-5 text-blue-600 shrink-0" />;
      case "excel":
        return <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0" />;
      case "powerpoint":
        return <FileText className="w-5 h-5 text-orange-600 shrink-0" />;
      case "image":
        return <FileImage className="w-5 h-5 text-purple-600 shrink-0" />;
      default:
        return <FileCode className="w-5 h-5 text-slate-500 shrink-0" />;
    }
  };

  const columns = [
    {
      key: "file",
      header: "Tệp tin",
      width: "30%",
      render: (f: FileObject) => (
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50">
            {renderFileIcon(f.originalName)}
          </span>
          <div className="min-w-0 space-y-0.5">
            <div className="truncate text-xs font-semibold text-text-primary" title={f.originalName}>
              {f.originalName}
            </div>
            <div className="truncate text-[10px] text-text-muted" title={f.mimeType || "application/octet-stream"}>
              {f.mimeType || "application/octet-stream"} <span className="mx-1 text-slate-300">·</span>
              <span className="font-mono" title={f.id}>Mã {f.id}</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "sizeBytes",
      header: "Dung lượng",
      width: "9%",
      render: (f: FileObject) => (
        <span className="whitespace-nowrap text-xs font-medium text-text-secondary">
          {formatFileSize(f.sizeBytes)}
        </span>
      ),
    },
    {
      key: "uploadedBy",
      header: "Người tải lên",
      width: "15%",
      render: (f: FileObject) => {
        const uploader = users.find((u) => u.id === f.uploadedById);
        return (
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <UserAvatar name={uploader?.displayName || "N/A"} size="sm" />
            <span className="text-text-primary truncate">{uploader?.displayName || f.uploadedById}</span>
          </div>
        );
      },
    },
    {
      key: "linkedEntity",
      header: "Đối tượng liên kết",
      width: "22%",
      render: (f: FileWithContext) => {
        if (!isMockMode) {
          if (!f.entityType) {
            return <span className="text-xs text-text-muted italic">Chưa liên kết</span>;
          }
          const badge = f.entityType === "SUBMISSION"
            ? { label: "Nộp kết quả", cls: "text-purple-700", bg: "bg-purple-50" }
            : f.entityType === "TASK"
              ? { label: "Nhiệm vụ", cls: "text-brand-700", bg: "bg-brand-50" }
              : { label: "Trao đổi", cls: "text-slate-700", bg: "bg-slate-100" };
          return (
            <div className={`flex min-w-0 flex-wrap items-center gap-1.5 text-xs ${badge.cls}`}>
              <span className={`shrink-0 rounded ${badge.bg} px-1.5 py-0.5 text-[10px] font-semibold`}>{badge.label}</span>
              {f.task ? (
                <Link
                  to={`/tasks/${f.task.id}`}
                  className="inline-flex min-w-0 items-center gap-0.5 truncate font-medium hover:underline"
                  title={`${f.task.code} · ${f.task.title}`}
                >
                  {f.task.code}
                  <ExternalLink className="w-3 h-3" />
                </Link>
              ) : (
                <span className="truncate font-mono" title={f.entityId}>{f.entityId}</span>
              )}
              {f.task?.archivedAt && (
                <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                  Lưu trữ
                </span>
              )}
            </div>
          );
        }

        const fLinks = links.filter((l) => l.fileId === f.id);
        if (fLinks.length === 0) {
          return <span className="text-xs text-text-muted italic">Chưa liên kết</span>;
        }

        return (
          <div className="space-y-1 text-xs">
            {fLinks.map((l) => {
              if (l.entityType === "SUBMISSION") {
                const sub = submissions.find((s) => s.id === l.entityId);
                const linkedTask = sub ? tasks.find((t) => t.id === sub.taskId) : null;
                return (
                  <div key={l.id} className="flex min-w-0 items-center gap-1.5 text-purple-700">
                    <span className="shrink-0 rounded bg-purple-50 px-1.5 py-0.5 text-[10px] font-semibold">Nộp kết quả</span>
                    {linkedTask ? (
                      <Link
                        to={`/tasks/${linkedTask.id}`}
                        className="inline-flex min-w-0 items-center gap-0.5 truncate font-medium hover:underline"
                        title={`${linkedTask.code} · ${linkedTask.title}`}
                      >
                        {linkedTask.code}
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    ) : (
                      <span className="truncate font-mono" title={l.entityId}>{l.entityId}</span>
                    )}
                  </div>
                );
              }

              if (l.entityType === "TASK") {
                const linkedTask = tasks.find((t) => t.id === l.entityId);
                return (
                  <div key={l.id} className="flex min-w-0 items-center gap-1.5 text-brand-700">
                    <span className="shrink-0 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold">Nhiệm vụ</span>
                    {linkedTask ? (
                      <Link
                        to={`/tasks/${linkedTask.id}`}
                        className="inline-flex min-w-0 items-center gap-0.5 truncate font-medium hover:underline"
                        title={`${linkedTask.code} · ${linkedTask.title}`}
                      >
                        {linkedTask.code}
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    ) : (
                      <span>{l.entityId}</span>
                    )}
                  </div>
                );
              }

              return (
                <div key={l.id} className="truncate text-text-muted" title={`${l.entityType}: ${l.entityId}`}>
                  {l.entityType}: {l.entityId}
                </div>
              );
            })}
          </div>
        );
      },
    },
    {
      key: "uploadedAt",
      header: "Ngày tải",
      width: "14%",
      render: (f: FileObject) => (
        <div className="space-y-1">
          <span className="block whitespace-nowrap text-xs font-medium text-text-secondary" title={formatDateTimeVN(f.createdAt)}>
            {formatRelativeVN(f.createdAt)}
          </span>
          <span className="inline-flex rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
            {FILE_STATUS_LABELS[f.status] ?? f.status}
          </span>
        </div>
      ),
    },
    {
      key: "actions",
      header: "Thao tác",
      width: "14%",
      render: (f: FileWithContext) => {
        const canDelete = canDeleteFile(f);
        const canPreview = supportsInlinePreview(f);
        return (
          <div className="flex items-center gap-1">
            {!isMockMode && canPreview && (
              <button
                onClick={() => {
                  setPreviewFile(f);
                  setIsDocumentPreviewOpen(true);
                }}
                title="Xem trực tiếp tài liệu"
                aria-label={`Xem trực tiếp ${f.originalName}`}
                className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-brand-50 hover:text-brand-700"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              onClick={() => void handleDownloadFile(f)}
              disabled={downloadingFileId === f.id}
              title="Tải tệp về máy"
              aria-label={`Tải ${f.originalName}`}
              className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                setPreviewFile(f);
                setIsDocumentPreviewOpen(false);
              }}
              title="Xem thông tin chi tiết"
              aria-label={`Chi tiết ${f.originalName}`}
              className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-slate-100 hover:text-text-primary"
            >
              <Info className="w-3.5 h-3.5" />
            </button>

            {canDelete && (
              <button
                onClick={() => setDeletingFile(f)}
                title="Gỡ / Xóa tệp"
                aria-label={`Xóa ${f.originalName}`}
                className="rounded-lg p-1.5 text-text-muted transition-colors hover:bg-red-50 hover:text-danger-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
      <div className="space-y-6">
        <Breadcrumb items={[{ label: "Tài liệu & Tệp đính kèm" }]} />

        <PageHeader
          title="Kho tài liệu & Tệp đính kèm"
          subtitle={
            isMockMode
              ? "Quản lý metadata tài liệu báo cáo, phụ lục số liệu và tệp đính kèm giao nộp (môi trường dữ liệu mô phỏng)."
              : "Quản lý tài liệu, hồ sơ báo cáo và tệp đính kèm của các công việc trong phạm vi truy cập."
          }
          badge={
            isMockMode ? (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                <Cloud className="w-3.5 h-3.5" /> Tệp mẫu; chức năng lưu tệp sẽ kết nối R2 ở backend
              </span>
            ) : undefined
          }
          actions={
            <Button
              variant="primary"
              size="sm"
              className="gap-1.5"
              onClick={() => setIsUploadOpen(true)}
            >
              <Upload className="w-3.5 h-3.5" /> Tải lên tệp mới
            </Button>
          }
        />

        {/* Filters bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface p-3.5 rounded-card border border-border shadow-xs">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-text-muted absolute left-3 top-2.5" />
            <Input
              placeholder={isMockMode ? "Tìm theo tên tệp hoặc mã tệp..." : "Tìm theo tên tệp..."}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 h-9 text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap text-xs font-medium text-text-secondary">Lọc theo nguồn</span>
            <Select
              value={entityFilter}
              onChange={(e) => {
                setEntityFilter(e.target.value as "ALL" | "TASK" | "SUBMISSION" | "COMMENT");
                setPage(1);
              }}
              className="h-9 text-xs w-52"
            >
              <option value="ALL">Tất cả nguồn liên kết</option>
              <option value="TASK">Đính kèm Nhiệm vụ</option>
              <option value="SUBMISSION">Báo cáo nộp kết quả</option>
              <option value="COMMENT">Tệp trong trao đổi</option>
            </Select>
          </div>
        </div>

        {filteredFiles.length === 0 && !isLoading ? (
          <EmptyState
            title="Không tìm thấy tệp đính kèm"
            description="Chưa có tệp tin nào phù hợp với bộ lọc tìm kiếm hiện tại."
            icon={<FileText className="w-8 h-8 text-slate-400" />}
            action={
              <Button variant="primary" size="sm" onClick={() => setIsUploadOpen(true)}>
                <Upload className="w-3.5 h-3.5 mr-1" /> {isMockMode ? "Tải lên tệp mẫu đầu tiên" : "Tải lên tệp đầu tiên"}
              </Button>
            }
          />
        ) : (
          <>
            {/* Desktop View (>= 768px) */}
            <div className="hidden md:block">
              <DataTable
                columns={columns}
                data={filteredFiles}
                keyExtractor={(f) => f.linkId ?? f.id}
                isLoading={isLoading}
                className="files-table"
              />
            </div>

            {/* Mobile View (< 768px) */}
            <div className="block md:hidden space-y-3">
              {filteredFiles.map((f) => {
                const uploader = users.find((u) => u.id === f.uploadedById);
                const fLinks = isMockMode ? links.filter((l) => l.fileId === f.id) : [];
                const canDelete = canDeleteFile(f);

                return (
                  <div
                    key={f.linkId ?? f.id}
                    className="p-3.5 bg-surface rounded-card border border-border shadow-xs space-y-2.5"
                  >
                    {/* Top: Icon, Filename, Size */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderFileIcon(f.originalName)}
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-text-primary truncate">
                            {f.originalName}
                          </div>
                          <div className="text-[10px] text-text-muted">
                            {f.mimeType || "application/octet-stream"}
                          </div>
                        </div>
                      </div>

                      <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-text-secondary shrink-0">
                        {formatFileSize(f.sizeBytes)}
                      </span>
                    </div>

                    {/* Metadata: Uploader & Links */}
                    <div className="text-xs bg-slate-50 p-2.5 rounded-lg border border-slate-200/70 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-text-muted text-[11px]">Người tải lên:</span>
                        <div className="flex items-center gap-1.5 font-medium text-text-primary">
                          <UserAvatar name={uploader?.displayName || "N/A"} size="sm" />
                          <span>{uploader?.displayName || f.uploadedById}</span>
                        </div>
                      </div>

                      {!isMockMode && f.entityType ? (
                        <div className="pt-1 border-t border-slate-200/70">
                          <span className="text-text-muted text-[11px] block mb-1">Liên kết với:</span>
                          <div className={`flex items-center gap-1.5 text-[11px] ${f.entityType === "SUBMISSION" ? "text-purple-700" : f.entityType === "TASK" ? "text-brand-700" : "text-text-secondary"}`}>
                            <span className="font-semibold">
                              {f.entityType === "SUBMISSION" ? "Nộp kết quả:" : f.entityType === "TASK" ? "Nhiệm vụ:" : "Trao đổi:"}
                            </span>
                            {f.task ? (
                              <Link
                                to={`/tasks/${f.task.id}`}
                                className="hover:underline flex items-center gap-0.5 font-medium"
                              >
                                {f.task.code}
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            ) : (
                              <span>{f.entityId}</span>
                            )}
                          </div>
                        </div>
                      ) : fLinks.length > 0 && (
                        <div className="pt-1 border-t border-slate-200/70">
                          <span className="text-text-muted text-[11px] block mb-1">Liên kết với:</span>
                          <div className="space-y-1">
                            {fLinks.map((l) => {
                              if (l.entityType === "SUBMISSION") {
                                const sub = submissions.find((s) => s.id === l.entityId);
                                const linkedTask = sub ? tasks.find((t) => t.id === sub.taskId) : null;
                                return (
                                  <div key={l.id} className="flex items-center gap-1.5 text-purple-700 text-[11px]">
                                    <span className="font-semibold">Nộp kết quả:</span>
                                    {linkedTask ? (
                                      <Link
                                        to={`/tasks/${linkedTask.id}`}
                                        className="hover:underline flex items-center gap-0.5 font-medium"
                                      >
                                        {linkedTask.code}
                                        <ExternalLink className="w-3 h-3" />
                                      </Link>
                                    ) : (
                                      <span>{l.entityId}</span>
                                    )}
                                  </div>
                                );
                              }

                              if (l.entityType === "TASK") {
                                const linkedTask = tasks.find((t) => t.id === l.entityId);
                                return (
                                  <div key={l.id} className="flex items-center gap-1.5 text-brand-700 text-[11px]">
                                    <span className="font-semibold">Nhiệm vụ:</span>
                                    {linkedTask ? (
                                      <Link
                                        to={`/tasks/${linkedTask.id}`}
                                        className="hover:underline flex items-center gap-0.5 font-medium"
                                      >
                                        {linkedTask.code}
                                        <ExternalLink className="w-3 h-3" />
                                      </Link>
                                    ) : (
                                      <span>{l.entityId}</span>
                                    )}
                                  </div>
                                );
                              }

                              return null;
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Actions Row */}
                    <div className="flex items-center justify-between pt-1 border-t border-border/70">
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPreviewFile(f)}
                          className="h-7 px-2.5 text-xs gap-1 text-brand-700 hover:bg-brand-50"
                        >
                          <Eye className="w-3.5 h-3.5" /> Xem trước
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={downloadingFileId === f.id}
                          onClick={() => void handleDownloadFile(f)}
                          className="h-7 px-2 text-xs gap-1 text-text-muted hover:text-text-primary"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> {downloadingFileId === f.id ? "Đang tải…" : "Tải về"}
                        </Button>
                      </div>

                      {canDelete && (
                        <button
                          onClick={() => setDeletingFile(f)}
                          className="p-1.5 text-text-muted hover:text-danger-600 rounded hover:bg-red-50 transition-colors"
                          title="Xóa tệp tin"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {!isMockMode && totalFiles > 0 && (
              <PaginationBar
                currentPage={page}
                totalPages={Math.max(1, Math.ceil(totalFiles / pageSize))}
                pageSize={pageSize}
                onPageChange={setPage}
                onPageSizeChange={(nextSize) => {
                  setPageSize(nextSize);
                  setPage(1);
                }}
              />
            )}
          </>
        )}

        {/* Modal Tải lên tệp mới */}
        <ConfirmDialog
          isOpen={isUploadOpen}
          onClose={closeUploadModal}
          onConfirm={handleExecuteUpload}
          isLoading={isUploading}
          title={isMockMode ? "Tải lên tệp đính kèm mô phỏng" : "Tải tệp lên công việc"}
          confirmText={isMockMode ? "Lưu tệp đính kèm" : "Tải lên"}
          cancelText="Hủy"
        >
          <div className="space-y-4 pt-2 text-xs">
            <div className="p-3 bg-blue-50 border border-blue-200 rounded text-blue-900 leading-relaxed space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-blue-700" />
                {isMockMode ? "Mô phỏng lưu trữ Metadata" : "Quy định tệp tải lên"}
              </div>
              <p className="text-[11px] text-blue-800">
                Giới hạn tối đa <strong>{maxFileSizeMb} MB</strong>. Định dạng hỗ trợ: PDF, Word (DOCX), Excel (XLSX), PowerPoint (PPTX), Hình ảnh (JPG, JPEG, PNG, WEBP, GIF).
              </p>
            </div>

            {/* Real File Input */}
            <div className="space-y-1.5">
              <label className="font-bold text-text-secondary">
                {isMockMode ? "Chọn tệp từ máy tính (Tùy chọn)" : <>Chọn tệp từ máy tính <span className="text-danger-600">*</span></>}
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,.webp,.gif"
                onChange={handleSelectRealFile}
                className="w-full text-xs text-text-secondary file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100 cursor-pointer border border-border rounded p-1"
              />
              {selectedFile && (
                <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đã chọn: {selectedFile.name} ({formatFileSize(selectedFile.size)})
                </div>
              )}
            </div>

            {isMockMode && (
              <>
                <div className="space-y-1.5">
                  <label className="font-bold text-text-secondary">
                    Tên tệp tin <span className="text-danger-600">*</span>
                  </label>
                  <Input
                    placeholder="VD: Bao-cao-so-lieu.pdf hoặc Ke-hoach-thang.docx"
                    value={mockFileName}
                    onChange={(e) => setMockFileName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="font-bold text-text-secondary">Dung lượng mô phỏng (MB)</label>
                  <Input
                    type="number"
                    step="0.5"
                    min="0.1"
                    max={String(maxFileSizeMb)}
                    value={mockFileSizeMb}
                    onChange={(e) => setMockFileSizeMb(e.target.value)}
                    disabled={!!selectedFile}
                  />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label className="font-bold text-text-secondary">
                {isMockMode ? "Liên kết tới Nhiệm vụ (Tùy chọn)" : <>Công việc cần đính kèm <span className="text-danger-600">*</span></>}
              </label>
              <Select
                value={linkTaskId}
                disabled={isLoadingUploadTasks}
                onChange={(e) => setLinkTaskId(e.target.value)}
              >
                <option value="">
                  {isLoadingUploadTasks
                    ? "Đang tải danh sách công việc..."
                    : isMockMode
                      ? "-- Không liên kết trực tiếp --"
                      : "-- Chọn công việc đang thực hiện --"}
                </option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code} — {t.title.slice(0, 50)}
                  </option>
                ))}
              </Select>
              {uploadTasksError && (
                <p className="text-[11px] text-danger">{uploadTasksError}</p>
              )}
              {!isMockMode && !isLoadingUploadTasks && !uploadTasksError && tasks.length === 0 && (
                <p className="text-[11px] text-amber-700">
                  Hiện không có công việc đang mở (Nháp / Chưa làm / Đang làm) để đính kèm tệp.
                </p>
              )}
            </div>
          </div>
        </ConfirmDialog>

        {/* Modal Xem thông tin chi tiết / Xem thử tệp */}
        {previewFile && !isDocumentPreviewOpen && (
          <ConfirmDialog
            isOpen={!!previewFile}
            onClose={() => setPreviewFile(null)}
            onConfirm={() => setPreviewFile(null)}
            title={`Thông tin tệp: ${previewFile.originalName}`}
            confirmText="Đóng"
            hideCancel
          >
            <div className="space-y-4 pt-2 text-xs">
              <div className="p-3 bg-slate-50 border border-border rounded space-y-2">
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-text-muted">Mã tệp:</span>
                  <span className="font-mono font-bold text-text-primary">{previewFile.id}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-text-muted">Tên tệp gốc:</span>
                  <span className="font-medium text-text-primary">{previewFile.originalName}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-text-muted">Loại MIME:</span>
                  <span className="text-text-secondary">{previewFile.mimeType}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-text-muted">Dung lượng:</span>
                  <span className="font-semibold text-text-primary">{formatFileSize(previewFile.sizeBytes)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-border/60">
                  <span className="text-text-muted">Trạng thái lưu trữ:</span>
                  <span className="font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">{FILE_STATUS_LABELS[previewFile.status] ?? previewFile.status}</span>
                </div>
                {isMockMode && <div className="flex justify-between py-1">
                  <span className="text-text-muted">Cloud Object Key:</span>
                  <span className="text-text-muted italic">null (Môi trường phát triển cục bộ)</span>
                </div>}
              </div>

              {/* In-Session Object URL Preview if available */}
              {!isMockMode ? (
                <div className="space-y-3 rounded-xl border border-border bg-white p-3.5">
                  <div>
                    <p className="text-xs font-semibold text-text-primary">Mở hoặc tải tài liệu</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-text-muted">Tệp được truy cập an toàn qua liên kết có chữ ký. Tài liệu PDF, ảnh, Word và Excel có thể xem trực tiếp trong ứng dụng.</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {supportsInlinePreview(previewFile) && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => setIsDocumentPreviewOpen(true)}
                        className="gap-1.5"
                      >
                        <Eye className="h-4 w-4" /> Xem trực tiếp
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      disabled={downloadingFileId === previewFile.id}
                      onClick={() => void handleDownloadFile(previewFile)}
                      className="gap-1.5"
                    >
                      <Download className="h-4 w-4" /> {downloadingFileId === previewFile.id ? "Đang tải…" : "Tải tệp"}
                    </Button>
                  </div>
                  {!supportsInlinePreview(previewFile) && <p className="text-[11px] text-amber-700">Định dạng này chưa hỗ trợ xem trực tiếp. Hãy tải tệp về để mở.</p>}
                </div>
              ) : getSessionFileUrl(previewFile.id) ? (
                <div className="space-y-2">
                  <div className="p-3 bg-emerald-50 border border-emerald-200 rounded text-emerald-900 leading-relaxed">
                    <strong>Đang có bản xem thử trong phiên:</strong> Tệp được chọn từ máy trong phiên làm việc này. Bạn có thể mở xem trực tiếp bên dưới.
                  </div>
                  <div className="flex justify-center">
                    <a
                      href={getSessionFileUrl(previewFile.id)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 bg-brand-700 hover:bg-brand-800 text-white font-semibold rounded text-xs transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" /> Mở xem thử tệp trong tab mới
                    </a>
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-900 leading-relaxed space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                    Tệp mẫu dữ liệu mock
                  </div>
                  <p className="text-[11px] text-amber-800">
                    Tệp này được khởi tạo từ seed metadata mẫu hoặc qua các phiên trước. Để xem thử trực tiếp nội dung nhị phân (bytes), hãy chọn tệp từ máy tính trong phiên hiện tại. Khi kết nối backend, hệ thống sẽ tải thông qua presigned URL Cloudflare R2.
                  </p>
                </div>
              )}
            </div>
          </ConfirmDialog>
        )}

        {previewFile && isDocumentPreviewOpen && (
          <DocumentPreview
            file={previewFile}
            onClose={() => setIsDocumentPreviewOpen(false)}
            onDownload={() => void handleDownloadFile(previewFile)}
            isDownloading={downloadingFileId === previewFile.id}
          />
        )}

        {/* Modal Xóa tệp */}
        {deletingFile && (
          <ConfirmDialog
            isOpen={!!deletingFile}
            onClose={() => setDeletingFile(null)}
            onConfirm={handleDeleteFile}
            variant="danger"
            title="Xác nhận gỡ tệp đính kèm"
            description={`Bạn có chắc muốn xóa tệp [${deletingFile.originalName}] khỏi hệ thống? Các liên kết đính kèm vào nhiệm vụ liên quan cũng sẽ được gỡ bỏ.`}
            confirmText="Xóa tệp"
            cancelText="Giữ lại"
          />
        )}
      </div>
  );
}
