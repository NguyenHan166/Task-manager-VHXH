import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const SAFE_AVATAR_URL_PATTERN =
  /^(https?:\/\/\S+|data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+)$/i;

/** Returns a trimmed avatar URL if it uses a safe HTTP(S) or raster data-image URI. */
export function sanitizeAvatarUrl(value?: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return SAFE_AVATAR_URL_PATTERN.test(trimmed) ? trimmed : null;
}
