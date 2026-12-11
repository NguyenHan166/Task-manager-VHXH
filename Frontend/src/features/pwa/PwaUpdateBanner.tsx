import { useRegisterSW } from "virtual:pwa-register/react";
import { RefreshCw, X } from "lucide-react";

export function PwaUpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 right-4 z-[75] flex max-w-sm items-center gap-3 rounded-2xl border border-brand-200 bg-white p-3.5 shadow-xl ring-1 ring-slate-900/5"
    >
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
        <RefreshCw className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-bold text-text-primary">
          HanTask có phiên bản mới
        </p>
        <p className="text-xs text-text-secondary">
          Tải lại để áp dụng bản cập nhật mới nhất.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void updateServiceWorker(true)}
            className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-800"
          >
            Cập nhật ngay
          </button>
          <button
            type="button"
            onClick={() => setNeedRefresh(false)}
            className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-text-secondary transition hover:bg-slate-100 hover:text-text-primary"
          >
            Để sau
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Đóng thông báo cập nhật"
        onClick={() => setNeedRefresh(false)}
        className="self-start rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-text-primary"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
