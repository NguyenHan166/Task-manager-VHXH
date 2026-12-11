import { useState } from "react";
import { useToast } from "../../components/ui/Toast";

export function PwaBadgePermission() {
  const { showToast } = useToast();
  const [permission, setPermission] = useState(() =>
    typeof Notification === "undefined" ? undefined : Notification.permission,
  );
  const [requesting, setRequesting] = useState(false);
  const isHomeScreenApp = (navigator as Navigator & { standalone?: boolean }).standalone;

  if (
    !isHomeScreenApp ||
    permission !== "default" ||
    typeof navigator.setAppBadge !== "function" ||
    typeof Notification.requestPermission !== "function"
  ) return null;

  const requestPermission = async () => {
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === "denied") {
        showToast("Bạn có thể bật huy hiệu của HanTask trong Cài đặt thông báo của thiết bị.", "error");
      }
    } catch {
      showToast("Chưa thể bật huy hiệu ứng dụng. Vui lòng thử lại.", "error");
    } finally {
      setRequesting(false);
    }
  };

  return (
    <button
      type="button"
      disabled={requesting}
      onClick={() => void requestPermission()}
      className="mt-2 rounded-md px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 disabled:opacity-50"
    >
      Hiện số thông báo trên biểu tượng HanTask
    </button>
  );
}
