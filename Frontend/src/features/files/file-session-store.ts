// In-memory store for session file Object URLs (valid only in current browser session)
const sessionFileStore = new Map<string, { file: File; objectUrl: string }>();

export function setSessionFile(fileId: string, file: File): string {
  // Revoke old URL if any
  const existing = sessionFileStore.get(fileId);
  if (existing) {
    try {
      URL.revokeObjectURL(existing.objectUrl);
    } catch {
      // ignore
    }
  }
  const objectUrl = URL.createObjectURL(file);
  sessionFileStore.set(fileId, { file, objectUrl });
  return objectUrl;
}

export function getSessionFile(fileId: string): { file: File; objectUrl: string } | null {
  return sessionFileStore.get(fileId) || null;
}

export function getSessionFileUrl(fileId: string): string | null {
  const item = sessionFileStore.get(fileId);
  return item ? item.objectUrl : null;
}

export const ALLOWED_EXTENSIONS = [
  "pdf",
  "docx",
  "xlsx",
  "pptx",
  "jpg",
  "jpeg",
  "png",
  "webp",
  "gif",
];

const EXTENSION_MIME_MAP: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB default

export function normalizeFileForUpload(file: File): File {
  const currentType = file.type.trim().toLowerCase();
  if (currentType && currentType !== "application/octet-stream") return file;
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const mappedMime = EXTENSION_MIME_MAP[ext];
  if (!mappedMime) return file;
  return new File([file], file.name, {
    type: mappedMime,
    lastModified: file.lastModified,
  });
}

export function validateSelectedFile(
  file: File,
  maxSizeMb = 20,
): { valid: boolean; error?: string } {
  if (file.size <= 0) {
    return {
      valid: false,
      error: "Tệp rỗng (0 byte) không thể tải lên.",
    };
  }
  const maxBytes = Math.max(1, maxSizeMb) * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      valid: false,
      error: `Dung lượng tệp (${(file.size / 1024 / 1024).toFixed(1)} MB) vượt quá giới hạn ${maxSizeMb} MB.`,
    };
  }

  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Định dạng .${ext || "(không có đuôi tệp)"} không được hỗ trợ. Chỉ chấp nhận: PDF, Word (DOCX), Excel (XLSX), PowerPoint (PPTX), Hình ảnh (JPG/PNG/GIF/WEBP).`,
    };
  }

  return { valid: true };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getFileCategoryIcon(mimeOrName: string): "pdf" | "word" | "excel" | "powerpoint" | "image" | "file" {
  const lower = mimeOrName.toLowerCase();
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("word") || lower.endsWith(".doc") || lower.endsWith(".docx")) return "word";
  if (lower.includes("sheet") || lower.includes("excel") || lower.endsWith(".xls") || lower.endsWith(".xlsx")) return "excel";
  if (lower.includes("presentation") || lower.includes("powerpoint") || lower.endsWith(".ppt") || lower.endsWith(".pptx")) return "powerpoint";
  if (lower.includes("image") || lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png")) return "image";
  return "file";
}
