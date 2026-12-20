import type {
  AppSettings,
  ApprovalDecision,
  ApprovalQueuePage,
  ApprovalQueueQuery,
  AppError,
  Project,
  RecurrenceRule,
  RecurrenceInstance,
  CreateTaskInput,
  FileLink,
  FileObject,
  FileWithContext,
  Id,
  Notification,
  NotificationPage,
  Page,
  ProgressInput,
  ReviewDossier,
  Task,
  TaskApproval,
  TaskComment,
  TaskDeadlineRequest,
  TaskAssigneeRequest,
  TaskInvitationPreview,
  TaskEvent,
  TaskParticipant,
  TaskQuery,
  TaskSubmission,
  TaskTreeDetail,
  UpdateTaskInput,
  User,
} from "./data-contract";
import { ApiError, apiClient, type AuthenticatedUser } from "./api-client";
import type { RealtimeTaskUpdate } from "./realtime";
import { announceNotificationRead } from "./notification-read-channel";

export type RepositoryChange =
  | { type: "task-progress"; task: Task }
  | { type: "task-updated"; update: RealtimeTaskUpdate }
  | { type: "task-mutated"; taskId?: Id; taskType?: Task["type"] }
  | { type: "notifications"; action: "new" | "read" | "read-all"; notificationId?: Id }
  | { type: "files"; taskId?: Id }
  | { type: "projects"; projectId?: Id }
  | { type: "recurrence" }
  | { type: "settings" }
  | { type: "users"; userId?: Id }
  | { type: "reconnect" };

type JsonRecord = Record<string, unknown>;

const unsupported = (feature: string): never => {
  throw new ApiError("VALIDATION", `${feature} chưa được triển khai trong phạm vi P0.`);
};

function queryString(values: Record<string, string | number | boolean | null | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === "" || value === "ALL") continue;
    query.set(key, String(value));
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : "";
}

function pageQuery<T>(value: unknown): Page<T> {
  const result = value as Page<T>;
  return {
    items: Array.isArray(result?.items) ? result.items : [],
    total: Number(result?.total ?? 0),
    page: Number(result?.page ?? 1),
    pageSize: Number(result?.pageSize ?? 10),
  };
}

function asUser(value: JsonRecord): User {
  return {
    id: String(value.id),
    username: String(value.username ?? value.email ?? ""),
    email: String(value.email ?? value.username ?? ""),
    displayName: String(value.displayName ?? ""),
    role: value.role as User["role"],
    status: (value.status as User["status"]) ?? "ACTIVE",
    jobTitle: String(value.jobTitle ?? ""),
    department: typeof value.department === "string" ? value.department : undefined,
    phoneNumber: typeof value.phoneNumber === "string" ? value.phoneNumber : undefined,
    avatarUrl: typeof value.avatarUrl === "string" ? value.avatarUrl : null,
    createdAt: String(value.createdAt ?? new Date(0).toISOString()),
    lastLoginAt: typeof value.lastLoginAt === "string" ? value.lastLoginAt : null,
  };
}

function asTask(value: JsonRecord): Task {
  return {
    id: String(value.id),
    code: String(value.code ?? ""),
    type: value.type as Task["type"],
    title: String(value.title ?? ""),
    description: String(value.description ?? ""),
    deliverable: String(value.deliverable ?? ""),
    status: value.status as Task["status"],
    priority: value.priority as Task["priority"],
    progressPercent: Number(value.progressPercent ?? 0),
    createdById: String(value.createdById ?? ""),
    creatorName: typeof value.creatorName === "string" ? value.creatorName : undefined,
    assignedByName: typeof value.assignedByName === "string" ? value.assignedByName : undefined,
    assignedById: typeof value.assignedById === "string" ? value.assignedById : undefined,
    primaryAssigneeId: typeof value.primaryAssigneeId === "string" ? value.primaryAssigneeId : null,
    projectId: typeof value.projectId === "string" ? value.projectId : null,
    parentTaskId: typeof value.parentTaskId === "string" ? value.parentTaskId : null,
    assignedAt: typeof value.assignedAt === "string" ? value.assignedAt : null,
    dueAt: typeof value.dueAt === "string" ? value.dueAt : null,
    completedAt: typeof value.completedAt === "string" ? value.completedAt : null,
    approvedById: typeof value.approvedById === "string" ? value.approvedById : null,
    approvedAt: typeof value.approvedAt === "string" ? value.approvedAt : null,
    completionDueAtSnapshot: typeof value.completionDueAtSnapshot === "string" ? value.completionDueAtSnapshot : null,
    version: typeof value.version === "number" ? value.version : undefined,
    isBlocked: Boolean(value.isBlocked),
    blockedReason: typeof value.blockedReason === "string" ? value.blockedReason : null,
    createdAt: String(value.createdAt ?? new Date(0).toISOString()),
    updatedAt: String(value.updatedAt ?? value.createdAt ?? new Date(0).toISOString()),
    archivedAt: typeof value.archivedAt === "string" ? value.archivedAt : null,
  };
}

function asFile(value: JsonRecord): FileObject {
  return {
    id: String(value.id),
    originalName: String(value.originalName ?? ""),
    mimeType: String(value.mimeType ?? "application/octet-stream"),
    sizeBytes: Number(value.sizeBytes ?? 0),
    uploadedById: String(value.uploadedById ?? ""),
    createdAt: String(value.createdAt ?? new Date(0).toISOString()),
    status: value.status as FileObject["status"],
  };
}

function fileEntityType(entityType: FileLink["entityType"]): "TASK" | "COMMENT" {
  if (entityType === "TASK" || entityType === "COMMENT") return entityType;
  return unsupported("Đính kèm vào submission");
}

export class HttpRepository {
  private listeners = new Set<(change?: RepositoryChange) => void>();
  private submissionTaskIds = new Map<Id, Id>();
  private submissionFileIds = new Map<Id, Id[]>();
  private latestTaskDetails = new Map<Id, { detail: JsonRecord; expiresAt: number }>();
  private taskDetailsInFlight = new Map<Id, Promise<JsonRecord>>();
  private identity: AuthenticatedUser | null = null;
  private dataGeneration = 0;
  private participantsCache: { userId: Id; expiresAt: number; items: TaskParticipant[] } | null = null;
  private participantsInFlight: { userId: Id; promise: Promise<TaskParticipant[]> } | null = null;
  private usersCache: { userId: Id; expiresAt: number; items: User[] } | null = null;
  private usersInFlight: { userId: Id; promise: Promise<User[]> } | null = null;
  private projectOptionsCache: { userId: Id; expiresAt: number; items: Project[] } | null = null;
  private projectOptionsInFlight: { userId: Id; promise: Promise<Project[]> } | null = null;

