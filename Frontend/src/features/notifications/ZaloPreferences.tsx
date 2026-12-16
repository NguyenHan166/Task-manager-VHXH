import { useEffect, useState } from "react";
import { Bell, Copy, ExternalLink } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, useToast } from "../../components/ui";
import { apiClient, isAbortError } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";
import { useSession } from "../auth/SessionContext";

interface ZaloStatus {
  available: boolean;
  botName: string;
  botUrl: string | null;
  linked: boolean;
  linkedAt: string | null;
  enabled: boolean;
}

const BASE = "/notifications/zalo";
const ZALO_CACHE_TTL_MS = 30_000;
const zaloStatusCache = new Map<string, { value: ZaloStatus; expiresAt: number }>();

function writeZaloCache(userId: string | undefined, value: ZaloStatus) {
  if (userId) zaloStatusCache.set(userId, { value, expiresAt: Date.now() + ZALO_CACHE_TTL_MS });
}

export function ZaloPreferences() {
  const { currentUser } = useSession();
  const userId = currentUser?.id;
  const { showToast } = useToast();
  const [status, setStatus] = useState<ZaloStatus | null>(() => {
    if (!userId) return null;
    const hit = zaloStatusCache.get(userId);
    return hit && hit.expiresAt > Date.now() ? hit.value : null;
  });
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, reload] = useState(0);

  useEffect(() => {
    if (!userId) return;
    if (loadVersion === 0) {
      const hit = zaloStatusCache.get(userId);
      if (hit && hit.expiresAt > Date.now()) {
        setStatus(hit.value);
        setLoadError(false);
        return;
      }
    }
    const controller = new AbortController();
    let active = true;
    void apiClient.request<ZaloStatus>(BASE + "/me", { signal: controller.signal }).then((value) => {
      if (!active) return;
      writeZaloCache(userId, value);
      setStatus(value);
      setLoadError(false);
    }).catch((error) => {
      if (isAbortError(error)) return;
      if (active) setLoadError(true);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [loadVersion, userId]);

  useEffect(() => {
    if (!code) return;
    let active = true;
    let inFlight = false;
    let pollController: AbortController | null = null;
    const expiryCutoff = Date.parse(code.expiresAt) + 30_000;
    const updateClock = () => setSeconds(Math.max(0, Math.ceil((Date.parse(code.expiresAt) - Date.now()) / 1000)));
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    const poll = window.setInterval(() => {
      if (Date.now() > expiryCutoff) {
        window.clearInterval(poll);
        window.clearInterval(timer);
        return;
      }
      if (document.hidden || inFlight) return;
      inFlight = true;
      pollController?.abort();
      pollController = new AbortController();
      void apiClient.request<ZaloStatus>(BASE + "/me", { signal: pollController.signal }).then((value) => {
        if (!active || !value.linked) return;
        writeZaloCache(userId, value);
        setStatus(value);
        setCode(null);
        showToast("Đã liên kết Zalo.", "success");
      }).catch(() => undefined).finally(() => {
        inFlight = false;
      });
    }, 3000);
    return () => {
      active = false;
      pollController?.abort();
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [code, showToast, userId]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Không thể thực hiện thao tác.", "error");
    } finally {
      setBusy(false);
    }
  }

  const command = code ? `/link ${code.code}` : "";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Bell className="h-4 w-4 text-blue-600" /> Thông báo Zalo</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {loadError ? <p role="alert">Không thể tải cài đặt. <button className="underline" onClick={() => reload((value) => value + 1)}>Thử lại</button></p>
          : !status ? <p role="status">Đang tải cài đặt…</p> : (
            <>
              <p className="text-text-secondary"><strong className="text-text-primary">{status.botName}</strong> · {status.linked
                ? `Đã liên kết${status.linkedAt ? ` lúc ${formatDateTimeVN(status.linkedAt)}` : ""}`
                : "Chưa liên kết"}</p>
              {!status.available && <p role="status" className="text-text-secondary">Kênh Zalo đang tắt.</p>}
              {status.available && (!status.linked || status.enabled) && (
                <p className="text-text-secondary">Sau khi liên kết, bot tự gửi các thông báo công việc đã thiết lập, kể cả ngoài giờ và cuối tuần.</p>
              )}
              {status.linked && !status.enabled && <p className="text-text-secondary">Thông báo cho tài khoản này đang tạm tắt.</p>}
              <div className="flex flex-wrap gap-2">
                {status.botUrl && <a className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-2 font-medium text-blue-700"
                  href={status.botUrl} target="_blank" rel="noreferrer">Mở Zalo Bot <ExternalLink className="h-3 w-3" /></a>}
                {!status.linked && <Button size="sm" disabled={busy || !status.available} onClick={() => void run(async () => {
                  const value = await apiClient.request<{ code: string; expiresAt: string }>(BASE + "/link-code", { method: "POST" });
                  setSeconds(Math.max(0, Math.ceil((Date.parse(value.expiresAt) - Date.now()) / 1000)));
                  setCode(value);
                })}>{code ? "Tạo mã mới" : "Liên kết Zalo"}</Button>}
                {status.linked && <>
                  {!status.enabled && <Button size="sm" disabled={busy || !status.available} onClick={() => void run(async () => {
                    const value = await apiClient.request<ZaloStatus>(BASE + "/preferences", {
                      method: "PATCH",
                      body: JSON.stringify({ enabled: true }),
                    });
                    writeZaloCache(userId, value);
                    setStatus(value);
                    showToast("Đã bật lại thông báo Zalo.", "success");
                  })}>Bật lại thông báo</Button>}
                  <Button size="sm" variant="outline" disabled={busy || !status.available} onClick={() => void run(async () => {
                    await apiClient.request(BASE + "/test", { method: "POST" });
                    showToast("Đã đưa tin thử vào hàng đợi.", "success");
                  })}>Gửi thông báo thử</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                    if (!window.confirm("Hủy liên kết Zalo và dừng các tin chưa gửi?")) return;
                    void run(async () => {
                      await apiClient.request(BASE + "/link", { method: "DELETE" });
                      const next = { ...status, linked: false, linkedAt: null };
                      writeZaloCache(userId, next);
                      setStatus(next);
                      setCode(null);
                      showToast("Đã hủy liên kết Zalo.", "success");
                    });
                  }}>Hủy liên kết</Button>
                </>}
              </div>
              {code && <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-slate-900">
                <p>Gửi lệnh sau trong cuộc trò chuyện riêng với bot.</p>
                <div className="flex flex-wrap items-center gap-3">
                  <code className="text-lg font-semibold">{command}</code>
                  <Button variant="outline" size="sm" disabled={!seconds} onClick={() => void run(async () => {
                    await navigator.clipboard.writeText(command);
                    showToast("Đã sao chép lệnh.", "success");
                  })}><Copy className="h-4 w-4" /> Sao chép</Button>
                  <span role="status">{seconds ? `Còn ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` : "Mã đã hết hạn"}</span>
                </div>
              </div>}
            </>
          )}
      </CardContent>
    </Card>
  );
}
