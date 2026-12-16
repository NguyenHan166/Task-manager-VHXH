import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Notification, NotificationPage } from "../../shared/data-contract";
import { subscribeToNotificationReads } from "../../shared/notification-read-channel";
import { httpRepository, isMockMode, workspaceRepository } from "../../shared/repository";
import type { RepositoryChange } from "../../shared/http-repository";
import { isAbortError } from "../../shared/api-client";
import { isRealtimeConnected } from "../../shared/realtime";

const VISIBILITY_STALE_MS = 60_000;

const unreadCountByUser = new Map<string, number>();
const unreadCountListeners = new Set<() => void>();

function getStoredUnreadCount(userId?: string): number | undefined {
  return userId ? unreadCountByUser.get(userId) : undefined;
}

export function setSharedUnreadCount(userId: string | undefined, count: number): void {
  if (!userId) return;
  const normalized = Math.max(0, Math.floor(count));
  if (unreadCountByUser.get(userId) === normalized) return;
  unreadCountByUser.set(userId, normalized);
  unreadCountListeners.forEach((listener) => listener());
}

function subscribeUnreadCount(listener: () => void): () => void {
  unreadCountListeners.add(listener);
  return () => unreadCountListeners.delete(listener);
}

export function useUnreadNotificationCount(userId: string | undefined, enabled = true): number {
  const unreadCount = useSyncExternalStore(
    subscribeUnreadCount,
    () => getStoredUnreadCount(userId) ?? 0,
    () => 0,
  );

  useEffect(() => {
    if (!userId || !enabled) return;
    let active = true;
    let controller: AbortController | null = null;
    let lastFetchedAt = 0;

    const loadCount = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        let count: number;
        if (isMockMode) {
          const all = await workspaceRepository.getNotifications(userId);
          count = all.filter((item) => !item.readAt).length;
        } else {
          count = await httpRepository.getUnreadNotificationCount(controller.signal);
        }
        if (!active) return;
        lastFetchedAt = Date.now();
        setSharedUnreadCount(userId, count);
      } catch (error) {
        if (isAbortError(error)) return;
      }
    };

    void loadCount();

    const unsubscribe = workspaceRepository.subscribe((change?: RepositoryChange) => {
      if (isMockMode) {
        void loadCount();
        return;
      }
      if (change?.type === "notifications") {
        if (change.action === "read") {
          const current = getStoredUnreadCount(userId);
          if (current !== undefined) setSharedUnreadCount(userId, Math.max(0, current - 1));
          return;
        }
        if (change.action === "read-all") {
          setSharedUnreadCount(userId, 0);
          return;
        }
        if (change.action === "new") {
          void loadCount();
          return;
        }
      }
      if (!change || change.type === "reconnect") {
        void loadCount();
      }
    });

    const unsubscribeReads = isMockMode ? undefined : subscribeToNotificationReads(userId, () => {
      void loadCount();
    });

    const refreshWhenVisible = () => {
      if (isMockMode || document.visibilityState !== "visible") return;
      if (!isRealtimeConnected() || Date.now() - lastFetchedAt > VISIBILITY_STALE_MS) {
        void loadCount();
      }
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      active = false;
      controller?.abort();
      unsubscribe();
      unsubscribeReads?.();
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [userId, enabled]);

  return enabled && userId ? unreadCount : 0;
}

export function formatNotificationBody(rawBody: string): string {
  const withoutCode = rawBody
    .replace(/\[[A-Z0-9]{2,8}-[A-Z0-9-]+\]\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!withoutCode) return rawBody.trim();
  if (/^(đã|không|đang|sẽ)\s/i.test(withoutCode)) {
    return `Công việc ${withoutCode.charAt(0).toLowerCase()}${withoutCode.slice(1)}`;
  }
  return `${withoutCode.charAt(0).toLocaleUpperCase("vi-VN")}${withoutCode.slice(1)}`;
}

export function getNotificationAction(notification: Notification) {
  if (notification.hasPendingInvitation) {
    return { label: "Xem lời mời", to: "/tasks#pending-invitations" };
  }
  if (notification.entityId) {
    return { label: "Xem việc", to: `/tasks/${encodeURIComponent(notification.entityId)}` };
  }
  if (notification.isOverdueDigest) {
    return { label: "Xem danh sách", to: "/tasks?type=OFFICIAL&isOverdue=true" };
  }
  return null;
}

