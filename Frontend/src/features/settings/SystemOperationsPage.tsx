import { useEffect, useState } from "react";
import { Breadcrumb, Button, Card, CardContent, PageHeader } from "../../components/ui";
import { apiClient, isAbortError, isMockMode } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";

interface QueueSummary { pending: number; processing: number; failed: number; oldestAt: string | null }
interface OperationsOverview {
  generatedAt: string;
  databaseSizeBytes: number | null;
  email: QueueSummary;
  zalo: QueueSummary;
  errors: { last24Hours: number; lastAt: string | null };
  backup: { enabled: boolean; lastSuccessAt: string | null; status: string };
}
interface FailedEmailPage {
  total: number;
  items: { id: string; errorCode: string | null; failedAt: string | null; createdAt: string; user: { displayName: string } }[];
}

interface OperationsSnapshot {
  generatedAt: string;
  uptimeSeconds: number;
  memoryBytes: { rss: number; heapUsed: number; external: number };
  cpuUsage: { windowMs: number; percentOfOneCore: number };
  counters: Record<string, number>;
  kpiQueryLatencyMs: { count: number; average: number; max: number; p95RecentWindow: number };
  databaseConnections: number;
  databaseConnectionLimit: number;
  backup: {
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    status: string;
    retentionDays: number;
    lastRestoreDrillAt: string | null;
  };
}

const bytes = (value: number) => {
  if (value >= 1024 * 1024 * 1024) return String((value / (1024 * 1024 * 1024)).toFixed(2)) + " GB";
  if (value < 1024 * 1024) return String(Math.round(value / 1024)) + " KB";
  return String((value / (1024 * 1024)).toFixed(1)) + " MB";
};
const duration = (seconds: number) => {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [days ? String(days) + " ngày" : "", hours ? String(hours) + " giờ" : "", String(minutes) + " phút"].filter(Boolean).join(" ");
};
const date = (value: string | null) => value ? formatDateTimeVN(value) : "Chưa có";
const backupStatus = (value: string) => ({ RUNNING: "Đang chạy", SUCCEEDED: "Thành công", FAILED: "Thất bại", NEVER: "Chưa có lần sao lưu" } as Record<string, string>)[value] ?? value;

