import { useEffect, useState } from "react";
import { Breadcrumb, Button, Card, CardContent, PageHeader, useToast } from "../../components/ui";
import { apiClient, isAbortError, isMockMode } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";
import { getZaloAdminOverview, invalidateZaloOverviewCache, type ZaloAdminConfig, type ZaloAdminOverview } from "./zalo-admin-cache";

const BASE = "/admin/zalo";
const FIELD = "w-full rounded-btn border border-border bg-surface px-3 py-2 text-text-primary";
const STATUSES: Record<string, string> = {
  PENDING: "Đang chờ", PROCESSING: "Đang gửi", SENT: "API đã nhận",
  FAILED: "Thất bại", SKIPPED: "Đã bỏ qua", CANCELLED: "Đã hủy",
};
  const ROLES = { SYSTEM_ADMIN: "Quản trị hệ thống", MANAGER: "Trưởng phòng", DEPUTY_MANAGER: "Phó phòng", STAFF: "Chuyên viên" };
type Config = ZaloAdminConfig;
type Overview = ZaloAdminOverview;
interface Recipient {
  id: string; displayName: string; jobTitle: string; role: keyof typeof ROLES;
  linked: boolean; enabled: boolean; linkedAt?: string; lastSentAt?: string; lastError?: string;
}
interface Job {
  id: string; userId: string; kind: string; status: string; attempts: number;
  createdAt: string; sentAt?: string; nextAttemptAt: string; errorCode?: string;
  user: { displayName: string };
}
interface Page<T> { items: T[]; total: number; page: number }
interface Connection {
  connected: boolean; botId?: string; accountName?: string; webhookUrl?: string;
  checkedAt: string; errorCode?: string;
}
const date = (value?: string) => value ? formatDateTimeVN(value) : "—";
const label = (titles: Record<string, string>, kind: string) =>
  titles[kind] ?? ({ TEST: "Tin thử", LINKED: "Xác nhận liên kết", URGENT: "Thông báo khẩn" } as Record<string, string>)[kind] ?? kind;

