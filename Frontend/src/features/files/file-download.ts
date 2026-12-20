import type { FileObject } from "../../shared/data-contract";
import { httpRepository, isMockMode } from "../../shared/repository";
import { getSessionFileUrl } from "./file-session-store";

export function saveBlobAsFile(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1_000);
}

export async function downloadFile(file: FileObject): Promise<void> {
  const url = isMockMode
    ? getSessionFileUrl(file.id)
    : await httpRepository.getDownloadUrl(file.id);
  if (!url) throw new Error("Tệp này chưa có dữ liệu để tải.");

  if (!isMockMode) {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.originalName;
    anchor.rel = "noopener noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return;
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Không tải được tệp (HTTP ${response.status}).`);
  saveBlobAsFile(await response.blob(), file.originalName);
}
