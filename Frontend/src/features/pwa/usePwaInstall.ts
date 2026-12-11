import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
  prompt(): Promise<void>;
}

let capturedPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

function notifyPromptListeners() {
  promptListeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    capturedPrompt = event as BeforeInstallPromptEvent;
    notifyPromptListeners();
  });

  window.addEventListener("appinstalled", () => {
    capturedPrompt = null;
    notifyPromptListeners();
  });
}

function checkIsStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function detectPlatform() {
  if (typeof window === "undefined") {
    return { isIos: false, isIosSafari: false, isAndroid: false };
  }
  const ua = window.navigator.userAgent || "";
  const platform = window.navigator.platform || "";
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (platform === "MacIntel" && window.navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isIosSafari =
    isIos &&
    /Safari/i.test(ua) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|Zalo|FBAN|FBAV/i.test(ua);

  return { isIos, isIosSafari, isAndroid };
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(() => capturedPrompt);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    checkIsStandalone(),
  );
  const [platform] = useState(() => detectPlatform());

  useEffect(() => {
    const sync = () => {
      setDeferredPrompt(capturedPrompt);
      setIsInstalled(checkIsStandalone());
    };

    promptListeners.add(sync);

    const mediaQuery = window.matchMedia("(display-mode: standalone)");
    const onDisplayModeChange = () => setIsInstalled(checkIsStandalone());
    mediaQuery.addEventListener("change", onDisplayModeChange);

    const onInstalled = () => {
      capturedPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    };
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      promptListeners.delete(sync);
      mediaQuery.removeEventListener("change", onDisplayModeChange);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<
    "accepted" | "dismissed" | "unavailable"
  > => {
    const activePrompt = deferredPrompt ?? capturedPrompt;
    if (!activePrompt) return "unavailable";

    await activePrompt.prompt();
    const { outcome } = await activePrompt.userChoice;
    if (outcome === "accepted") {
      capturedPrompt = null;
      setDeferredPrompt(null);
      setIsInstalled(true);
    }
    return outcome;
  }, [deferredPrompt]);

  return {
    canPromptInstall: Boolean(deferredPrompt),
    isInstalled,
    isIos: platform.isIos,
    isIosSafari: platform.isIosSafari,
    isAndroid: platform.isAndroid,
    promptInstall,
  };
}
