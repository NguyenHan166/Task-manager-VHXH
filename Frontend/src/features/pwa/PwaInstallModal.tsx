import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  Layers,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from "lucide-react";
import { Button } from "../../components/ui";
import { usePwaInstall } from "./usePwaInstall";

export interface PwaInstallModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function PwaInstallModal({ isOpen, onClose }: PwaInstallModalProps) {
  const {
    canPromptInstall,
    isInstalled,
    isIos,
    isIosSafari,
    isAndroid,
    promptInstall,
  } = usePwaInstall();
  const [isInstalling, setIsInstalling] = useState(false);
  const [installNotice, setInstallNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setInstallNotice(null);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleInstallNow = async () => {
    setIsInstalling(true);
    setInstallNotice(null);
    try {
      const result = await promptInstall();
      if (result === "accepted") {
        onClose();
      } else if (result === "dismissed") {
        setInstallNotice(
          "Bạn đã hủy hộp thoại cài đặt. Có thể bấm lại nút bên dưới bất cứ lúc nào.",
        );
      }
    } finally {
      setIsInstalling(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-border bg-brand-50/60 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-700 text-white shadow-sm">
              <Layers className="h-6 w-6 text-brand-100" />
            </div>
            <div>
              <h2
                id="pwa-install-modal-title"
                className="text-base font-bold text-text-primary"
              >
                Cài đặt ứng dụng HanTask
              </h2>
              <p className="text-xs text-text-secondary">
                Mở nhanh từ màn hình chính, hiển thị toàn màn hình gọn gàng
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ cài đặt"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-white/80 hover:text-text-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5 text-sm text-text-primary">
          {isInstalled ? (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="space-y-1">
                <p className="font-semibold">
                  HanTask đã được cài đặt trên thiết bị này
                </p>
                <p className="text-xs leading-relaxed text-emerald-800">
                  Bạn đang mở HanTask ở chế độ ứng dụng độc lập.
                </p>
              </div>
            </div>
          ) : isIos ? (
            <div className="space-y-3.5">
              <div className="flex items-center gap-2 text-[13.5px] font-semibold text-text-primary">
                <Smartphone className="h-4 w-4 text-brand-700" />
                <span>Hướng dẫn cài trên iPhone / iPad</span>
              </div>

              {!isIosSafari && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900">
                  <strong>Lưu ý:</strong> Trên iPhone/iPad, bạn cần mở trang này
                  bằng trình duyệt <strong>Safari</strong> để thêm vào màn hình
                  chính.
                </div>
              )}

              <ol className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-700">
                <li className="flex items-start gap-3 rounded-xl border border-border/80 bg-slate-50/70 p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    1
                  </span>
                  <div className="min-w-0 flex-1">
                    Chạm vào nút{" "}
                    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-1.5 py-0.5 font-semibold text-text-primary">
                      <Share className="h-3.5 w-3.5 text-brand-700" /> Chia sẻ
                    </span>{" "}
                    ở thanh công cụ phía dưới trình duyệt Safari.
                  </div>
                </li>

                <li className="flex items-start gap-3 rounded-xl border border-border/80 bg-slate-50/70 p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    2
                  </span>
                  <div className="min-w-0 flex-1">
                    Kéo xuống và chọn{" "}
                    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-1.5 py-0.5 font-semibold text-text-primary">
                      <PlusSquare className="h-3.5 w-3.5 text-brand-700" />{" "}
                      Thêm vào MH chính
                    </span>{" "}
                    (Add to Home Screen).
                  </div>
                </li>

                <li className="flex items-start gap-3 rounded-xl border border-border/80 bg-slate-50/70 p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    3
                  </span>
                  <div className="min-w-0 flex-1">
                    Bấm <strong>Thêm</strong> ở góc trên bên phải. Biểu tượng{" "}
                    <strong>HanTask</strong> sẽ xuất hiện ngay trên màn hình
                    chính.
                  </div>
                </li>
              </ol>
            </div>
          ) : canPromptInstall ? (
            <div className="space-y-4">
              <p className="text-[13.5px] leading-relaxed text-slate-700">
                Cài đặt <strong>HanTask</strong> trực tiếp lên{" "}
                {isAndroid ? "điện thoại Android" : "máy tính"} để mở nhanh chỉ
                với 1 chạm, không vướng thanh địa chỉ trình duyệt và tải trang
                nhanh hơn.
              </p>

              {installNotice && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                  {installNotice}
                </div>
              )}

              <Button
                type="button"
                variant="primary"
                isLoading={isInstalling}
                onClick={() => void handleInstallNow()}
                className="h-11 w-full gap-2 text-sm font-semibold shadow-sm"
              >
                <Download className="h-4 w-4" />
                <span>Cài đặt HanTask ngay</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-3.5">
              <p className="text-[13.5px] leading-relaxed text-slate-700">
                Trình duyệt hiện chưa bật hộp thoại cài nhanh tự động. Bạn có
                thể cài <strong>HanTask</strong> thủ công theo 2 bước:
              </p>
              <ol className="space-y-2.5 text-[13.5px] leading-relaxed text-slate-700">
                <li className="flex items-start gap-3 rounded-xl border border-border/80 bg-slate-50/70 p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    1
                  </span>
                  <div className="min-w-0 flex-1">
                    Bấm nút menu{" "}
                    <span className="inline-flex items-center rounded-md border border-border bg-white px-1 py-0.5 align-middle">
                      <MoreVertical className="h-3.5 w-3.5 text-text-primary" />
                    </span>{" "}
                    ở góc trên bên phải trình duyệt{" "}
                    {isAndroid ? "(Chrome / Edge)" : "(hoặc biểu tượng cài đặt trên thanh địa chỉ)"}.
                  </div>
                </li>
                <li className="flex items-start gap-3 rounded-xl border border-border/80 bg-slate-50/70 p-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-700 text-xs font-bold text-white">
                    2
                  </span>
                  <div className="min-w-0 flex-1">
                    Chọn <strong>Cài đặt ứng dụng</strong> hoặc{" "}
                    <strong>Thêm vào màn hình chính</strong> rồi xác nhận{" "}
                    <strong>Cài đặt</strong>.
                  </div>
                </li>
              </ol>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-border bg-slate-50/70 px-5 py-3">
          <Button variant="outline" size="sm" onClick={onClose}>
            {isIos || !canPromptInstall || isInstalled ? "Đã hiểu" : "Để sau"}
          </Button>
        </div>
      </div>
    </div>
  );
}
