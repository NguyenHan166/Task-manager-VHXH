import { useEffect, useState } from "react";
import { Bell, Copy, ExternalLink } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, useToast } from "../../components/ui";
import { apiClient } from "../../shared/api-client";
import { formatDateTimeVN } from "../../shared/datetime";

interface Preferences {
  reminderTime: string;
  quietFrom: string;
  quietTo: string;
  weekends: boolean;
  groupUpdates: boolean;
  importantOnly: boolean;
  allowUrgent: boolean;
  types: Record<string, boolean>;
}

interface ZaloStatus {
  available: boolean;
  botName: string;
  botUrl: string | null;
  linked: boolean;
  linkedAt: string | null;
  enabled: boolean;
  preferences: Preferences;
  types: Record<string, string>;
}

const BASE = "/notifications/zalo";
const timeFields = {
  reminderTime: "Giờ nhắc hạn",
  quietFrom: "Không làm phiền từ",
  quietTo: "Không làm phiền đến",
} as const;
const options = {
  weekends: "Nhận vào cuối tuần",
  groupUpdates: "Gộp nhắc hạn và cập nhật gần nhau",
  importantOnly: "Chỉ nhận thông báo quan trọng",
  allowUrgent: "Cho phép tin khẩn ngoài giờ",
} as const;

export function ZaloPreferences() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<ZaloStatus | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, reload] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient.request<ZaloStatus>(BASE + "/me").then((value) => {
      if (!active) return;
      setStatus(value);
      setPrefs(value.preferences);
      setEnabled(value.enabled);
      setLoadError(false);
    }).catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [loadVersion]);

  useEffect(() => {
    if (!code) return;
    let active = true;
    const updateClock = () => setSeconds(Math.max(0, Math.ceil((Date.parse(code.expiresAt) - Date.now()) / 1000)));
    updateClock();
    const timer = window.setInterval(updateClock, 1000);
    const poll = window.setInterval(() => {
      if (Date.now() > Date.parse(code.expiresAt) + 30_000) return;
      void apiClient.request<ZaloStatus>(BASE + "/me").then((value) => {
        if (!active || !value.linked) return;
        setStatus(value);
        setPrefs(value.preferences);
        setEnabled(value.enabled);
        setCode(null);
        showToast("Đã liên kết Zalo.", "success");
      }).catch(() => undefined);
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [code, showToast]);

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
              <div className="flex flex-wrap gap-2">
                {status.botUrl && <a className="inline-flex items-center gap-1 rounded-btn border border-border px-3 py-2 font-medium text-blue-700"
                  href={status.botUrl} target="_blank" rel="noreferrer">Mở Zalo Bot <ExternalLink className="h-3 w-3" /></a>}
                {!status.linked && <Button size="sm" disabled={busy || !status.available} onClick={() => void run(async () => {
                  const value = await apiClient.request<{ code: string; expiresAt: string }>(BASE + "/link-code", { method: "POST" });
                  setSeconds(Math.max(0, Math.ceil((Date.parse(value.expiresAt) - Date.now()) / 1000)));
                  setCode(value);
                })}>{code ? "Tạo mã mới" : "Liên kết Zalo"}</Button>}
                {status.linked && <>
                  <Button size="sm" variant="outline" disabled={busy || !status.available} onClick={() => void run(async () => {
                    await apiClient.request(BASE + "/test", { method: "POST" });
                    showToast("Đã đưa tin thử vào hàng đợi.", "success");
                  })}>Gửi thông báo thử</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                    if (!window.confirm("Hủy liên kết Zalo và dừng các tin chưa gửi?")) return;
                    void run(async () => {
                      await apiClient.request(BASE + "/link", { method: "DELETE" });
                      setStatus({ ...status, linked: false, linkedAt: null });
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
              {prefs && <form className="space-y-4 border-t border-border pt-4" onSubmit={(event) => {
                event.preventDefault();
                void run(async () => {
                  const value = await apiClient.request<ZaloStatus>(BASE + "/preferences", { method: "PATCH", body: JSON.stringify({ enabled, preferences: prefs }) });
                  setStatus(value);
                  setPrefs(value.preferences);
                  setEnabled(value.enabled);
                  showToast("Đã lưu tùy chọn thông báo.", "success");
                });
              }}>
                <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Bật thông báo Zalo</label>
                <fieldset disabled={!enabled || busy} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    {Object.entries(timeFields).map(([key, label]) => {
                      const name = key as keyof typeof timeFields;
                      return <label key={name} className="grid gap-1">{label}<input type="time" required className="min-w-0 rounded-btn border border-border bg-surface px-2 py-1" value={prefs[name]}
                        onChange={(event) => setPrefs({ ...prefs, [name]: event.target.value })} /></label>;
                    })}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {Object.entries(options).map(([key, label]) => {
                      const name = key as keyof typeof options;
                      return <label key={name} className="flex items-center gap-2"><input type="checkbox" checked={prefs[name]}
                        onChange={(event) => setPrefs({ ...prefs, [name]: event.target.checked })} />{label}</label>;
                    })}
                  </div>
                  <details className="space-y-2 rounded-btn border border-border p-3">
                    <summary className="cursor-pointer font-semibold">Loại thông báo muốn nhận</summary>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {Object.entries(status.types).map(([name, label]) =>
                        <label key={name} className="flex items-center gap-2"><input type="checkbox" checked={!!prefs.types[name]}
                          onChange={(event) => setPrefs({ ...prefs, types: { ...prefs.types, [name]: event.target.checked } })} />{label}</label>)}
                    </div>
                  </details>
                </fieldset>
                <Button type="submit" size="sm" disabled={busy}>Lưu tùy chọn</Button>
              </form>}
            </>
          )}
      </CardContent>
    </Card>
  );
}
