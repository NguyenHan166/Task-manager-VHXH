import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppShell } from "../../components/layout/AppShell";
import { useSession } from "../auth/SessionContext";
import { workspaceRepository, isMockMode } from "../../shared/repository";
import type { Notification, Task, TaskParticipant } from "../../shared/data-contract";
import { canSeeTask } from "../../shared/data-contract";
import {
  Breadcrumb,
  PageHeader,
  Button,
  ConfirmDialog,
  UserAvatar,
  EmptyState,
  useToast,
} from "../../components/ui";
import { formatDateTimeVN, formatRelativeVN } from "../../shared/datetime";
import { getNotificationAction, useNotificationInbox } from "./notification-inbox";
import {
  Bell,
  CheckCheck,
  Clock,
  ExternalLink,
  MessageSquare,
  Users,
  BellRing,
  Lock,
} from "lucide-react";

export function NotificationsPage() {
  const { currentUser, users } = useSession();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [cursors, setCursors] = useState<string[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { page, failed, loading, retry } = useNotificationInbox(currentUser?.id, 20, unreadOnly, cursors.at(-1));
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [isTriggeringReminder, setIsTriggeringReminder] = useState(false);

  // Limited Team Invite Modal
  const [inviteModalData, setInviteModalData] = useState<{
    task: Task;
    participant: TaskParticipant;
  } | null>(null);
  const [isRespondingInvite, setIsRespondingInvite] = useState(false);

  const handleMarkAllRead = async () => {
    if (!currentUser || isMarkingAll) return;
    setIsMarkingAll(true);
    try {
      await workspaceRepository.markAllNotificationsAsRead(currentUser.id);
      if (unreadOnly) setCursors([]);
      showToast("Đã đánh dấu tất cả thông báo là đã đọc", "success");
    } catch {
      showToast("Không thể đánh dấu đã đọc. Vui lòng thử lại.", "error");
    } finally {
      setIsMarkingAll(false);
    }
  };

  // Trigger Mock Reminders Demo
  const handleTriggerMockReminders = async () => {
    if (!currentUser) return;
    setIsTriggeringReminder(true);
    try {
      const res = await workspaceRepository.triggerMockReminders(currentUser.id);
      if (res.createdCount > 0) {
        showToast(
          `Đã chạy nhắc hạn mẫu: Tạo ${res.createdCount} thông báo mới (Mô phỏng scheduler 24h/quá hạn)`,
          "success"
        );
      } else {
        showToast(
          "Không có thông báo mới: Tất cả công việc đến hạn đã được nhắc trước đó (chống trùng lặp).",
          "info"
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Thao tác thất bại";
      showToast(msg, "error");
    } finally {
      setIsTriggeringReminder(false);
    }
  };

  const handleOpenNotification = async (n: Notification, markOnly = false) => {
    if (openingId) return;
    setOpeningId(n.id);
    try {
      if (!n.readAt) {
        try {
          await workspaceRepository.markNotificationAsRead(n.id);
        } catch {
          showToast("Không thể đánh dấu thông báo đã đọc.", "error");
        }
      }

      const action = getNotificationAction(n);
      if (markOnly || !action) return;
      if (!isMockMode || n.entityType === "CHAT" || !n.entityId) {
        navigate(action.to);
        return;
      }
      // If TEAM_INVITED, open limited invitation card
      if (n.type === "TEAM_INVITED") {
        try {
          const [foundTask, parts] = await Promise.all([
            workspaceRepository.getTaskById(n.entityId),
            workspaceRepository.getParticipants(n.entityId),
          ]);
          if (!foundTask) {
            showToast("Nhiệm vụ này không còn tồn tại.", "error");
            return;
          }
          const part = parts.find((p) => p.userId === currentUser?.id);
          if (!part) {
            showToast("Bạn không có trong danh sách lời mời của nhiệm vụ này.", "error");
            return;
          }

          if (part.invitationStatus === "ACCEPTED") {
            navigate(action.to);
            return;
          }
          if (part.invitationStatus !== "PENDING") {
            showToast("Lời mời này đã được phản hồi.", "info");
            return;
          }

          setInviteModalData({ task: foundTask, participant: part });
          return;
        } catch {
          showToast("Không thể tải thông tin lời mời.", "error");
          return;
        }
      }

      // Check access permission for standard task notifications
      try {
        const [foundTask, parts] = await Promise.all([
          workspaceRepository.getTaskById(n.entityId),
          workspaceRepository.getParticipants(n.entityId),
        ]);
        if (!foundTask || !currentUser) {
          showToast("Không tìm thấy nhiệm vụ tương ứng.", "error");
          return;
        }

        const canView = canSeeTask(foundTask, currentUser, parts);
        if (!canView) {
          showToast(
            "Không có quyền truy cập hoặc thực thể đã bị thay đổi quyền riêng tư.",
            "warning"
          );
          return;
        }

        navigate(action.to);
      } catch {
        showToast("Không thể kiểm tra quyền truy cập công việc.", "error");
      }
    } finally {
      setOpeningId(null);
    }
  };

  // Respond to Team Invitation from limited modal
  const handleDecisionInvite = async (decision: "ACCEPTED" | "DECLINED") => {
    if (!currentUser || !inviteModalData) return;
    setIsRespondingInvite(true);
    try {
      await workspaceRepository.respondInvitation(
        inviteModalData.participant.id,
        decision,
        currentUser.id
      );
      showToast(
        decision === "ACCEPTED"
          ? "Đã đồng ý tham gia công việc nhóm thành công"
          : "Đã từ chối lời mời tham gia",
        "success"
      );

      const targetTaskId = inviteModalData.task.id;
      setInviteModalData(null);

      if (decision === "ACCEPTED") {
        navigate(`/tasks/${targetTaskId}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Thao tác thất bại";
      showToast(msg, "error");
    } finally {
      setIsRespondingInvite(false);
    }
  };

  const changeFilter = (onlyUnread: boolean) => {
    setCursors([]);
    setUnreadOnly(onlyUnread);
  };

  return (
    <AppShell>
      <div className="space-y-6 max-w-4xl mx-auto">
        <Breadcrumb items={[{ label: "Thông báo" }]} />

        <PageHeader
          title="Thông báo"
          actions={
            <div className="flex items-center gap-2 flex-wrap">
              {isMockMode && <Button
                variant="outline"
                size="sm"
                onClick={handleTriggerMockReminders}
                isLoading={isTriggeringReminder}
                className="gap-1.5 text-brand-700 border-brand-300 hover:bg-brand-50"
                title="Mô phỏng scheduler quét hạn 24h & quá hạn"
              >
                <BellRing className="w-3.5 h-3.5 text-brand-700" /> Chạy nhắc hạn mẫu (Demo)
              </Button>}

              <Button
                variant="outline"
                size="sm"
                onClick={handleMarkAllRead}
                isLoading={isMarkingAll}
                disabled={!page?.unreadCount}
                className="gap-1.5"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Đánh dấu tất cả đã đọc
              </Button>
            </div>
          }
        />

        {/* Scheduler Disclaimer */}
        {isMockMode && <div className="p-3 bg-slate-50 border border-border/80 rounded-lg text-xs text-text-secondary flex items-start gap-2">
          <Clock className="w-4 h-4 text-text-muted shrink-0 mt-0.5" />
          <div className="leading-relaxed">
            <strong>Mô phỏng nhắc hạn:</strong> Nút "Chạy nhắc hạn mẫu" quét các mốc 24 giờ trước hạn và quá hạn theo <code>dueAt</code>. Hệ thống ngăn chặn việc gửi trùng lặp cho cùng người và nhiệm vụ. Đây là mô phỏng scheduler, không chạy cron ngầm trong trình duyệt.
          </div>
        </div>}

        {/* Filter tabs */}
        <div className="flex items-center gap-2 border-b border-border pb-2">
          <button
            onClick={() => changeFilter(false)}
            aria-pressed={!unreadOnly}
            className={`px-3 py-1.5 rounded-btn text-xs font-semibold transition-colors ${
              !unreadOnly
                ? "bg-brand-50 text-brand-700"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            Tất cả
          </button>
          <button
            onClick={() => changeFilter(true)}
            aria-pressed={unreadOnly}
            className={`px-3 py-1.5 rounded-btn text-xs font-semibold transition-colors ${
              unreadOnly
                ? "bg-brand-50 text-brand-700"
                : "text-text-secondary hover:text-text-primary"
            }`}
          >
            Chưa đọc{page && ` (${page.unreadCount})`}
          </button>
        </div>

        {/* Notification List */}
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-red-200 bg-red-50 p-4 text-sm text-red-800">
            Không thể tải thông báo.
            <Button variant="outline" onClick={retry}>Thử lại</Button>
          </div>
        )}
        {loading ? (
          <p role="status" className="rounded-card border border-border bg-surface p-6 text-center text-sm text-text-secondary">Đang tải thông báo…</p>
        ) : !failed && !page?.items.length ? (
          <EmptyState
            title={cursors.length ? "Không còn thông báo ở trang này" : unreadOnly ? "Không có thông báo chưa đọc" : "Chưa có thông báo"}
            icon={<Bell className="w-8 h-8 text-slate-400" />}
          />
        ) : (
          <ul className="space-y-2.5">
            {page?.items.map((n) => {
              const isUnread = !n.readAt;
              const isInvite = n.type === "TEAM_INVITED";
              const isChat = n.entityType === "CHAT";
              const action = getNotificationAction(n);

              return (
                <li
                  key={n.id}
                  className={`p-4 rounded-card border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isUnread
                      ? "bg-brand-50/60 border-brand-200/80"
                      : "bg-surface border-border"
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${
                        isUnread ? "bg-brand-700 ring-4 ring-brand-100" : "bg-transparent"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-text-primary break-words [overflow-wrap:anywhere]">
                          {n.title}
                        </span>
                        {isInvite && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1">
                            <Users className="w-3 h-3" /> Lời mời việc nhóm
                          </span>
                        )}
                        {isChat && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200 flex items-center gap-1">
                            <MessageSquare className="w-3 h-3" /> Tin nhắn
                          </span>
                        )}
                      </div>

                      <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                        {n.body}
                      </div>

                      <div
                        className="text-[11px] text-text-muted flex items-center gap-1 pt-1"
                        title={formatDateTimeVN(n.createdAt)}
                      >
                        <Clock className="w-3 h-3" />
                        <time dateTime={n.createdAt}>{formatRelativeVN(n.createdAt)}</time>
                        {isUnread && <span className="font-semibold text-brand-700">· Chưa đọc</span>}
                      </div>
                    </div>
                  </div>

                  {(isUnread || action) && (
                    <div className="flex flex-wrap items-center justify-end gap-2 sm:shrink-0">
                      {isUnread && (
                        <Button variant="ghost" size="sm" className="min-h-9" disabled={!!openingId} onClick={() => void handleOpenNotification(n, true)}>
                          <CheckCheck className="h-3.5 w-3.5" /> Đánh dấu đã đọc
                        </Button>
                      )}
                      {action && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="min-h-9"
                          disabled={!!openingId}
                          onClick={() => void handleOpenNotification(n)}
                        >
                          {isMockMode && isInvite ? "Xem lời mời" : action.label} <ExternalLink className="w-3 h-3" />
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {(cursors.length > 0 || page?.nextCursor) && (
          <nav aria-label="Phân trang thông báo" className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" disabled={loading || cursors.length === 0} onClick={() => setCursors((items) => items.slice(0, -1))}>Trang trước</Button>
            <span className="text-sm text-text-secondary">Trang {cursors.length + 1}</span>
            <Button variant="outline" disabled={!page?.nextCursor || failed} onClick={() => {
              const nextCursor = page?.nextCursor;
              if (nextCursor) setCursors((items) => [...items, nextCursor]);
            }}>Trang sau</Button>
          </nav>
        )}

        {/* Modal Thẻ lời mời giới hạn thông tin (TEAM_INVITED) */}
        {inviteModalData && (
          <ConfirmDialog
            isOpen={!!inviteModalData}
            onClose={() => setInviteModalData(null)}
            title="Lời mời tham gia công việc nhóm"
            confirmText="Đồng ý tham gia"
            cancelText="Đóng"
            isLoading={isRespondingInvite}
            onConfirm={() => handleDecisionInvite("ACCEPTED")}
          >
            <div className="space-y-4 pt-1 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-900 leading-relaxed flex items-start gap-2">
                <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong>Thẻ lời mời giới hạn thông tin:</strong> Bạn chưa chính thức vào danh sách thành viên thực hiện. Chưa chấp nhận thì không thể xem toàn bộ chi tiết, tài liệu và trao đổi của nhiệm vụ.
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-border rounded space-y-2.5">
                <div className="flex items-center justify-between pb-2 border-b border-border/60">
                  <span className="text-text-muted">Mã nhiệm vụ:</span>
                  <span className="font-mono font-bold text-text-primary bg-white px-2 py-0.5 rounded border border-border/60">
                    {inviteModalData.task.code}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="text-text-muted">Tên công việc:</div>
                  <div className="font-semibold text-sm text-text-primary">
                    {inviteModalData.task.title}
                  </div>
                </div>

                <div className="flex items-center justify-between py-1 border-t border-border/60">
                  <span className="text-text-muted">Người mời:</span>
                  <div className="flex items-center gap-1.5 font-medium text-text-primary">
                    <UserAvatar
                      name={
                        users.find((u) => u.id === inviteModalData.task.createdById)?.displayName ||
                        "N/A"
                      }
                      size="sm"
                    />
                    <span>
                      {users.find((u) => u.id === inviteModalData.task.createdById)?.displayName ||
                        inviteModalData.task.createdById}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between py-1 border-t border-border/60">
                  <span className="text-text-muted">Vai trò được giao:</span>
                  <span className="font-semibold text-brand-700">
                    {inviteModalData.participant.role === "COLLABORATOR"
                      ? "Người phối hợp thực hiện"
                      : "Người theo dõi"}
                  </span>
                </div>
              </div>

              <Button variant="outline" disabled={isRespondingInvite} onClick={() => void handleDecisionInvite("DECLINED")}>Từ chối lời mời</Button>
            </div>
          </ConfirmDialog>
        )}
      </div>
    </AppShell>
  );
}
