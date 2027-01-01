import { FileType } from "@/api/file/list";
import {
  emptyTrash,
  listTrashItems,
  purgeTrashItem,
  restoreTrashItem,
} from "@/api/trash";
import { TimeDisplay } from "@/components/time-display";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { QUERY_KEY } from "@/hooks/use-file-list";
import { formatFileSize } from "@/lib/file";
import { FileIcon } from "@/routes/list/$space/components/file-icon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { HTTPError } from "ky";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/settings/trash")({
  component: TrashPage,
});

const TRASH_QUERY_KEY = ["trash-items"];

async function readError(error: unknown, fallback: string) {
  if (error instanceof HTTPError) {
    const text = await error.response.text().catch(() => "");
    return text || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

function TrashPage() {
  const queryClient = useQueryClient();
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  const {
    data: items = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: TRASH_QUERY_KEY,
    queryFn: listTrashItems,
  });

  const restoreMutation = useMutation({
    mutationFn: restoreTrashItem,
    onSuccess: ({ restoredPath }) => {
      queryClient.invalidateQueries({ queryKey: TRASH_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
      toast.success(`已还原至 ${restoredPath}`);
    },
    onError: async (error) => {
      toast.error(await readError(error, "还原失败"));
    },
  });

  const purgeMutation = useMutation({
    mutationFn: purgeTrashItem,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: TRASH_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["storageStats"] });
      toast.success("已彻底删除");
    },
    onError: async (error) => {
      toast.error(await readError(error, "删除失败"));
    },
  });

  const emptyMutation = useMutation({
    mutationFn: emptyTrash,
    onSuccess: () => {
      setConfirmEmpty(false);
      queryClient.invalidateQueries({ queryKey: TRASH_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["storageStats"] });
      toast.success("回收站已清空");
    },
    onError: async (error) => {
      toast.error(await readError(error, "清空回收站失败"));
    },
  });

  return (
    <div className="space-y-6 p-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">回收站</h1>
          <p className="mt-2 text-muted-foreground">
            已删除的文件和文件夹会暂存至此，可随时还原或彻底清理释放空间。
          </p>
        </div>
        {items.length > 0 && (
          <Button
            variant="destructive"
            onClick={() => setConfirmEmpty(true)}
            disabled={emptyMutation.isPending}
          >
            <Trash2 className="size-4" />
            清空回收站
          </Button>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
      ) : isError ? (
        <p role="alert" className="text-destructive">
          无法加载回收站内容，请稍后重试。
        </p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <Trash2 className="mx-auto mb-3 size-8 opacity-40" />
          <p>回收站为空</p>
        </div>
      ) : (
        <ul className="divide-y rounded-md border">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 p-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <div className="flex size-8 shrink-0 items-center justify-center rounded bg-muted">
                  <FileIcon
                    fileInfo={{
                      name: item.name,
                      fileType: item.isDir ? FileType.Folder : FileType.File,
                    }}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    原位置：{item.storagePath}/{item.originalRelPath}
                    {!item.isDir
                      ? ` · ${formatFileSize(item.size)}`
                      : " · 文件夹"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-muted-foreground mr-2">
                  <TimeDisplay timeString={item.deletedAt} />
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={restoreMutation.isPending}
                  onClick={() => restoreMutation.mutate(item.id)}
                >
                  <RotateCcw className="size-3.5" />
                  还原
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  disabled={purgeMutation.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `确定彻底删除「${item.name}」吗？此操作无法撤销。`,
                      )
                    ) {
                      purgeMutation.mutate(item.id);
                    }
                  }}
                >
                  <Trash2 className="size-3.5" />
                  彻底删除
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={confirmEmpty} onOpenChange={setConfirmEmpty}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>清空回收站</DialogTitle>
            <DialogDescription>
              将永久删除回收站内的全部 {items.length}{" "}
              个项目并释放磁盘空间，操作不可撤销。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmEmpty(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={emptyMutation.isPending}
              onClick={() => emptyMutation.mutate()}
            >
              确认清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