  setIdentity(user: AuthenticatedUser | null): void {
    if (this.identity?.id !== user?.id) {
      this.participantsCache = null;
      this.participantsInFlight = null;
      this.usersCache = null;
      this.usersInFlight = null;
      this.projectOptionsCache = null;
      this.projectOptionsInFlight = null;
      this.latestTaskDetails.clear();
      this.taskDetailsInFlight.clear();
    }
    this.identity = user;
  }

  subscribe(listener: (change?: RepositoryChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyDataChanged(change?: RepositoryChange): void {
    this.dataGeneration += 1;
    if (!change || (change.type !== "notifications" && change.type !== "settings" && change.type !== "users")) {
      this.participantsCache = null;
      if (change?.type === "task-mutated" && change.taskId) {
        this.latestTaskDetails.delete(change.taskId);
      } else if (change?.type === "task-updated" && change.update.entityId) {
        this.latestTaskDetails.delete(change.update.entityId);
      } else if (change?.type === "task-progress") {
        this.latestTaskDetails.delete(change.task.id);
      } else if (change?.type === "files" && change.taskId) {
        this.latestTaskDetails.delete(change.taskId);
      } else {
        this.latestTaskDetails.clear();
      }
    }
    if (!change || change.type === "users" || change.type === "reconnect") {
      this.usersCache = null;
    }
    if (!change || change.type === "projects" || change.type === "reconnect") {
      this.projectOptionsCache = null;
    }
    this.listeners.forEach((listener) => listener(change));
  }

  private changed<T>(value: T, change?: RepositoryChange): T {
    this.notifyDataChanged(change);
    return value;
  }

  async queryTasks(query: Partial<TaskQuery> = {}, signal?: AbortSignal): Promise<Page<Task>> {
    const values = {
      scope: query.scope,
      type: query.type,
      status: query.status,
      priority: query.priority,
      projectId: query.projectId,
      projectWork: query.projectWork,
      primaryAssigneeId: query.primaryAssigneeId,
      search: query.search?.trim(),
      dueFrom: query.dueFrom,
      dueTo: query.dueTo,
      isOverdue: query.isOverdue,
      activeOnly: query.activeOnly,
      archived: query.archived,
      sortBy: query.sortBy,
      sortDirection: query.sortDirection,
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 10,
    };
    const page = await apiClient.request<Page<JsonRecord>>(`/tasks${queryString(values)}`, { signal });
    return { ...pageQuery(page), items: page.items.map((item) => asTask(item)) };
  }

  async getAllTasks(): Promise<Task[]> {
    return this.allPages<Task>("/tasks", {}, asTask);
  }

  async queryAllTasks(query: Partial<TaskQuery> = {}, signal?: AbortSignal): Promise<Task[]> {
    const first = await this.queryTasks({ ...query, page: 1, pageSize: 100 }, signal);
    const pages = Math.ceil(first.total / 100);
    if (pages <= 1) return first.items;
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => this.queryTasks({ ...query, page: index + 2, pageSize: 100 }, signal)));
    return [...first.items, ...rest.flatMap((page) => page.items)];
  }

  async queryReportTasks(query: Record<string, string | number | boolean | null | undefined> = {}, signal?: AbortSignal): Promise<Task[]> {
    return this.allPages<Task>("/reports/tasks", { ...query, pageSize: 100 }, asTask, signal);
  }

