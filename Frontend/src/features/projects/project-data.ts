import { useCallback, useEffect, useRef, useState } from "react";
import { canSeeTask, isTaskOverdue } from "../../shared/data-contract";
import type {
  Page,
  Project,
  ProjectStats,
  Task,
  TaskQuery,
  User,
} from "../../shared/data-contract";
import {
  httpRepository,
  isMockMode,
  workspaceRepository,
} from "../../shared/repository";
import { watchProjects } from "../../shared/realtime";

export type Summary = Project & { stats: ProjectStats };
export const PAGE_SIZE = 20;

async function mockWork(viewer: User) {
  const [tasks, participants] = await Promise.all([
    workspaceRepository.getTasks(),
    workspaceRepository.getParticipants(),
  ]);
  return tasks.filter(
    (t) =>
      t.projectId &&
      !t.parentTaskId &&
      !t.archivedAt &&
      t.type !== "PERSONAL" &&
      !["DRAFT", "CANCELLED"].includes(t.status) &&
      canSeeTask(t, viewer, participants),
  );
}

export async function loadProjects(
  viewer: User,
  id?: string,
): Promise<Summary[]> {
  const items = id
    ? [await workspaceRepository.getProjectById(id, true)]
    : await workspaceRepository.getProjects(true);
  const projects = items.filter((p): p is Project => !!p);
  if (!isMockMode)
    return projects.map((p) => {
      if (!p.stats) throw new Error("Không tải được thống kê dự án.");
      return { ...p, stats: p.stats };
    });
  const tasks = await mockWork(viewer);
  return projects.flatMap((p) => {
    const work = tasks.filter((t) => t.projectId === p.id);
    const total = work.length;
    if (!total && viewer.role === "STAFF" && viewer.id !== p.ownerId) return [];
    const completed = work.filter((t) => t.status === "DONE").length;
    return [
      {
        ...p,
        stats: {
          total,
          completed,
          percent: total ? Math.round((completed * 100) / total) : 0,
          inProgress: work.filter((t) => t.status === "IN_PROGRESS").length,
          overdue: work.filter((t) => isTaskOverdue(t)).length,
        },
      },
    ];
  });
}

export async function loadWork(
  viewer: User,
  query: TaskQuery,
): Promise<Page<Task>> {
  if (!isMockMode)
    return httpRepository.queryTasks({
      ...query,
      projectWork: true,
      sortBy: "DUE_AT",
      sortDirection: "ASC",
    });
  const text = query.search?.toLowerCase();
  const tasks = (await mockWork(viewer))
    .filter(
      (t) =>
        t.projectId === query.projectId &&
        (!query.status ||
          query.status === "ALL" ||
          query.status === t.status) &&
        (!query.primaryAssigneeId ||
          t.primaryAssigneeId === query.primaryAssigneeId) &&
        (!text ||
          [t.title, t.code, t.description].some((v) =>
            v.toLowerCase().includes(text),
          )),
    )
    .sort((a, b) => (a.dueAt ?? "z").localeCompare(b.dueAt ?? "z"));
  const start = (query.page - 1) * query.pageSize;
  return {
    items: tasks.slice(start, start + query.pageSize),
    total: tasks.length,
    page: query.page,
    pageSize: query.pageSize,
  };
}

// Keep the current page mounted during background refreshes. Ignore superseded responses.
export function useProjectData<T>(
  key: string,
  load: () => Promise<T>,
  scope: "list" | "summary" | "page",
  id?: string,
) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; value: T }>();
  const [failure, setFailure] = useState<string>();
  const lastRefreshAtRef = useRef(0);
  const retry = useCallback(() => setRevision((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const current = ++generation;
      lastRefreshAtRef.current = Date.now();
      try {
        const value = await load();
        if (active && current === generation) {
          setResult({ key, value });
          setFailure(undefined);
        }
      } catch {
        if (active && current === generation) setFailure(key);
      }
    };
    const schedule = () => {
      if (Date.now() - lastRefreshAtRef.current < 500) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 180);
    };
    const unsubscribe = isMockMode
      ? workspaceRepository.subscribe(schedule)
      : watchProjects((change) => {
          if (change && id && change.id !== id) return;
          if (change?.kind === "progress" && scope !== "page") return;
          if (change?.kind === "metadata" && scope === "page") return;
          if (change?.kind === "removed") setResult(undefined);
          schedule();
        });
    timer = setTimeout(refresh, 0);
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [id, key, load, revision, scope]);
  return {
    data: result?.key === key ? result.value : undefined,
    failed: failure === key,
    retry,
  };
}