function exportJobs(items: Job[], titles: Record<string, string>) {
  const cell = (value: string | number) => {
    const raw = String(value);
    return '"' + (/^[\s]*[=+@-]/.test(raw) || /^[\t\r]/.test(raw) ? "'" + raw : raw).replace(/"/g, '""') + '"';
  };
  const rows = [["Người nhận", "Loại", "Trạng thái", "Số lần thử", "Thời điểm tạo", "Thời điểm gửi", "Mã lỗi"],
    ...items.map((job) => [job.user.displayName, label(titles, job.kind), STATUSES[job.status] ?? job.status, job.attempts,
      date(job.createdAt), date(job.sentAt), job.errorCode ?? ""])];
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "nhat-ky-zalo.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ZaloAdminPage() {
  const { showToast } = useToast();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [tab, setTab] = useState<"users" | "jobs" | "message" | "settings">("users");
  const [connection, setConnection] = useState<Connection | null>(null);
  const [users, setUsers] = useState<Page<Recipient>>();
  const [jobs, setJobs] = useState<Page<Job>>();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [linkFilter, setLinkFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [userFilter, setUserFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [version, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listLoading, setListLoading] = useState(false);
  const [settings, setSettings] = useState<Config>();
  const [templates, setTemplates] = useState<Record<string, string>>({});
  const [templateKey, setTemplateKey] = useState("TASK_ASSIGNED");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [target, setTarget] = useState("people");
  const [role, setRole] = useState("STAFF");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [schedule, setSchedule] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [preview, setPreview] = useState<{ recipients: number; text: string; requestId: string; proof: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (isMockMode) return;
    const controller = new AbortController();
    let active = true;
    void getZaloAdminOverview({ force: version > 0, signal: controller.signal }).then((result) => {
      if (!active) return;
      setOverview(result);
      setSettings((old) => old ?? result.settings);
      if (version === 0) setTemplates(result.templates);
      setError("");
    }).catch((cause) => {
      if (isAbortError(cause)) return;
      if (active) setError("Không thể tải thông tin tích hợp.");
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [version]);

  useEffect(() => {
    if (isMockMode) return;
    if (tab !== "users" && tab !== "jobs") return;
    const controller = new AbortController();
    let active = true;
    setListLoading(true);
    const query = new URLSearchParams({ page: String(page) });
    if (tab === "users") {
      if (debouncedSearch.trim()) query.set("search", debouncedSearch.trim());
      if (linkFilter) query.set("state", linkFilter);
    } else {
      if (statusFilter) query.set("status", statusFilter);
      if (kindFilter) query.set("kind", kindFilter);
      if (userFilter) query.set("userId", userFilter);
      if (from) query.set("from", from);
      if (to) query.set("to", to);
    }
    const path = `${BASE}/${tab}?${query.toString()}`;
    const request = tab === "users"
      ? apiClient.request<Page<Recipient>>(path, { signal: controller.signal }).then((result) => { if (active) setUsers(result); })
      : apiClient.request<Page<Job>>(path, { signal: controller.signal }).then((result) => { if (active) setJobs(result); });
    void request
      .catch((cause) => {
        if (isAbortError(cause)) return;
        if (active) setError("Không thể tải danh sách.");
      })
      .finally(() => { if (active) setListLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [tab, page, debouncedSearch, linkFilter, statusFilter, kindFilter, userFilter, from, to, version]);

  async function action<T>(path: string, method = "POST", payload?: unknown) {
    setBusy(true);
    try {
      return await apiClient.request<T>(BASE + path, { method, body: payload ? JSON.stringify(payload) : undefined });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "Không thể thực hiện thao tác.", "error");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  function switchTab(next: typeof tab) {
    setPage(1);
    setTab(next);
    setError("");
  }
  const sendPayload = {
    title, text: message, urgent, sendAt: schedule ? new Date(schedule + ":00+07:00").toISOString() : undefined,
    ...(target === "all" ? { all: true } : target === "role" ? { role } : { userIds: Object.keys(selected) }),
  };
  const total = tab === "users" ? users?.total ?? 0 : jobs?.total ?? 0;
  const sent = overview?.states.SENT ?? 0;
  const failed = overview?.states.FAILED ?? 0;
  const typeLabel = (kind: string) => label(overview?.titles ?? {}, kind);
  const template = templates[templateKey] ?? overview?.defaultTemplates[templateKey] ?? overview?.defaultTemplates.DEFAULT ?? "";
  const templateExample = template.replace(/\{([a-z_]+)\}/g, (_match, key: string) => ({
    title: typeLabel(templateKey), task_code: "Mã nhiệm vụ CV-2026-0018",
    deadline: "Thời hạn 17:00 18/12/2026", summary: "Có 3 nhiệm vụ cần theo dõi.",
  } as Record<string, string>)[key] ?? "");

  return (
      <div className="space-y-5">
        <Breadcrumb items={[{ label: "Cài đặt", href: "/settings" }, { label: "Tích hợp Zalo" }]} />
        <PageHeader title="Tích hợp Zalo" subtitle={overview?.botName ?? "Quản trị thông báo riêng qua Zalo Bot"} actions={<Button variant="outline" onClick={() => { invalidateZaloOverviewCache(); refresh((value) => value + 1); }}>Làm mới</Button>} />
        {error && <p role="alert" className="text-danger">{error}</p>}
        {!overview ? <p role="status">Đang tải tổng quan…</p> : <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["Đã liên kết", `${overview.linked}/${overview.total}`],
              ["Chưa liên kết", overview.total - overview.linked],
              ["Đang bật", overview.enabled],
              ["Hàng đợi", (overview.states.PENDING ?? 0) + (overview.states.PROCESSING ?? 0)],
              ["API đã nhận hôm nay", overview.sentToday],
              ["API đã nhận tháng này", overview.sentMonth],
              ["Lỗi gửi", overview.states.FAILED ?? 0],
              ["Tỷ lệ API chấp nhận", sent + failed ? `${Math.round(sent * 100 / (sent + failed))}%` : "—"],
              ["Hạn mức nội bộ ước tính", `${overview.usedMonth}/${overview.settings.monthlyLimit}`],
            ].map(([name, value]) => <Card key={name} className="p-4"><div className="text-sm text-text-secondary">{name}</div><div className="text-xl font-semibold">{value}</div></Card>)}
          </div>
          {overview.usedMonth >= overview.settings.monthlyLimit * 0.9 && <p role="status" className="text-sm text-amber-700">Sắp chạm hạn mức nội bộ. Tin tổng hợp có thể được hoãn.</p>}
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm">{overview.available ? (overview.polling ? "Bật · Polling cục bộ" : "Bật · Webhook") : "Kênh Zalo đang tắt"}</p>
              <Button variant="outline" size="sm" disabled={busy || !overview.available} onClick={async () => {
                const result = await action<Connection>("/connection", "GET");
                if (result) setConnection(result);
              }}>Kiểm tra kết nối</Button>
            </div>
            {connection && <p className="mt-2 break-all text-sm text-text-secondary">
              {connection.connected ? `${connection.accountName} · ID ${connection.botId} · Webhook ${connection.webhookUrl ?? "chưa đăng ký"}` : `Kết nối lỗi (${connection.errorCode})`}
              {" · "}{date(connection.checkedAt)}
            </p>}
          </Card>
          <div className="flex flex-wrap gap-2" aria-label="Mục quản trị Zalo">
            {Object.entries({ users: "Người dùng", jobs: "Nhật ký gửi", message: "Gửi thông báo", settings: "Thiết lập và mẫu tin" }).map(([id, name]) =>
              <Button key={id} size="sm" variant={tab === id ? "primary" : "outline"} onClick={() => switchTab(id as typeof tab)}>{name}</Button>)}
          </div>
          <Card><CardContent className="space-y-4 pt-4">
            {tab === "users" && <>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className={FIELD} placeholder="Tìm theo họ tên" aria-label="Tìm theo họ tên" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                <select className={FIELD} aria-label="Trạng thái liên kết" value={linkFilter} onChange={(event) => { setLinkFilter(event.target.value); setPage(1); }}>
                  <option value="">Mọi trạng thái</option><option value="linked">Đã liên kết</option><option value="unlinked">Chưa liên kết</option>
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm"><thead><tr className="border-b border-border">
                  <th className="p-2">Họ tên và chức vụ</th><th>Liên kết</th><th>Lần gửi gần nhất</th><th>Thao tác</th>
                </tr></thead><tbody>
                  {users?.items.map((user) => <tr key={user.id} className="border-b border-border">
                    <td className="p-2"><label className="flex items-center gap-2"><input type="checkbox" disabled={!user.linked || !user.enabled} checked={!!selected[user.id]}
                      onChange={(event) => { const next = { ...selected }; if (event.target.checked) next[user.id] = user.displayName; else delete next[user.id]; setSelected(next); setPreview(null); }} />
                      <span>{user.displayName}<small className="block text-text-secondary">{user.jobTitle || ROLES[user.role]}</small></span></label></td>
                    <td className="pr-2">{user.linked ? <>{user.enabled ? "Đã liên kết · Đang bật" : "Đã liên kết · Đang tắt"}<small className="block">{date(user.linkedAt)}</small></> : "Chưa liên kết"}</td>
                    <td className="pr-2">{date(user.lastSentAt)}{user.lastError && <small className="block text-danger">{user.lastError}</small>}</td>
                    <td><div className="flex flex-wrap gap-2 py-2">
                      <button className="underline" onClick={() => { setUserFilter(user.id); switchTab("jobs"); }}>Nhật ký</button>
                      {user.linked && <><button className="underline" disabled={busy || !overview.available} onClick={async () => {
                        if (!window.confirm(`Gửi tin thử cho ${user.displayName}?`)) return;
                        if (await action(`/users/${user.id}/test`)) showToast("Đã đưa tin thử vào hàng đợi.", "success");
                      }}>Gửi thử</button><button className="text-danger underline" disabled={busy} onClick={async () => {
                        if (!window.confirm(`Hủy liên kết Zalo của ${user.displayName}?`)) return;
                        if (await action(`/users/${user.id}/link`, "DELETE")) { invalidateZaloOverviewCache(); refresh((value) => value + 1); }
                      }}>Hủy liên kết</button></>}
                    </div></td>
                  </tr>)}
                </tbody></table>
              </div>
              {!!Object.keys(selected).length && <Button variant="outline" size="sm" onClick={() => { setTarget("people"); switchTab("message"); }}>
                Soạn tin cho {Object.keys(selected).length} người
              </Button>}
            </>}
            {tab === "jobs" && <>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <select className={FIELD} aria-label="Trạng thái gửi" value={statusFilter} onChange={(event) => { setPage(1); setStatusFilter(event.target.value); }}>
                  <option value="">Mọi trạng thái</option>{Object.entries(STATUSES).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                </select>
                <select className={FIELD} aria-label="Loại thông báo" value={kindFilter} onChange={(event) => { setPage(1); setKindFilter(event.target.value); }}>
                  <option value="">Mọi loại tin</option>{Object.entries(overview.titles).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
                </select>
                <label className="text-sm">Từ ngày<input type="date" className={FIELD} value={from} onChange={(event) => { setPage(1); setFrom(event.target.value); }} /></label>
                <label className="text-sm">Trước ngày<input type="date" className={FIELD} value={to} onChange={(event) => { setPage(1); setTo(event.target.value); }} /></label>
              </div>
              <div className="flex gap-2">
                {userFilter && <Button size="sm" variant="outline" onClick={() => { setPage(1); setUserFilter(""); }}>Bỏ lọc người nhận</Button>}
                <Button size="sm" variant="outline" disabled={!jobs?.items.length} onClick={() => jobs && exportJobs(jobs.items, overview.titles)}>Xuất CSV trang này</Button>
              </div>
              <div className="overflow-x-auto"><table className="w-full text-left text-sm">
                <thead><tr className="border-b border-border"><th className="p-2">Người nhận</th><th>Loại tin</th><th>Trạng thái</th><th>Thời điểm</th><th>Thao tác</th></tr></thead>
                <tbody>{jobs?.items.map((job) => <tr key={job.id} className="border-b border-border">
                  <td className="p-2">{job.user.displayName}</td><td>{typeLabel(job.kind)}</td>
                  <td>{STATUSES[job.status]}{job.errorCode && <small className="block text-text-secondary">{job.errorCode}</small>}</td>
                  <td>{date(job.sentAt ?? (job.status === "PENDING" ? job.nextAttemptAt : job.createdAt))}</td>
                  <td>{(job.status === "PENDING" || (job.status === "FAILED" && job.attempts < 5 && ["RATE_LIMIT", "TOKEN_REJECTED", "ZALO_500", "ZALO_502", "ZALO_503", "ZALO_504"].includes(job.errorCode ?? ""))) &&
                    <button className="underline" disabled={busy} onClick={async () => {
                      if (!window.confirm(job.status === "PENDING" ? "Hủy tin đang chờ?" : "Đưa tin này vào hàng đợi lại?")) return;
                      if (await action(`/jobs/${job.id}/${job.status === "PENDING" ? "cancel" : "retry"}`)) { invalidateZaloOverviewCache(); refresh((value) => value + 1); }
                    }}>{job.status === "PENDING" ? "Hủy" : "Gửi lại"}</button>}</td>
                </tr>)}</tbody>
              </table></div>
            </>}
            {(tab === "users" || tab === "jobs") && <>
              {listLoading ? <p role="status">Đang tải danh sách…</p> : total === 0 && <p>Không có kết quả.</p>}
              <div className="flex items-center gap-3 text-sm">
                <Button size="sm" variant="outline" disabled={page === 1 || listLoading} onClick={() => setPage(page - 1)}>Trang trước</Button>
                <span>Trang {page} · {total} kết quả</span>
                <Button size="sm" variant="outline" disabled={page * 20 >= total || listLoading} onClick={() => setPage(page + 1)}>Trang sau</Button>
              </div>
            </>}
            {tab === "message" && <form className="space-y-4" onChange={() => setPreview(null)} onSubmit={async (event) => {
              event.preventDefault();
              const result = await action<NonNullable<typeof preview>>("/announcements", "POST", sendPayload);
              if (result) setPreview(result);
            }}>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>Người nhận<select className={FIELD} value={target} onChange={(event) => setTarget(event.target.value)}>
                  <option value="people">Danh sách đã chọn</option><option value="role">Theo vai trò</option><option value="all">Tất cả người đã liên kết</option>
                </select></label>
                {target === "role" && <label>Vai trò<select className={FIELD} value={role} onChange={(event) => setRole(event.target.value)}>
                  {Object.entries(ROLES).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select></label>}
                <label>Giờ gửi theo giờ Việt Nam<input className={FIELD} type="datetime-local" value={schedule} onChange={(event) => setSchedule(event.target.value)} /></label>
              </div>
              {target === "people" && <div className="text-sm">{Object.values(selected).join(", ") || "Chọn người nhận trên tab Người dùng."}</div>}
              <label className="block">Tiêu đề<input className={FIELD} required maxLength={150} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
              <label className="block">Nội dung<textarea className={FIELD} rows={4} required maxLength={1400} value={message} onChange={(event) => setMessage(event.target.value)} /></label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} />Đánh dấu khẩn</label>
              <Button type="submit" disabled={busy || !overview.available}>Xem trước</Button>
              {preview && <div className="space-y-3 rounded-btn border border-border p-3">
                <p className="font-semibold">{preview.recipients} người dự kiến nhận</p><p className="whitespace-pre-wrap">{preview.text}</p>
                <Button type="button" disabled={busy || !preview.recipients} onClick={async () => {
                  if (!window.confirm(`Xác nhận lên lịch gửi thông báo cho ${preview.recipients} người?`)) return;
                  const result = await action<{ queued: number }>("/announcements", "POST", { ...sendPayload, confirmed: true, requestId: preview.requestId, proof: preview.proof });
                  if (result) { setPreview(null); showToast(`Đã xếp hàng ${result.queued} tin.`, "success"); invalidateZaloOverviewCache(); refresh((value) => value + 1); }
                }}>Xác nhận gửi</Button>
              </div>}
            </form>}
            {tab === "settings" && settings && <form className="space-y-4" onSubmit={async (event) => {
              event.preventDefault();
              if (await action("/config", "PATCH", { settings, templates })) {
                showToast("Đã lưu thiết lập Zalo.", "success");
                invalidateZaloOverviewCache();
                refresh((value) => value + 1);
              }
            }}>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Object.entries({ monthlyLimit: "Hạn mức nội bộ tháng", userDailyLimit: "Giới hạn mỗi người mỗi ngày" }).map(([key, name]) =>
                  <label key={key}>{name}<input className={FIELD} required min={1} type="number" value={settings[key as "monthlyLimit"]} onChange={(event) => setSettings({ ...settings, [key]: event.target.valueAsNumber })} /></label>)}
              </div>
              <label className="block">Mẫu tin<select className={FIELD} value={templateKey} onChange={(event) => setTemplateKey(event.target.value)}>
                {Object.entries(overview.titles).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select></label>
              <p className="text-sm text-text-secondary">Biến hỗ trợ {overview.variables.map((key) => `{${key}}`).join(", ")}</p>
              <textarea className={FIELD} aria-label="Nội dung mẫu tin" value={template} rows={4} maxLength={1500} onChange={(event) => setTemplates({ ...templates, [templateKey]: event.target.value })} />
              <p className="whitespace-pre-wrap rounded-btn border border-border p-3 text-sm">{templateExample}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => { const values = { ...templates }; delete values[templateKey]; setTemplates(values); }}>Khôi phục mẫu mặc định</Button>
                <Button type="submit" disabled={busy}>Lưu thiết lập</Button>
              </div>
            </form>}
          </CardContent></Card>
        </>}
      </div>
  );
}
