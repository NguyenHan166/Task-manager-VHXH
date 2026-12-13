import { useEffect, useRef, useState } from "react";
import { CalendarClock, UserRound, X } from "lucide-react";
import { PriorityBadge, StatusBadge } from "../../components/ui";
import type { Task, User } from "../../shared/data-contract";
import { formatDateTimeVN } from "../../shared/datetime";
import { workspaceRepository } from "../../shared/repository";

type Props = {
  task: Task;
  users: User[];
  currentUser: User;
  isLeader: boolean;
  onClose: () => void;
};

export function SubtaskDetailDialog({ task, users, currentUser, isLeader, onClose }: Props) {
  const [progress, setProgress] = useState(task.progressPercent);
  const [blocked, setBlocked] = useState(task.isBlocked);
  const [reason, setReason] = useState(task.blockedReason ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const canUpdate = !task.archivedAt && (isLeader || task.primaryAssigneeId === currentUser.id) &&
    (task.status === "TODO" || task.status === "IN_PROGRESS");
  const assignee = users.find((user) => user.id === task.primaryAssigneeId);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  const save = async () => {
    if (blocked && !reason.trim()) {
      setError("Vui lòng nhập nội dung vướng mắc.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await workspaceRepository.updateTaskProgress(task.id, {
        progressPercent: progress,
        isBlocked: blocked,
        blockedReason: blocked ? reason.trim() : null,
      }, currentUser.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể cập nhật tiến độ.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-3 sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="subtask-dialog-title" className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs font-bold text-text-muted">{task.code}</span><StatusBadge status={task.status} /><PriorityBadge priority={task.priority} /></div>
            <h2 id="subtask-dialog-title" className="break-words text-lg font-bold text-text-primary">{task.title}</h2>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Đóng chi tiết việc con" className="rounded-lg p-3 text-text-secondary hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="space-y-5 px-5 py-5 sm:px-6">
          <div className="grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div className="flex min-w-0 items-start gap-2"><UserRound className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" /><div><div className="text-sm text-text-secondary">Người thực hiện</div><div className="break-words font-semibold">{assignee?.displayName || "Chưa xác định"}</div></div></div>
            <div className="flex items-start gap-2"><CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" /><div><div className="text-sm text-text-secondary">Hạn hoàn thành</div><div className="font-semibold">{task.dueAt ? formatDateTimeVN(task.dueAt) : "Không có hạn"}</div></div></div>
          </div>
          <div><h3 className="text-sm font-semibold text-text-primary">Kết quả cần đạt</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm text-text-secondary">{task.deliverable || "Chưa có yêu cầu cụ thể."}</p></div>
          <div className="space-y-2"><div className="flex justify-between text-sm font-semibold"><span>Tiến độ</span><span>{canUpdate ? progress : task.progressPercent}%</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-700" style={{ width: `${canUpdate ? progress : task.progressPercent}%` }} /></div>{canUpdate && <input aria-label="Tiến độ việc con" type="range" min="0" max="100" value={progress} onChange={(event) => setProgress(Number(event.target.value))} className="h-11 w-full accent-brand-700" />}</div>
          {canUpdate ? <div className="space-y-2"><label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={blocked} onChange={(event) => setBlocked(event.target.checked)} className="h-5 w-5 accent-brand-700" /> Có vướng mắc</label>{blocked && <textarea aria-label="Nội dung vướng mắc" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} className="w-full rounded-lg border border-border p-3 text-sm" placeholder="Mô tả vướng mắc" />}</div> : task.isBlocked && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Vướng mắc: {task.blockedReason}</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-border px-5 py-4 sm:px-6"><button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">Đóng</button>{canUpdate && <button type="button" disabled={saving} onClick={() => void save()} className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Đang lưu…" : "Lưu tiến độ"}</button>}</footer>
      </section>
    </div>
  );
}
