import { deleteFile } from "@/api/file/delete";
import { type FileInfo, FileType } from "@/api/file/list";
import { deleteFolder } from "@/api/folder/delete";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatFileSize } from "@/lib/file";
import { cn } from "@/lib/utils";
import { HTTPError } from "ky";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { DIALOG_CONTENT_CLASSNAME } from "./constant";
import { FileIcon } from "./file-icon";

/** 选中项里有非空文件夹时，需要输入这个词确认 */
const CONFIRM_WORD = "删除";

interface BatchDeleteDialogProps {
  path: string;
  items: FileInfo[];
  isOpen: boolean;
  onCancel: () => void;
  onFinish: () => void;
}

async function errorMessage(error: unknown) {
  if (error instanceof HTTPError) {
    const text = await error.response.text().catch(() => "");
    return text || `请求失败 (${error.response.status})`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

export function BatchDeleteDialog({
  path,
  items: itemsProp,
  isOpen,
  onCancel,
  onFinish,
}: BatchDeleteDialogProps) {
  const [confirmInput, setConfirmInput] = useState("");
  const [isPending, setIsPending] = useState(false);
  // 关闭动画期间父组件已清空 items，沿用上一次的列表，避免标题闪成「删除 0 项」
  const lastItems = useRef(itemsProp);
  if (itemsProp.length > 0) lastItems.current = itemsProp;
  const items = lastItems.current;

  const folders = items.filter((i) => i.fileType === FileType.Folder);
  const fileCount = items.length - folders.length;
  const nonEmptyFolders = folders.filter((f) => (f.items ?? 0) > 0);
  const needConfirm = nonEmptyFolders.length > 0;
  const canDelete = !needConfirm || confirmInput.trim() === CONFIRM_WORD;

  const summary = [
    fileCount > 0 && `${fileCount} 个文件`,
    folders.length > 0 && `${folders.length} 个文件夹`,
  ]
    .filter(Boolean)
    .join("和");

  const handleClose = () => {
    if (isPending) return;
    setConfirmInput("");
    onCancel();
  };

  const handleConfirm = async () => {
    if (!canDelete || isPending) return;
    setIsPending(true);
    // 逐项删除，这样能知道具体哪些失败了，失败的不影响其余项
    const failed: { name: string; message: string }[] = [];
    let done = 0;
    for (const item of items) {
      try {
        const api =
          item.fileType === FileType.Folder ? deleteFolder : deleteFile;
        await api({ path, name: item.name });
        done++;
      } catch (error) {
        failed.push({ name: item.name, message: await errorMessage(error) });
      }
    }
    setIsPending(false);
    setConfirmInput("");

    if (failed.length > 0) {
      toast.error(`${failed.length} 项删除失败`, {
        description: failed
          .slice(0, 3)
          .map((f) => `${f.name}：${f.message}`)
          .join("\n"),
      });
    }
    if (done > 0) {
      toast.success(`已删除 ${done} 项`);
    }
    onFinish();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className={cn(DIALOG_CONTENT_CLASSNAME)}>
        <div className="p-6 flex flex-col items-center text-center space-y-4 pt-8 min-w-0">
          <div className="h-16 w-16 rounded-full bg-red-50 flex items-center justify-center mb-2 animate-in zoom-in-50 duration-300">
            <Trash2 className="h-8 w-8 text-red-500" />
          </div>

          <DialogHeader className="space-y-2">
            <DialogTitle className="text-xl font-semibold text-center">
              删除 {items.length} 项
            </DialogTitle>
            <DialogDescription className="text-center text-muted-foreground max-w-[300px] mx-auto">
              将永久删除 {summary}，此操作无法撤销。
            </DialogDescription>
          </DialogHeader>

          <div className="w-full mt-4 space-y-4">
            <ul className="max-h-48 overflow-y-auto rounded-lg border bg-muted/30 divide-y text-left">
              {items.map((item) => (
                <li
                  key={item.name}
                  className="flex items-center gap-3 px-3 py-2 min-w-0"
                >
                  <FileIcon fileInfo={item} />
                  <span className="flex-1 min-w-0 text-sm truncate">
                    {item.name}
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {item.fileType === FileType.Folder
                      ? `${item.items ?? 0} 项目`
                      : item.size
                        ? formatFileSize(item.size)
                        : ""}
                  </span>
                </li>
              ))}
            </ul>

            {needConfirm && (
              <div className="space-y-3 text-left animate-in slide-in-from-bottom-2 fade-in duration-300">
                <div className="rounded-md bg-red-50 border border-red-100 p-3 flex gap-3">
                  <AlertTriangle className="h-5 w-5 text-red-600 shrink-0" />
                  <div className="text-sm text-red-600">
                    <p className="font-medium">
                      包含 {nonEmptyFolders.length} 个非空文件夹
                    </p>
                    <p className="text-xs mt-1 opacity-90">
                      文件夹里的所有内容也会被永久删除且无法恢复。
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label
                    htmlFor="batch-delete-confirm-input"
                    className="text-xs font-medium text-muted-foreground"
                  >
                    请输入{" "}
                    <span className="text-foreground font-bold select-all">
                      {CONFIRM_WORD}
                    </span>{" "}
                    以确认
                  </Label>
                  <Input
                    id="batch-delete-confirm-input"
                    value={confirmInput}
                    onChange={(e) => setConfirmInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        handleConfirm();
                      }
                    }}
                    placeholder={CONFIRM_WORD}
                    className="h-9 text-sm"
                    disabled={isPending}
                    autoComplete="off"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="p-6 bg-muted/10 flex-col sm:flex-row gap-2 sm:gap-2 border-t">
          <Button
            variant="outline"
            onClick={handleClose}
            disabled={isPending}
            className="w-full sm:w-1/2"
          >
            取消
          </Button>
          <Button
            variant="destructive"
            onClick={handleConfirm}
            disabled={!canDelete || isPending}
            className="w-full sm:w-1/2 gap-2"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            {isPending ? "删除中..." : `删除 ${items.length} 项`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
