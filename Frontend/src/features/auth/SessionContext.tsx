import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from "react";
import type { AppError, User } from "../../shared/data-contract";
import { ApiError, apiClient, isMockMode, type AuthenticatedUser } from "../../shared/api-client";
import { httpRepository } from "../../shared/repository";
import { mockRepository } from "../../mocks/mock-repository";
import { DomainError } from "../../shared/errors";
import { disconnectRealtime, syncRealtimeSession } from "../../shared/realtime";
import { setPwaNotificationBadge } from "../pwa/usePwaNotificationBadge";

const SESSION_USER_STORAGE_KEY = "office_workspace_session_user_id";
const DEFAULT_USER_ID = "u01";

export interface SessionContextValue {
  currentUser: User | null;
  currentUserId: string;
  users: User[];
  isManager: boolean;
  isSystemAdmin: boolean;
  isDeputy: boolean;
  isLeader: boolean;
  isAdmin: boolean;
  isStaff: boolean;
  isLoading: boolean;
  error: AppError | null;
  switchUser: (userId: string) => Promise<void>;
  refreshSession: () => Promise<void>;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  updateCurrentUser: (user: AuthenticatedUser | User) => void;
  upsertUser: (user: User) => void;
  clearSession: () => void;
  isMockMode: boolean;
}

