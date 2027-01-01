import type { UploadInputItem } from "@/hooks/use-file-upload";
import { PrecisionCrosshairs } from "@/components/storkitty-mark";
import { useFileUploadDialog } from "@/hooks/use-task";
import { cn } from "@/lib/utils";
import { UploadIcon } from "lucide-react";
import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";

/** 只响应从系统拖入的文件或文件夹，忽略页面内的文本 / 链接拖拽 */
function isFileDrag(e: DragEvent) {
  return Array.from(e.dataTransfer.types).includes("Files");
}

function readAllDirectoryEntries(
  reader: FileSystemDirectoryReader,
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const results: FileSystemEntry[] = [];
    const next = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(results);
          return;
        }
        results.push(...batch);
        next();
      }, reject);
    };
    next();
  });
}

function readEntryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function collectEntryItems(
  entry: FileSystemEntry,
  parentDir: string,
): Promise<UploadInputItem[]> {
  if (entry.isFile) {
    if (entry.name === ".DS_Store") return [];
    const file = await readEntryFile(entry as FileSystemFileEntry);
    return [{ file, relativeDir: parentDir || undefined }];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const nextDir = parentDir ? `${parentDir}/${dirEntry.name}` : dirEntry.name;
    const children = await readAllDirectoryEntries(dirEntry.createReader());
    const collected: UploadInputItem[] = [];
    for (const child of children) {
      const sub = await collectEntryItems(child, nextDir);
      collected.push(...sub);
    }
    return collected;
  }
  return [];
}

/** 同步取出所有拖拽条目（webkitGetAsEntry 只能在 drop 回调同步调用），再异步递归读取目录 */
async function getDroppedItems(e: DragEvent): Promise<UploadInputItem[]> {
  const entries: FileSystemEntry[] = [];
  const fallbackFiles: File[] = [];

  for (const item of Array.from(e.dataTransfer.items)) {
    if (item.kind !== "file") continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
    } else {
      const file = item.getAsFile();
      if (file) fallbackFiles.push(file);
    }
  }

  if (entries.length === 0) {
    return fallbackFiles.map((file) => ({ file }));
  }

  const results: UploadInputItem[] = [];
  for (const entry of entries) {
    const items = await collectEntryItems(entry, "");
    results.push(...items);
  }
  return results;
}

export function FileDropZone({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const { uploadEntries } = useFileUploadDialog();
  const [dragging, setDragging] = useState(false);
  // 拖拽经过子元素时会反复触发 enter / leave，用计数判断是否真正离开
  const dragDepth = useRef(0);

  const handleDragEnter = (e: DragEvent<HTMLElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    if (!isFileDrag(e)) return;
    // 必须阻止默认行为，否则浏览器会直接打开文件
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!isFileDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);

    try {
      const items = await getDroppedItems(e);
      if (items.length === 0) {
        toast.info("拖入的文件夹为空，没有可上传的文件");
        return;
      }
      uploadEntries(items);
    } catch {
      toast.error("读取拖入的文件失败，请重试");
    }
  };

  return (
    <section
      aria-label="拖放文件或文件夹到此处上传"
      className={cn("relative", className)}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDrop(e)}
    >
      {children}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-30 flex items-center justify-center bg-background/85 backdrop-blur-xs">
          <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 border border-primary/35 bg-background/60">
            <div className="sk-drop-beam" aria-hidden="true" />
            <PrecisionCrosshairs active />
            <div
              className="flex h-12 w-12 items-center justify-center rounded-[7px]"
              style={{
                backgroundColor: "var(--sk-teal-soft)",
                border: "1px solid var(--sk-teal-border)",
                color: "var(--sk-teal)",
              }}
            >
              <UploadIcon className="h-5 w-5" />
            </div>
            <div className="text-center">
              <p className="text-sm font-semibold tracking-tight text-foreground">
                释放以上传到当前目录
              </p>
              <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                支持单个文件、多文件与整个文件夹
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