  async getReportKpi(query: Record<string, string | number | boolean | null | undefined> = {}, signal?: AbortSignal): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>(`/reports/kpi${queryString(query)}`, { signal });
  }

  async exportReport(query: Record<string, string | number | boolean | null | undefined>, format: "CSV" | "XLSX" = "CSV") {
    return apiClient.requestBlob(`/reports/tasks/export${queryString({ ...query, format })}`);
  }

  async getParticipantsForTasks(taskIds: Id[], signal?: AbortSignal): Promise<TaskParticipant[]> {
    const uniqueIds = Array.from(new Set(taskIds.filter(Boolean)));
    if (uniqueIds.length === 0) return [];
    const userId = this.identity?.id;
    if (userId && this.participantsCache?.userId === userId && this.participantsCache.expiresAt > Date.now()) {
      const taskIdSet = new Set(uniqueIds);
      return this.participantsCache.items.filter((participant) => taskIdSet.has(participant.taskId));
    }
    const chunks: Id[][] = [];
    for (let index = 0; index < uniqueIds.length; index += 100) {
      chunks.push(uniqueIds.slice(index, index + 100));
    }
    const batches = await Promise.all(
      chunks.map((chunk) =>
        apiClient.request<TaskParticipant[]>(`/tasks/participants${queryString({ taskIds: chunk.join(",") })}`, { signal }),
      ),
    );
    return batches.flat();
  }

  async getTasks(): Promise<Task[]> {
    return this.getAllTasks();
  }

  async getTaskDetail(id: Id, forceFresh = false): Promise<JsonRecord> {
    if (!forceFresh) {
      const cached = this.latestTaskDetails.get(id);
      if (cached && cached.expiresAt > Date.now()) return cached.detail;
    }
    const inFlight = this.taskDetailsInFlight.get(id);
    if (inFlight) return inFlight;
    const generation = this.dataGeneration;
    const request = apiClient
      .request<JsonRecord>(`/tasks/${encodeURIComponent(id)}`)
      .then((detail) => {
        if (this.dataGeneration === generation) {
          this.latestTaskDetails.set(id, { detail, expiresAt: Date.now() + 2_000 });
        }
        return detail;
      })
      .finally(() => {
        this.taskDetailsInFlight.delete(id);
      });
    this.taskDetailsInFlight.set(id, request);
    return request;
  }

  async getTaskById(id: Id): Promise<Task | null> {
    const detail = await this.getTaskDetail(id);
    return detail.task ? asTask(detail.task as JsonRecord) : null;
  }

  async getTaskTree(id: Id, _viewer: User): Promise<TaskTreeDetail> {
    const detail = await this.getTaskDetail(id, true);
    return {
      foundTask: detail.task ? asTask(detail.task as JsonRecord) : null,
      parts: Array.isArray(detail.participants) ? detail.participants as TaskParticipant[] : [],
      subtasks: Array.isArray(detail.subtasks) ? detail.subtasks.map(asTask) : [],
      parentTask: detail.parentTask ? asTask(detail.parentTask as JsonRecord) : null,
      canCreateSubtask: detail.canCreateSubtask === true,
      subtaskAssigneeIds: Array.isArray(detail.subtaskAssigneeIds)
        ? detail.subtaskAssigneeIds.filter((value): value is string => typeof value === "string")
        : [],
      files: Array.isArray(detail.files) ? (detail.files as JsonRecord[]).map(asFile) : undefined,
      fileLinks: Array.isArray(detail.fileLinks) ? detail.fileLinks as FileLink[] : undefined,
    };
  }

  async getUsers(): Promise<User[]> {
    const userId = this.identity?.id;
    if (userId && this.usersCache?.userId === userId && this.usersCache.expiresAt > Date.now()) {
      return this.usersCache.items;
    }
    if (userId && this.usersInFlight?.userId === userId) {
      return this.usersInFlight.promise;
    }
    const generation = this.dataGeneration;
    const promise = this.allPages<JsonRecord>("/users", {}, (row) => row)
      .then((rows) => {
        const mapped = rows.map(asUser);
        if (userId && this.identity?.id === userId && this.dataGeneration === generation) {
          this.usersCache = { userId, expiresAt: Date.now() + 30_000, items: mapped };
        }
        return mapped;
      })
      .finally(() => {
        if (this.usersInFlight?.promise === promise) this.usersInFlight = null;
      });
    if (userId) this.usersInFlight = { userId, promise };
    return promise;
  }

  async getUserById(id: Id): Promise<User | null> {
    const user = await apiClient.request<JsonRecord>(`/users/${encodeURIComponent(id)}`);
    return asUser(user);
  }

  async getParticipants(taskId?: Id): Promise<TaskParticipant[]> {
    if (taskId) {
      const detail = await this.getTaskDetail(taskId);
      return Array.isArray(detail.participants) ? detail.participants as TaskParticipant[] : [];
    }
    const userId = this.identity?.id;
    if (!userId) return [];
    if (this.participantsCache?.userId === userId && this.participantsCache.expiresAt > Date.now()) {
      return this.participantsCache.items;
    }
    if (this.participantsInFlight?.userId === userId) return this.participantsInFlight.promise;

    const generation = this.dataGeneration;
    let request: Promise<TaskParticipant[]>;
    request = apiClient
      .request<TaskParticipant[]>('/tasks/participants')
      .then((items) => {
        const participants = Array.isArray(items) ? items : [];
        if (this.identity?.id === userId && this.dataGeneration === generation) {
          this.participantsCache = {
            userId,
            expiresAt: Date.now() + 15_000,
            items: participants,
          };
        }
        return participants;
      })
      .finally(() => {
        if (this.participantsInFlight?.promise === request) this.participantsInFlight = null;
      });
    this.participantsInFlight = { userId, promise: request };
    return request;
  }

  async getPendingInvitations(): Promise<TaskInvitationPreview[]> {
    return apiClient.request<TaskInvitationPreview[]>('/tasks/invitations');
  }

  async getProjects(summary = false): Promise<Project[]> {
    if (summary) return apiClient.request<Project[]>('/projects');
    const userId = this.identity?.id;
    if (userId && this.projectOptionsCache?.userId === userId && this.projectOptionsCache.expiresAt > Date.now()) {
      return this.projectOptionsCache.items;
    }
    if (userId && this.projectOptionsInFlight?.userId === userId) {
      return this.projectOptionsInFlight.promise;
    }
    const generation = this.dataGeneration;
    const promise = apiClient
      .request<Project[]>('/projects?view=options')
      .then((items) => {
        if (userId && this.identity?.id === userId && this.dataGeneration === generation) {
          this.projectOptionsCache = { userId, expiresAt: Date.now() + 30_000, items };
        }
        return items;
      })
      .finally(() => {
        if (this.projectOptionsInFlight?.promise === promise) this.projectOptionsInFlight = null;
      });
    if (userId) this.projectOptionsInFlight = { userId, promise };
    return promise;
  }

  async getProjectById(id: Id, summary = false): Promise<Project | null> {
    return apiClient.request<Project>(`/projects/${encodeURIComponent(id)}${summary ? "" : "?view=options"}`).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    });
  }

  async createProject(input: Omit<Project, 'id' | 'createdAt'>): Promise<Project> {
    const { name, description, startAt, endAt } = input;
    const created = await apiClient.request<Project>('/projects', { method: 'POST', body: JSON.stringify({ name, description, startAt, endAt }) });
    return this.changed(created, { type: "projects", projectId: created.id });
  }

  async updateProject(id: Id, updates: Partial<Omit<Project, 'id' | 'createdAt'>>): Promise<Project> {
    const updated = await apiClient.request<Project>(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(updates) });
    return this.changed(updated, { type: "projects", projectId: id });
  }

  async getEvents(taskId?: Id): Promise<TaskEvent[]> {
    if (!taskId) return [];
    return this.allPages<TaskEvent>(`/tasks/${encodeURIComponent(taskId)}/events`, {}, (event) => event as unknown as TaskEvent);
  }

  async getComments(taskId: Id): Promise<TaskComment[]> {
    return this.allPages<TaskComment>(`/tasks/${encodeURIComponent(taskId)}/comments`, {}, (comment) => comment as unknown as TaskComment);
  }

  async addComment(taskId: Id, body: string, _authorId: Id): Promise<TaskComment> {
    const result = await apiClient.request<TaskComment>(`/tasks/${encodeURIComponent(taskId)}/comments`, {
      method: "POST", body: JSON.stringify({ body }),
    });
    return this.changed(result, { type: "task-mutated", taskId });
  }

  async getSubmissions(taskId?: Id, knownTaskType?: Task["type"]): Promise<TaskSubmission[]> {
    if (taskId) {
      if (knownTaskType && knownTaskType !== 'OFFICIAL') return [];
      if (!knownTaskType) {
        const task = await this.getTaskById(taskId);
        if (!task || task.type !== 'OFFICIAL') return [];
      }
    }
    const tasks = taskId ? [{ id: taskId }] : (await this.getAllTasks()).filter((task) => task.type === 'OFFICIAL');
    const batches = await this.withConcurrency(tasks, 8, async (task) => {
      const items = await this.allPages<TaskSubmission>(`/tasks/${encodeURIComponent(task.id)}/submissions`, {}, (submission) => submission as unknown as TaskSubmission);
      for (const item of items) {
        this.submissionTaskIds.set(item.id, task.id);
        this.submissionFileIds.set(item.id, item.fileIds ?? []);
      }
      return items;
    });
    return batches.flat().sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt));
  }

  async addSubmission(taskId: Id, input: { summary: string; details?: string | null; deliverableUrl?: string | null; notes?: string | null; fileIds?: Id[] }, _submittedById: Id): Promise<TaskSubmission> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/submissions`, {
      method: "POST",
      body: JSON.stringify({ summary: input.summary, details: input.details ?? null, deliverableUrl: input.deliverableUrl ?? null, notes: input.notes ?? null, fileIds: input.fileIds ?? [] }),
    });
    const submission = (result.submission ?? result) as TaskSubmission;
    this.submissionTaskIds.set(submission.id, taskId);
    return this.changed(submission, { type: "task-mutated", taskId, taskType: "OFFICIAL" });
  }

  async getApprovals(taskId?: Id, knownTaskType?: Task["type"]): Promise<TaskApproval[]> {
    if (taskId) {
      if (knownTaskType && knownTaskType !== 'OFFICIAL') return [];
      if (!knownTaskType) {
        const task = await this.getTaskById(taskId);
        if (!task || task.type !== 'OFFICIAL') return [];
      }
    }
    const tasks = taskId ? [{ id: taskId }] : (await this.getAllTasks()).filter((task) => task.type === 'OFFICIAL');
    const batches = await this.withConcurrency(tasks, 8, async (task) =>
      this.allPages<TaskApproval>(`/tasks/${encodeURIComponent(task.id)}/approvals`, {}, (approval) => approval as unknown as TaskApproval),
    );
    return batches.flat().sort((a, b) => Date.parse(b.decidedAt) - Date.parse(a.decidedAt));
  }

  async queryApprovalQueue(query: ApprovalQueueQuery, _viewer: User): Promise<ApprovalQueuePage> {
    return apiClient.request(`/tasks/approval-queue${queryString({ ...query })}`);
  }

  async getReviewDossier(taskId: Id, submissionId: Id, _viewer: User): Promise<ReviewDossier> {
    return apiClient.request(`/tasks/${encodeURIComponent(taskId)}/review-dossier/${encodeURIComponent(submissionId)}`);
  }

  async decideApproval(submissionId: Id, decision: ApprovalDecision, reason: string | null, _decidedById: Id, knownTaskId?: Id): Promise<TaskApproval> {
    let taskId = knownTaskId ?? this.submissionTaskIds.get(submissionId);
    if (!taskId) {
      const submissions = await this.getSubmissions();
      taskId = this.submissionTaskIds.get(submissionId) ?? submissions.find((item) => item.id === submissionId)?.taskId;
    }
    if (!taskId) throw new ApiError("NOT_FOUND", "Không tìm thấy công việc của kết quả cần duyệt.", undefined, 404);
    const endpoint = decision === "APPROVED" ? "approve" : "return";
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/${endpoint}`, {
      method: "POST", body: JSON.stringify({ submissionId, ...(reason ? { reason } : {}) }),
    });
    return this.changed((result.approval ?? result) as TaskApproval, { type: "task-mutated", taskId, taskType: "OFFICIAL" });
  }

  async withdrawSubmission(taskId: Id, _actorId: Id, reason?: string | null, knownSubmissionId?: Id): Promise<Task> {
    let submissionId = knownSubmissionId;
    if (!submissionId) {
      const submissions = await this.getSubmissions(taskId, "OFFICIAL");
      submissionId = submissions.find((item) => item.status === "PENDING")?.id;
    }
    if (!submissionId) throw new ApiError("CONFLICT", "Không còn kết quả đang chờ để thu hồi.", undefined, 409);
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/submissions/${encodeURIComponent(submissionId)}/withdraw`, {
      method: "POST", body: JSON.stringify(reason ? { reason } : {}),
    });
    return this.changed(asTask((result.task ?? result) as JsonRecord), { type: "task-mutated", taskId, taskType: "OFFICIAL" });
  }

  async getDeadlineRequests(taskId?: Id): Promise<TaskDeadlineRequest[]> {
    if (taskId) return apiClient.request<TaskDeadlineRequest[]>(`/tasks/${encodeURIComponent(taskId)}/deadline-requests`);
    const tasks = await this.getAllTasks();
    const results = await this.withConcurrency(tasks.filter((task) => task.type === 'OFFICIAL'), 8, (task) =>
      apiClient.request<TaskDeadlineRequest[]>(`/tasks/${encodeURIComponent(task.id)}/deadline-requests`),
    );
    return results.flat();
  }

  async getAssigneeRequests(taskId?: Id): Promise<TaskAssigneeRequest[]> {
    if (taskId) return apiClient.request(`/tasks/${encodeURIComponent(taskId)}/assignee-requests`);
    const tasks = await this.getAllTasks();
    const results = await this.withConcurrency(tasks.filter((task) => task.type === 'OFFICIAL'), 8, (task) =>
      apiClient.request<TaskAssigneeRequest[]>(`/tasks/${encodeURIComponent(task.id)}/assignee-requests`),
    );
    return results.flat();
  }

  async getDashboardStats(scope: "DEPT" | "STAFF", signal?: AbortSignal): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>(`/dashboard/stats${queryString({ scope })}`, { signal });
  }

  async getKpiReport(query: Record<string, string | number | boolean | undefined> = {}, signal?: AbortSignal): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>(`/reports/kpi${queryString(query)}`, { signal });
  }

  async getReportTasks(query: Record<string, string | number | boolean | undefined> = {}, signal?: AbortSignal): Promise<Page<Task>> {
    const page = await apiClient.request<Page<JsonRecord>>(`/reports/tasks${queryString(query)}`, { signal });
    return { ...pageQuery(page), items: page.items.map((item) => asTask(item)) };
  }

  async getAllReportTasks(query: Record<string, string | number | boolean | undefined> = {}, signal?: AbortSignal): Promise<Task[]> {
    const first = await this.getReportTasks({ ...query, page: 1, pageSize: 100 }, signal);
    const pages = Math.ceil(first.total / 100);
    if (pages <= 1) return first.items;
    const rest = await Promise.all(Array.from({ length: pages - 1 }, (_, index) => this.getReportTasks({ ...query, page: index + 2, pageSize: 100 }, signal)));
    return [...first.items, ...rest.flatMap((page) => page.items)];
  }

  async exportReportTasks(query: Record<string, string | number | boolean | undefined> = {}): Promise<{ blob: Blob; filename: string | null }> {
    return apiClient.requestBlob(`/reports/tasks/export${queryString(query)}`);
  }

  async getWorkload(userId: Id, query: Record<string, string | undefined> = {}, signal?: AbortSignal): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>(`/users/${encodeURIComponent(userId)}/workload${queryString(query)}`, { signal });
  }

  async getWorkloads(signal?: AbortSignal): Promise<JsonRecord[]> {
    return apiClient.request<JsonRecord[]>("/users/workloads", { signal });
  }

  async getCalendarTasks(from: string, to: string, signal?: AbortSignal): Promise<Task[]> {
    const rows = await apiClient.request<JsonRecord[]>(`/calendar${queryString({ from, to })}`, { signal });
    return Array.isArray(rows) ? rows.map(asTask) : [];
  }

  async completeTask(taskId: Id, _actorId?: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/complete`, { method: "POST" });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async createTask(input: CreateTaskInput & { isDraft?: boolean }, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>("/tasks", {
      method: "POST",
      body: JSON.stringify({
        type: input.type,
        title: input.title,
        description: input.description,
        deliverable: input.deliverable,
        priority: input.priority,
        ...(input.type === 'PERSONAL' ? {} : { primaryAssigneeId: input.primaryAssigneeId }),
        collaboratorIds: input.collaboratorIds,
        watcherIds: input.watcherIds,
        ...(input.dueAt ? { dueAt: input.dueAt } : {}),
      }),
    });
    const draft = asTask(result);
    if (input.type !== 'OFFICIAL') return this.changed(draft, { type: "task-mutated", taskId: draft.id, taskType: draft.type });
    if (input.isDraft) return this.changed(draft, { type: "task-mutated", taskId: draft.id, taskType: draft.type });

    const published = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(draft.id)}/publish`, {
      method: "POST",
    });
    return this.changed(asTask(published), { type: "task-mutated", taskId: draft.id, taskType: "OFFICIAL" });
  }

  async createAssignment(
    input: {
      title: string;
      description?: string;
      deliverable?: string;
      priority: Task['priority'];
      assigneeIds: Id[];
      dueAt: string;
      projectId?: Id | null;
    },
  ): Promise<Task> {
    const result = await apiClient.request<JsonRecord>('/tasks/assign', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId: task.id, taskType: task.type });
  }

  async updateTask(id: Id, input: UpdateTaskInput, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId: id, taskType: task.type });
  }

  async publishTask(taskId: Id, _actorId: Id): Promise<Task> {
    const path = `/tasks/${encodeURIComponent(taskId)}/publish`;
    try {
      const result = await apiClient.request<JsonRecord>(path, { method: "POST" });
      return this.changed(asTask(result), { type: "task-mutated", taskId, taskType: "OFFICIAL" });
    } catch (firstError) {
      if (!this.mayHaveCommitted(firstError)) throw firstError;

      const persisted = await this.readTaskAfterPublishFailure(taskId);
      if (persisted?.status && persisted.status !== "DRAFT") return this.changed(persisted, { type: "task-mutated", taskId, taskType: persisted.type });

      try {
        const result = await apiClient.request<JsonRecord>(path, { method: "POST" });
        return this.changed(asTask(result), { type: "task-mutated", taskId, taskType: "OFFICIAL" });
      } catch (retryError) {
        const finalState = await this.readTaskAfterPublishFailure(taskId);
        if (finalState?.status && finalState.status !== "DRAFT") return this.changed(finalState, { type: "task-mutated", taskId, taskType: finalState.type });
        throw retryError;
      }
    }
  }

  private mayHaveCommitted(error: unknown): boolean {
    return error instanceof ApiError &&
      (error.code === "NETWORK_ERROR" || (error.status ?? 0) >= 500);
  }

  private async readTaskAfterPublishFailure(taskId: Id): Promise<Task | null> {
    try {
      const detail = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}`);
      return detail.task ? asTask(detail.task as JsonRecord) : null;
    } catch {
      return null;
    }
  }

  async startTask(taskId: Id, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/start`, { method: "POST" });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async updateTaskProgress(taskId: Id, input: ProgressInput, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/progress`, { method: "POST", body: JSON.stringify(input) });
    const task = asTask(result);
    this.notifyDataChanged({ type: "task-progress", task });
    return task;
  }

  async changeTaskStatus(taskId: Id, nextStatus: Task["status"], actorId: Id, _note?: string): Promise<Task> {
    if (nextStatus === "IN_PROGRESS") return this.startTask(taskId, actorId);
    if (nextStatus === "CANCELLED") {
      const task = await this.getTaskById(taskId);
      if (!task) throw new ApiError("NOT_FOUND", "Không tìm thấy công việc.", undefined, 404);
      await this.cancelTask(taskId, actorId);
      // Preserve the legacy method's return type; the task itself is deleted by the API.
      return { ...task, status: "CANCELLED" };
    }
    if (nextStatus === "DONE") {
      const task = await this.getTaskById(taskId);
      if (task?.type !== 'OFFICIAL') {
        const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/complete`, { method: 'POST' });
        const completed = asTask(result);
        return this.changed(completed, { type: "task-mutated", taskId, taskType: completed.type });
      }
    }
    if (nextStatus === "DONE") return unsupported("Hoàn tất trực tiếp công việc OFFICIAL; cần nộp kết quả để duyệt");
    if (nextStatus === "IN_REVIEW") return unsupported("Chuyển sang chờ duyệt; hãy nộp kết quả");
    const task = await this.getTaskById(taskId);
    if (!task) throw new ApiError("NOT_FOUND", "Không tìm thấy công việc.", undefined, 404);
    return this.updateTaskProgress(taskId, { progressPercent: nextStatus === "TODO" ? 0 : task.progressPercent, isBlocked: task.isBlocked, blockedReason: task.blockedReason }, actorId);
  }

  async managerUpdateTaskDetails(taskId: Id, updates: { dueAt?: string | null; primaryAssigneeId?: Id | null; priority?: Task["priority"] }, reason: string, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/adjust`, {
      method: "POST", body: JSON.stringify({ ...updates, reason }),
    });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async cancelTask(taskId: Id, _actorId: Id): Promise<void> {
    await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST", body: JSON.stringify({}) });
    this.changed(undefined, { type: "task-mutated", taskId });
  }

  async recallTask(taskId: Id, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/recall`, { method: "POST" });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async finishTask(taskId: Id, _actorId: Id): Promise<void> {
    await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/finish`, { method: "POST" });
    this.changed(undefined, { type: "task-mutated", taskId });
  }

  async archiveTask(taskId: Id, _actorId: Id): Promise<void> {
    await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/archive`, { method: "POST" });
    this.changed(undefined, { type: "task-mutated", taskId });
  }

  async reopenTask(taskId: Id, reason: string, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/reopen`, { method: "POST", body: JSON.stringify({ reason }) });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async getUnreadNotificationCount(signal?: AbortSignal): Promise<number> {
    const response = await apiClient.request<{ count?: number }>("/notifications/unread-count", { signal });
    return Number(response?.count ?? 0);
  }

  async queryNotifications(query: { limit: number; unreadOnly?: boolean; before?: string }, signal?: AbortSignal): Promise<NotificationPage> {
    const response = await apiClient.request<JsonRecord>(`/notifications${queryString(query)}`, { signal });
    const items = Array.isArray(response.items) ? response.items as JsonRecord[] : [];
    const notifications = items.map((item): Notification => ({
      id: String(item.id),
      recipientId: this.identity?.id ?? "",
      type: item.type as Notification["type"],
      title: String(item.title ?? ""),
      body: String(item.body ?? ""),
      entityType: "TASK",
      entityId: String(item.taskId ?? (item.task as JsonRecord | undefined)?.id ?? ""),
      isOverdueDigest: item.isOverdueDigest === true,
      hasPendingInvitation: item.hasPendingInvitation === true,
      createdAt: String(item.createdAt ?? new Date(0).toISOString()),
      readAt: typeof item.readAt === "string" ? item.readAt : null,
    }));
    return {
      items: notifications,
      unreadCount: Number(response.unreadCount ?? 0),
      nextCursor: typeof response.nextCursor === "string" ? response.nextCursor : null,
    };
  }

  async markNotificationAsRead(id: Id): Promise<Notification> {
    const recipientId = this.identity?.id;
    const result = await apiClient.request<JsonRecord>(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
    announceNotificationRead(recipientId);
    return this.changed({
      id: String(result.id), recipientId: this.identity?.id ?? "", type: "TASK_UPDATED",
      title: "", body: "", entityType: "TASK", entityId: "", createdAt: new Date(0).toISOString(),
      readAt: typeof result.readAt === "string" ? result.readAt : null,
    }, { type: "notifications", action: "read", notificationId: id });
  }

  async markAllNotificationsAsRead(_recipientId?: Id): Promise<void> {
    const recipientId = this.identity?.id;
    await apiClient.request("/notifications/read-all", { method: "POST" });
    announceNotificationRead(recipientId);
    this.notifyDataChanged({ type: "notifications", action: "read-all" });
  }

  async queryFiles(
    query: { page?: number; pageSize?: number; search?: string; entityType?: FileLink["entityType"]; includeContext?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<Page<FileWithContext>> {
    const page = await apiClient.request<Page<JsonRecord>>(
      `/files${queryString({
        page: query.page ?? 1,
        pageSize: query.pageSize ?? 20,
        search: query.search?.trim(),
        entityType: query.entityType,
        includeContext: query.includeContext ?? true,
      })}`,
      { signal },
    );
    const normalized = pageQuery<JsonRecord>(page);
    return {
      ...normalized,
      items: normalized.items.map((item) => {
        const taskRaw = item.task && typeof item.task === "object" ? (item.task as JsonRecord) : null;
        return {
          ...asFile(item),
          linkId: typeof item.linkId === "string" ? item.linkId : undefined,
          entityType: (item.entityType as FileLink["entityType"] | undefined),
          entityId: typeof item.entityId === "string" ? item.entityId : undefined,
          task: taskRaw
            ? {
                id: String(taskRaw.id),
                code: String(taskRaw.code ?? ""),
                title: String(taskRaw.title ?? ""),
                status: typeof taskRaw.status === "string" ? (taskRaw.status as Task["status"]) : undefined,
                archivedAt: typeof taskRaw.archivedAt === "string" ? taskRaw.archivedAt : null,
              }
            : null,
          submissionStatus:
            typeof item.submissionStatus === "string"
              ? (item.submissionStatus as FileWithContext["submissionStatus"])
              : null,
        };
      }),
    };
  }

  async getFiles(): Promise<FileObject[]> {
    return this.allPages<JsonRecord>("/files", {}, (item) => item).then((items) => items.map(asFile));
  }

  async getFileLinks(entityType?: FileLink["entityType"], entityId?: Id): Promise<FileLink[]> {
    if (entityType && entityId) {
      if (entityType === "SUBMISSION") {
        let fileIds = this.submissionFileIds.get(entityId);
        if (!fileIds) {
          const submissions = await this.getSubmissions();
          fileIds = this.submissionFileIds.get(entityId) ?? submissions.find((item) => item.id === entityId)?.fileIds ?? [];
        }
        return fileIds.map((fileId) => ({ id: `api:SUBMISSION:${entityId}:${fileId}`, fileId, entityType: "SUBMISSION" as const, entityId }));
      }
      const targetType = fileEntityType(entityType);
      const page = await apiClient.request<Page<JsonRecord>>(`/files${queryString({ entityType: targetType, entityId, page: 1, pageSize: 100 })}`);
      return pageQuery<JsonRecord>(page).items.map((file) => {
        const fileId = String(file.id);
        return { id: `api:${targetType}:${entityId}:${fileId}`, fileId, entityType: targetType, entityId };
      });
    }
    const tasks = await this.getAllTasks();
    const details = await this.withConcurrency(tasks, 8, async (task) => {
      const [taskLinks, submissions, comments] = await Promise.all([
        this.getFileLinks("TASK", task.id),
        this.getSubmissions(task.id),
        this.getComments(task.id),
      ]);
      const commentLinks = await this.withConcurrency(comments, 8, (comment) => this.getFileLinks("COMMENT", comment.id));
      return { taskLinks, submissions, commentLinks: commentLinks.flat() };
    });
    const links: FileLink[] = details.flatMap(({ taskLinks, submissions, commentLinks }) => {
      const submissionLinks: FileLink[] = [];
      for (const submission of submissions) {
        for (const fileId of submission.fileIds ?? []) {
          submissionLinks.push({ id: `api:SUBMISSION:${submission.id}:${fileId}`, fileId, entityType: "SUBMISSION", entityId: submission.id });
        }
      }
      return [...taskLinks, ...submissionLinks, ...commentLinks];
    });
    return links;
  }

  async uploadFile(file: File, entityType: "TASK" | "COMMENT", entityId: Id, options?: { silent?: boolean }): Promise<FileObject> {
    const ticket = await apiClient.request<JsonRecord>("/files/upload-url", {
      method: "POST", body: JSON.stringify({ originalName: file.name, mimeType: file.type, sizeBytes: file.size, entityType, entityId }),
    });
    try {
      const headers = new Headers(ticket.requiredHeaders as HeadersInit | undefined);
      const upload = await fetch(String(ticket.uploadUrl), { method: "PUT", headers, body: file });
      if (!upload.ok) throw new ApiError("NETWORK_ERROR", `Tải tệp lên kho lưu trữ thất bại (HTTP ${upload.status}).`, undefined, upload.status);
      const result = await apiClient.request<JsonRecord>("/files/complete", {
        method: "POST", body: JSON.stringify({ fileId: ticket.fileId }),
      });
      const uploaded = asFile(result);
      if (options?.silent) return uploaded;
      return this.changed(uploaded, { type: "files", taskId: entityType === "TASK" ? entityId : undefined });
    } catch (error) {
      try { await apiClient.request(`/files/${encodeURIComponent(String(ticket.fileId))}`, { method: "DELETE" }); } catch { /* Keep the original upload failure. */ }
      throw error;
    }
  }

  async getDownloadUrl(fileId: Id, signal?: AbortSignal): Promise<string> {
    const ticket = await apiClient.request<JsonRecord>(`/files/${encodeURIComponent(fileId)}/download-url`, { signal });
    return String(ticket.downloadUrl);
  }

  async getPreviewUrl(fileId: Id, signal?: AbortSignal): Promise<string> {
    const ticket = await apiClient.request<JsonRecord>(`/files/${encodeURIComponent(fileId)}/preview-url`, { signal });
    return String(ticket.previewUrl);
  }

  async deleteFile(fileId: Id, _actorId: Id): Promise<void> {
    await apiClient.request(`/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
    this.notifyDataChanged({ type: "files" });
  }

  async createFileLink(fileId: Id, entityType: FileLink["entityType"], entityId: Id): Promise<FileLink> {
    if (entityType !== "TASK" && entityType !== "COMMENT") return unsupported("Liên kết tệp này");
    // The API creates the entity link with the signed upload ticket.
    return { id: `api:${entityType}:${entityId}:${fileId}`, fileId, entityType, entityId };
  }

  async getSettings(signal?: AbortSignal): Promise<AppSettings> {
    return apiClient.request<AppSettings>("/settings", { signal });
  }

  async updateSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
    const result = await apiClient.request<AppSettings>("/settings", { method: "PATCH", body: JSON.stringify(partial) });
    return this.changed(result, { type: "settings" });
  }

  async getAuditLogs(query: Record<string, string | number | undefined> = {}, signal?: AbortSignal): Promise<JsonRecord[]> {
    const page = await apiClient.request<Page<JsonRecord>>(`/audit-logs${queryString(query)}`, { signal });
    return page.items;
  }

  async getBackupStatus(): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>("/backup");
  }

  async getOperationsMetrics(): Promise<JsonRecord> {
    return apiClient.request<JsonRecord>("/operations/metrics");
  }

  async updateOwnProfile(input: { displayName?: string; jobTitle?: string; department?: string | null; phoneNumber?: string | null; avatarUrl?: string | null }): Promise<AuthenticatedUser> {
    const result = await apiClient.request<AuthenticatedUser>("/auth/me", { method: "PATCH", body: JSON.stringify(input) });
    return this.changed(result, { type: "users", userId: result.id });
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await apiClient.request("/auth/change-password", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
    this.notifyDataChanged({ type: "users" });
  }

  async createUser(input: { email: string; displayName: string; jobTitle?: string; role?: User["role"]; phoneNumber?: string; initialPassword?: string }, _actorId: Id): Promise<User & { temporaryPassword?: string }> {
    const result = await apiClient.request<JsonRecord>("/users", { method: "POST", body: JSON.stringify(input) });
    const created = asUser(result.user as JsonRecord);
    this.notifyDataChanged({ type: "users", userId: created.id });
    return { ...created, temporaryPassword: typeof result.temporaryPassword === "string" ? result.temporaryPassword : undefined };
  }

  async updateUser(id: Id, input: Partial<User>, _actorId: Id): Promise<User> {
    const result = await apiClient.request<JsonRecord>(`/users/${encodeURIComponent(id)}`, {
      method: "PATCH", body: JSON.stringify({
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.jobTitle !== undefined ? { jobTitle: input.jobTitle } : {}),
        ...(input.department !== undefined ? { department: input.department } : {}),
        ...(input.phoneNumber !== undefined ? { phoneNumber: input.phoneNumber } : {}),
      }),
    });
    return this.changed(asUser(result), { type: "users", userId: id });
  }

  async resetPassword(id: Id, newPassword: string | undefined, _actorId: Id): Promise<{ temporaryPassword: string; message: string }> {
    const result = await apiClient.request<{ temporaryPassword: string; message: string }>(`/users/${encodeURIComponent(id)}/reset-password`, {
      method: "POST", body: JSON.stringify(newPassword ? { newPassword } : {}),
    });
    return this.changed(result, { type: "users", userId: id });
  }

  async createDeadlineRequest(taskId: Id, input: { proposedDueAt: string; reason: string }, _actorId: Id): Promise<TaskDeadlineRequest> {
    return this.changed(
      await apiClient.request<TaskDeadlineRequest>(`/tasks/${encodeURIComponent(taskId)}/deadline-requests`, { method: 'POST', body: JSON.stringify(input) }),
      { type: "task-mutated", taskId, taskType: "OFFICIAL" },
    );
  }

  async decideDeadlineRequest(requestId: Id, input: { decision: 'APPROVED' | 'REJECTED'; reason?: string | null }, _actorId: Id, knownTaskId?: Id): Promise<TaskDeadlineRequest> {
    const taskId = knownTaskId ?? (await this.getDeadlineRequests()).find((item) => item.id === requestId)?.taskId;
    if (!taskId) throw new ApiError('NOT_FOUND', 'Không tìm thấy đề nghị gia hạn.', undefined, 404);
    return this.changed(
      await apiClient.request<TaskDeadlineRequest>(`/tasks/${encodeURIComponent(taskId)}/deadline-requests/${encodeURIComponent(requestId)}/decision`, { method: 'POST', body: JSON.stringify(input) }),
      { type: "task-mutated", taskId, taskType: "OFFICIAL" },
    );
  }

  async createAssigneeRequest(taskId: Id, input: { proposedAssigneeId: Id; reason: string }, _actorId: Id): Promise<TaskAssigneeRequest> {
    return this.changed(
      await apiClient.request<TaskAssigneeRequest>(`/tasks/${encodeURIComponent(taskId)}/assignee-requests`, { method: 'POST', body: JSON.stringify(input) }),
      { type: "task-mutated", taskId, taskType: "OFFICIAL" },
    );
  }

  async transferTask(taskId: Id, input: { assigneeId: Id; note?: string }, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/transfer`, { method: 'POST', body: JSON.stringify(input) });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId, taskType: task.type });
  }

  async decideAssigneeRequest(requestId: Id, input: { decision: 'APPROVED' | 'REJECTED'; reason?: string | null }, _actorId: Id, knownTaskId?: Id): Promise<TaskAssigneeRequest> {
    const taskId = knownTaskId ?? (await this.getAssigneeRequests()).find((item) => item.id === requestId)?.taskId;
    if (!taskId) throw new ApiError('NOT_FOUND', 'Không tìm thấy đề nghị đổi chủ trì.', undefined, 404);
    return this.changed(
      await apiClient.request<TaskAssigneeRequest>(`/tasks/${encodeURIComponent(taskId)}/assignee-requests/${encodeURIComponent(requestId)}/decision`, { method: 'POST', body: JSON.stringify(input) }),
      { type: "task-mutated", taskId, taskType: "OFFICIAL" },
    );
  }

  async respondInvitation(participantId: Id, status: 'ACCEPTED' | 'DECLINED', _actorId: Id) {
    const result = await apiClient.request<JsonRecord>(`/tasks/invitations/${encodeURIComponent(participantId)}/respond`, { method: 'POST', body: JSON.stringify({ status }) });
    return this.changed(result, { type: "task-mutated", taskId: typeof result.taskId === "string" ? result.taskId : undefined });
  }

  async convertTeamToOfficial(taskId: Id, input: { primaryAssigneeId: Id; dueAt: string; priority?: Task['priority'] }, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(taskId)}/convert-official`, { method: 'POST', body: JSON.stringify(input) });
    return this.changed(asTask(result), { type: "task-mutated", taskId, taskType: "OFFICIAL" });
  }

  async createSubtask(parentId: Id, input: { title: string; primaryAssigneeId: Id; dueAt: string | null; priority?: Task['priority']; deliverable?: string }, _actorId: Id): Promise<Task> {
    const result = await apiClient.request<JsonRecord>(`/tasks/${encodeURIComponent(parentId)}/subtasks`, { method: 'POST', body: JSON.stringify(input) });
    const task = asTask(result);
    return this.changed(task, { type: "task-mutated", taskId: parentId, taskType: task.type });
  }

  async deletePersonalTask(taskId: Id, _actorId: Id): Promise<void> {
    await apiClient.request(`/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' });
    this.notifyDataChanged({ type: "task-mutated", taskId, taskType: "PERSONAL" });
  }

  async getRecurrenceRules(): Promise<RecurrenceRule[]> {
    const rows = await apiClient.request<JsonRecord[]>('/recurrence-rules');
    return rows.map((row) => ({ ...row, assigneeIds: Array.isArray(row.assigneeIds) ? row.assigneeIds.map(String) : [] }) as unknown as RecurrenceRule);
  }

  async getRecurrenceInstances(): Promise<RecurrenceInstance[]> {
    const rows = await apiClient.request<Array<Omit<RecurrenceInstance, 'tasks'> & { tasks?: JsonRecord[] }>>('/recurrence-instances');
    return rows.map((row) => ({ ...row, tasks: row.tasks?.map((task) => asTask(task)) }));
  }

  async createRecurrenceRule(input: Omit<RecurrenceRule, 'id' | 'createdAt'>): Promise<RecurrenceRule> {
    const { ownerId: _ownerId, active: _active, primaryAssigneeId: _primary, assigneeIds = [], ...rest } = input;
    const result = await apiClient.request<JsonRecord>('/recurrence-rules', { method: 'POST', body: JSON.stringify({ ...rest, ...(input.scope === 'CUSTOM' ? { assigneeIds } : {}) }) });
    return this.changed({ ...result, assigneeIds: Array.isArray(result.assigneeIds) ? result.assigneeIds : [] } as unknown as RecurrenceRule, { type: "recurrence" });
  }

  async updateRecurrenceRule(id: Id, updates: Partial<Omit<RecurrenceRule, 'id' | 'createdAt'>>): Promise<RecurrenceRule> {
    const { ownerId: _ownerId, active: _active, primaryAssigneeId: _primary, assigneeIds, ...rest } = updates;
    const result = await apiClient.request<JsonRecord>(`/recurrence-rules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ ...rest, ...(assigneeIds !== undefined ? { assigneeIds } : {}) }) });
    return this.changed({ ...result, assigneeIds: Array.isArray(result.assigneeIds) ? result.assigneeIds : [] } as unknown as RecurrenceRule, { type: "recurrence" });
  }

  async deleteRecurrenceRule(id: Id): Promise<boolean> {
    await apiClient.request(`/recurrence-rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
    this.notifyDataChanged({ type: "recurrence" });
    return true;
  }

  async toggleRecurrenceRule(id: Id, active: boolean): Promise<RecurrenceRule> {
    const result = await apiClient.request<JsonRecord>(`/recurrence-rules/${encodeURIComponent(id)}/toggle`, { method: 'POST', body: JSON.stringify({ active }) });
    return this.changed({ ...result, assigneeIds: Array.isArray(result.assigneeIds) ? result.assigneeIds : [] } as unknown as RecurrenceRule, { type: "recurrence" });
  }

  async generateRecurrenceNext(id: Id, _actorId: Id): Promise<{ task: Task; tasks: Task[]; instance: RecurrenceInstance }> {
    const result = await apiClient.request<JsonRecord>(`/recurrence-rules/${encodeURIComponent(id)}/generate`, { method: 'POST' });
    const tasks = Array.isArray(result.tasks) ? result.tasks.map((task) => asTask(task as JsonRecord)) : [];
    return this.changed({ task: asTask(result.task as JsonRecord), tasks, instance: result.instance as unknown as RecurrenceInstance }, { type: "recurrence" });
  }

  async submitRecurrenceReport(taskId: Id, input: { summary: string; details?: string; deliverableUrl?: string; notes?: string; fileIds?: Id[] }, _actorId: Id): Promise<TaskSubmission> {
    return this.addSubmission(taskId, input, _actorId);
  }

  async uploadMockFile(): Promise<never> { return unsupported("Upload cần truyền dữ liệu tệp thật"); }

  private async allPages<T>(path: string, params: Record<string, string | number | boolean | null | undefined>, map: (value: JsonRecord) => T, signal?: AbortSignal): Promise<T[]> {
    const pageSize = 100;
    const results: T[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const value = await apiClient.request<Page<JsonRecord>>(`${path}${queryString({ ...params, page, pageSize })}`, { signal });
      const normalized = pageQuery<JsonRecord>(value);
      results.push(...normalized.items.map(map));
      if (results.length >= normalized.total || normalized.items.length === 0) break;
    }
    return results;
  }

  private async withConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index]);
      }
    });
    await Promise.all(runners);
    return results;
  }
}

export type ApiAppError = AppError;
