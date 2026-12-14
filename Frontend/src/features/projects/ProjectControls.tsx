import { useState } from "react";
import { CalendarDays } from "lucide-react";
import {
  Button,
  ConfirmDialog,
  DatePicker,
  Input,
  Select,
  Textarea,
  useToast,
} from "../../components/ui";
import type { Project } from "../../shared/data-contract";
import { formatDateVN, toDateKeyVN } from "../../shared/datetime";
import { workspaceRepository } from "../../shared/repository";
import type { Summary } from "./project-data";

export function ProjectEditor({
  project,
  userId,
  close,
  onSaved,
}: {
  project?: Project;
  userId: string;
  close: () => void;
  onSaved: (status: Project["status"]) => void;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [start, setStart] = useState(toDateKeyVN(project?.startAt));
  const [end, setEnd] = useState(toDateKeyVN(project?.endAt));
  const [validStart, setValidStart] = useState(true);
  const [validEnd, setValidEnd] = useState(true);
  const [status, setStatus] = useState(project?.status ?? "ACTIVE");
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();
  const save = async () => {
    if (saving) return;
    if (!name.trim()) return showToast("Vui lòng nhập tên dự án.", "error");
    if (!validStart || !validEnd)
      return showToast("Vui lòng nhập ngày hợp lệ.", "error");
    if (start && end && start > end)
      return showToast("Ngày kết thúc không được trước ngày bắt đầu.", "error");
    setSaving(true);
    try {
      const fields = {
        name: name.trim(),
        description: description.trim(),
        startAt: start
          ? new Date(start + "T00:00:00+07:00").toISOString()
          : null,
        endAt: end ? new Date(end + "T23:59:59.999+07:00").toISOString() : null,
      };
      if (project)
        await workspaceRepository.updateProject(project.id, {
          ...fields,
          status,
        });
      else
        await workspaceRepository.createProject({
          ...fields,
          ownerId: userId,
          status: "ACTIVE",
        });
      showToast(project ? "Đã cập nhật dự án." : "Đã tạo dự án.", "success");
      onSaved(status);
      close();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Không lưu được dự án.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <ConfirmDialog
      isOpen
      title={project ? "Chỉnh sửa dự án" : "Thêm dự án mới"}
      onCancel={() => {
        if (!saving) close();
      }}
      onConfirm={save}
      isLoading={saving}
      confirmLabel={project ? "Lưu thay đổi" : "Tạo dự án"}
    >
      <div className="space-y-4 pt-2">
        <Input
          label="Tên dự án"
          required
          maxLength={160}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Textarea
          label="Mô tả mục tiêu"
          rows={3}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <div className="text-sm font-semibold">Ngày bắt đầu</div>
            <DatePicker
              label="Ngày bắt đầu"
              value={start}
              clearable
              onChange={setStart}
              onValidationChange={setValidStart}
            />
          </div>
          <div className="space-y-1.5">
            <div className="text-sm font-semibold">Ngày kết thúc dự kiến</div>
            <DatePicker
              label="Ngày kết thúc dự kiến"
              value={end}
              clearable
              align="right"
              onChange={setEnd}
              onValidationChange={setValidEnd}
            />
          </div>
        </div>
        {project && (
          <Select
            label="Trạng thái"
            value={status}
            onChange={(e) => setStatus(e.target.value as Project["status"])}
          >
            <option value="ACTIVE">Đang triển khai</option>
            <option value="ARCHIVED">Đã lưu trữ</option>
          </Select>
        )}
        {status === "ARCHIVED" && (
          <p className="text-sm text-text-secondary">
            Các việc đã giao vẫn tiếp tục xử lý. Hãy khôi phục dự án trước khi
            giao thêm việc.
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

export function ProjectSummary({
  project,
  leader,
  owner,
}: {
  project: Summary;
  leader: boolean;
  owner?: string;
}) {
  const { stats, startAt, endAt } = project;
  const active = project.status === "ACTIVE";
  const days = endAt
    ? Math.round(
        (Date.parse(toDateKeyVN(endAt)) - Date.parse(toDateKeyVN(new Date()))) /
          86400000,
      )
    : Infinity;
  const warn =
    active && days <= 3 && (!stats.total || stats.completed < stats.total);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-text-secondary">
        <span
          className={active ? "font-semibold text-brand-800" : "font-semibold"}
        >
          {active ? "Đang triển khai" : "Đã lưu trữ"}
        </span>
        <span>
          Phụ trách{" "}
          <strong className="text-text-primary">
            {owner || "Chưa xác định"}
          </strong>
        </span>
        {(startAt || endAt) && (
          <span className="flex flex-wrap items-center gap-1.5">
            <CalendarDays className="h-4 w-4" />
            {startAt && formatDateVN(startAt)}{" "}
            {endAt && (startAt ? "– " : "Đến ") + formatDateVN(endAt)}
          </span>
        )}
        {warn && (
          <strong className={days < 0 ? "text-danger" : "text-amber-800"}>
            {days < 0
              ? "Quá hạn dự án"
              : days === 0
                ? "Đến hạn hôm nay"
                : "Còn " + days + " ngày"}
          </strong>
        )}
      </div>
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
          <span>
            {leader ? "Tiến độ toàn dự án" : "Tiến độ công việc của bạn"}
          </span>
          <span className="text-brand-800">
            {stats.completed}/{stats.total} việc · {stats.percent}%
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Tỷ lệ hoàn thành"
          aria-valuenow={stats.percent}
          className="h-2.5 overflow-hidden rounded-full bg-slate-100"
        >
          <div
            className="h-full rounded-full bg-brand-700 transition-all"
            style={{ width: stats.percent + "%" }}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {(
          [
            ["Tổng việc", stats.total, "bg-slate-50"],
            ["Đang làm", stats.inProgress, "bg-blue-50 text-blue-900"],
            ["Đã xong", stats.completed, "bg-emerald-50 text-emerald-900"],
            ["Quá hạn", stats.overdue, "bg-red-50 text-red-800"],
          ] as const
        ).map(([label, n, color]) => (
          <div key={label} className={"rounded-btn p-3 " + color}>
            {label}
            <strong className="block text-lg">{n}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export function LoadError({ retry }: { retry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-btn bg-red-50 p-4 text-red-900"
    >
      Không tải được dữ liệu dự án.{" "}
      <Button variant="outline" onClick={retry}>
        Thử lại
      </Button>
    </div>
  );
}
