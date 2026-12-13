import { Link } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileCheck2,
  MessageSquare,
  Users,
  X,
} from "lucide-react";
import type { Notification } from "../../shared/data-contract";
import { formatRelativeVN } from "../../shared/datetime";
import { PwaBadgePermission } from "../pwa/PwaBadgePermission";
import {
  formatNotificationBody,
  getNotificationAction,
} from "./notification-inbox";

export interface NotificationPopoverProps {
  items: Notification[];
  unreadCount: number;
  unreadOnly: boolean;
  loading: boolean;
  failed: boolean;
  isMarkingAll: boolean;
  onChangeUnreadOnly: (unreadOnly: boolean) => void;
  onRetry: () => void;
  onMarkAllRead: () => void;
  onOpenNotification: (notification: Notification) => void;
  onClose: () => void;
}

function getNotificationVisual(notification: Notification) {
  const titleLower = notification.title.toLowerCase();

  if (notification.type === "TASK_OVERDUE" || notification.isOverdueDigest) {
    return {
      icon: AlertTriangle,
      badgeClass: "border-red-200 bg-red-50 text-red-700",
    };
  }
  if (
    notification.type === "SUBMISSION_RETURNED" ||
    titleLower.includes("vướng mắc") ||
    titleLower.includes("trả lại") ||
    titleLower.includes("thu hồi")
  ) {
    return {
      icon: AlertCircle,
      badgeClass: "border-orange-200 bg-orange-50 text-orange-700",
    };
  }
  if (
    notification.type === "TASK_DUE_SOON" ||
    notification.type === "DEADLINE_REQUESTED"
  ) {
    return {
      icon: Clock,
      badgeClass: "border-amber-200 bg-amber-50 text-amber-700",
    };
  }
  if (notification.type === "SUBMISSION_APPROVED") {
    return {
      icon: CheckCircle2,
      badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  }
  if (notification.type === "SUBMISSION_RECEIVED") {
    return {
      icon: FileCheck2,
      badgeClass: "border-purple-200 bg-purple-50 text-purple-700",
    };
  }
  if (
    notification.type === "TEAM_INVITED" ||
    notification.type === "ASSIGNEE_REQUESTED"
  ) {
    return {
      icon: Users,
      badgeClass: "border-blue-200 bg-blue-50 text-blue-700",
    };
  }
  if (notification.type === "COMMENT_ADDED") {
    return {
      icon: MessageSquare,
      badgeClass: "border-sky-200 bg-sky-50 text-sky-700",
    };
  }
  return {
    icon: ClipboardList,
    badgeClass: "border-brand-200 bg-brand-50 text-brand-700",
  };
}

export function NotificationPopover({
  items,
  unreadCount,
  unreadOnly,
  loading,
  failed,
  isMarkingAll,
  onChangeUnreadOnly,
  onRetry,
  onMarkAllRead,
  onOpenNotification,
  onClose,
}: NotificationPopoverProps) {
  return (
    <section
      id="notification-popover"
      aria-label="Thông báo gần đây"
      className="absolute inset-x-3 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-border bg-white shadow-2xl ring-1 ring-slate-900/5 sm:left-auto sm:right-0 sm:top-12 sm:w-[420px]"
    >
      {/* Header */}
      <div className="border-b border-border bg-white px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-bold text-text-primary">Thông báo</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thông báo"
            className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filter tabs & Mark all read */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Lọc thông báo"
            className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[13px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={!unreadOnly}
              onClick={() => onChangeUnreadOnly(false)}
              className={`rounded-md px-3 py-1 font-semibold transition-colors ${
                !unreadOnly
                  ? "bg-white text-brand-700 shadow-sm"
                  : "text-slate-600 hover:text-text-primary"
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={unreadOnly}
              onClick={() => onChangeUnreadOnly(true)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition-colors ${
                unreadOnly
                  ? "bg-white text-brand-700 shadow-sm"
                  : "text-slate-600 hover:text-text-primary"
              }`}
            >
              <span>Chưa đọc</span>
              {unreadCount > 0 && (
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white tabular-nums">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={onMarkAllRead}
            disabled={unreadCount === 0 || isMarkingAll}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 py-1 text-[13px] font-semibold text-brand-700 transition-colors hover:bg-brand-50 disabled:cursor-not-allowed disabled:text-slate-400 disabled:hover:bg-transparent"
          >
            <CheckCheck className="h-4 w-4 shrink-0" />
            <span>{isMarkingAll ? "Đang xử lý…" : "Đọc tất cả"}</span>
          </button>
        </div>
        <PwaBadgePermission />
      </div>

      {/* List */}
      <div className="max-h-[min(27rem,calc(100dvh-14rem))] space-y-2 overflow-y-auto overscroll-contain bg-slate-50/75 p-3">
        {failed && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            <span>Không thể tải thông báo.</span>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-red-700 shadow-sm ring-1 ring-red-200 hover:bg-red-50"
            >
              Thử lại
            </button>
          </div>
        )}

        {loading && (
          <div role="status" className="space-y-2 py-2">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="flex animate-pulse items-start gap-3 rounded-xl border border-border/60 bg-white p-3.5"
              >
                <div className="h-9 w-9 shrink-0 rounded-xl bg-slate-200" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/3 rounded bg-slate-200" />
                  <div className="h-3.5 w-full rounded bg-slate-100" />
                  <div className="h-3 w-1/3 rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && !failed && items.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-white px-4 py-8 text-center">
            <span
              className={`mb-2.5 grid h-11 w-11 place-items-center rounded-full ${
                unreadOnly
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {unreadOnly ? (
                <CheckCheck className="h-5 w-5" />
              ) : (
                <Bell className="h-5 w-5" />
              )}
            </span>
            <p className="text-sm font-semibold text-text-primary">
              {unreadOnly ? "Bạn đã đọc hết thông báo" : "Chưa có thông báo nào"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {unreadOnly
                ? "Mọi công việc mới hoặc cập nhật sẽ xuất hiện tại đây."
                : "Khi có công việc mới hoặc nhắc hạn, hệ thống sẽ báo tại đây."}
            </p>
          </div>
        )}

        {!loading &&
          items.map((notification) => {
            const action = getNotificationAction(notification);
            const isUnread = !notification.readAt;
            const canInteract = Boolean(action) || isUnread;
            const visual = getNotificationVisual(notification);
            const Icon = visual.icon;
            const cleanBody = formatNotificationBody(notification.body);

            const innerContent = (
              <>
                <span
                  className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${visual.badgeClass}`}
                  aria-hidden="true"
                >
                  <Icon className="h-[18px] w-[18px]" />
                </span>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[14px] font-bold leading-snug text-text-primary [overflow-wrap:anywhere]">
                      {notification.title}
                    </span>
                    {isUnread && (
                      <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-700 px-2 py-0.5 text-[11px] font-semibold leading-none text-white">
                        Mới
                      </span>
                    )}
                  </div>

                  {cleanBody && (
                    <p className="text-[13.5px] leading-relaxed text-slate-700 line-clamp-2 [overflow-wrap:anywhere]">
                      {cleanBody}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <time
                      dateTime={notification.createdAt}
                      className="text-xs font-medium text-text-secondary"
                    >
                      {formatRelativeVN(notification.createdAt)}
                    </time>
                    {action && (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-700 group-hover:text-brand-800">
                        {action.label}
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    )}
                  </div>
                </div>
              </>
            );

            const cardClass = `group flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-all ${
              isUnread
                ? "border-brand-300 bg-brand-50/45 shadow-sm hover:border-brand-500 hover:bg-brand-50/75"
                : "border-border/80 bg-white hover:border-brand-300 hover:bg-white hover:shadow-sm"
            }`;

            return canInteract ? (
              <button
                key={notification.id}
                type="button"
                onClick={() => onOpenNotification(notification)}
                className={`${cardClass} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700`}
              >
                {innerContent}
              </button>
            ) : (
              <div key={notification.id} className={cardClass}>
                {innerContent}
              </div>
            );
          })}
      </div>

      {/* Footer */}
      <div className="border-t border-border bg-white p-2.5">
        <Link
          to="/notifications"
          onClick={onClose}
          className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100/80 px-3 text-[13.5px] font-semibold text-brand-800 transition-colors hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
        >
          <span>Xem toàn bộ thông báo</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
