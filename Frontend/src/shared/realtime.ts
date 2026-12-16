import { io, type Socket } from "socket.io-client";
import { apiClient, type AuthSession } from "./api-client";

const configuredBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();
const apiBaseUrl = (configuredBaseUrl || "http://localhost:3000/api").replace(/\/$/, "");
const socketOrigin = new URL(apiBaseUrl).origin;

let socket: Socket | null = null;
let connectedToken: string | null = null;
let hasConnectedOnce = false;
const taskRoomCounts = new Map<string, number>();

type ProjectChange = { id: string; kind: "metadata" | "tasks" | "progress" | "removed" };
const projectListeners = new Set<(change?: ProjectChange) => void>();

export function isRealtimeConnected(): boolean {
  return Boolean(socket?.connected);
}

export function watchProjects(listener: (change?: ProjectChange) => void) {
  projectListeners.add(listener);
  if (socket?.connected && projectListeners.size === 1) socket.emit("projects:watch", true);
  return () => {
    projectListeners.delete(listener);
    if (socket?.connected && !projectListeners.size) socket.emit("projects:watch", false);
  };
}

export type RealtimeTaskUpdate = {
  eventId: string;
  entityId: string;
  version: number | null;
  progressOnly?: boolean;
};

export function syncRealtimeSession(
  session: AuthSession | null,
  handlers: {
    onReconnect: () => void;
    onNotificationNew: () => void;
    onTaskUpdated: (update: RealtimeTaskUpdate) => void;
  },
): void {
  const token = session?.accessToken ?? null;
  if (!token) {
    disconnectRealtime();
    return;
  }
  if (socket) {
    if (connectedToken !== token) {
      connectedToken = token;
      socket.auth = { token };
      if (!socket.connected) socket.connect();
    }
    return;
  }

  connectedToken = token;
  hasConnectedOnce = false;
  socket = io(`${socketOrigin}/realtime`, {
    auth: { token },
    withCredentials: true,
    reconnection: true,
    transports: ["websocket", "polling"],
  });
  socket.on("connect", () => {
    const isReconnect = hasConnectedOnce;
    hasConnectedOnce = true;
    taskRoomCounts.forEach((_count, taskId) => socket?.emit("room:join", { taskId }));
    if (projectListeners.size) {
      socket?.emit("projects:watch", true);
      if (isReconnect) projectListeners.forEach((listener) => listener());
    }
    if (isReconnect) handlers.onReconnect();
  });
  socket.on("project:updated", (change: ProjectChange) => projectListeners.forEach((listener) => listener(change)));
  socket.on("notification:new", handlers.onNotificationNew);
  socket.on("task:updated", handlers.onTaskUpdated);
  socket.on("connect_error", (error) => {
    if (error.message.toLowerCase().includes("unauthorized")) {
      void apiClient.refresh().catch(() => undefined);
    }
  });
}

export function disconnectRealtime(): void {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
  connectedToken = null;
  hasConnectedOnce = false;
}

export function joinTaskRoom(taskId: string): () => void {
  taskRoomCounts.set(taskId, (taskRoomCounts.get(taskId) ?? 0) + 1);
  socket?.emit("room:join", { taskId });
  return () => {
    const nextCount = (taskRoomCounts.get(taskId) ?? 1) - 1;
    if (nextCount > 0) {
      taskRoomCounts.set(taskId, nextCount);
      return;
    }
    taskRoomCounts.delete(taskId);
    socket?.emit("room:leave", { taskId });
  };
}
