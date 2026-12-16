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
import { apiClient, isAbortError } from "../../shared/api-client";
import { useSession } from "../auth/SessionContext";

type EmailStatus = {
  available: boolean;
  configured: boolean;
  email: string;
  enabled: boolean;
};

const BASE = "/notifications/email";
const EMAIL_CACHE_TTL_MS = 30_000;
const emailStatusCache = new Map<string, { value: EmailStatus; expiresAt: number }>();

export function EmailPreferences() {
  const { currentUser } = useSession();
  const userId = currentUser?.id;
  const { showToast } = useToast();
  const [status, setStatus] = useState<EmailStatus | null>(() => {
    if (!userId) return null;
    const hit = emailStatusCache.get(userId);
    return hit && hit.expiresAt > Date.now() ? hit.value : null;
  });
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [loadVersion, reload] = useState(0);

  useEffect(() => {
    if (!userId) return;
    if (loadVersion === 0) {
      const hit = emailStatusCache.get(userId);
      if (hit && hit.expiresAt > Date.now()) {
        setStatus(hit.value);
        setLoadError(false);
        return;
      }
    }
    const controller = new AbortController();
    let active = true;
    void apiClient
      .request<EmailStatus>(`${BASE}/me`, { signal: controller.signal })
      .then((value) => {
        if (!active) return;
        emailStatusCache.set(userId, { value, expiresAt: Date.now() + EMAIL_CACHE_TTL_MS });
        setStatus(value);
        setLoadError(false);
      })
      .catch((error) => {
        if (isAbortError(error)) return;
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [loadVersion, userId]);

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
      if (userId) emailStatusCache.set(userId, { value, expiresAt: Date.now() + EMAIL_CACHE_TTL_MS });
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
