import { useEffect, useState } from "react";
import { Breadcrumb, Button, Card, CardContent, PageHeader } from "../../components/ui";
import { apiClient, isAbortError, isMockMode } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";
import { RefreshCw, Search } from "lucide-react";

interface SystemErrorLog {
  id: string;
  requestId: string;
  actorId: string | null;
  status: number;
  method: string;
  path: string;
  errorType: string;
  errorCode: string | null;
  occurredAt: string;
}

interface ErrorLogPage {
  items: SystemErrorLog[];
  total: number;
  page: number;
  pageSize: number;
}

export function SystemErrorLogsPage() {
  const [result, setResult] = useState<ErrorLogPage>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("");
  const [version, refresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 180);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (isMockMode) return;
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setError("");
    const query = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (debouncedSearch) query.set("search", debouncedSearch);
    if (status) query.set("status", status);
    void apiClient.request<ErrorLogPage>("/operations/errors?" + query.toString(), { signal: controller.signal })
      .then((response) => { if (active) setResult(response); })
      .catch((cause) => {
        if (isAbortError(cause)) return;
        if (active) setError(cause instanceof Error ? cause.message : "Không thể tải nhật ký lỗi.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      controller.abort();
    };
  }, [page, debouncedSearch, status, version]);

  const total = result?.total ?? 0;
  const pageSize = result?.pageSize ?? 20;

  return (
      <div className="space-y-5">
        <Breadcrumb items={[{ label: "Quản trị hệ thống", href: "/settings" }, { label: "Nhật ký lỗi" }]} />
        <PageHeader
          title="Nhật ký lỗi hệ thống"
          subtitle="Tra cứu các lỗi máy chủ 5xx cùng mã yêu cầu để đối chiếu với log hạ tầng."
          actions={
            <Button variant="outline" onClick={() => refresh((value) => value + 1)} disabled={loading}>
              <RefreshCw className={"mr-1.5 h-4 w-4 " + (loading ? "animate-spin" : "")} />
              Làm mới
            </Button>
          }
        />
        <Card>
          <CardContent className="space-y-4 p-4">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
              <label className="relative block">
                <span className="sr-only">Tìm trong nhật ký lỗi</span>
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                <input
                  className="h-10 w-full rounded-btn border border-border bg-surface pl-9 pr-3 text-sm"
                  placeholder="Tìm theo đường dẫn, mã yêu cầu, loại lỗi…"
                  value={search}
                  onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                />
              </label>
              <select
                aria-label="Lọc theo mã trạng thái"
                className="h-10 rounded-btn border border-border bg-surface px-3 text-sm"
                value={status}
                onChange={(event) => { setStatus(event.target.value); setPage(1); }}
              >
                <option value="">Tất cả lỗi 5xx</option>
                <option value="500">500 · Server Error</option>
                <option value="502">502 · Bad Gateway</option>
                <option value="503">503 · Service Unavailable</option>
                <option value="504">504 · Gateway Timeout</option>
              </select>
            </div>
            {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-text-secondary">
                    <th className="p-2">Thời điểm</th>
                    <th className="p-2">HTTP</th>
                    <th className="p-2">Đường dẫn</th>
                    <th className="p-2">Loại lỗi / mã</th>
                    <th className="p-2">Mã yêu cầu</th>
                    <th className="p-2">Tài khoản</th>
                  </tr>
                </thead>
                <tbody>
                  {result?.items.map((item) => (
                    <tr key={item.id} className="border-b border-border/70 align-top">
                      <td className="whitespace-nowrap p-2">{formatDateTimeVN(item.occurredAt)}</td>
                      <td className="p-2 font-mono text-danger">{item.status} {item.method}</td>
                      <td className="max-w-[300px] break-all p-2 font-mono text-xs">{item.path}</td>
                      <td className="p-2">
                        <span>{item.errorType}</span>
                        {item.errorCode && <span className="mt-1 block font-mono text-xs text-text-secondary">{item.errorCode}</span>}
                      </td>
                      <td className="max-w-[180px] break-all p-2 font-mono text-xs">{item.requestId}</td>
                      <td className="p-2 font-mono text-xs text-text-secondary">{item.actorId ?? "Ẩn danh"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!loading && total === 0 && <p className="py-5 text-center text-sm text-text-secondary">Chưa có lỗi máy chủ phù hợp.</p>}
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>{loading ? "Đang tải…" : String(total) + " lỗi · Trang " + String(page)}</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>Trang trước</Button>
                <Button variant="outline" size="sm" disabled={page * pageSize >= total || loading} onClick={() => setPage((value) => value + 1)}>Trang sau</Button>
              </div>
            </div>
            <p className="text-xs text-text-muted">Lỗi được lưu tối đa 90 ngày. Nội dung request và stack trace không được ghi vào cơ sở dữ liệu.</p>
          </CardContent>
        </Card>
      </div>
  );
}
