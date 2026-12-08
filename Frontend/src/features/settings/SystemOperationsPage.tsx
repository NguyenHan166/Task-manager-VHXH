import { useEffect, useState } from "react";
import { AppShell } from "../../components/layout/AppShell";
import { Breadcrumb, Button, Card, CardContent, PageHeader } from "../../components/ui";
import { apiClient } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";
import { RefreshCw } from "lucide-react";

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

export function SystemOperationsPage() {
  const [snapshot, setSnapshot] = useState<OperationsSnapshot>();
  const [version, refresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void apiClient.request<OperationsSnapshot>("/operations/metrics")
      .then((response) => { if (active) setSnapshot(response); })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Không thể tải trạng thái vận hành.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [version]);

  const metrics = snapshot ? [
    ["Thời gian chạy", duration(snapshot.uptimeSeconds)],
    ["CPU gần đây", String(snapshot.cpuUsage.percentOfOneCore) + "%"],
    ["Bộ nhớ tiến trình", bytes(snapshot.memoryBytes.rss)],
    ["Kết nối PostgreSQL", String(snapshot.databaseConnections) + "/" + String(snapshot.databaseConnectionLimit)],
    ["Độ trễ KPI trung bình", String(snapshot.kpiQueryLatencyMs.average) + " ms"],
    ["Độ trễ KPI p95 gần đây", String(snapshot.kpiQueryLatencyMs.p95RecentWindow) + " ms"],
  ] : [];

  return (
    <AppShell>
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
                <div><dt className="text-text-secondary">Trạng thái lần gần nhất</dt><dd className="font-medium">{snapshot.backup.status}</dd></div>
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
    </AppShell>
  );
}
