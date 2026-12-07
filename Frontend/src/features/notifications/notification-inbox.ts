import { useEffect, useState } from "react";
import type { Notification, NotificationPage } from "../../shared/data-contract";
import { httpRepository, isMockMode, workspaceRepository } from "../../shared/repository";

export function getNotificationAction(notification: Notification) {
  if (notification.hasPendingInvitation) {
    return { label: "Xem lời mời", to: "/tasks#pending-invitations" };
  }
  if (notification.entityId) {
    if (notification.entityType === "CHAT") {
      return { label: "Mở chat", to: `/chat?roomId=${encodeURIComponent(notification.entityId)}` };
    }
    return { label: "Xem việc", to: `/tasks/${encodeURIComponent(notification.entityId)}` };
  }
  if (notification.isOverdueDigest) {
    return { label: "Xem danh sách quá hạn", to: "/tasks?type=OFFICIAL&isOverdue=true" };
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
    return () => {
      active = false;
      unsubscribe();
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