export function SystemOperationsPage() {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot>();
  const [version, refresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [overview, setOverview] = useState<OperationsOverview>();
  const [overviewError, setOverviewError] = useState("");
  const [showEmailErrors, setShowEmailErrors] = useState(false);
  const [emailErrors, setEmailErrors] = useState<{ version: number; page: FailedEmailPage } | null>(null);
  const [emailError, setEmailError] = useState("");

  useEffect(() => {
    if (isMockMode) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    setOverviewError("");
    void Promise.allSettled([
      apiClient.request<OperationsSnapshot>("/operations/metrics", { signal: controller.signal }),
      apiClient.request<OperationsOverview>("/operations/overview", { signal: controller.signal }),
    ]).then(([metricsRes, overviewRes]) => {
      if (!active) return;
      if (metricsRes.status === "fulfilled") {
        setSnapshot(metricsRes.value);
      } else if (!isAbortError(metricsRes.reason)) {
        setError(metricsRes.reason instanceof Error ? metricsRes.reason.message : "Không thể tải trạng thái vận hành.");
      }
      if (overviewRes.status === "fulfilled") {
        setOverview(overviewRes.value);
      } else if (!isAbortError(overviewRes.reason)) {
        setOverviewError("Không thể tải tổng quan hàng đợi và dung lượng. Vui lòng thử làm mới.");
      }
    }).finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [version]);

  useEffect(() => {
    if (isMockMode || !showEmailErrors) return;
    if (overview && overview.email.failed === 0) {
      setEmailErrors({ version, page: { total: 0, items: [] } });
      return;
    }
    if (emailErrors?.version === version) return;
    const controller = new AbortController();
    let active = true;
    setEmailError("");
    void apiClient.request<FailedEmailPage>("/admin/email/jobs?page=1&status=FAILED", { signal: controller.signal })
      .then((response) => { if (active) setEmailErrors({ version, page: response }); })
      .catch((cause) => {
        if (isAbortError(cause)) return;
        if (active) setEmailError("Không thể tải danh sách email lỗi.");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [showEmailErrors, version, overview, emailErrors?.version]);

  const metrics = snapshot ? [
    ["Thời gian chạy", duration(snapshot.uptimeSeconds)],
    ["CPU gần đây", String(snapshot.cpuUsage.percentOfOneCore) + "%"],
    ["Bộ nhớ tiến trình", bytes(snapshot.memoryBytes.rss)],
    ["Kết nối PostgreSQL", String(snapshot.databaseConnections) + "/" + String(snapshot.databaseConnectionLimit)],
    ["Độ trễ KPI trung bình", String(snapshot.kpiQueryLatencyMs.average) + " ms"],
    ["Độ trễ KPI p95 gần đây", String(snapshot.kpiQueryLatencyMs.p95RecentWindow) + " ms"],
  ] : [];

  return (
      <div className="space-y-5">
        <Breadcrumb items={[{ label: "Quản trị hệ thống", href: "/settings" }, { label: "Vận hành" }]} />
        <PageHeader
          title="Vận hành hệ thống"
          subtitle={snapshot ? "Cập nhật " + formatDateTimeVN(snapshot.generatedAt) : "Tài nguyên máy chủ, PostgreSQL và sao lưu."}
          actions={
            <Button variant="outline" onClick={() => refresh((value) => value + 1)} disabled={loading}>
              <RefreshCw className={"mr-1.5 h-4 w-4 " + (loading ? "animate-spin" : "")} />
              Làm mới
            </Button>
          }
        />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        {overviewError && <p role="alert" className="text-sm text-danger">{overviewError}</p>}
        {overview && <>
          <section aria-labelledby="overview-heading" className="space-y-3">
            <h2 id="overview-heading" className="text-lg font-semibold">Tổng quan vận hành</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Card className="p-4"><p className="text-sm text-text-secondary">Dung lượng PostgreSQL</p><p className="mt-1 text-xl font-semibold">{overview.databaseSizeBytes === null ? "Không có dữ liệu" : bytes(overview.databaseSizeBytes)}</p><p className="mt-1 text-xs text-text-secondary">Dung lượng cơ sở dữ liệu hiện tại</p></Card>
              <Card className="p-4"><p className="text-sm text-text-secondary">Lỗi máy chủ trong 24 giờ</p><p className="mt-1 text-xl font-semibold">{overview.errors.last24Hours}</p><p className="mt-1 text-xs text-text-secondary">Gần nhất {date(overview.errors.lastAt)}</p><Link className="mt-2 inline-block text-sm font-semibold text-brand-700 underline" to="/admin/errors">Xem nhật ký lỗi</Link></Card>
              <Card className="p-4"><p className="text-sm text-text-secondary">Sao lưu tự động</p><p className={"mt-1 text-lg font-semibold " + (overview.backup.enabled ? "text-text-primary" : "text-warning")}>{overview.backup.enabled ? "Đã cấu hình" : "Chưa cấu hình"}</p><p className="mt-1 text-xs text-text-secondary">{overview.backup.enabled ? "Thành công gần nhất " + date(overview.backup.lastSuccessAt) : "Sao lưu tự động chưa hoạt động. Vui lòng kiểm tra cấu hình."}</p></Card>
              <Card className="p-4"><p className="text-sm text-text-secondary">Thông báo gửi lỗi</p><p className="mt-1 text-xl font-semibold">{overview.email.failed + overview.zalo.failed}</p><p className="mt-1 text-xs text-text-secondary">Tổng số đang ở trạng thái gửi lỗi</p></Card>
            </div>
          </section>
          <section aria-labelledby="queue-heading" className="space-y-3">
            <h2 id="queue-heading" className="text-lg font-semibold">Hàng đợi thông báo</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {([ ["Email", overview.email], ["Zalo", overview.zalo] ] as const).map(([name, queue]) => <Card key={name} className="p-4">
                <h3 className="font-semibold">{name}</h3>
                <dl className="mt-3 grid grid-cols-3 gap-2 text-sm"><div><dt className="text-text-secondary">Đang chờ</dt><dd className="text-lg font-semibold">{queue.pending}</dd></div><div><dt className="text-text-secondary">Đang xử lý</dt><dd className="text-lg font-semibold">{queue.processing}</dd></div><div><dt className="text-text-secondary">Gửi lỗi</dt><dd className="text-lg font-semibold">{queue.failed}</dd></div></dl>
                <p className="mt-2 text-sm text-text-secondary">Việc chờ lâu nhất được tạo lúc {date(queue.oldestAt)}</p>
                {name === "Zalo" ? <Link className="mt-2 inline-block text-sm font-semibold text-brand-700 underline" to="/settings/zalo">Xem tích hợp và nhật ký Zalo</Link> : <button type="button" className="mt-2 text-sm font-semibold text-brand-700 underline disabled:cursor-not-allowed disabled:opacity-50" aria-expanded={showEmailErrors} disabled={queue.failed === 0 && !showEmailErrors} onClick={() => setShowEmailErrors(!showEmailErrors)}>{showEmailErrors ? "Ẩn email gửi lỗi" : "Xem email gửi lỗi"}</button>}
                {name === "Email" && showEmailErrors && <div className="mt-3 space-y-2 text-sm">{emailError && <p role="alert" className="text-danger">{emailError}</p>}{!emailErrors && !emailError && <p>Đang tải…</p>}{emailErrors && <><p className="text-text-secondary">Hiển thị tối đa 50 email lỗi gần nhất trong tổng số {emailErrors.page.total}.</p>{emailErrors.page.items.length === 0 ? <p>Không có email gửi lỗi.</p> : <ul className="divide-y divide-border">{emailErrors.page.items.map((item) => <li key={item.id} className="py-2"><span className="font-medium">{item.user.displayName}</span><span className="text-text-secondary"> · {date(item.failedAt ?? item.createdAt)} · {item.errorCode ?? "Không có mã lỗi"}</span></li>)}</ul>}</>}</div>}
              </Card>)}
            </div>
          </section>
        </>}
        {snapshot && <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {metrics.map(([name, value]) => (
              <Card key={name} className="p-4">
                <p className="text-sm text-text-secondary">{name}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </Card>
            ))}
          </div>
          <Card>
            <CardContent className="space-y-3 p-4">
              <div>
                <h2 className="font-semibold">Sao lưu dữ liệu</h2>
                <p className="text-sm text-text-secondary">Giữ lại {snapshot.backup.retentionDays} ngày</p>
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-text-secondary">Trạng thái lần gần nhất</dt><dd className="font-medium">{backupStatus(snapshot.backup.status)}</dd></div>
                <div><dt className="text-text-secondary">Lần thử gần nhất</dt><dd className="font-medium">{date(snapshot.backup.lastAttemptAt)}</dd></div>
                <div><dt className="text-text-secondary">Sao lưu thành công gần nhất</dt><dd className="font-medium">{date(snapshot.backup.lastSuccessAt)}</dd></div>
                <div><dt className="text-text-secondary">Diễn tập khôi phục gần nhất</dt><dd className="font-medium">{date(snapshot.backup.lastRestoreDrillAt)}</dd></div>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-3 p-4">
              <h2 className="font-semibold">Bộ đếm vận hành từ lúc khởi động</h2>
              {Object.keys(snapshot.counters).length ? (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {Object.entries(snapshot.counters).sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => (
                    <div key={name} className="flex justify-between gap-3 rounded-btn border border-border/70 px-3 py-2 text-sm">
                      <span className="break-all text-text-secondary">{name}</span><strong>{value}</strong>
                    </div>
                  ))}
                </div>
              ) : <p className="text-sm text-text-secondary">Chưa có bộ đếm phát sinh.</p>}
            </CardContent>
          </Card>
        </>}
      </div>
  );
}
