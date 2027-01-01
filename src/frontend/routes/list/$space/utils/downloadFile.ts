import { createZipTicket } from "@/api/file/download-zip";
import { type FileInfo, FileType } from "@/api/file/list";
import { HTTPError } from "ky";
import { toast } from "sonner";

export function downloadFile(path: string, fileName: string) {
  triggerDownload(createDownloadUrl(path, fileName), fileName);
}

export function createDownloadUrl(path: string, fileName: string) {
  const baseUrl = window.location.origin;
  const segments = [...path.split("/"), fileName]
    .filter(Boolean)
    .map(encodeURIComponent);
  return `${baseUrl}/download/${segments.join("/")}`;
}

/** 下载多个文件 / 文件夹：只有一个文件时直接下载，否则由服务端打包成 zip */
export async function downloadItems(path: string, items: FileInfo[]) {
  if (items.length === 0) return;
  if (items.length === 1 && items[0].fileType === FileType.File) {
    downloadFile(path, items[0].name);
    return;
  }
  try {
    const { token } = await createZipTicket({
      path,
      names: items.map((i) => i.name),
    });
    triggerDownload(`${window.location.origin}/download-zip/${token}`);
    toast.success(
      items.length === 1
        ? `正在打包下载「${items[0].name}」`
        : `正在打包下载 ${items.length} 项`,
    );
  } catch (error) {
    const message =
      error instanceof HTTPError
        ? await error.response.text().catch(() => "")
        : "";
    toast.error(message ? `下载失败：${message}` : "下载失败");
  }
}

/** 创建一个临时的 a 标签来触发下载 */
function triggerDownload(url: string, fileName?: string) {
  const link = document.createElement("a");
  link.href = url;
  // 设置了 download 时以它为文件名；不设置则用响应头里的文件名
  link.download = fileName ?? "";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
