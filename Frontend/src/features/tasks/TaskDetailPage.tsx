import React, { useEffect, useState, useMemo, useRef } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, httpRepository, isMockMode } from "../../shared/repository";
import { ApiError } from "../../shared/api-client";
import type { RepositoryChange } from "../../shared/http-repository";
import { joinTaskRoom } from "../../shared/realtime";
import { SubtaskDetailDialog } from "./SubtaskDetailDialog";
import type {
  Task,
  User,
  Project,
  TaskParticipant,
  TaskEvent,
  TaskComment,
  TaskSubmission,
  TaskApproval,
  TaskDeadlineRequest,
  TaskAssigneeRequest,
  FileObject,
  TaskPriority,
} from "../../shared/data-contract";
import { ForbiddenPage } from "../auth/ForbiddenPage";
import { validateSelectedFile, setSessionFile, getSessionFileUrl } from "../files/file-session-store";
import { downloadFile } from "../files/file-download";
import { DocumentPreview } from "../files/DocumentPreview";
import {
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  StatusBadge,
  PriorityBadge,
  DueSoonBadge,
  OverdueBadge,
  BlockedBadge,
  UserAvatar,
  TimelineItem,
  ConfirmDialog,
  DatePicker,
  Input,
  Textarea,
  Select,
  useToast,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN } from "../../shared/datetime";
import { isTaskOverdue, isTaskDueSoon } from "./task-selectors";
import {
  Calendar,
  Clock,
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  Send,
  Upload,
  FileText,
  AlertOctagon,
  Play,
  TrendingUp,
  FileCheck,
  Ban,
  MessageSquare,
  Activity,
  Paperclip,
  Settings,
  UserCheck,
  FileQuestion,
  GitFork,
  Users,
  AlertTriangle,
  CornerDownRight,
  ExternalLink,
  Eye,
  X,
  Download,
  Undo2,
  Archive,
} from "lucide-react";

function toVnDateAndTime(iso?: string | null): { date: string; time: string } {
  if (!iso) return { date: "", time: "17:00" };
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { date: "", time: "17:00" };
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(parsed);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
  };
}

function fromVnDateAndTime(date: string, time: string): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const safeTime = /^\d{2}:\d{2}$/.test(time) ? time : "17:00";
  const parsed = new Date(`${date}T${safeTime}:00+07:00`);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

export function TaskDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { currentUser } = useSession();

  React.useLayoutEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [id]);

  return <TaskDetail key={JSON.stringify([id, currentUser?.id, currentUser?.role])} id={id} />;
}

