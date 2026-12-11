import { useEffect } from "react";

export async function setPwaNotificationBadge(unreadCount: number): Promise<void> {
  if (typeof navigator.setAppBadge !== "function") return;

  try {
    await navigator.setAppBadge(unreadCount);
  } catch {
    // App badges may be unavailable for this window or browser profile.
  }
}

export function usePwaNotificationBadge(unreadCount: number | undefined) {
  useEffect(() => {
    if (unreadCount === undefined || typeof navigator.setAppBadge !== "function") return;

    const updateBadge = () => void setPwaNotificationBadge(unreadCount);
    updateBadge();
    window.addEventListener("appinstalled", updateBadge);
    return () => window.removeEventListener("appinstalled", updateBadge);
  }, [unreadCount]);
}