function toSessionUser(user: AuthenticatedUser | User): User {
  return {
    id: user.id,
    username: user.username || user.email,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    status: user.status,
    jobTitle: user.jobTitle,
    department: user.department ?? undefined,
    phoneNumber: user.phoneNumber ?? undefined,
    avatarUrl: user.avatarUrl ?? null,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt ?? null,
  };
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [mockUserId, setMockUserId] = useState<string>(() => {
    try {
      return localStorage.getItem(SESSION_USER_STORAGE_KEY) || DEFAULT_USER_ID;
    } catch {
      return DEFAULT_USER_ID;
    }
  });

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<AppError | null>(null);

  useEffect(() => {
    if (!isLoading && !currentUser) void setPwaNotificationBadge(0);
  }, [isLoading, currentUser]);

  const fetchUsers = useCallback(async () => {
    if (!isMockMode) return;
    try {
      setIsLoading(true);
      setError(null);
      const userList = await mockRepository.getUsers();
      setUsers(userList);
    } catch (err) {
      if (err instanceof DomainError) {
        setError(err.toAppError());
      } else {
        setError({
          code: "MOCK_FAILURE",
          message: err instanceof Error ? err.message : "Không thể tải danh sách tài khoản demo",
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const refreshSession = useCallback(async () => {
    if (isMockMode) {
      await fetchUsers();
      return;
    }
    try {
      setIsLoading(true);
      setError(null);
      const refreshed = await apiClient.refresh();
      if (!refreshed) {
        setCurrentUser(null);
        setUsers([]);
        httpRepository.setIdentity(null);
        return;
      }
      const me = toSessionUser(refreshed.user);
      httpRepository.setIdentity(me as User & { status: "ACTIVE" | "LOCKED"; role: "MANAGER" | "SYSTEM_ADMIN" | "DEPUTY_MANAGER" | "STAFF" });
      const visibleUsers = me.role === "MANAGER" || me.role === "SYSTEM_ADMIN" || me.role === "DEPUTY_MANAGER"
        ? await httpRepository.getUsers()
        : [me];
      setCurrentUser(me);
      setUsers(visibleUsers);
    } catch (err) {
      if (err instanceof ApiError) setError(err.toAppError());
      else setError({ code: "NETWORK_ERROR", message: err instanceof Error ? err.message : "Không thể kiểm tra phiên đăng nhập" });
      setCurrentUser(null);
      setUsers([]);
      httpRepository.setIdentity(null);
    } finally {
      setIsLoading(false);
    }
  }, [fetchUsers]);

  const login = useCallback(async (identifier: string, password: string) => {
    if (isMockMode) {
      const candidate = users.find((user) => user.email.toLowerCase() === identifier.trim().toLowerCase());
      if (!candidate) throw new Error("Tài khoản demo không tồn tại.");
      await switchUser(candidate.id);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const session = await apiClient.login(identifier, password);
      const me = toSessionUser(session.user);
      httpRepository.setIdentity(me as User & { status: "ACTIVE" | "LOCKED"; role: "MANAGER" | "SYSTEM_ADMIN" | "DEPUTY_MANAGER" | "STAFF" });
      const visibleUsers = me.role === "MANAGER" || me.role === "SYSTEM_ADMIN" || me.role === "DEPUTY_MANAGER"
        ? await httpRepository.getUsers()
        : [me];
      setCurrentUser(me);
      setUsers(visibleUsers);
    } catch (err) {
      if (err instanceof ApiError) setError(err.toAppError());
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [users]);

  const logout = useCallback(async () => {
    if (isMockMode) {
      setCurrentUser(null);
      return;
    }
    await apiClient.logout();
    setCurrentUser(null);
    setUsers([]);
    httpRepository.setIdentity(null);
  }, []);

  const updateCurrentUser = useCallback((updated: AuthenticatedUser | User) => {
    const normalized = toSessionUser(updated);
    setCurrentUser(normalized);
    setUsers((prev) => {
      const exists = prev.some((item) => item.id === normalized.id);
      return exists ? prev.map((item) => (item.id === normalized.id ? normalized : item)) : prev;
    });
    httpRepository.setIdentity(normalized as User & { status: "ACTIVE" | "LOCKED"; role: "MANAGER" | "SYSTEM_ADMIN" | "DEPUTY_MANAGER" | "STAFF" });
  }, []);

  const upsertUser = useCallback((saved: User) => {
    setUsers((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      if (!exists) return [...prev, saved];
      return prev.map((item) => (item.id === saved.id ? saved : item));
    });
    setCurrentUser((prev) => {
      if (!prev || prev.id !== saved.id) return prev;
      const normalized = toSessionUser(saved);
      httpRepository.setIdentity(normalized as User & { status: "ACTIVE" | "LOCKED"; role: "MANAGER" | "SYSTEM_ADMIN" | "DEPUTY_MANAGER" | "STAFF" });
      return normalized;
    });
  }, []);

  const clearSession = useCallback(() => {
    apiClient.setAccessToken(null);
    disconnectRealtime();
    setCurrentUser(null);
    setUsers([]);
    httpRepository.setIdentity(null);
  }, []);

  useEffect(() => {
    if (isMockMode) {
      fetchUsers().then(() => setCurrentUser(mockRepository.getSnapshot().users.find((user) => user.id === mockUserId) ?? null));
      return mockRepository.subscribe(() => {
        fetchUsers().then(() => setCurrentUser(mockRepository.getSnapshot().users.find((user) => user.id === mockUserId) ?? null));
      });
    }
    void refreshSession();
  }, [fetchUsers, mockUserId, refreshSession]);

  useEffect(() => {
    if (isMockMode) return;
    return apiClient.onSession((session) => {
      if (session) {
        syncRealtimeSession(session, {
          onReconnect: () => httpRepository.notifyDataChanged({ type: "reconnect" }),
          onNotificationNew: () => httpRepository.notifyDataChanged({ type: "notifications", action: "new" }),
          onTaskUpdated: (update) => httpRepository.notifyDataChanged({ type: "task-updated", update }),
        });
        return;
      }
      disconnectRealtime();
      setCurrentUser(null);
      setUsers([]);
      httpRepository.setIdentity(null);
    });
  }, []);

  const switchUser = useCallback(async (userId: string) => {
    if (!isMockMode) throw new ApiError("VALIDATION", "Không thể chuyển tài khoản trong phiên API. Hãy đăng xuất và đăng nhập lại.");
    setMockUserId(userId);
    const user = users.find((entry) => entry.id === userId) ?? null;
    setCurrentUser(user);
    try {
      localStorage.setItem(SESSION_USER_STORAGE_KEY, userId);
    } catch (err) {
      console.warn("Failed to persist session to localStorage", err);
    }
  }, [users]);

  const value = useMemo<SessionContextValue>(
    () => ({
      currentUser,
      currentUserId: currentUser?.id || (isMockMode ? mockUserId : ""),
      users,
      isManager: currentUser?.role === "MANAGER",
      isSystemAdmin: currentUser?.role === "SYSTEM_ADMIN",
      isDeputy: currentUser?.role === "DEPUTY_MANAGER",
      isLeader: currentUser?.role === "MANAGER" || currentUser?.role === "DEPUTY_MANAGER",
      isAdmin: currentUser?.role === "MANAGER" || currentUser?.role === "SYSTEM_ADMIN",
      isStaff: currentUser?.role === "STAFF",
      isLoading,
      error,
      switchUser,
      refreshSession,
      login,
      logout,
      updateCurrentUser,
      upsertUser,
      clearSession,
      isMockMode,
    }),
    [currentUser, mockUserId, users, isLoading, error, switchUser, refreshSession, login, logout, updateCurrentUser, upsertUser, clearSession]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return ctx;
}