export function useNotificationInbox(
  userId: string | undefined,
  limit: number,
  unreadOnly = false,
  before?: string,
  enabled = true,
) {
  const key = JSON.stringify([userId, limit, unreadOnly, before]);
  const [result, setResult] = useState<{ key: string; page?: NotificationPage; failed: boolean }>();
  const [retryCount, setRetryCount] = useState(0);
  const lastFetchedAtRef = useRef(0);

  useEffect(() => {
    if (!userId || !enabled) return;
    let requestId = 0;
    let active = true;
    let controller: AbortController | null = null;

    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      const id = ++requestId;
      try {
        let page: NotificationPage;
        if (isMockMode) {
          const all = await workspaceRepository.getNotifications(userId);
          const offset = before ? all.findIndex((item) => item.id === before) + 1 : 0;
          const older = all.slice(offset);
          const filtered = unreadOnly ? older.filter((item) => !item.readAt) : older;
          const items = filtered.slice(0, limit);
          page = {
            items,
            unreadCount: all.filter((item) => !item.readAt).length,
            nextCursor: limit < filtered.length ? items.at(-1)?.id ?? null : null,
          };
        } else {
          page = await httpRepository.queryNotifications({ limit, unreadOnly, before }, controller.signal);
        }
        if (active && id === requestId) {
          lastFetchedAtRef.current = Date.now();
          setSharedUnreadCount(userId, page.unreadCount);
          setResult({ key, page, failed: false });
        }
      } catch (error) {
        if (isAbortError(error)) return;
        if (active && id === requestId) {
          setResult((previous) => ({ key, page: previous?.key === key ? previous.page : undefined, failed: true }));
        }
      }
    };

    void load();
    const unsubscribe = workspaceRepository.subscribe((change?: RepositoryChange) => {
      if (isMockMode) {
        void load();
        return;
      }
      if (change?.type === "notifications") {
        if (change.action === "read") {
          const readTimestamp = new Date().toISOString();
          setResult((previous) => {
            if (!previous?.page || previous.key !== key) return previous;
            const target = previous.page.items.find((item) => item.id === change.notificationId);
            const wasUnread = target ? !target.readAt : false;
            const nextItems = unreadOnly
              ? previous.page.items.filter((item) => item.id !== change.notificationId)
              : previous.page.items.map((item) =>
                  item.id === change.notificationId && !item.readAt ? { ...item, readAt: readTimestamp } : item,
                );
            const nextUnreadCount = wasUnread ? Math.max(0, previous.page.unreadCount - 1) : previous.page.unreadCount;
            setSharedUnreadCount(userId, nextUnreadCount);
            return {
              ...previous,
              page: {
                ...previous.page,
                items: nextItems,
                unreadCount: nextUnreadCount,
              },
            };
          });
          return;
        }
        if (change.action === "read-all") {
          const readTimestamp = new Date().toISOString();
          setSharedUnreadCount(userId, 0);
          setResult((previous) => {
            if (!previous?.page || previous.key !== key) return previous;
            return {
              ...previous,
              page: {
                ...previous.page,
                items: unreadOnly ? [] : previous.page.items.map((item) => ({ ...item, readAt: item.readAt ?? readTimestamp })),
                unreadCount: 0,
                nextCursor: unreadOnly ? null : previous.page.nextCursor,
              },
            };
          });
          return;
        }
        if (change.action === "new") {
          void load();
          return;
        }
      }
      if (!change || change.type === "reconnect") {
        void load();
      }
    });
    const unsubscribeReads = isMockMode ? undefined : subscribeToNotificationReads(userId, () => {
      void load();
    });
    const refreshWhenVisible = () => {
      if (isMockMode || document.visibilityState !== "visible") return;
      if (!isRealtimeConnected() || Date.now() - lastFetchedAtRef.current > VISIBILITY_STALE_MS) {
        void load();
      }
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      active = false;
      controller?.abort();
      unsubscribe();
      unsubscribeReads?.();
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [userId, limit, unreadOnly, before, key, retryCount, enabled]);

  const current = result?.key === key ? result : undefined;
  return {
    page: current?.page,
    failed: current?.failed ?? false,
    loading: Boolean(enabled && userId && !current),
    retry: () => {
      setResult(undefined);
      setRetryCount((count) => count + 1);
    },
  };
}
