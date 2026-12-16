let readChannel: BroadcastChannel | undefined;

function getNotificationReadChannel(): BroadcastChannel | undefined {
  if (typeof window === "undefined" || typeof BroadcastChannel !== "function") return;
  return (readChannel ??= new BroadcastChannel("hantask:notification-read"));
}

export function announceNotificationRead(userId: string | undefined): void {
  if (userId) getNotificationReadChannel()?.postMessage(userId);
}

export function subscribeToNotificationReads(userId: string, onRead: () => void): () => void {
  const channel = getNotificationReadChannel();
  const handleRead = (event: MessageEvent) => {
    if (event.data === userId) onRead();
  };
  channel?.addEventListener("message", handleRead);
  return () => channel?.removeEventListener("message", handleRead);
}
