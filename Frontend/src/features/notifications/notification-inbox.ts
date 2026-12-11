import { useEffect, useState } from "react";
import type { Notification, NotificationPage } from "../../shared/data-contract";
import { subscribeToNotificationReads } from "../../shared/notification-read-channel";
import { httpRepository, isMockMode, workspaceRepository } from "../../shared/repository";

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

export function useNotificationInbox(userId: string | undefined, limit: number, unreadOnly = false, before?: string) {
  const key = JSON.stringify([userId, limit, unreadOnly, before]);
  const [result, setResult] = useState<{ key: string; page?: NotificationPage; failed: boolean }>();
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let requestId = 0;
    let active = true;

    const load = async () => {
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
          page = await httpRepository.queryNotifications({ limit, unreadOnly, before });
        }
        if (active && id === requestId) setResult({ key, page, failed: false });
      } catch {
        if (active && id === requestId) {
          setResult((previous) => ({ key, page: previous?.key === key ? previous.page : undefined, failed: true }));
        }
      }
    };

    void load();
    const unsubscribe = workspaceRepository.subscribe(load);
    const unsubscribeReads = isMockMode ? undefined : subscribeToNotificationReads(userId, load);
    const refreshWhenVisible = () => {
      if (!isMockMode && document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      active = false;
      unsubscribe();
      unsubscribeReads?.();
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [userId, limit, unreadOnly, before, key, retryCount]);

  const current = result?.key === key ? result : undefined;
  return {
    page: current?.page,
    failed: current?.failed ?? false,
    loading: !!userId && !current,
    retry: () => {
      setResult(undefined);
      setRetryCount((count) => count + 1);
    },
  };
}
