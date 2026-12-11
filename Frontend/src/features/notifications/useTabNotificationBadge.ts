import { useEffect } from "react";

const ICON_SIZE = 64;

function drawBadge(icon: HTMLImageElement, label: string): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return;

  context.drawImage(icon, 0, 0, ICON_SIZE, ICON_SIZE);
  const fontSize = label.length === 1 ? 32 : label.length === 2 ? 28 : 24;
  context.font = `bold ${fontSize}px Arial, sans-serif`;
  const width = Math.min(
    60,
    Math.max(42, Math.ceil(context.measureText(label).width) + 12),
  );
  const height = 42;
  const x = ICON_SIZE - width - 2;
  const y = 2;

  context.beginPath();
  context.roundRect(x, y, width, height, height / 2);
  context.fillStyle = "#DC2626";
  context.fill();
  context.lineWidth = 4;
  context.strokeStyle = "#FFFFFF";
  context.stroke();

  context.fillStyle = "#FFFFFF";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(label, x + width / 2, y + height / 2 + 1, width - 10);

  return canvas.toDataURL("image/png");
}

export function useTabNotificationBadge(unreadCount: number) {
  const label = unreadCount > 99 ? "99+" : String(unreadCount);

  useEffect(() => {
    if (label === "0") return;

    const originalTitle = document.title;
    document.title = `(${label}) ${originalTitle}`;

    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const originalHref = icon?.getAttribute("href");
    const originalType = icon?.getAttribute("type");
    let cancelled = false;

    if (icon && originalHref) {
      const image = new Image(ICON_SIZE, ICON_SIZE);
      image.src = icon.href;
      void image.decode()
        .then(() => {
          if (cancelled) return;
          const badgedIcon = drawBadge(image, label);
          if (!badgedIcon) return;
          icon.type = "image/png";
          icon.href = badgedIcon;
        })
        .catch(() => {
          // The title still shows the count if the browser cannot draw the icon.
        });
    }

    return () => {
      cancelled = true;
      document.title = originalTitle;
      if (!icon || !originalHref) return;
      icon.setAttribute("href", originalHref);
      if (originalType == null) icon.removeAttribute("type");
      else icon.setAttribute("type", originalType);
    };
  }, [label]);
}
