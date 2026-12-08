import { useEffect, useState } from "react";
import { Bell, Mail } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  useToast,
} from "../../components/ui";
import { apiClient } from "../../shared/api-client";

type EmailStatus = {
  available: boolean;
  configured: boolean;
  email: string;
  enabled: boolean;
};

const BASE = "/notifications/email";

export function EmailPreferences() {
  const { showToast } = useToast();
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, reload] = useState(0);

  useEffect(() => {
    let active = true;
    void apiClient
      .request<EmailStatus>(`${BASE}/me`)
      .then((value) => {
        if (!active) return;
        setStatus(value);
        setLoadError(false);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [loadVersion]);

  async function toggle() {
    if (!status) return;
    const enabled = !status.enabled;
    setBusy(true);
    try {
      const value = await apiClient.request<EmailStatus>(
        `${BASE}/preferences`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled }),
        },
      );
      setStatus(value);
      showToast(
        enabled ? "Đã bật thông báo email." : "Đã tắt thông báo email.",
        "success",
      );
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Không thể cập nhật thông báo email.",
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setTesting(true);
    try {
      await apiClient.request(`${BASE}/test`, { method: "POST" });
      showToast("Đã đưa email thử vào hàng đợi gửi.", "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Không thể gửi email thử.",
        "error",
      );
    } finally {
      setTesting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-blue-600" /> Thông báo qua email
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {loadError ? (
          <p role="alert">
            Không thể tải cài đặt email.{" "}
            <button
              className="underline"
              onClick={() => reload((value) => value + 1)}
            >
              Thử lại
            </button>
          </p>
        ) : !status ? (
          <p role="status">Đang tải cài đặt…</p>
        ) : (
          <>
            <p className="text-text-secondary">
              Gửi đến{" "}
              <strong className="text-text-primary">{status.email}</strong>
              {status.available
                ? " · Đã sẵn sàng"
                : status.configured
                  ? " · Kênh đang tắt"
                  : " · Chưa cấu hình dịch vụ gửi"}
            </p>
            <p className="text-text-secondary">
              Các loại sự kiện và nhắc hạn được cố định theo luồng thông báo
              Zalo.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={status.enabled ? "outline" : "primary"}
                disabled={busy}
                onClick={() => void toggle()}
              >
                {status.enabled ? "Tắt thông báo email" : "Bật thông báo email"}
              </Button>
              {status.enabled && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!status.available || testing}
                  onClick={() => void sendTest()}
                >
                  <Bell className="h-3.5 w-3.5" />{" "}
                  {testing ? "Đang xếp hàng…" : "Gửi email thử"}
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