function TaskDetail({ id }: { id?: string }) {
  const navigate = useNavigate();
  const { currentUser, isLeader, isManager, users: sessionUsers } = useSession();
  const { showToast } = useToast();
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<FileObject | null>(null);

  // Data states
  const [task, setTask] = useState<Task | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [moveTaskId, setMoveTaskId] = useState<string | null>(null);
  const [moveTargets, setMoveTargets] = useState<Project[]>([]);
  const [targetProject, setTargetProject] = useState("");
  const [participants, setParticipants] = useState<TaskParticipant[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [approvals, setApprovals] = useState<TaskApproval[]>([]);
  const [deadlineRequests, setDeadlineRequests] = useState<TaskDeadlineRequest[]>([]);
  const [assigneeRequests, setAssigneeRequests] = useState<TaskAssigneeRequest[]>([]);
  const [files, setFiles] = useState<FileObject[]>([]);
  const [commentAttachments, setCommentAttachments] = useState<Record<string, FileObject[]>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isForbidden, setIsForbidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const retryLoad = useRef<() => void>(() => {});

  // Subtasks & Hierarchy state
  const [subtasks, setSubtasks] = useState<Task[]>([]);
  const [selectedSubtaskId, setSelectedSubtaskId] = useState<string | null>(null);
  const [parentTask, setParentTask] = useState<Task | null>(null);
  const [canCreateSubtask, setCanCreateSubtask] = useState(false);
  const [subtaskAssigneeIds, setSubtaskAssigneeIds] = useState<string[]>([]);

  // Subtask modal state
  const [showAddSubtaskModal, setShowAddSubtaskModal] = useState(false);
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [subtaskAssigneeId, setSubtaskAssigneeId] = useState("");
  const [subtaskDueDate, setSubtaskDueDate] = useState("");
  const [subtaskDueTime, setSubtaskDueTime] = useState("17:30");
  const [subtaskPriority, setSubtaskPriority] = useState<TaskPriority>("NORMAL");
  const [subtaskDeliverable, setSubtaskDeliverable] = useState("");

  // Tab state (5 Tabs: activity, subtasks, comments, submissions, files)
  const [activeTab, setActiveTab] = useState<"activity" | "subtasks" | "comments" | "submissions">("activity");

  // Comment input state
  const [commentBody, setCommentBody] = useState("");
  const [commentFiles, setCommentFiles] = useState<File[]>([]);
  const [isSendingComment, setIsSendingComment] = useState(false);
  const commentFileInputRef = useRef<HTMLInputElement>(null);

  // Modal Dialogs state
  const [showProgressModal, setShowProgressModal] = useState(false);
  const [progressInput, setProgressInput] = useState(0);
  const [isBlockedInput, setIsBlockedInput] = useState(false);
  const [blockedReasonInput, setBlockedReasonInput] = useState("");

  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [submissionSummary, setSubmissionSummary] = useState("");
  const [submissionDetails, setSubmissionDetails] = useState("");
  const [submissionDeliverableUrl, setSubmissionDeliverableUrl] = useState("");
  const [submissionNotes, setSubmissionNotes] = useState("");
  const [submissionFiles, setSubmissionFiles] = useState<File[]>([]);
  const [submissionError, setSubmissionError] = useState("");
  const uploadedSubmissionFiles = useRef(new WeakMap<File, string>());
  const submissionFileInputRef = useRef<HTMLInputElement>(null);

  const [review, setReview] = useState<{ submission: TaskSubmission; decision: "APPROVED" | "RETURNED" } | null>(null);
  const [reviewReason, setReviewReason] = useState("");

  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");

  const [showDeadlineModal, setShowDeadlineModal] = useState(false);
  const [proposedDueDate, setProposedDueDate] = useState("");
  const [proposedDueTime, setProposedDueTime] = useState("17:00");
  const [proposedDueDateValid, setProposedDueDateValid] = useState(true);
  const [deadlineReason, setDeadlineReason] = useState("");

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);

  const [showPublishModal, setShowPublishModal] = useState(false);

  const [showManagerEditModal, setShowManagerEditModal] = useState(false);
  const [editDueDate, setEditDueDate] = useState("");
  const [editDueTime, setEditDueTime] = useState("17:00");
  const [editDueDateValid, setEditDueDateValid] = useState(true);
  const [editAssigneeId, setEditAssigneeId] = useState("");
  const [editPriority, setEditPriority] = useState<TaskPriority>("NORMAL");
  const [managerEditReason, setManagerEditReason] = useState("");

  const [showReopenModal, setShowReopenModal] = useState(false);
  const [reopenReason, setReopenReason] = useState("");

  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferAssigneeId, setTransferAssigneeId] = useState("");
  const [transferNote, setTransferNote] = useState("");

  const [activeDecideDeadline, setActiveDecideDeadline] = useState<{
    req: TaskDeadlineRequest;
    decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [decideDeadlineReason, setDecideDeadlineReason] = useState("");

  const [activeDecideAssignee, setActiveDecideAssignee] = useState<{
    req: TaskAssigneeRequest;
    decision: "APPROVED" | "REJECTED";
  } | null>(null);
  const [decideAssigneeReason, setDecideAssigneeReason] = useState("");

  const [showFileUploadModal, setShowFileUploadModal] = useState(false);
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null);
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadFileSizeMb, setUploadFileSizeMb] = useState("1.5");

  const [isSubmittingAction, setIsSubmittingAction] = useState(false);

  useEffect(() => {
    if (!id || !currentUser) return;
    const taskId = id;
    const viewer = currentUser;
    let active = true;
    let running = false;
    let pending: RepositoryChange | "full" | null = null;
    let visibleTask: Task | null = null;
    let eventIds = new Set<string>();
    let subtaskIds = new Set<string>();

    const showTask = (next: Task | null) => {
      visibleTask = next;
      setTask(next);
      if (!next) {
        eventIds.clear();
        subtaskIds.clear();
      }
    };

    const showEvents = (next: TaskEvent[]) => {
      eventIds = new Set(next.map((event) => event.id));
      setEvents(next);
    };

    const readTask = async () => {
      try {
        const detail = await workspaceRepository.getTaskTree(taskId, viewer);
        if (!active) return null;
        setIsForbidden(false);
        if (!detail.foundTask) {
          showTask(null);
          return null;
        }
        return { ...detail, foundTask: detail.foundTask };
      } catch (error) {
        if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
          if (active) {
            setIsForbidden(error.status === 403);
            showTask(null);
          }
          return null;
        }
        throw error;
      }
    };

    const loadAll = async (detail?: Awaited<ReturnType<typeof readTask>>) => {
      const result = detail === undefined ? await readTask() : detail;
      if (!result || !active) return;
      const { foundTask, parts } = result;
      subtaskIds = new Set(result.subtasks.map((sub) => sub.id));
      const isOfficial = foundTask.type === "OFFICIAL";
      const reuseUsers = !isMockMode && (isLeader || isManager) && sessionUsers.length > 0;

      const [
        allUsers, allEvents, taskComments, taskSubs, taskApps,
        taskDeadlines, taskAssignees, taskProject,
      ] = await Promise.all([
        reuseUsers ? Promise.resolve(sessionUsers) : workspaceRepository.getUsers(),
        workspaceRepository.getEvents(taskId),
        workspaceRepository.getComments(taskId),
        isOfficial ? workspaceRepository.getSubmissions(taskId, foundTask.type) : Promise.resolve([]),
        isOfficial ? workspaceRepository.getApprovals(taskId, foundTask.type) : Promise.resolve([]),
        isOfficial ? workspaceRepository.getDeadlineRequests(taskId) : Promise.resolve([]),
        isOfficial ? workspaceRepository.getAssigneeRequests(taskId) : Promise.resolve([]),
        foundTask.projectId ? workspaceRepository.getProjectById(foundTask.projectId) : null,
      ]);
      if (!active) return;

      let taskScopedFiles: FileObject[] = [];
      const commentFilesById: Record<string, FileObject[]> = {};

      if (!isMockMode && Array.isArray(result.files) && Array.isArray(result.fileLinks)) {
        const fileById = new Map(result.files.map((file) => [file.id, file]));
        const taskAndSubFileIds = new Set<string>();
        for (const link of result.fileLinks) {
          if (link.entityType === "TASK" || link.entityType === "SUBMISSION") {
            taskAndSubFileIds.add(link.fileId);
          } else if (link.entityType === "COMMENT") {
            const file = fileById.get(link.fileId);
            if (file) {
              (commentFilesById[link.entityId] ??= []).push(file);
            }
          }
        }
        for (const sub of taskSubs) {
          for (const fileId of sub.fileIds ?? []) {
            taskAndSubFileIds.add(fileId);
          }
        }
        taskScopedFiles = Array.from(fileById.values()).filter((file) => taskAndSubFileIds.has(file.id));
      } else {
        const [allFiles, taskLinks, submissionLinkGroups, commentLinkGroups] = await Promise.all([
          workspaceRepository.getFiles(),
          workspaceRepository.getFileLinks("TASK", taskId),
          Promise.all(taskSubs.map((submission) => workspaceRepository.getFileLinks("SUBMISSION", submission.id))),
          Promise.all(taskComments.map((comment) => workspaceRepository.getFileLinks("COMMENT", comment.id))),
        ]);
        if (!active) return;

        const linkedFileIds = new Set([...taskLinks, ...submissionLinkGroups.flat()].map((link) => link.fileId));
        for (const [index, comment] of taskComments.entries()) {
          const fileIds = new Set(commentLinkGroups[index].map((link) => link.fileId));
          commentFilesById[comment.id] = allFiles.filter((file) => fileIds.has(file.id));
        }
        taskScopedFiles = allFiles.filter((file) => linkedFileIds.has(file.id));
      }

      showTask(foundTask);
      showEvents(allEvents);
      setParticipants(parts);
      setUsers(allUsers);
      setComments(taskComments);
      setSubmissions(taskSubs);
      setApprovals(taskApps);
      setDeadlineRequests(taskDeadlines);
      setAssigneeRequests(taskAssignees);
      setSubtasks(result.subtasks);
      setParentTask(result.parentTask);
      setCanCreateSubtask(result.canCreateSubtask);
      setSubtaskAssigneeIds(result.subtaskAssigneeIds);
      setProject(taskProject);
      setFiles(taskScopedFiles);
      setCommentAttachments(commentFilesById);
    };

    const refresh = async (change: RepositoryChange | "full") => {
      if (change === "full" || !visibleTask) return loadAll();

      const currentVersion = visibleTask.version;
      if (change.type === "task-progress") {
        const next = change.task;
        if (next.id !== taskId) return loadAll();
        if (next.version === currentVersion && currentVersion !== undefined) return;
        // A version gap can include changes to related data.
        if (currentVersion === undefined || next.version !== currentVersion + 1) return loadAll();
        showTask({ ...next, assignedById: next.assignedById ?? visibleTask.assignedById });
        const nextEvents = await workspaceRepository.getEvents(taskId);
        if (active) showEvents(nextEvents);
        return;
      }

      if (change.type !== "task-updated") return loadAll();
      const { update } = change;
      if (update.entityId !== taskId) return loadAll();
      if (!update.progressOnly) return loadAll();
      if (eventIds.has(update.eventId) && update.version === currentVersion) return;
      if (
        currentVersion === undefined ||
        (update.version !== currentVersion && update.version !== currentVersion + 1)
      ) return loadAll();

      const detail = await readTask();
      if (!detail || !active) return;
      if (detail.foundTask.version !== update.version) return loadAll(detail);
      const nextEvents = await workspaceRepository.getEvents(taskId);
      if (!active) return;
      const onlyProgress = nextEvents.every((event) =>
        eventIds.has(event.id) || ["PROGRESS_UPDATED", "BLOCKED", "UNBLOCKED"].includes(event.kind),
      );
      if (!onlyProgress) return loadAll(detail);
      showTask(detail.foundTask);
      showEvents(nextEvents);
    };

    const drain = async () => {
      running = true;
      while (active && pending) {
        const change = pending;
        pending = null;
        try {
          await refresh(change);
          if (active) setLoadError(null);
        } catch (error) {
          if (!active) break;
          const message = error instanceof Error ? error.message : "Không thể tải công việc.";
          if (visibleTask) showToast(message, "error");
          else setLoadError(message);
        } finally {
          if (active) setIsLoading(false);
        }
      }
      running = false;
    };

    const requestRefresh = (change?: RepositoryChange) => {
      if (!active) return;
      if (change) {
        if (
          change.type === "notifications" ||
          change.type === "settings" ||
          change.type === "users" ||
          change.type === "projects" ||
          change.type === "recurrence"
        ) {
          return;
        }
        if (change.type === "task-mutated" && change.taskId && change.taskId !== taskId && !subtaskIds.has(change.taskId)) {
          return;
        }
        if (change.type === "files" && change.taskId && change.taskId !== taskId) {
          return;
        }
        if (change.type === "task-progress" && change.task.id !== taskId) return;
        if (change.type === "task-updated") {
          const { update } = change;
          if (update.entityId !== taskId && !subtaskIds.has(update.entityId)) return;
          if (update.progressOnly && update.version === visibleTask?.version && eventIds.has(update.eventId)) return;
          if (
            update.progressOnly && pending && pending !== "full" &&
            pending.type === "task-updated" && pending.update.progressOnly &&
            pending.update.version === update.version
          ) return;
        }
      }
      pending = pending === null && change ? change : "full";
      if (!running) void drain();
    };

    retryLoad.current = () => {
      setLoadError(null);
      setIsLoading(true);
      requestRefresh();
    };
    const unsubscribe = workspaceRepository.subscribe(requestRefresh);
    requestRefresh();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [id, currentUser, showToast]);

  useEffect(() => {
    if (isMockMode || !task?.id || task.archivedAt) return;
    return joinTaskRoom(task.id);
  }, [task?.id, task?.archivedAt]);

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

  const handlePreviewFile = (file: FileObject) => setPreviewFile(file);

  // Action 1: Send Comment
  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task || !currentUser || !commentBody.trim()) return;

    setIsSendingComment(true);
    try {
      const createdComment = await workspaceRepository.addComment(task.id, commentBody.trim(), currentUser.id);
      setCommentBody("");
      const failedFiles: string[] = [];
      let uploadedCount = 0;
      const uploadOneCommentFile = async (file: File) => {
        try {
          const validation = validateSelectedFile(file);
          if (!validation.valid) throw new Error(validation.error || "Tệp không hợp lệ.");
          const uploaded = isMockMode
            ? await workspaceRepository.uploadMockFile({ originalName: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size }, currentUser.id)
            : await httpRepository.uploadFile(file, "COMMENT", createdComment.id, { silent: true });
          uploadedCount += 1;
          if (isMockMode) {
            setSessionFile(uploaded.id, file);
            await workspaceRepository.createFileLink(uploaded.id, "COMMENT", createdComment.id);
          }
        } catch (error) {
          failedFiles.push(`${file.name}: ${error instanceof Error ? error.message : "Không tải được tệp"}`);
        }
      };
      for (let index = 0; index < commentFiles.length; index += 3) {
        await Promise.all(commentFiles.slice(index, index + 3).map(uploadOneCommentFile));
      }
      if (!isMockMode && uploadedCount > 0) {
        httpRepository.notifyDataChanged({ type: "files", taskId: task.id });
      }
      setCommentFiles([]);
      if (failedFiles.length > 0) {
        showToast(`Đã gửi bình luận, nhưng ${failedFiles.length} tệp đính kèm chưa tải được. ${failedFiles.join("; ")}`, "error");
      } else {
        showToast(commentFiles.length ? "Đã gửi bình luận và tải tệp đính kèm." : "Đã gửi bình luận.", "success");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi gửi bình luận", "error");
    } finally {
      setIsSendingComment(false);
    }
  };

  const handleCommentFilesSelected = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files || []);
    const accepted: File[] = [];
    for (const file of selected) {
      const validation = validateSelectedFile(file);
      if (!validation.valid) {
        showToast(`${file.name}: ${validation.error || "Tệp không hợp lệ."}`, "error");
        continue;
      }
      if (!commentFiles.some((existing) => existing.name === file.name && existing.size === file.size)) accepted.push(file);
    }
    if (accepted.length > 0) setCommentFiles((previous) => [...previous, ...accepted]);
    event.target.value = "";
  };

  // Action 2: Start task (TODO -> IN_PROGRESS)
  const handleStartTask = async () => {
    if (!task || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.startTask(task.id, currentUser.id);
      showToast("Đã bắt đầu thực hiện công việc.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi cập nhật", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 3: Publish DRAFT task to TODO
  const handlePublishTask = async () => {
    if (!task || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.publishTask(task.id, currentUser.id);
      setShowPublishModal(false);
      showToast(`Đã phát hành và giao việc thành công: ${task.code}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi phát hành", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 4: Update Progress & Blocked flag
  const handleUpdateProgress = async () => {
    if (!task || !currentUser) return;
    if (isBlockedInput && !blockedReasonInput.trim()) {
      showToast("Bắt buộc nhập lý do khi báo vướng mắc.", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.updateTaskProgress(
        task.id,
        {
          progressPercent: progressInput,
          isBlocked: isBlockedInput,
          blockedReason: isBlockedInput ? blockedReasonInput.trim() : null,
        },
        currentUser.id
      );
      setShowProgressModal(false);
      showToast("Đã cập nhật tiến độ công việc.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi cập nhật tiến độ", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 5: Submit Deliverable (IN_PROGRESS -> IN_REVIEW)
  const handleSubmitDeliverable = async () => {
    if (!task || !currentUser || isSubmittingAction) return;
    if (!submissionSummary.trim()) {
      showToast("Vui lòng nhập tóm tắt báo cáo kết quả nộp.", "error");
      return;
    }
    setSubmissionError("");
    setIsSubmittingAction(true);
    try {
      // Reuse files already linked to this task by a previous attempt.
      const uploadedFileIds: string[] = [];
      const mimeMap: Record<string, string> = {
        pdf: "application/pdf",
        doc: "application/msword",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xls: "application/vnd.ms-excel",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ppt: "application/vnd.ms-powerpoint",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
      };

      const uploadSubmissionFile = async (f: File): Promise<string> => {
        const uploadedId = uploadedSubmissionFiles.current.get(f);
        if (uploadedId) return uploadedId;
        const ext = f.name.split(".").pop()?.toLowerCase() || "";
        const mimeType = f.type || mimeMap[ext] || "application/octet-stream";
        const actualFile = f.type ? f : new File([f], f.name, { type: mimeType });
        const uploaded = isMockMode
          ? await workspaceRepository.uploadMockFile({ originalName: f.name, mimeType, sizeBytes: f.size }, currentUser.id)
          : await httpRepository.uploadFile(actualFile, "TASK", task.id, { silent: true });
        if (isMockMode) setSessionFile(uploaded.id, f);
        uploadedSubmissionFiles.current.set(f, uploaded.id);
        return uploaded.id;
      };
      for (let index = 0; index < submissionFiles.length; index += 3) {
        const batchIds = await Promise.all(submissionFiles.slice(index, index + 3).map(uploadSubmissionFile));
        uploadedFileIds.push(...batchIds);
      }

      await workspaceRepository.addSubmission(
        task.id,
        {
          summary: submissionSummary.trim(),
          details: submissionDetails.trim() || null,
          deliverableUrl: submissionDeliverableUrl.trim() || null,
          notes: submissionNotes.trim() || null,
          fileIds: uploadedFileIds,
        },
        currentUser.id
      );
      setShowSubmitModal(false);
      setSubmissionSummary("");
      setSubmissionDetails("");
      setSubmissionDeliverableUrl("");
      setSubmissionNotes("");
      setSubmissionFiles([]);
      uploadedSubmissionFiles.current = new WeakMap();
      showToast("Đã nộp báo cáo kết quả. Công việc chuyển sang Chờ duyệt.", "success");
    } catch (err) {
      setSubmissionError(err instanceof Error ? err.message : "Không thể nộp báo cáo.");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const handleReview = async () => {
    if (!currentUser || !review || isSubmittingAction) return;
    if (task?.status !== "IN_REVIEW" || !submissions.some((item) => item.id === review.submission.id && item.status === "PENDING")) {
      setReview(null);
      showToast("Báo cáo đã thay đổi. Vui lòng mở lại bản đang chờ duyệt.", "warning");
      return;
    }
    if (review.decision === "RETURNED" && !reviewReason.trim()) {
      showToast("Vui lòng nhập lý do trả lại kết quả.", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.decideApproval(
        review.submission.id,
        review.decision,
        reviewReason.trim() || null,
        currentUser.id,
        task.id,
      );
      setReview(null);
      showToast(
        review.decision === "APPROVED" ? "Đã duyệt hoàn thành công việc." : "Đã trả lại báo cáo để bổ sung.",
        review.decision === "APPROVED" ? "success" : "warning",
      );
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setReview(null);
        retryLoad.current();
        showToast("Báo cáo đã thay đổi. Vui lòng mở lại hồ sơ.", "warning");
      } else {
        showToast(err instanceof Error ? err.message : "Không thể xử lý báo cáo.", "error");
      }
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 7b: Withdraw Submission (Assignee when IN_REVIEW)
  const handleWithdrawSubmission = async () => {
    if (!task || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      const pendingSubId = submissions.find((item) => item.status === "PENDING")?.id;
      if (isMockMode) {
        await workspaceRepository.withdrawSubmission(task.id, currentUser.id, withdrawReason);
      } else {
        await httpRepository.withdrawSubmission(task.id, currentUser.id, withdrawReason, pendingSubId);
      }
      setShowWithdrawModal(false);
      setWithdrawReason("");
      showToast("Đã thu hồi báo cáo kết quả. Công việc chuyển về Đang làm.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi khi thu hồi báo cáo", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 8: Request Deadline Extension
  const handleRequestDeadline = async () => {
    if (!task || !currentUser) return;
    if (!proposedDueDateValid) {
      showToast("Ngày đề xuất gia hạn chưa đúng định dạng dd/mm/yyyy.", "error");
      return;
    }
    const nextProposedIso = fromVnDateAndTime(proposedDueDate, proposedDueTime);
    if (!nextProposedIso) {
      showToast("Vui lòng chọn thời hạn đề xuất mới.", "error");
      return;
    }
    if (task.dueAt && new Date(nextProposedIso).getTime() <= new Date(task.dueAt).getTime()) {
      showToast("Thời hạn đề xuất phải lớn hơn hạn hiện tại.", "error");
      return;
    }
    if (!deadlineReason.trim()) {
      showToast("Vui lòng nhập lý do đề xuất gia hạn.", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.createDeadlineRequest(
        task.id,
        {
          proposedDueAt: nextProposedIso,
          reason: deadlineReason.trim(),
        },
        currentUser.id
      );
      setShowDeadlineModal(false);
      setDeadlineReason("");
      showToast("Đã gửi đề nghị gia hạn thời hạn tới Trưởng phòng.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi gửi đề nghị", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 9: Manager Edit Task Details (dueAt, assignee, priority with reason)
  const handleManagerUpdateTask = async () => {
    if (!task || !currentUser) return;
    if (!editDueDateValid) {
      showToast("Ngày hoàn thành mới chưa đúng định dạng dd/mm/yyyy.", "error");
      return;
    }
    const nextDueIso = editDueDate ? fromVnDateAndTime(editDueDate, editDueTime) : task.dueAt;
    if (!managerEditReason.trim()) {
      showToast("Bắt buộc nhập lý do điều chỉnh thông tin nhiệm vụ.", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.managerUpdateTaskDetails(
        task.id,
        {
          dueAt: nextDueIso || task.dueAt,
          primaryAssigneeId: editAssigneeId || task.primaryAssigneeId,
          priority: editPriority,
        },
        managerEditReason.trim(),
        currentUser.id
      );
      setShowManagerEditModal(false);
      setManagerEditReason("");
      showToast("Đã điều chỉnh thông tin nhiệm vụ thành công.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi điều chỉnh nhiệm vụ", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 10: Withdraw and delete a task
  const handleCancelTask = async () => {
    if (!task || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.cancelTask(task.id, currentUser.id);
      setShowCancelModal(false);
      showToast("Đã thu hồi và ẩn công việc.", "info");
      navigate("/tasks", { replace: true });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi hủy công việc", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const handleFinishTask = async () => {
    if (!task || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.archiveTask(task.id, currentUser.id);
      setShowFinishModal(false);
      showToast("Đã chuyển công việc vào Kho lưu trữ.", "success");
      navigate(isLeader ? "/tasks/archived" : "/tasks", { replace: true });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể lưu trữ công việc", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 11: Reopen DONE task (requires reason)
  const handleReopenTask = async () => {
    if (!task || !currentUser) return;
    if (!reopenReason.trim()) {
      showToast("Bắt buộc nhập lý do mở lại công việc.", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.reopenTask(task.id, reopenReason.trim(), currentUser.id);
      setShowReopenModal(false);
      setReopenReason("");
      showToast("Đã mở lại công việc hoàn thành.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi mở lại công việc", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 12: Transfer directly to another specialist
  const handleTransferTask = async () => {
    if (!task || !currentUser) return;
    if (!transferAssigneeId || transferAssigneeId === task.primaryAssigneeId) {
      showToast("Vui lòng chọn chuyên viên khác để nhận việc", "error");
      return;
    }
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.transferTask(
        task.id,
        { assigneeId: transferAssigneeId, note: transferNote.trim() || undefined },
        currentUser.id
      );
      setShowTransferModal(false);
      setTransferNote("");
      showToast("Đã chuyển xử lý công việc. Chuyên viên nhận việc đã có thông báo.", "success");
      navigate("/tasks", { replace: true });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể chuyển xử lý công việc", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 13: Manager decides deadline request
  const handleExecuteDecideDeadline = async () => {
    if (!activeDecideDeadline || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.decideDeadlineRequest(
        activeDecideDeadline.req.id,
        {
          decision: activeDecideDeadline.decision,
          reason: decideDeadlineReason.trim() || null,
        },
        currentUser.id,
        activeDecideDeadline.req.taskId,
      );
      showToast(
        activeDecideDeadline.decision === "APPROVED"
          ? "Đã chấp thuận đề xuất gia hạn thời hạn"
          : "Đã từ chối đề xuất gia hạn",
        activeDecideDeadline.decision === "APPROVED" ? "success" : "warning"
      );
      setActiveDecideDeadline(null);
      setDecideDeadlineReason("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi xử lý gia hạn", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 14: Manager decides assignee request
  const handleExecuteDecideAssignee = async () => {
    if (!activeDecideAssignee || !currentUser) return;
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.decideAssigneeRequest(
        activeDecideAssignee.req.id,
        {
          decision: activeDecideAssignee.decision,
          reason: decideAssigneeReason.trim() || null,
        },
        currentUser.id,
        activeDecideAssignee.req.taskId,
      );
      showToast(
        activeDecideAssignee.decision === "APPROVED"
          ? "Đã chấp thuận chuyển người chủ trì"
          : "Đã từ chối chuyển chủ trì",
        activeDecideAssignee.decision === "APPROVED" ? "success" : "warning"
      );
      setActiveDecideAssignee(null);
      setDecideAssigneeReason("");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi xử lý chuyển chủ trì", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Action 15: Upload Mock File
  const handleUploadMockFile = async () => {
    if (!task || !currentUser) return;
    const fileName = selectedUploadFile ? selectedUploadFile.name : uploadFileName.trim();
    if (!fileName) {
      showToast("Vui lòng chọn hoặc nhập tên tệp tài liệu.", "error");
      return;
    }
    if (parseFloat(uploadFileSizeMb) > 20) {
      showToast("Dung lượng tệp vượt quá giới hạn cấu hình 20 MB", "error");
      return;
    }
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const allowedExts = ["pdf", "docx", "xlsx", "pptx", "jpg", "jpeg", "png", "webp", "gif"];
    if (!allowedExts.includes(ext)) {
      showToast("Định dạng tệp không được hỗ trợ. Chỉ chấp nhận: PDF, DOCX, XLSX, PPTX hoặc ảnh.", "error");
      return;
    }

    setIsSubmittingAction(true);
    try {
      const sizeBytes = selectedUploadFile
        ? selectedUploadFile.size
        : Math.round(parseFloat(uploadFileSizeMb || "1") * 1024 * 1024);
      const mimeMap: Record<string, string> = {
        pdf: "application/pdf",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        gif: "image/gif",
      };
      const mimeType = selectedUploadFile?.type || mimeMap[ext] || "application/octet-stream";

      if (!isMockMode && !selectedUploadFile) {
        showToast("Hãy chọn tệp thực để tải lên API.", "error");
        return;
      }
      const uploaded = isMockMode
        ? await workspaceRepository.uploadMockFile({ originalName: fileName, mimeType, sizeBytes }, currentUser.id)
        : await httpRepository.uploadFile(
            selectedUploadFile!.type ? selectedUploadFile! : new File([selectedUploadFile!], selectedUploadFile!.name, { type: mimeType }),
            "TASK",
            task.id,
          );

      if (selectedUploadFile) {
        setSessionFile(uploaded.id, selectedUploadFile);
      }

      if (isMockMode) await workspaceRepository.createFileLink(uploaded.id, "TASK", task.id);

      setShowFileUploadModal(false);
      setUploadFileName("");
      setSelectedUploadFile(null);
      showToast(`Đã lưu metadata tệp đính kèm: ${uploaded.originalName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Lỗi tải tệp", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Subtask deadline warning
  const subtaskDueAtIso = useMemo(() => {
    if (!subtaskDueDate) return null;
    return new Date(`${subtaskDueDate}T${subtaskDueTime || "17:30"}:00+07:00`).toISOString();
  }, [subtaskDueDate, subtaskDueTime]);

  const isSubtaskDueAfterParent = useMemo(() => {
    if (!subtaskDueAtIso || !task?.dueAt) return false;
    return new Date(subtaskDueAtIso).getTime() > new Date(task.dueAt).getTime();
  }, [subtaskDueAtIso, task?.dueAt]);

  const isAtMaxLevel = Boolean(parentTask?.parentTaskId);
  const subtaskAssignees = users.filter((user) => user.status !== "LOCKED" && subtaskAssigneeIds.includes(user.id));

  // Handle Team invitation response
  const handleRespondInvite = async (decision: "ACCEPTED" | "DECLINED") => {
    const invite = participants.find(
      (p) => p.userId === currentUser?.id && p.invitationStatus === "PENDING"
    );
    if (!currentUser || !invite) return;
    try {
      setIsSubmittingAction(true);
      await workspaceRepository.respondInvitation(invite.id, decision, currentUser.id);
      showToast(
        decision === "ACCEPTED"
          ? "Đã đồng ý cùng thực hiện công việc"
          : "Đã từ chối lời mời tham gia",
        "success"
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Thao tác thất bại";
      showToast(msg, "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Handle Complete TEAM task (no manager review required)
  const handleCompleteTeamTask = async () => {
    if (!currentUser || !task) return;
    try {
      setIsSubmittingAction(true);
      if (isMockMode) {
        await workspaceRepository.changeTaskStatus(
          task.id,
          "DONE",
          currentUser.id,
          "Người được giao xác nhận hoàn tất công việc"
        );
      } else {
        await httpRepository.completeTask(task.id, currentUser.id);
      }
      showToast(`Đã hoàn tất công việc [${task.code}]`, "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Thao tác thất bại";
      showToast(msg, "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const openProjectPicker = async () => {
    if (!task) return;
    setIsSubmittingAction(true);
    try {
      const projects = await workspaceRepository.getProjects();
      setMoveTargets(projects.filter(p => p.status === "ACTIVE" && p.id !== task.projectId));
      setTargetProject(task.projectId || "");
      setMoveTaskId(task.id);
    } catch {
      showToast("Không tải được danh sách dự án.", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const changeProject = async () => {
    if (!task || task.id !== moveTaskId || !currentUser || isSubmittingAction) return;
    if ((task.projectId || "") === targetProject) return showToast("Hãy chọn dự án khác hoặc gỡ công việc khỏi dự án.", "error");
    setIsSubmittingAction(true);
    try {
      await workspaceRepository.updateTask(task.id, {projectId: targetProject || null}, currentUser.id);
      setMoveTaskId(null);
      showToast(targetProject ? "Đã cập nhật dự án của công việc." : "Đã gỡ công việc khỏi dự án.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Không thể đổi dự án.", "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // Handle Create Subtask
  const handleCreateSubtask = async () => {
    if (!currentUser || !task) return;
    if (!subtaskTitle.trim()) {
      showToast("Vui lòng nhập tên việc con", "error");
      return;
    }
    if (!subtaskAssigneeId) {
      showToast("Vui lòng chọn người thực hiện", "error");
      return;
    }

    try {
      setIsSubmittingAction(true);
      const newSub = await workspaceRepository.createSubtask(
        task.id,
        {
          title: subtaskTitle.trim(),
          primaryAssigneeId: subtaskAssigneeId,
          dueAt: subtaskDueAtIso,
          priority: subtaskPriority,
          deliverable: subtaskDeliverable.trim(),
        },
        currentUser.id
      );
      showToast(`Đã tạo việc con [${newSub.code}] thành công`, "success");
      setShowAddSubtaskModal(false);
      setSubtaskTitle("");
      setSubtaskDeliverable("");
      setSubtaskDueDate("");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Không thể tạo việc con";
      showToast(msg, "error");
    } finally {
      setIsSubmittingAction(false);
    }
  };

  // 403 Forbidden state
  if (isForbidden) {
    return (
      <ForbiddenPage
        message="Bạn chưa được cấp quyền xem công việc này hoặc chưa chấp nhận lời mời cùng thực hiện."
        resourceName={`Nhiệm vụ ID ${id}`}
        backUrl="/tasks"
      />
    );
  }

  // Loading skeleton
  if (isLoading) {
    return (
        <div className="space-y-6">
          <div className="h-6 w-48 bg-slate-200 rounded animate-pulse" />
          <div className="h-16 w-full bg-slate-200 rounded animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 h-96 bg-slate-200 rounded animate-pulse" />
            <div className="lg:col-span-4 h-96 bg-slate-200 rounded animate-pulse" />
          </div>
        </div>
    );
  }

  if (loadError && !task) {
    return (
        <div role="alert" className="space-y-3 py-12 text-center">
          <h2 className="font-semibold">Không thể tải công việc</h2>
          <p className="text-sm text-text-secondary">{loadError}</p>
          <Button variant="outline" onClick={() => retryLoad.current()}>Thử lại</Button>
        </div>
    );
  }

  // 404 Not Found state
  if (!task) {
    return (
        <div className="text-center py-20 space-y-4 max-w-md mx-auto">
          <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-text-muted">
            <FileText className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-bold text-text-primary">404 — Không tìm thấy công việc</h2>
          <p className="text-xs text-text-secondary leading-relaxed">
            Mã định danh công việc không tồn tại trong hệ thống hoặc đã bị xóa.
          </p>
          <div className="pt-2">
            <Link to="/tasks">
              <Button variant="outline" size="sm" className="gap-2">
                <ArrowLeft className="w-4 h-4" /> Về danh sách công việc
              </Button>
            </Link>
          </div>
        </div>
    );
  }

  const overdue = isTaskOverdue(task);
  const dueSoon = isTaskDueSoon(task);
  const isArchivedTask = Boolean(task.archivedAt);
  const creator = users.find((u) => u.id === task.createdById);
  const assignee = users.find((u) => u.id === task.primaryAssigneeId);

  // Permission conditions for action buttons
  const isPrimaryAssignee = task.primaryAssigneeId === currentUser?.id;
  const isAssignedCollaborator = participants.some(
    (participant) => participant.userId === currentUser?.id && participant.role === "COLLABORATOR" && participant.invitationStatus === "ACCEPTED",
  );
  const isAssignee = isPrimaryAssignee || isAssignedCollaborator;
  const isCreator = task.createdById === currentUser?.id;
  const canMove = isLeader && !task.parentTaskId && !task.archivedAt &&
    !["DONE", "CANCELLED"].includes(task.status) && (
      (task.type === "OFFICIAL" && (task.status !== "DRAFT" || isManager || isCreator)) ||
      (task.type === "TEAM" && isCreator)
    );
  const assignerId = task.assignedById ?? task.createdById;
  const assignerName = users.find((user) => user.id === assignerId)?.displayName ?? "người giao việc";
  const pendingSubmission = submissions.find((submission) => submission.status === "PENDING");
  const canReview = task.type === "OFFICIAL" && task.status === "IN_REVIEW" && isLeader && currentUser?.id === assignerId && Boolean(pendingSubmission);
  const returnedSubmission = submissions[0]?.status === "RETURNED" ? submissions[0] : undefined;
  const needsRevision = task.status === "IN_PROGRESS" && Boolean(returnedSubmission);
  const returnFeedback = returnedSubmission && approvals.find((approval) => approval.submissionId === returnedSubmission.id && approval.decision === "RETURNED");
  const openReview = (decision: "APPROVED" | "RETURNED") => {
    if (!canReview || !pendingSubmission) return;
    setReviewReason("");
    setReview({ submission: pendingSubmission, decision });
  };
  const reviewFiles = review ? files.filter((file) => review.submission.fileIds?.includes(file.id)) : [];
  const canActAsAssignee = task.type === "OFFICIAL"
    ? isAssignee || isLeader
    : task.primaryAssigneeId ? isPrimaryAssignee : isCreator;
  const canWithdrawSubmission = submissions.some(
    (submission) => submission.status === "PENDING" && submission.submittedById === currentUser?.id,
  );
  const myInvite = isArchivedTask ? undefined : participants.find(
    (p) => p.userId === currentUser?.id && p.invitationStatus === "PENDING"
  );

  const pendingDeadline = deadlineRequests.find((r) => r.status === "PENDING");
  const pendingAssignee = assigneeRequests.find((r) => r.status === "PENDING");

  return (
      <div className="space-y-6">
        {/* Breadcrumb */}
        <Breadcrumb
          items={[
            { label: isArchivedTask ? "Kho lưu trữ" : isLeader ? "Tất cả công việc" : "Công việc của tôi", href: isArchivedTask ? "/tasks/archived" : "/tasks" },
            { label: `${task.code} — ${task.title}` },
          ]}
        />

        {isArchivedTask && (
          <div className="flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
            <Archive className="h-4 w-4 shrink-0" />
            <span>Đang xem công việc đã lưu trữ. Nội dung, lịch sử và tệp chỉ xem được, không thể chỉnh sửa.</span>
          </div>
        )}

        {/* Pending Team Invitation Response Banner */}
        {myInvite && (
          <div className="bg-amber-50 border-2 border-amber-300 rounded-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm animate-scale-up">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <Users className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="font-bold text-sm text-text-primary">
                  Lời mời cùng thực hiện công việc
                </div>
                <p className="text-xs text-text-secondary leading-relaxed">
                  Bạn nhận được lời mời tham gia phối hợp nhiệm vụ này với vai trò{" "}
                  <strong className="text-text-primary">
                    {myInvite.role === "COLLABORATOR" ? "Người phối hợp" : "Người theo dõi"}
                  </strong>
                  . Vui lòng phản hồi để chính thức vào danh sách thành viên thực hiện.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 self-end sm:self-center">
              <Button
                variant="outline"
                size="sm"
                disabled={isSubmittingAction}
                className="text-danger-700 hover:bg-danger-50 border-danger-300"
                onClick={() => handleRespondInvite("DECLINED")}
              >
                Từ chối
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={isSubmittingAction}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={() => handleRespondInvite("ACCEPTED")}
              >
                Đồng ý tham gia
              </Button>
            </div>
          </div>
        )}

        {/* Page Header with Status & Action Buttons */}
        <div className="bg-surface p-5 rounded-card border border-border shadow-xs space-y-4">
          <div className="space-y-4 [overflow-wrap:anywhere]">
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono font-bold text-sm bg-slate-100 px-2.5 py-1 rounded text-text-primary">
                  {task.code}
                </span>
                <StatusBadge status={task.status} />
                <PriorityBadge priority={task.priority} />
                {overdue && <OverdueBadge />}
                {!overdue && dueSoon && <DueSoonBadge className="text-xs" />}
                {task.isBlocked && <BlockedBadge reason={task.blockedReason} />}
              </div>

              {parentTask && (
                <div className="flex items-center gap-1.5 text-xs text-text-secondary bg-slate-100 px-2.5 py-1 rounded w-fit">
                  <CornerDownRight className="w-3.5 h-3.5 text-text-muted" />
                  <span>Trực thuộc việc cha:</span>
                  <Link
                    to={`/tasks/${parentTask.id}`}
                    className="font-semibold text-brand-700 hover:underline"
                  >
                    {parentTask.code} — {parentTask.title}
                  </Link>
                </div>
              )}

              <h1 className="text-xl sm:text-2xl font-bold text-text-primary tracking-tight">
                {task.title}
              </h1>

              <div className="text-sm text-text-secondary flex items-center gap-x-3 gap-y-1 flex-wrap">
                <span>Tạo bởi: <strong>{creator?.displayName || "—"}</strong></span>
                <span>•</span>
                <span>Cập nhật lần cuối: {formatRelativeVN(task.updatedAt)}</span>
                {project && (
                  <>
                    <span>•</span>
                    <Link to={"/projects/" + project.id} className="break-words text-brand-700 font-medium hover:underline">Dự án {project.name}{project.status === "ARCHIVED" && " (đã lưu trữ)"}</Link>
                  </>
                )}
              </div>
            </div>

            {canMove && <div>
              <Button variant="outline" size="sm" disabled={isSubmittingAction} onClick={openProjectPicker}>
                {task.projectId ? "Đổi hoặc gỡ dự án" : "Gắn vào dự án"}
              </Button>
              {moveTaskId === task.id && <ConfirmDialog isOpen title="Dự án của công việc"
                description="Việc con sẽ đi cùng việc cha. Người thực hiện và hạn hoàn thành được giữ nguyên."
                confirmLabel="Lưu thay đổi" isLoading={isSubmittingAction} onCancel={() => setMoveTaskId(null)} onConfirm={changeProject}>
                <Select label="Dự án" value={targetProject} onChange={e => setTargetProject(e.target.value)}>
                  {task.projectId && <option value={task.projectId} disabled>{project?.name || "Dự án hiện tại"}</option>}
                  <option value="">{task.projectId ? "Gỡ khỏi dự án" : "Chọn dự án"}</option>
                  {moveTargets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
                {!moveTargets.length && <p className="mt-2 text-sm text-text-secondary">Chưa có dự án đang triển khai khác.</p>}
              </ConfirmDialog>}
            </div>}
            {/* Contextual Action Buttons */}
            <div className="flex items-stretch gap-2 flex-wrap border-t border-border pt-4 max-sm:[&>button]:flex-auto">
              {!isArchivedTask && (
                <>
              {/* DRAFT: Publish and Assign (Manager or Creator) */}
              {task.status === "DRAFT" && project?.status !== "ARCHIVED" && (isLeader || isCreator) && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => setShowPublishModal(true)}
                  className="gap-1.5 bg-brand-700 hover:bg-brand-800 text-white"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Phát hành & Giao việc
                </Button>
              )}

              {/* TODO: Start task */}
              {task.status === "TODO" && canActAsAssignee && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleStartTask}
                  className="gap-1.5 bg-brand-700 hover:bg-brand-800 text-white"
                >
                  <Play className="w-3.5 h-3.5 fill-current" /> Bắt đầu thực hiện
                </Button>
              )}

              {/* IN_PROGRESS: Update progress (assigned workers) */}
              {task.status === "IN_PROGRESS" && canActAsAssignee && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setProgressInput(task.progressPercent);
                    setIsBlockedInput(task.isBlocked);
                    setBlockedReasonInput(task.blockedReason ?? "");
                    setShowProgressModal(true);
                  }}
                  className="gap-1.5 text-brand-800 bg-brand-50 border-brand-600 hover:bg-brand-100"
                >
                  <TrendingUp className="w-3.5 h-3.5 text-brand-700" /> Cập nhật tiến độ
                </Button>
              )}

              {/* IN_PROGRESS: Submit deliverable (assigned workers) */}
              {task.status === "IN_PROGRESS" && isAssignee && task.type === "OFFICIAL" && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => setShowSubmitModal(true)}
                  className="gap-1.5 bg-brand-700 hover:bg-brand-800 text-white"
                >
                  <FileCheck className="w-3.5 h-3.5" /> {needsRevision ? "Nộp lại báo cáo" : "Nộp báo cáo kết quả"}
                </Button>
              )}

              {/* TEAM: Confirm Done directly without Manager review */}
              {task.type !== "OFFICIAL" && task.status === "IN_PROGRESS" && (task.primaryAssigneeId ? isPrimaryAssignee : isCreator) && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={handleCompleteTeamTask}
                  disabled={isSubmittingAction}
                  className="gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Xác nhận hoàn tất
                </Button>
              )}

              {/* Primary specialist transfers an active task directly */}
              {(task.status === "TODO" || task.status === "IN_PROGRESS") && isPrimaryAssignee && currentUser?.role === "STAFF" && (task.type === "OFFICIAL" || task.type === "TEAM") && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setTransferAssigneeId("");
                    setTransferNote("");
                    setShowTransferModal(true);
                  }}
                  className="gap-1.5 text-text-secondary hover:bg-slate-50"
                >
                  <UserCheck className="w-4 h-4 text-text-secondary" /> Chuyển xử lý
                </Button>
              )}

              {canReview && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => openReview("APPROVED")}
                  className="gap-1.5 bg-emerald-700 hover:bg-emerald-800 text-white"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Duyệt kết quả
                </Button>
              )}

              {canReview && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => openReview("RETURNED")}
                  className="gap-1.5 text-amber-800 border-amber-300 hover:bg-amber-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-700" /> Trả lại yêu cầu bổ sung
                </Button>
              )}

              {/* IN_REVIEW: Specialist Withdraw Submission */}
              {task.status === "IN_REVIEW" && canWithdrawSubmission && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setWithdrawReason("");
                    setShowWithdrawModal(true);
                  }}
                  className="gap-1.5 text-amber-800 border-amber-300 hover:bg-amber-50"
                >
                  <Undo2 className="w-3.5 h-3.5 text-amber-700" /> Thu hồi báo cáo
                </Button>
              )}

              {/* Request Deadline Extension (Assignee when active) */}
              {(task.status === "TODO" || task.status === "IN_PROGRESS") && isPrimaryAssignee && task.type === "OFFICIAL" && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    const nextSuggested = task.dueAt
                      ? toVnDateAndTime(new Date(new Date(task.dueAt).getTime() + 72 * 3600000).toISOString())
                      : { date: "", time: "17:00" };
                    setProposedDueDate(nextSuggested.date);
                    setProposedDueTime(nextSuggested.time);
                    setProposedDueDateValid(true);
                    setShowDeadlineModal(true);
                  }}
                  className="gap-1.5 text-text-secondary"
                >
                  <Clock className="w-3.5 h-3.5 text-text-muted" /> Xin gia hạn
                </Button>
              )}

              {/* Manager Edit Task Details (Manager only for active OFFICIAL tasks) */}
              {task.status !== "DONE" && task.status !== "CANCELLED" && isLeader && task.type === "OFFICIAL" && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    const currentDue = toVnDateAndTime(task.dueAt);
                    setEditDueDate(currentDue.date);
                    setEditDueTime(currentDue.time);
                    setEditDueDateValid(true);
                    setEditAssigneeId(task.primaryAssigneeId || "");
                    setEditPriority(task.priority);
                    setManagerEditReason("");
                    setShowManagerEditModal(true);
                  }}
                  className="gap-1.5 text-text-secondary hover:text-brand-800"
                >
                  <Settings className="w-3.5 h-3.5 text-text-muted" /> Điều chỉnh nhiệm vụ
                </Button>
              )}

              {/* Reopen DONE task (Manager only) */}
              {task.status === "DONE" && isLeader && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => {
                    setReopenReason("");
                    setShowReopenModal(true);
                  }}
                  className="gap-1.5 text-amber-800 border-amber-300 hover:bg-amber-50"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-700" /> Mở lại công việc
                </Button>
              )}

              {task.type === "OFFICIAL" && task.status === "DONE" && !task.parentTaskId && task.approvedAt && task.approvedById && (isManager || (isLeader && isCreator)) && (
                <Button
                  variant="outline"
                  size="md"
                  onClick={() => setShowFinishModal(true)}
                  className="gap-1.5 text-brand-700 border-brand-200 hover:bg-brand-50"
                >
                  <Archive className="w-3.5 h-3.5" /> Lưu trữ công việc
                </Button>
              )}

              {/* Leaders can withdraw and permanently delete an active assignment */}
              {task.status !== "DONE" && task.status !== "CANCELLED" && isLeader && task.type !== "PERSONAL" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setShowCancelModal(true)}
                  className="gap-1.5 text-danger border-red-200 hover:bg-red-50"
                >
                  <Ban className="w-3.5 h-3.5" /> Thu hồi công việc
                </Button>
              )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* DRAFT Warning Banner */}
        {task.status === "DRAFT" && (
          <div className="p-4 bg-slate-100 border border-slate-300 rounded-card flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FileQuestion className="w-5 h-5 text-slate-600 shrink-0" />
              <div className="text-xs text-text-primary">
                <strong>Bản nháp, chưa giao:</strong> Người nhận chưa được thông báo. Chọn “Giao việc ngay” để phát hành công việc và gửi thông báo cho tất cả người nhận.
              </div>
            </div>
            {isLeader && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => setShowPublishModal(true)}
                className="gap-1.5 bg-brand-700 hover:bg-brand-800 text-white shrink-0 text-xs py-1 h-8"
              >
                Giao việc ngay
              </Button>
            )}
          </div>
        )}

        {/* Pending Deadline Request Banner */}
        {!isArchivedTask && pendingDeadline && (
          <div className="p-4 bg-amber-50 border border-amber-300 rounded-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-amber-900">
                  Đề nghị gia hạn thời hạn đến: {formatDateTimeVN(pendingDeadline.proposedDueAt)}
                </div>
                <div className="text-xs text-amber-800 mt-0.5">
                  Lý do đề xuất: "{pendingDeadline.reason}"
                </div>
              </div>
            </div>
            {isLeader ? (
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveDecideDeadline({ req: pendingDeadline, decision: "REJECTED" });
                    setDecideDeadlineReason("");
                  }}
                  className="text-danger border-red-200 hover:bg-red-50 text-xs py-1 h-8"
                >
                  Từ chối
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setActiveDecideDeadline({ req: pendingDeadline, decision: "APPROVED" });
                    setDecideDeadlineReason("");
                  }}
                  className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs py-1 h-8"
                >
                  Chấp thuận gia hạn
                </Button>
              </div>
            ) : (
              <span className="text-xs text-amber-700 font-medium italic">
                (Đang chờ Lãnh đạo phòng xem xét)
              </span>
            )}
          </div>
        )}

        {/* Pending Assignee Request Banner */}
        {!isArchivedTask && pendingAssignee && (
          <div className="p-4 bg-blue-50 border border-blue-300 rounded-card flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <UserCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-bold text-blue-900">
                  Đề nghị chuyển chủ trì sang: {users.find((u) => u.id === pendingAssignee.proposedAssigneeId)?.displayName || "—"}
                </div>
                <div className="text-xs text-blue-800 mt-0.5">
                  Lý do đề xuất: "{pendingAssignee.reason}"
                </div>
              </div>
            </div>
            {isLeader ? (
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setActiveDecideAssignee({ req: pendingAssignee, decision: "REJECTED" });
                    setDecideAssigneeReason("");
                  }}
                  className="text-danger border-red-200 hover:bg-red-50 text-xs py-1 h-8"
                >
                  Từ chối
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setActiveDecideAssignee({ req: pendingAssignee, decision: "APPROVED" });
                    setDecideAssigneeReason("");
                  }}
                  className="bg-blue-700 hover:bg-blue-800 text-white text-xs py-1 h-8"
                >
                  Duyệt chuyển giao
                </Button>
              </div>
            ) : (
              <span className="text-xs text-blue-700 font-medium italic">
                (Đang chờ Lãnh đạo phòng xem xét)
              </span>
            )}
          </div>
        )}

        {needsRevision && (
          <div className="rounded-card border border-amber-300 bg-amber-50 p-4" role="status">
            <p className="font-semibold text-amber-900">Cần bổ sung kết quả</p>
            {returnFeedback?.reason && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-amber-950">{returnFeedback.reason}</p>}
          </div>
        )}

        {task.status === "IN_REVIEW" && (
          <div className="rounded-card border border-purple-200 bg-purple-50 p-4 text-sm text-purple-950">
            <p className="font-semibold">Báo cáo kết quả đang chờ duyệt</p>
            <p className="mt-1">{canReview ? "Bạn là người giao việc. Hãy xem báo cáo trước khi duyệt hoặc yêu cầu bổ sung." : "Người duyệt báo cáo là " + assignerName + "."}</p>
          </div>
        )}

        {/* Main 2-Column Section (8 cols / 4 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column (8 cols): Info, Deliverable & 4 Organized Tabs */}
          <div className="order-2 min-w-0 space-y-6 lg:order-1 lg:col-span-8">
            {/* Nội dung thực hiện & Sản phẩm yêu cầu */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Nội dung & Yêu cầu kết quả</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-base leading-relaxed text-text-primary [overflow-wrap:anywhere]">
                <div>
                  <div className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-1">
                    Mô tả công việc:
                  </div>
                  <p className="whitespace-pre-line text-text-secondary">
                    {task.description || "Chưa có mô tả chi tiết."}
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-border rounded-btn space-y-1">
                  <div className="text-xs font-semibold text-brand-800 uppercase tracking-wider">
                    Sản phẩm / Báo cáo cần bàn giao:
                  </div>
                  <p className="text-text-primary font-medium">
                    {task.deliverable || "Chưa quy định cụ thể sản phẩm bàn giao."}
                  </p>
                </div>

                {task.isBlocked && (
                  <div className="p-3.5 bg-red-50 border border-red-200 rounded-btn flex items-start gap-2.5 text-xs text-danger">
                    <AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <strong>Đang gặp vướng mắc:</strong> {task.blockedReason || "Chưa nêu rõ lý do."}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="border-b border-border pb-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle>Tài liệu đính kèm ({files.length})</CardTitle>
                    <p className="mt-1 text-xs text-text-muted">Tệp giao việc và tài liệu liên quan.</p>
                  </div>
                  {!isArchivedTask && (
                    <Button variant="outline" size="sm" onClick={() => setShowFileUploadModal(true)} className="gap-1.5 text-xs">
                      <Upload className="h-3.5 w-3.5" /> Đính kèm tệp
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="p-4 sm:p-5">
                {files.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-text-muted">Chưa có tệp đính kèm.</div>
                ) : (
                  <div className="grid gap-3">
                    {files.map((file) => {
                      const uploader = users.find((user) => user.id === file.uploadedById);
                      return (
                        <div key={file.id} className="flex flex-col gap-3 rounded-lg border border-border bg-slate-50/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-700"><FileText className="h-4 w-4" /></div>
                            <div className="min-w-0">
                              <div className="break-words text-sm font-semibold text-text-primary">{file.originalName}</div>
                              <div className="text-xs text-text-muted">{Math.max(1, Math.round(file.sizeBytes / 1024))} KB · {uploader?.displayName || "Người tải lên"} · {formatRelativeVN(file.createdAt)}</div>
                            </div>
                          </div>
                          <div className="flex shrink-0 gap-2 self-end sm:self-auto">
                            <Button type="button" variant="outline" size="sm" onClick={() => handlePreviewFile(file)} className="h-8 gap-1.5 px-2.5 text-xs"><Eye className="h-3.5 w-3.5" /> Xem</Button>
                            <Button type="button" variant="outline" size="sm" disabled={downloadingFileId === file.id} onClick={() => void handleDownloadFile(file)} className="h-8 gap-1.5 px-2.5 text-xs"><Download className="h-3.5 w-3.5" /> {downloadingFileId === file.id ? "Đang tải…" : "Tải về"}</Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Hoạt động, bình luận, việc con và kết quả */}
            <Card>
              <div className="grid grid-cols-2 gap-1 border-b border-border p-2 sm:flex sm:flex-wrap">
                <button
                  type="button"
                  aria-pressed={activeTab === "activity"}
                  onClick={() => setActiveTab("activity")}
                  className={`min-h-11 px-1 py-2 sm:px-3 text-sm font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors [&>svg]:shrink-0 ${
                    activeTab === "activity"
                      ? "border-brand-700 bg-brand-50 text-brand-800"
                      : "border-transparent text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  Hoạt động ({events.length})
                </button>

                <button
                  type="button"
                  aria-pressed={activeTab === "comments"}
                  onClick={() => setActiveTab("comments")}
                  className={`min-h-11 px-1 py-2 sm:px-3 text-sm font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors [&>svg]:shrink-0 ${
                    activeTab === "comments"
                      ? "border-brand-700 bg-brand-50 text-brand-800"
                      : "border-transparent text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Bình luận ({comments.length})
                </button>

                <button
                  type="button"
                  aria-pressed={activeTab === "subtasks"}
                  onClick={() => setActiveTab("subtasks")}
                  className={`min-h-11 px-1 py-2 sm:px-3 text-sm font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors [&>svg]:shrink-0 ${
                    activeTab === "subtasks"
                      ? "border-brand-700 bg-brand-50 text-brand-800"
                      : "border-transparent text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <GitFork className="w-3.5 h-3.5" />
                  Việc con ({subtasks.length})
                </button>

                <button
                  type="button"
                  aria-pressed={activeTab === "submissions"}
                  onClick={() => setActiveTab("submissions")}
                  className={`min-h-11 px-1 py-2 sm:px-3 text-sm font-semibold border-b-2 flex items-center justify-center gap-1.5 transition-colors [&>svg]:shrink-0 ${
                    activeTab === "submissions"
                      ? "border-brand-700 bg-brand-50 text-brand-800"
                      : "border-transparent text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <FileCheck className="w-3.5 h-3.5 text-purple-700" />
                  Kết quả ({submissions.length})
                </button>

              </div>

              <CardContent className="p-4 sm:p-5">
                {/* TAB 1: Hoạt động (Audit Events) */}
                {activeTab === "activity" && (
                  <div className="space-y-4">
                    {events.length === 0 ? (
                      <div className="text-center py-6 text-text-muted text-xs">
                        Chưa có sự kiện nào được ghi nhận.
                      </div>
                    ) : (
                      <div className="space-y-4">
                        {events.map((evt, idx) => {
                          const actor = users.find((u) => u.id === evt.actorId);
                          return (
                            <TimelineItem
                              key={evt.id}
                              event={evt}
                              actor={actor}
                              isLast={idx === events.length - 1}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB: Việc con (Subtasks) */}
                {activeTab === "subtasks" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="text-xs text-text-secondary">
                        Công việc con trực thuộc nhiệm vụ này ({subtasks.length} việc)
                        {isAtMaxLevel && (
                          <span className="ml-2 text-amber-700 bg-amber-50 px-2 py-0.5 rounded text-xs font-semibold border border-amber-200">
                            (Đã đạt mức tối đa 2 cấp việc con)
                          </span>
                        )}
                      </div>

                      {canCreateSubtask && subtaskAssignees.length > 0 && (
                        <Button
                          variant="primary"
                          size="sm"
                          className="gap-1.5"
                          onClick={() => {
                            setSubtaskAssigneeId(subtaskAssignees.find((user) => user.id === task.primaryAssigneeId)?.id ?? subtaskAssignees[0]?.id ?? "");
                            setSubtaskDueDate("");
                            setSubtaskPriority(task.priority);
                            setShowAddSubtaskModal(true);
                          }}
                        >
                          <GitFork className="w-3.5 h-3.5" /> Thêm việc con
                        </Button>
                      )}
                    </div>

                    {subtasks.length === 0 ? (
                      <div className="text-center py-10 space-y-3 bg-slate-50/50 rounded-lg border border-border/60">
                        <div className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-text-muted">
                          <GitFork className="w-5 h-5" />
                        </div>
                        <div className="space-y-1">
                          <div className="text-sm font-semibold text-text-primary">Chưa có việc con nào</div>
                          <p className="text-xs text-text-muted max-w-sm mx-auto">
                            Chia nhỏ nhiệm vụ thành các bước thực hiện độc lập, phân công người làm và thời hạn riêng.
                          </p>
                        </div>
                        {canCreateSubtask && subtaskAssignees.length > 0 && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setSubtaskAssigneeId(subtaskAssignees.find((user) => user.id === task.primaryAssigneeId)?.id ?? subtaskAssignees[0]?.id ?? "");
                              setSubtaskDueDate("");
                              setSubtaskPriority(task.priority);
                              setShowAddSubtaskModal(true);
                            }}
                          >
                            Tạo việc con đầu tiên
                          </Button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-border/60 border border-border/80 rounded-lg overflow-hidden bg-surface">
                        {subtasks.map((sub) => {
                          const subAssignee = users.find((u) => u.id === sub.primaryAssigneeId);
                          const isSubOverdue = isTaskOverdue(sub);
                          const isPastParent =
                            task.dueAt &&
                            sub.dueAt &&
                            new Date(sub.dueAt).getTime() > new Date(task.dueAt).getTime();

                          return (
                            <div
                              key={sub.id}
                              className="p-4 hover:bg-slate-50/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="space-y-1 min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-xs font-bold text-text-primary bg-slate-100 px-2 py-0.5 rounded">
                                    {sub.code}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setSelectedSubtaskId(sub.id)}
                                    className="min-w-0 text-left font-semibold text-base text-brand-800 hover:underline [overflow-wrap:anywhere]"
                                  >
                                    {sub.title}
                                  </button>
                                  <StatusBadge status={sub.status} />
                                  <PriorityBadge priority={sub.priority} />
                                  {isSubOverdue && <OverdueBadge />}
                                  {isPastParent && (
                                    <span
                                      className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1"
                                      title="Hạn việc con muộn hơn hạn việc cha"
                                    >
                                      <AlertTriangle className="w-3 h-3 text-amber-600" /> Vượt hạn việc cha
                                    </span>
                                  )}
                                </div>
                                {sub.deliverable && (
                                  <div className="text-xs text-text-muted italic line-clamp-1">
                                    Đầu ra: {sub.deliverable}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:max-w-[48%]">
                                <div className="flex items-center gap-1.5">
                                  <UserAvatar name={subAssignee?.displayName || "N/A"} size="sm" />
                                  <span className="text-text-secondary">
                                    {subAssignee?.displayName || "—"}
                                  </span>
                                </div>

                                <div className="text-text-muted text-right">
                                  {sub.dueAt ? formatDateTimeVN(sub.dueAt) : "Không có hạn"}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setSelectedSubtaskId(sub.id)}
                                  className="min-h-10 rounded-lg px-2 text-brand-700 hover:bg-brand-50 font-semibold text-sm"
                                >
                                  Chi tiết →
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: Bình luận */}
                {activeTab === "comments" && (
                  <div className="space-y-5">
                    {!isArchivedTask && <form onSubmit={handleSendComment} className="space-y-2">
                      <Textarea
                        placeholder="Thêm trao đổi, ý kiến phối hợp hoặc ghi chú tiến độ..."
                        rows={2}
                        value={commentBody}
                        onChange={(e) => setCommentBody(e.target.value)}
                        required
                      />
                      <input
                        ref={commentFileInputRef}
                        type="file"
                        multiple
                        accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,.webp,.gif"
                        className="hidden"
                        onChange={handleCommentFilesSelected}
                      />
                      {commentFiles.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {commentFiles.map((file, index) => (
                            <span key={`${file.name}-${file.size}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-slate-50 px-2 py-1 text-xs text-text-secondary">
                              <Paperclip className="h-3 w-3 shrink-0" />
                              <span className="truncate">{file.name}</span>
                              <button
                                type="button"
                                aria-label={`Bỏ tệp ${file.name}`}
                                className="ml-1 rounded p-0.5 hover:bg-slate-200"
                                onClick={() => setCommentFiles((previous) => previous.filter((_, fileIndex) => fileIndex !== index))}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <Button
                          variant="secondary"
                          size="sm"
                          type="button"
                          className="gap-1.5"
                          onClick={() => commentFileInputRef.current?.click()}
                        >
                          <Paperclip className="w-3.5 h-3.5" /> Đính kèm tệp
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          type="submit"
                          isLoading={isSendingComment}
                          className="gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" /> Gửi trao đổi
                        </Button>
                      </div>
                    </form>}

                    {comments.length === 0 ? (
                      <div className="text-center py-6 text-text-muted text-xs border-t border-border">
                        Chưa có bình luận trao đổi nào trên công việc này.
                      </div>
                    ) : (
                      <div className="space-y-3 pt-3 border-t border-border">
                        {comments.map((c) => {
                          const author = users.find((u) => u.id === c.authorId);
                          return (
                            <div
                              key={c.id}
                              className="p-3 bg-slate-50 border border-border rounded-btn space-y-1 text-xs"
                            >
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <UserAvatar name={author?.displayName || "—"} size="sm" />
                                  <span className="font-semibold text-text-primary">
                                    {author?.displayName || "Người dùng"}
                                  </span>
                                  <span className="text-xs text-text-muted">({author?.jobTitle})</span>
                                </div>
                                <span className="text-xs text-text-muted">
                                  {formatRelativeVN(c.createdAt)}
                                </span>
                              </div>
                              <p className="text-text-secondary pl-7 whitespace-pre-wrap">{c.body}</p>
                              {(commentAttachments[c.id] || []).length > 0 && (
                                <div className="pl-7 flex flex-wrap gap-2 pt-1">
                                  {commentAttachments[c.id].map((file) => (
                                    <button
                                      key={file.id}
                                      type="button"
                                      className="inline-flex max-w-full items-center gap-1.5 rounded border border-brand-200 bg-white px-2 py-1 text-xs text-brand-700 hover:bg-brand-50 disabled:opacity-50"
                                      onClick={() => void handleDownloadFile(file)}
                                      disabled={downloadingFileId === file.id}
                                      title={file.originalName}
                                    >
                                      <Download className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{file.originalName}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 3: Kết quả nộp & Quyết định duyệt */}
                {activeTab === "submissions" && (
                  <div className="space-y-4">
                    {submissions.length === 0 ? (
                      <div className="text-center py-8 text-text-muted text-xs">
                        Chưa có báo cáo kết quả nào được nộp cho công việc này.
                      </div>
                    ) : (
                      submissions.map((sub, idx) => {
                        const app = approvals.find((a) => a.submissionId === sub.id);
                        const submitter = users.find((u) => u.id === sub.submittedById);
                        const decider = app ? users.find((u) => u.id === app.decidedById) : null;
                        const subNumber = submissions.length - idx;

                        return (
                          <div
                            key={sub.id}
                            className="p-4 rounded-btn border border-border bg-slate-50/50 space-y-3"
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded text-xs font-bold border ${
                                    sub.status === "WITHDRAWN"
                                      ? "bg-slate-100 text-slate-700 border-slate-300"
                                      : app?.decision === "APPROVED"
                                      ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                      : app?.decision === "RETURNED"
                                      ? "bg-amber-100 text-amber-800 border-amber-200"
                                      : "bg-purple-100 text-purple-900 border-purple-200"
                                  }`}
                                >
                                  Đợt nộp #{subNumber} {sub.status === "WITHDRAWN" ? "(Đã thu hồi)" : ""}
                                </span>
                                <span className="text-xs text-text-secondary">
                                  Bởi <strong>{submitter?.displayName || "Chuyên viên"}</strong>
                                </span>
                              </div>
                              <span className="text-xs text-text-muted">
                                {formatDateTimeVN(sub.submittedAt)}
                              </span>
                            </div>

                            {/* Summary */}
                            <div className="text-xs bg-white p-3 rounded border border-border/80 text-text-primary space-y-1">
                              <div className="font-semibold text-text-muted text-xs uppercase tracking-wider">
                                Tóm tắt kết quả:
                              </div>
                              <p className="whitespace-pre-wrap leading-relaxed">{sub.summary}</p>
                            </div>

                            {/* Details if present */}
                            {sub.details && (
                              <div className="text-xs bg-white p-3 rounded border border-border/80 text-text-primary space-y-1">
                                <div className="font-semibold text-text-muted text-xs uppercase tracking-wider flex items-center gap-1.5">
                                  <FileText className="w-3.5 h-3.5 text-brand-700" />
                                  <span>Chi tiết kết quả & Số liệu:</span>
                                </div>
                                <p className="whitespace-pre-wrap leading-relaxed text-text-secondary">{sub.details}</p>
                              </div>
                            )}

                            {/* Deliverable URL if present */}
                            {sub.deliverableUrl && (
                              <div className="text-xs bg-brand-50/60 p-2.5 rounded border border-brand-200/80 flex items-center gap-2">
                                <ExternalLink className="w-3.5 h-3.5 text-brand-700 shrink-0" />
                                <span className="font-semibold text-brand-900 shrink-0">Link sản phẩm:</span>
                                <a
                                  href={sub.deliverableUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-brand-700 underline truncate hover:text-brand-800"
                                >
                                  {sub.deliverableUrl}
                                </a>
                              </div>
                            )}

                            {/* Self review / notes if present */}
                            {sub.notes && (
                              <div className="text-xs bg-slate-100/70 p-2.5 rounded border border-border text-text-secondary space-y-1">
                                <span className="font-semibold text-text-muted text-xs uppercase tracking-wider block">
                                  Tự đánh giá & Kiến nghị:
                                </span>
                                <p className="whitespace-pre-wrap leading-relaxed">{sub.notes}</p>
                              </div>
                            )}

                            {/* Attached files of this submission */}
                            {(() => {
                              const subFiles = files.filter((f) => sub.fileIds?.includes(f.id));
                              if (subFiles.length === 0) return null;
                              return (
                                <div className="space-y-1.5 pt-1">
                                  <span className="text-xs font-semibold text-text-muted flex items-center gap-1.5">
                                    <Paperclip className="w-3.5 h-3.5 text-brand-700" />
                                    Tệp đính kèm kết quả ({subFiles.length}):
                                  </span>
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {subFiles.map((file) => {
                                      const fileUrl = getSessionFileUrl(file.id);
                                      return (
                                        <div
                                          key={file.id}
                                          className="flex items-center justify-between p-2 rounded bg-white border border-border text-xs"
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <FileText className="w-4 h-4 text-blue-700 shrink-0" />
                                            <div className="truncate">
                                              <div className="font-medium text-text-primary truncate">
                                                {file.originalName}
                                              </div>
                                              <div className="text-xs text-text-muted">
                                                {(file.sizeBytes / 1024).toFixed(0)} KB
                                              </div>
                                            </div>
                                          </div>
                                          {!isMockMode ? (
                                            <button
                                              type="button"
                                              disabled={downloadingFileId === file.id}
                                              onClick={() => void handleDownloadFile(file)}
                                              className="text-brand-700 hover:underline text-xs font-semibold shrink-0 ml-2 flex items-center gap-0.5 disabled:opacity-50"
                                            >
                                              <Download className="w-3 h-3" /> {downloadingFileId === file.id ? "Đang tải…" : "Tải về"}
                                            </button>
                                          ) : fileUrl ? (
                                            <a
                                              href={fileUrl}
                                              download={file.originalName}
                                              className="text-brand-700 hover:underline text-xs font-semibold shrink-0 ml-2 flex items-center gap-0.5"
                                            >
                                              <Download className="w-3 h-3" /> Tải về
                                            </a>
                                          ) : (
                                            <span className="text-xs font-mono text-text-muted px-1.5 py-0.5 bg-slate-100 rounded shrink-0">
                                              MOCK
                                            </span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Approval Decision if exists */}
                            {app ? (
                              <div
                                className={`p-3 rounded-btn border text-xs space-y-1 ${
                                  app.decision === "APPROVED"
                                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                                    : "bg-amber-50 border-amber-200 text-amber-900"
                                }`}
                              >
                                <div className="flex items-center justify-between font-bold">
                                  <div className="flex items-center gap-1.5">
                                    {app.decision === "APPROVED" ? (
                                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                                    ) : (
                                      <RotateCcw className="w-4 h-4 text-amber-600" />
                                    )}
                                    <span>
                                      {app.decision === "APPROVED" ? "ĐÃ PHÊ DUYỆT HOÀN THÀNH" : "ĐÃ TRẢ LẠI YÊU CẦU BỔ SUNG"}
                                    </span>
                                  </div>
                                  <span className="text-xs font-normal text-text-muted">
                                    {formatDateTimeVN(app.decidedAt)}
                                  </span>
                                </div>
                                <div className="text-xs">
                                  Người quyết định: <strong>{decider?.displayName || "Trưởng phòng"}</strong>
                                </div>
                                {app.reason && (
                                  <div className="text-xs pt-1 border-t border-border/60">
                                    <strong>Ý kiến phản hồi:</strong> {app.reason}
                                  </div>
                                )}
                              </div>
                            ) : sub.status === "WITHDRAWN" ? (
                              <div className="p-3 rounded-btn border border-slate-300 bg-slate-100/90 text-xs space-y-1 text-slate-800">
                                <div className="flex items-center justify-between font-bold">
                                  <div className="flex items-center gap-1.5 text-slate-700">
                                    <Undo2 className="w-4 h-4 text-slate-600" />
                                    <span>ĐÃ THU HỒI BÁO CÁO</span>
                                  </div>
                                  {sub.withdrawnAt && (
                                    <span className="text-xs font-normal text-text-muted">
                                      {formatDateTimeVN(sub.withdrawnAt)}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs text-text-secondary">
                                  Chuyên viên đã chủ động rút lại báo cáo này để chỉnh sửa và hoàn thiện nội dung.
                                </div>
                                {sub.withdrawnReason && (
                                  <div className="text-xs pt-1 border-t border-slate-200">
                                    <strong>Lý do thu hồi:</strong> {sub.withdrawnReason}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded bg-purple-50/70 border border-purple-200">
                                <div className="text-xs text-purple-800 font-medium flex items-center gap-1.5">
                                  <Clock className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                                  <span>Đang chờ Trưởng phòng xem xét duyệt kết quả.</span>
                                </div>
                                {task.status === "IN_REVIEW" && sub.status === "PENDING" && sub.submittedById === currentUser?.id && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      setWithdrawReason("");
                                      setShowWithdrawModal(true);
                                    }}
                                    className="gap-1 text-amber-800 border-amber-300 hover:bg-amber-50 text-xs py-0.5 h-7 self-start sm:self-auto shrink-0"
                                  >
                                    <Undo2 className="w-3 h-3 text-amber-700" /> Thu hồi báo cáo
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

              </CardContent>
            </Card>
          </div>

          {/* Right Column (4 cols): Phụ trách, Hạn, Tiến độ */}
          <div className="order-1 min-w-0 space-y-6 lg:order-2 lg:col-span-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle>Phụ trách &amp; tiến độ</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                  <div className="flex min-w-0 items-center gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                    <UserAvatar name={assignee?.displayName || "—"} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs text-text-muted">Người nhận chính</div>
                      <div className="truncate font-semibold text-text-primary">{assignee?.displayName || "Chưa giao"}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 rounded-lg bg-slate-50 px-3 py-2">
                    <Calendar className="h-4 w-4 shrink-0 text-brand-700" />
                    <div>
                      <div className="text-xs text-text-muted">Hạn hoàn thành</div>
                      <div className={`font-semibold ${overdue ? "text-danger" : "text-text-primary"}`}>{formatDateTimeVN(task.dueAt)}</div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="shrink-0 text-text-muted">Tiến độ</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        task.isBlocked ? "bg-amber-500" : "bg-brand-700"
                      }`}
                      style={{ width: `${task.progressPercent}%` }}
                    />
                  </div>
                  <strong className="w-9 text-right font-mono text-text-primary">{task.progressPercent}%</strong>
                </div>

                {participants.length > 0 && (
                  <div className="border-t border-border pt-3">
                    <div className="mb-2 font-medium text-text-muted">Phối hợp &amp; theo dõi ({participants.length})</div>
                    <div className="flex flex-wrap gap-1.5">
                      {participants.map((p) => {
                        const u = users.find((user) => user.id === p.userId);
                        return (
                          <div
                            key={p.id}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-slate-50 px-2 py-1.5"
                          >
                            <UserAvatar name={u?.displayName || "—"} size="sm" />
                            <span className="min-w-0 truncate font-semibold text-text-primary">{u?.displayName || "Không rõ người dùng"}</span>
                            <span className="shrink-0 text-text-muted">· {p.role === "COLLABORATOR" ? "Phối hợp" : "Theo dõi"}</span>
                            {p.invitationStatus !== "ACCEPTED" && (
                              <span className="shrink-0 text-amber-700">· {p.invitationStatus === "PENDING" ? "Chờ nhận" : "Đã từ chối"}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* --- MODAL 1: CẬP NHẬT TIẾN ĐỘ & VƯỚNG MẮC (ASSIGNEE) --- */}
        {selectedSubtaskId && currentUser && subtasks.find((item) => item.id === selectedSubtaskId) && (
          <SubtaskDetailDialog
            key={selectedSubtaskId}
            task={subtasks.find((item) => item.id === selectedSubtaskId)!}
            users={users}
            currentUser={currentUser}
            isLeader={isLeader}
            onClose={() => setSelectedSubtaskId(null)}
          />
        )}
        <ConfirmDialog
          isOpen={showProgressModal}
          title="Cập nhật tiến độ"
          description="Điều chỉnh phần trăm hoàn thành và ghi rõ vướng mắc nếu có."
          confirmLabel="Lưu tiến độ"
          isLoading={isSubmittingAction}
          onConfirm={handleUpdateProgress}
          onCancel={() => setShowProgressModal(false)}
        >
          <div className="space-y-4 pt-2 text-sm">
            <div>
              <div className="flex justify-between font-semibold text-text-primary mb-1">
                <span>Tiến độ hoàn thành:</span>
                <span className="text-lg tabular-nums text-brand-700 font-bold">{progressInput}%</span>
              </div>
              <input
                type="range"
                aria-label="Tiến độ hoàn thành"
                aria-valuetext={progressInput + "%"}
                min="0"
                max="100"
                step="5"
                value={progressInput}
                onChange={(e) => setProgressInput(parseInt(e.target.value, 10))}
                className="h-11 w-full cursor-pointer accent-brand-700"
              />
            </div>

            <div className="p-3 rounded-btn border border-border bg-slate-50 space-y-2">
              <label className="flex items-center gap-2 font-semibold text-text-primary cursor-pointer">
                <input
                  type="checkbox"
                  checked={isBlockedInput}
                  onChange={(e) => setIsBlockedInput(e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-brand-700 focus:ring-brand-700"
                />
                <span className="text-danger flex items-center gap-1">
                  <AlertOctagon className="w-3.5 h-3.5" /> Báo cáo công việc đang gặp vướng mắc
                </span>
              </label>

              {isBlockedInput && (
                <Textarea
                  aria-label="Lý do vướng mắc"
                  placeholder="Ghi rõ lý do vướng mắc, đơn vị phối hợp liên quan hoặc vật tư thiết bị đang chờ..."
                  rows={2}
                  required
                  value={blockedReasonInput}
                  onChange={(e) => setBlockedReasonInput(e.target.value)}
                />
              )}
            </div>
          </div>
        </ConfirmDialog>

        {/* --- MODAL 2: NỘP BÁO CÁO KẾT QUẢ (ASSIGNEE) --- */}
        <ConfirmDialog
          isOpen={showSubmitModal}
          title="Nộp báo cáo kết quả công việc"
          description="Sau khi nộp, công việc chuyển sang Chờ duyệt. Báo cáo được gửi đến người giao việc."
          confirmLabel="Nộp duyệt kết quả"
          variant="primary"
          isLoading={isSubmittingAction}
          onConfirm={handleSubmitDeliverable}
          onCancel={() => setShowSubmitModal(false)}
          maxWidth="xl"
        >
          <fieldset disabled={isSubmittingAction} className="min-w-0 space-y-3.5 pt-1 text-xs">
            {submissionError && (
              <div role="alert" className="rounded-btn border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                <p>{submissionError}</p>
                <p className="mt-1">Nội dung và tệp đã chọn vẫn còn. Bạn có thể nộp lại sau khi xử lý lỗi.</p>
              </div>
            )}
            {/* 1. Yêu cầu sản phẩm đầu ra đã giao */}
            {task.deliverable && (
              <div className="p-3 bg-brand-50/70 border border-brand-200/80 rounded-btn space-y-1">
                <div className="flex items-center gap-1.5 font-bold text-brand-900">
                  <CheckCircle2 className="w-3.5 h-3.5 text-brand-700" />
                  <span>Yêu cầu sản phẩm đầu ra đã giao:</span>
                </div>
                <p className="text-brand-800 pl-5 leading-relaxed">{task.deliverable}</p>
              </div>
            )}

            {/* 2. Tóm tắt kết quả (Bắt buộc) */}
            <Textarea
              label="Tóm tắt kết quả hoàn thành"
              placeholder="Khái quát các nội dung chính đã hoàn thành, sản phẩm đạt được theo yêu cầu..."
              rows={3}
              required
              value={submissionSummary}
              onChange={(e) => setSubmissionSummary(e.target.value)}
            />

            {/* 3. Chi tiết kết quả & Khối lượng công việc đạt được (Tùy chọn) */}
            <Textarea
              label="Chi tiết kết quả & Số liệu cụ thể"
              placeholder="Ghi rõ các số liệu định lượng, hạng mục hoàn thành (VD: Đã khảo sát 50/50 đơn vị, biên soạn 12 chuyên đề...)"
              rows={2}
              value={submissionDetails}
              onChange={(e) => setSubmissionDetails(e.target.value)}
            />

            {/* 4. Đường dẫn tài liệu / sản phẩm trực tuyến (Tùy chọn) */}
            <div>
              <label htmlFor="submission-url" className="block text-sm font-semibold text-text-primary mb-1">
                Liên kết đến kết quả công việc (nếu có)
              </label>
              <div className="relative">
                <input
                  type="url"
                  id="submission-url"
                  placeholder="https://drive.google.com/…"
                  value={submissionDeliverableUrl}
                  onChange={(e) => setSubmissionDeliverableUrl(e.target.value)}
                  className="w-full px-3 py-2 pl-8 border border-border rounded-btn bg-surface text-base sm:text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-brand-700"
                />
                <ExternalLink className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-2.5" />
              </div>
            </div>

            {/* 5. Tự đánh giá & Kiến nghị (Tùy chọn) */}
            <Textarea
              label="Tự đánh giá & Kiến nghị, lưu ý (nếu có)"
              placeholder="Tự đánh giá mức độ hoàn thành, khó khăn còn tồn tại hoặc kiến nghị Trưởng phòng xem xét thêm..."
              rows={2}
              value={submissionNotes}
              onChange={(e) => setSubmissionNotes(e.target.value)}
            />

            {/* 6. Tệp tài liệu đính kèm kết quả (Attachments) */}
            <div className="space-y-2 pt-2 border-t border-border/80">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-semibold text-text-primary block">
                    Tệp tài liệu đính kèm kết quả
                  </span>
                  <span className="text-xs text-text-muted">
                    Hỗ trợ: PDF, Word (DOC/DOCX), Excel (XLS/XLSX), PPT, Hình ảnh (tối đa 20 MB/tệp)
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => submissionFileInputRef.current?.click()}
                  className="gap-1.5 text-xs text-brand-700 border-brand-200 hover:bg-brand-50 shrink-0"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  Chọn tệp
                </Button>
                <input
                  ref={submissionFileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length === 0) return;
                    const validFiles: File[] = [];
                    for (const f of files) {
                      const res = validateSelectedFile(f);
                      if (!res.valid) {
                        showToast(res.error || `Tệp ${f.name} không hợp lệ`, "error");
                      } else {
                        validFiles.push(f);
                      }
                    }
                    if (validFiles.length > 0) {
                      setSubmissionFiles((prev) => {
                        const next = [...prev];
                        for (const file of validFiles) {
                          if (!next.some((selected) => selected.name === file.name && selected.size === file.size && selected.lastModified === file.lastModified)) next.push(file);
                        }
                        return next;
                      });
                    }
                    e.target.value = "";
                  }}
                />
              </div>

              {/* Danh sách tệp đã chọn */}
              {submissionFiles.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {submissionFiles.map((f, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2 rounded border border-border bg-slate-50 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Paperclip className="w-3.5 h-3.5 text-brand-700 shrink-0" />
                        <span className="font-medium text-text-primary truncate">{f.name}</span>
                        <span className="text-xs text-text-muted shrink-0">
                          ({(f.size / 1024).toFixed(0)} KB)
                        </span>
                        {uploadedSubmissionFiles.current.has(f) && <span className="shrink-0 text-success">Đã tải lên</span>}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSubmissionFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-text-muted hover:text-danger p-0.5 ml-2"
                        title="Bỏ tệp này"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </fieldset>
        </ConfirmDialog>

        {review && (
          <ConfirmDialog
            isOpen
            title={review.decision === "APPROVED" ? "Duyệt báo cáo kết quả" : "Trả lại báo cáo yêu cầu bổ sung"}
            confirmLabel={review.decision === "APPROVED" ? "Duyệt hoàn thành" : "Xác nhận trả lại"}
            variant={review.decision === "RETURNED" ? "danger" : "primary"}
            isLoading={isSubmittingAction}
            onConfirm={handleReview}
            onCancel={() => setReview(null)}
            maxWidth="xl"
          >
            <div className="space-y-4">
              <section className="space-y-2 rounded-btn border border-border bg-slate-50 p-3 text-sm">
                <h4 className="font-semibold text-text-primary">Báo cáo đang xem</h4>
                <p className="text-text-secondary">
                  {users.find((user) => user.id === review.submission.submittedById)?.displayName ?? "Người nộp báo cáo"} · {formatDateTimeVN(review.submission.submittedAt)}
                </p>
                <p className="whitespace-pre-wrap break-words">{review.submission.summary}</p>
                {review.submission.details && <p className="whitespace-pre-wrap break-words">{review.submission.details}</p>}
                {review.submission.deliverableUrl && <p className="break-all">Liên kết kết quả {review.submission.deliverableUrl}</p>}
                {review.submission.notes && <p className="whitespace-pre-wrap break-words">{review.submission.notes}</p>}
                {reviewFiles.length > 0 && (
                  <ul className="space-y-1.5">
                    {reviewFiles.map((file) => (
                      <li key={file.id} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words">{file.originalName}</span>
                        <Button size="sm" variant="outline" disabled={downloadingFileId === file.id} onClick={() => void handleDownloadFile(file)}>Tải tệp</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <Textarea
                label={review.decision === "RETURNED" ? "Lý do và nội dung cần bổ sung" : "Ý kiến đánh giá (tùy chọn)"}
                rows={3}
                required={review.decision === "RETURNED"}
                value={reviewReason}
                onChange={(event) => setReviewReason(event.target.value)}
              />
            </div>
          </ConfirmDialog>
        )}

        {/* --- MODAL 4B: THU HỒI BÁO CÁO KẾT QUẢ (ASSIGNEE) --- */}
        <ConfirmDialog
          isOpen={showWithdrawModal}
          title="Thu hồi báo cáo kết quả công việc"
          description="Báo cáo kết quả đang chờ duyệt sẽ được rút lại. Công việc sẽ chuyển về trạng thái ĐANG LÀM để bạn chỉnh sửa nội dung, bổ sung tài liệu và nộp lại sau."
          confirmLabel="Xác nhận thu hồi"
          variant="danger"
          isLoading={isSubmittingAction}
          onConfirm={handleWithdrawSubmission}
          onCancel={() => {
            setShowWithdrawModal(false);
            setWithdrawReason("");
          }}
        >
          <div className="space-y-3 pt-2 text-xs">
            <Textarea
              label="Lý do thu hồi (tùy chọn)"
              placeholder="Nhập lý do rút lại báo cáo (ví dụ: cần cập nhật thêm số liệu, bổ sung tệp đính kèm mới...)"
              rows={3}
              value={withdrawReason}
              onChange={(e) => setWithdrawReason(e.target.value)}
            />
            <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
              <strong>Lưu ý:</strong> Sau khi thu hồi, Trưởng phòng sẽ nhận được thông báo về việc bạn đã rút lại báo cáo. Bạn có thể cập nhật tiến độ, chỉnh sửa tài liệu và nộp duyệt lại bất cứ lúc nào.
            </div>
          </div>
        </ConfirmDialog>

        {/* --- MODAL 5: XIN GIA HẠN THỜI HẠN (ASSIGNEE) --- */}
        <ConfirmDialog
          isOpen={showDeadlineModal}
          title="Đề nghị gia hạn thời hạn nhiệm vụ"
          description="Đề nghị sẽ được gửi tới Trưởng phòng xem xét chấp thuận hoặc từ chối."
          confirmLabel="Gửi đề nghị gia hạn"
          isLoading={isSubmittingAction}
          onConfirm={handleRequestDeadline}
          onCancel={() => setShowDeadlineModal(false)}
        >
          <div className="space-y-3 pt-2 text-xs">
            <div>
              <label className="block font-semibold text-text-primary mb-1.5">Thời hạn đề xuất mới *</label>
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <DatePicker
                  value={proposedDueDate}
                  onChange={setProposedDueDate}
                  label="Ngày đề xuất gia hạn"
                  required
                  onValidationChange={setProposedDueDateValid}
                  size="sm"
                />
                <div className="relative min-w-0">
                  <Clock className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-700" />
                  <input
                    type="time"
                    lang="vi"
                    aria-label="Giờ đề xuất gia hạn"
                    step={60}
                    value={proposedDueTime}
                    onChange={(e) => setProposedDueTime(e.target.value || "17:00")}
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-white pl-8 pr-2.5 text-xs font-medium text-text-primary shadow-sm outline-none transition hover:border-brand-300 focus:border-brand-700 focus:ring-4 focus:ring-brand-100"
                  />
                </div>
              </div>
            </div>
            <Textarea
              label="Lý do xin gia hạn"
              placeholder="Giải trình nguyên nhân cần thêm thời gian..."
              rows={2}
              required
              value={deadlineReason}
              onChange={(e) => setDeadlineReason(e.target.value)}
            />
          </div>
        </ConfirmDialog>

        {/* --- MODAL 6: PHÁT HÀNH BẢN NHÁP (MANAGER) --- */}
        <ConfirmDialog
          isOpen={showPublishModal}
          title="Phát hành và giao việc"
          description="Công việc sẽ bắt đầu được thực hiện, hạn hoàn thành có hiệu lực và tất cả người nhận sẽ được thông báo."
          confirmLabel="Phát hành & giao việc"
          variant="primary"
          isLoading={isSubmittingAction}
          onConfirm={handlePublishTask}
          onCancel={() => setShowPublishModal(false)}
        >
          <div className="space-y-2 pt-2 text-xs">
            <div className="p-3 bg-slate-50 border border-border rounded space-y-1.5">
              <div>Người nhận nhiệm vụ: <strong>{assignee?.displayName || "Chưa chọn người nhận"}</strong></div>
              <div>Hạn hoàn thành: <strong>{formatDateTimeVN(task.dueAt)}</strong></div>
            </div>
          </div>
        </ConfirmDialog>

        {/* --- MODAL 7: ĐIỀU CHỈNH NHIỆM VỤ (MANAGER) --- */}
        <ConfirmDialog
          isOpen={showManagerEditModal}
          title="Điều chỉnh thông tin nhiệm vụ sau khi giao"
          description="Trưởng phòng có quyền đổi hạn, đổi chủ trì hoặc mức độ ưu tiên. Bắt buộc nhập lý do điều chỉnh để lưu vết."
          confirmLabel="Lưu điều chỉnh"
          variant="primary"
          isLoading={isSubmittingAction}
          onConfirm={handleManagerUpdateTask}
          onCancel={() => setShowManagerEditModal(false)}
        >
          <div className="space-y-3 pt-2 text-xs">
            <div>
              <label className="block font-semibold text-text-primary mb-1.5">Thời hạn hoàn thành mới</label>
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <DatePicker
                  value={editDueDate}
                  onChange={setEditDueDate}
                  label="Ngày hoàn thành mới"
                  onValidationChange={setEditDueDateValid}
                  clearable
                  size="sm"
                />
                <div className="relative min-w-0">
                  <Clock className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-700" />
                  <input
                    type="time"
                    lang="vi"
                    aria-label="Giờ hoàn thành mới"
                    step={60}
                    value={editDueTime}
                    onChange={(e) => setEditDueTime(e.target.value || "17:00")}
                    className="h-10 w-full min-w-0 rounded-lg border border-border bg-white pl-8 pr-2.5 text-xs font-medium text-text-primary shadow-sm outline-none transition hover:border-brand-300 focus:border-brand-700 focus:ring-4 focus:ring-brand-100"
                  />
                </div>
              </div>
            </div>

            <Select
              label="Người chủ trì mới"
              value={editAssigneeId}
              onChange={(e) => setEditAssigneeId(e.target.value)}
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName} ({u.jobTitle})
                </option>
              ))}
            </Select>

            <Select
              label="Mức độ ưu tiên"
              value={editPriority}
              onChange={(e) => setEditPriority(e.target.value as TaskPriority)}
            >
              <option value="LOW">Thấp (Low)</option>
              <option value="NORMAL">Bình thường (Normal)</option>
              <option value="HIGH">Cao (High)</option>
              <option value="URGENT">Khẩn cấp (Urgent)</option>
            </Select>

            <Textarea
              label="Lý do điều chỉnh thông tin nhiệm vụ"
              placeholder="Giải trình lý do điều chỉnh hạn hoặc phân công lại..."
              rows={2}
              required
              value={managerEditReason}
              onChange={(e) => setManagerEditReason(e.target.value)}
            />
          </div>
        </ConfirmDialog>

        {/* --- MODAL 8: CHUYỂN XỬ LÝ TRỰC TIẾP (STAFF) --- */}
        <ConfirmDialog
          isOpen={showTransferModal}
          title="Chuyển xử lý công việc"
          description="Chuyên viên được chọn sẽ nhận chính công việc ngay sau khi bạn xác nhận. Nội dung và tiến độ hiện tại được giữ nguyên."
          confirmLabel="Chuyển xử lý ngay"
          isLoading={isSubmittingAction}
          onConfirm={handleTransferTask}
          onCancel={() => setShowTransferModal(false)}
        >
          <div className="space-y-3 pt-2 text-xs">
            <Select
              label="Chuyên viên nhận việc *"
              value={transferAssigneeId}
              onChange={(e) => setTransferAssigneeId(e.target.value)}
            >
              <option value="">-- Chọn chuyên viên --</option>
              {users
                .filter((u) => u.id !== currentUser?.id && u.role === "STAFF" && u.status !== "LOCKED")
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.jobTitle})
                  </option>
                ))}
            </Select>

            <Textarea
              label="Lời nhắn cho người nhận (không bắt buộc)"
              placeholder="Thông tin cần bàn giao thêm..."
              rows={2}
              value={transferNote}
              onChange={(e) => setTransferNote(e.target.value)}
            />
          </div>
        </ConfirmDialog>

        {/* --- MODAL 9: MỞ LẠI VIỆC HOÀN THÀNH (MANAGER) --- */}
        <ConfirmDialog
          isOpen={showReopenModal}
          title="Mở lại nhiệm vụ đã hoàn thành"
          description="Công việc sẽ quay trở về trạng thái ĐANG LÀM. Toàn bộ lịch sử duyệt trước đó vẫn được bảo toàn nguyên vẹn."
          confirmLabel="Xác nhận mở lại"
          variant="primary"
          isLoading={isSubmittingAction}
          onConfirm={handleReopenTask}
          onCancel={() => setShowReopenModal(false)}
        >
          <div className="space-y-3 pt-2 text-xs">
            <Textarea
              label="Lý do mở lại công việc"
              placeholder="Nêu rõ yêu cầu kiểm tra lại hoặc phát sinh công việc mới..."
              rows={2}
              required
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
            />
          </div>
        </ConfirmDialog>

        {/* --- MODAL 10: THU HỒI VÀ XÓA CÔNG VIỆC --- */}
        <ConfirmDialog
          isOpen={showCancelModal}
          title="Thu hồi và ẩn công việc này?"
          description={task.parentTaskId
            ? "Việc con này và các việc trực thuộc sẽ bị ẩn. Lịch sử xử lý được giữ lại."
            : "Công việc và toàn bộ việc con sẽ bị ẩn. Lịch sử xử lý được giữ lại. Người nhận việc cha sẽ được thông báo."}
          confirmLabel="Xác nhận thu hồi"
          variant="danger"
          isLoading={isSubmittingAction}
          onConfirm={handleCancelTask}
          onCancel={() => setShowCancelModal(false)}
        />

        <ConfirmDialog
          isOpen={showFinishModal}
          title="Lưu trữ công việc đã hoàn thành?"
          description="Công việc và các việc con sẽ được chuyển vào Kho lưu trữ ở chế độ chỉ đọc (không thể khôi phục) và sẽ không còn tính vào chỉ số KPI, Báo cáo hoặc tiến độ Dự án đang hiệu lực. Toàn bộ lịch sử xử lý và tệp đính kèm vẫn được giữ lại để tra cứu."
          confirmLabel="Xác nhận lưu trữ"
          variant="primary"
          isLoading={isSubmittingAction}
          onConfirm={handleFinishTask}
          onCancel={() => setShowFinishModal(false)}
        />

        {/* --- MODAL 11: DECIDE DEADLINE REQUEST (MANAGER) --- */}
        {activeDecideDeadline && (
          <ConfirmDialog
            isOpen={!!activeDecideDeadline}
            title={activeDecideDeadline.decision === "APPROVED" ? "Chấp thuận gia hạn thời hạn" : "Từ chối đề xuất gia hạn"}
            description="Đưa ra quyết định và ghi nhận lý do thông báo đến chuyên viên."
            confirmLabel={activeDecideDeadline.decision === "APPROVED" ? "Xác nhận gia hạn" : "Xác nhận từ chối"}
            variant={activeDecideDeadline.decision === "APPROVED" ? "primary" : "danger"}
            isLoading={isSubmittingAction}
            onConfirm={handleExecuteDecideDeadline}
            onCancel={() => setActiveDecideDeadline(null)}
          >
            <div className="space-y-3 pt-2 text-xs">
              <div className="p-2.5 bg-slate-50 border border-border rounded">
                <div>Thời hạn mới đề xuất: <strong>{formatDateTimeVN(activeDecideDeadline.req.proposedDueAt)}</strong></div>
                <div>Lý do của chuyên viên: <em>"{activeDecideDeadline.req.reason}"</em></div>
              </div>
              <Textarea
                label="Ý kiến phản hồi / Lý do quyết định"
                placeholder="Nhập nội dung phản hồi gửi đến chuyên viên..."
                rows={2}
                value={decideDeadlineReason}
                onChange={(e) => setDecideDeadlineReason(e.target.value)}
              />
            </div>
          </ConfirmDialog>
        )}

        {/* --- MODAL 12: DECIDE ASSIGNEE REQUEST (MANAGER) --- */}
        {activeDecideAssignee && (
          <ConfirmDialog
            isOpen={!!activeDecideAssignee}
            title={activeDecideAssignee.decision === "APPROVED" ? "Chấp thuận chuyển đổi chủ trì" : "Từ chối chuyển chủ trì"}
            description="Chuyển quyền phân công chủ trì cho chuyên viên đề xuất hoặc bác bỏ yêu cầu."
            confirmLabel={activeDecideAssignee.decision === "APPROVED" ? "Duyệt chuyển giao" : "Xác nhận từ chối"}
            variant={activeDecideAssignee.decision === "APPROVED" ? "primary" : "danger"}
            isLoading={isSubmittingAction}
            onConfirm={handleExecuteDecideAssignee}
            onCancel={() => setActiveDecideAssignee(null)}
          >
            <div className="space-y-3 pt-2 text-xs">
              <div className="p-2.5 bg-slate-50 border border-border rounded">
                <div>Lý do đề xuất: <em>"{activeDecideAssignee.req.reason}"</em></div>
              </div>
              <Textarea
                label="Ý kiến phản hồi (Tùy chọn)"
                placeholder="Nhập ý kiến giao việc..."
                rows={2}
                value={decideAssigneeReason}
                onChange={(e) => setDecideAssigneeReason(e.target.value)}
              />
            </div>
          </ConfirmDialog>
        )}

        {/* --- MODAL 13: TẢI LÊN TỆP MẪU MOCK --- */}
        <ConfirmDialog
          isOpen={showFileUploadModal}
          title="Tải lên tệp đính kèm nhiệm vụ"
          description="Tệp mẫu; chức năng lưu tệp sẽ kết nối R2 ở backend."
          confirmLabel="Lưu tệp đính kèm"
          isLoading={isSubmittingAction}
          onConfirm={handleUploadMockFile}
          onCancel={() => {
            setShowFileUploadModal(false);
            setSelectedUploadFile(null);
          }}
        >
          <div className="space-y-3 pt-2 text-xs">
            <div className="p-2.5 bg-blue-50 border border-blue-200 rounded text-blue-900 leading-relaxed text-xs">
              Giới hạn <strong>20 MB</strong>. Hỗ trợ: PDF, Word (DOC/DOCX), Excel (XLS/XLSX), PowerPoint (PPT/PPTX), Hình ảnh (JPG/PNG).
            </div>

            <div className="space-y-1">
              <label className="font-bold text-text-secondary">Chọn tệp từ thiết bị (Tùy chọn)</label>
              <input
                type="file"
                accept=".pdf,.docx,.xlsx,.pptx,.jpg,.jpeg,.png,.webp,.gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const v = validateSelectedFile(f);
                  if (!v.valid) {
                    showToast(v.error || "Tệp không hợp lệ", "error");
                    return;
                  }
                  setSelectedUploadFile(f);
                  setUploadFileName(f.name);
                  setUploadFileSizeMb((f.size / (1024 * 1024)).toFixed(2));
                }}
                className="w-full text-xs text-text-secondary file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-brand-50 file:text-brand-700 hover:file:bg-brand-100 cursor-pointer border border-border rounded p-1"
              />
            </div>

            <Input
              label="Tên tệp tin đính kèm"
              placeholder="Ví dụ: phu-luc-so-lieu.pdf hoặc bao-cao.docx"
              required
              value={uploadFileName}
              onChange={(e) => setUploadFileName(e.target.value)}
            />

            <Input
              label="Dung lượng mô phỏng (MB)"
              type="number"
              step="0.5"
              min="0.1"
              max="20"
              value={uploadFileSizeMb}
              onChange={(e) => setUploadFileSizeMb(e.target.value)}
              disabled={!!selectedUploadFile}
            />
          </div>
        </ConfirmDialog>

        {/* --- MODAL 15: THÊM VIỆC CON (SUBTASK) --- */}
        <ConfirmDialog
          isOpen={showAddSubtaskModal}
          title={`Thêm việc con cho [${task.code}]`}
          description="Tạo công việc con trực thuộc để phân công chi tiết. Hệ thống hỗ trợ tối đa 2 cấp việc con."
          confirmText="Tạo việc con"
          cancelText="Hủy"
          isLoading={isSubmittingAction}
          onConfirm={handleCreateSubtask}
          onClose={() => setShowAddSubtaskModal(false)}
        >
          <div className="space-y-4 pt-2 text-xs">
            <div className="space-y-1.5">
              <label className="font-bold text-text-secondary">
                Tiêu đề việc con <span className="text-danger-600">*</span>
              </label>
              <Input
                placeholder="VD: Thu thập số liệu, Thiết kế mẫu biểu..."
                value={subtaskTitle}
                onChange={(e) => setSubtaskTitle(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="font-bold text-text-secondary">
                  Người thực hiện <span className="text-danger-600">*</span>
                </label>
                <Select
                  value={subtaskAssigneeId}
                  onChange={(e) => setSubtaskAssigneeId(e.target.value)}
                >
                  {subtaskAssignees.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-text-secondary">Mức độ ưu tiên</label>
                <Select
                  value={subtaskPriority}
                  onChange={(e) => setSubtaskPriority(e.target.value as TaskPriority)}
                >
                  <option value="LOW">Thấp (LOW)</option>
                  <option value="NORMAL">Bình thường (NORMAL)</option>
                  <option value="HIGH">Cao (HIGH)</option>
                  <option value="URGENT">Khẩn cấp (URGENT)</option>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="font-bold text-text-secondary">Hạn hoàn thành</label>
                <Input
                  type="date"
                  value={subtaskDueDate}
                  onChange={(e) => setSubtaskDueDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="font-bold text-text-secondary">Giờ (HH:mm)</label>
                <Input
                  type="time"
                  disabled={!subtaskDueDate}
                  value={subtaskDueTime}
                  onChange={(e) => setSubtaskDueTime(e.target.value)}
                />
              </div>
            </div>

            {!subtaskDueDate && task.dueAt && <p className="text-sm text-text-secondary">Để trống ngày để dùng hạn của việc cha ({formatDateTimeVN(task.dueAt)}).</p>}
            {/* Warning if subtask due date exceeds parent due date */}
            {isSubtaskDueAfterParent && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>Cảnh báo hạn công việc:</strong> Thời hạn việc con (
                  {subtaskDueAtIso ? formatDateTimeVN(subtaskDueAtIso) : ""}) muộn hơn thời hạn nhiệm vụ cha (
                  {task.dueAt ? formatDateTimeVN(task.dueAt) : ""}). Vui lòng cân nhắc điều chỉnh để tránh trễ hạn nhiệm vụ tổng thể.
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="font-bold text-text-secondary">Đầu ra / Kết quả yêu cầu</label>
              <Input
                placeholder="VD: Bảng số liệu hoàn chỉnh, tệp word tổng hợp..."
                value={subtaskDeliverable}
                onChange={(e) => setSubtaskDeliverable(e.target.value)}
              />
            </div>
          </div>
        </ConfirmDialog>

        {previewFile && (
          <DocumentPreview
            file={previewFile}
            onClose={() => setPreviewFile(null)}
            onDownload={() => void handleDownloadFile(previewFile)}
            isDownloading={downloadingFileId === previewFile.id}
          />
        )}
      </div>
  );
}
