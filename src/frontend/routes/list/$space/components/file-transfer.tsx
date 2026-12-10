import { type FileInfo, FileType, listFiles } from "@/api/file/list";
import { type ConflictStrategy, copyFile, moveFile } from "@/api/file/move";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QUERY_KEY } from "@/hooks/use-file-list";
import { urlJoin } from "@/lib/urlJoin";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { HTTPError } from "ky";
import { Copy, Download, FolderInput, Loader2, Trash2, X } from "lucide-react";
import {
  createContext,
  type DragEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { downloadItems } from "../utils/downloadFile";

export type TransferMode = "move" | "copy";

/** 拖拽列表条目时携带的数据类型，和从系统拖入文件（"Files"）区分开 */
export const DRAG_MIME = "application/x-storkitty-items";

export interface PendingTransfer {
  mode: TransferMode;
  /** 源文件夹，如 files/aaa */
  from: string;
  items: FileInfo[];
}

type ConflictChoice = "replace" | "rename" | "skip";

interface ConflictRequest {
  mode: TransferMode;
  target: string;
  conflicts: FileInfo[];
  resolve: (choice: ConflictChoice | null) => void;
}

interface FileTransferContextValue {
  path: string;
  // ---- 多选 ----
  selected: Set<string>;
  isSelecting: boolean;
  toggleSelect: (name: string) => void;
  selectRange: (name: string, orderedNames: string[]) => void;
  selectAll: (names: string[]) => void;
  deselect: (names: string[]) => void;
  clearSelection: () => void;
  // ---- 移动 / 复制 ----
  pending: PendingTransfer | null;
  isTransferring: boolean;
  /** 选好要移动/复制的项目，之后在目标文件夹里粘贴 */
  startTransfer: (mode: TransferMode, items: FileInfo[]) => void;
  cancelTransfer: () => void;
  /** 粘贴到当前文件夹 */
  pasteHere: () => void;
  /** 当前文件夹能否作为粘贴目标；不能时返回原因 */
  pasteBlockedReason: string | null;
  // ---- 拖放 ----
  /** 当前正在拖拽的项目（用于展示底部垃圾桶投放区等） */
  draggingTransfer: PendingTransfer | null;
  beginDrag: (e: DragEvent, items: FileInfo[]) => void;
  endDrag: () => void;
  /** 拖放到非文件夹目标（如底部垃圾桶）时取出并结束拖拽 */
  consumeDrag: () => PendingTransfer | null;
  /** 拖到某个文件夹上时是否可以放下 */
  canDropOn: (targetDir: string) => boolean;
  dropOn: (e: DragEvent, targetDir: string) => void;
}

const FileTransferContext = createContext<FileTransferContextValue | null>(
  null,
);

export function useFileTransfer() {
  const ctx = useContext(FileTransferContext);
  if (!ctx)
    throw new Error("useFileTransfer 必须在 FileTransferProvider 中使用");
  return ctx;
}

const VERB: Record<TransferMode, string> = { move: "移动", copy: "复制" };

/** 目标文件夹是否不允许放入这些项目：移动到原文件夹、或放进被移动/复制的文件夹自身。
 * 复制到原文件夹是允许的，会自动生成副本 */
function blockedReason(
  mode: TransferMode,
  from: string,
  items: FileInfo[],
  target: string,
): string | null {
  if (from === target && mode === "move") {
    return "已经在这个文件夹里了";
  }
  const self = items.find(
    (i) =>
      i.fileType === FileType.Folder &&
      (target === urlJoin(from, i.name) ||
        target.startsWith(`${urlJoin(from, i.name)}/`)),
  );
  if (self) {
    return `不能把「${self.name}」${VERB[mode]}到它自己里面`;
  }
  return null;
}

function dirLabel(dir: string) {
  return dir.split("/").filter(Boolean).at(-1) ?? dir;
}

async function errorMessage(error: unknown) {
  if (error instanceof HTTPError) {
    const text = await error.response.text().catch(() => "");
    return text || `请求失败 (${error.response.status})`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

export function FileTransferProvider({ children }: { children: ReactNode }) {
  const { space, _splat } = useParams({ from: "/list/$space/$" });
  const path = urlJoin(space, _splat ?? "");
  const queryClient = useQueryClient();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [pending, setPending] = useState<PendingTransfer | null>(null);
  const [isTransferring, setIsTransferring] = useState(false);
  const [conflictRequest, setConflictRequest] =
    useState<ConflictRequest | null>(null);
  const dragging = useRef<PendingTransfer | null>(null);
  const [draggingTransfer, setDraggingTransfer] =
    useState<PendingTransfer | null>(null);

  // 兜底：浏览器在任意位置结束拖拽时清理拖拽态
  useEffect(() => {
    const clear = () => {
      if (dragging.current) {
        dragging.current = null;
        setDraggingTransfer(null);
      }
    };
    window.addEventListener("dragend", clear);
    return () => window.removeEventListener("dragend", clear);
  }, []);

  // 进入其他文件夹时清空选择（待粘贴的项目保留，用来跨文件夹粘贴）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在路径变化时触发
  useEffect(() => {
    setSelected(new Set());
    anchor.current = null;
  }, [path]);

  const toggleSelect = useCallback((name: string) => {
    anchor.current = name;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const selectRange = useCallback((name: string, orderedNames: string[]) => {
    const from = anchor.current ? orderedNames.indexOf(anchor.current) : -1;
    const to = orderedNames.indexOf(name);
    if (from === -1 || to === -1) {
      anchor.current = name;
      setSelected((prev) => new Set(prev).add(name));
      return;
    }
    const [start, end] = from < to ? [from, to] : [to, from];
    setSelected((prev) => {
      const next = new Set(prev);
      for (const n of orderedNames.slice(start, end + 1)) next.add(n);
      return next;
    });
  }, []);

  const selectAll = useCallback((names: string[]) => {
    setSelected(new Set(names));
  }, []);

  const deselect = useCallback((names: string[]) => {
    if (names.length === 0) return;
    const removeSet = new Set(names);
    setSelected((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const n of prev) {
        if (removeSet.has(n)) {
          changed = true;
        } else {
          next.add(n);
        }
      }
      if (!changed) return prev;
      if (anchor.current && removeSet.has(anchor.current)) {
        anchor.current = null;
      }
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => {
    anchor.current = null;
    setSelected(new Set());
  }, []);

  const askConflict = useCallback(
    (mode: TransferMode, target: string, conflicts: FileInfo[]) =>
      new Promise<ConflictChoice | null>((resolve) => {
        setConflictRequest({ mode, target, conflicts, resolve });
      }),
    [],
  );

  /** 执行移动/复制。被拦截或用户取消时返回 false；真正执行过（哪怕部分失败）返回 true */
  const run = useCallback(
    async (
      transfer: PendingTransfer,
      target: string,
      options: {
        isUndo?: boolean;
        /** 指定放入后的名字（条目名 → 新名字），撤销时用来恢复原名 */
        targetNames?: Record<string, string>;
      } = {},
    ): Promise<boolean> => {
      const { mode, from, items } = transfer;
      const verb = VERB[mode];
      const reason = blockedReason(mode, from, items, target);
      if (reason) {
        toast.error(reason);
        return false;
      }

      // 给每一项定好冲突策略：没有同名项的用 fail（并发情况下后端兜底不覆盖），
      // 有同名项的让用户选替换 / 保留两者 / 跳过
      let toRun: { item: FileInfo; conflict: ConflictStrategy }[];
      if (from === target) {
        // 复制到原文件夹：直接生成副本
        toRun = items.map((item) => ({ item, conflict: "rename" }));
      } else {
        try {
          const targetList = await queryClient.fetchQuery({
            queryKey: [QUERY_KEY, target],
            queryFn: () => listFiles(target),
            staleTime: 0,
          });
          const existing = new Map(targetList.files.map((f) => [f.name, f]));
          const nameIn = (i: FileInfo) =>
            options.targetNames?.[i.name] ?? i.name;
          const conflicts = items.filter((i) => existing.has(nameIn(i)));
          let choice: ConflictChoice | null = "skip";
          if (conflicts.length > 0) {
            choice = await askConflict(mode, target, conflicts);
            if (choice === null) return false;
          }
          toRun = [];
          for (const item of items) {
            const exist = existing.get(nameIn(item));
            if (!exist) {
              toRun.push({ item, conflict: "fail" });
            } else if (choice === "rename") {
              toRun.push({ item, conflict: "rename" });
            } else if (
              choice === "replace" &&
              item.fileType === FileType.File &&
              exist.fileType === FileType.File
            ) {
              // 只替换文件；同名文件夹替换代价太大，跳过
              toRun.push({ item, conflict: "replace" });
            }
          }
        } catch (error) {
          toast.error(`无法读取目标文件夹：${await errorMessage(error)}`);
          return false;
        }
      }

      if (toRun.length === 0) {
        toast.info(`没有需要${verb}的项目`);
        return true;
      }

      setIsTransferring(true);
      const toastId = toast.loading(
        options.isUndo ? "正在撤销…" : `正在${verb} ${toRun.length} 项…`,
      );
      /** item 是放入后的条目（名字已更新），original 是原名，撤销时用 */
      const done: { item: FileInfo; original: string }[] = [];
      const failed: { name: string; message: string }[] = [];
      for (const { item, conflict } of toRun) {
        try {
          const api = mode === "move" ? moveFile : copyFile;
          const result = await api({
            from: urlJoin(from, item.name),
            to: target,
            conflict,
            name: options.targetNames?.[item.name],
          });
          // 保留两者时名字可能变了：撤销时从新名字移回，并恢复原名
          done.push({
            item: { ...item, name: result.name },
            original: item.name,
          });
        } catch (error) {
          failed.push({ name: item.name, message: await errorMessage(error) });
        }
      }
      setIsTransferring(false);
      toast.dismiss(toastId);
      // 源、目标以及上层文件夹的条目数都会变，直接刷新所有列表
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });

      if (failed.length > 0) {
        toast.error(`${failed.length} 项${verb}失败`, {
          description: failed
            .slice(0, 3)
            .map((f) => `${f.name}：${f.message}`)
            .join("\n"),
        });
      }
      if (done.length > 0) {
        if (options.isUndo) {
          toast.success("已撤销");
        } else {
          toast.success(
            `已${verb} ${done.length} 项到「${dirLabel(target)}」`,
            {
              action:
                mode === "move"
                  ? {
                      label: "撤销",
                      onClick: () => {
                        run(
                          {
                            mode: "move",
                            from: target,
                            items: done.map((d) => d.item),
                          },
                          from,
                          {
                            isUndo: true,
                            targetNames: Object.fromEntries(
                              done.map((d) => [d.item.name, d.original]),
                            ),
                          },
                        );
                      },
                    }
                  : undefined,
            },
          );
        }
      }
      return true;
    },
    [queryClient, askConflict],
  );

  const startTransfer = useCallback(
    (mode: TransferMode, items: FileInfo[]) => {
      if (items.length === 0) return;
      setPending({ mode, from: path, items });
      clearSelection();
    },
    [path, clearSelection],
  );

  const cancelTransfer = useCallback(() => setPending(null), []);

  const pasteBlockedReason = pending
    ? blockedReason(pending.mode, pending.from, pending.items, path)
    : null;

  const pasteHere = useCallback(async () => {
    if (!pending || isTransferring) return;
    const ok = await run(pending, path);
    if (ok) setPending(null);
  }, [pending, isTransferring, run, path]);

  const beginDrag = useCallback(
    (e: DragEvent, items: FileInfo[]) => {
      const payload: PendingTransfer = { mode: "move", from: path, items };
      dragging.current = payload;
      // 推迟一帧再更新 React 状态，避免 dragstart 期间同步重渲染导致部分浏览器中断拖拽
      requestAnimationFrame(() => {
        if (dragging.current === payload) {
          setDraggingTransfer(payload);
        }
      });
      e.dataTransfer.effectAllowed = "copyMove";
      // Firefox 需要 setData 才会开始拖拽
      e.dataTransfer.setData(
        DRAG_MIME,
        JSON.stringify(items.map((i) => i.name)),
      );
      if (items.length > 1) {
        const ghost = document.createElement("div");
        ghost.textContent = `${items.length} 项`;
        ghost.className =
          "fixed -top-96 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm font-medium shadow";
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, 0, 0);
        setTimeout(() => ghost.remove(), 0);
      }
    },
    [path],
  );

  const endDrag = useCallback(() => {
    dragging.current = null;
    setDraggingTransfer(null);
  }, []);

  const consumeDrag = useCallback(() => {
    const drag = dragging.current;
    dragging.current = null;
    setDraggingTransfer(null);
    return drag;
  }, []);

  const canDropOn = useCallback((targetDir: string) => {
    const drag = dragging.current;
    if (!drag) return false;
    return blockedReason("move", drag.from, drag.items, targetDir) === null;
  }, []);

  const dropOn = useCallback(
    (e: DragEvent, targetDir: string) => {
      const drag = dragging.current;
      dragging.current = null;
      setDraggingTransfer(null);
      if (!drag) return;
      // 按住 Alt / Option 拖放为复制，否则为移动
      const mode: TransferMode = e.altKey ? "copy" : "move";
      run({ ...drag, mode }, targetDir).then((ok) => {
        if (ok) clearSelection();
      });
    },
    [run, clearSelection],
  );

  const value = useMemo<FileTransferContextValue>(
    () => ({
      path,
      selected,
      isSelecting: selected.size > 0,
      toggleSelect,
      selectRange,
      selectAll,
      deselect,
      clearSelection,
      pending,
      isTransferring,
      startTransfer,
      cancelTransfer,
      pasteHere,
      pasteBlockedReason,
      draggingTransfer,
      beginDrag,
      endDrag,
      consumeDrag,
      canDropOn,
      dropOn,
    }),
    [
      path,
      selected,
      toggleSelect,
      selectRange,
      selectAll,
      deselect,
      clearSelection,
      pending,
      isTransferring,
      startTransfer,
      cancelTransfer,
      pasteHere,
      pasteBlockedReason,
      draggingTransfer,
      beginDrag,
      endDrag,
      consumeDrag,
      canDropOn,
      dropOn,
    ],
  );

  return (
    <FileTransferContext.Provider value={value}>
      {children}
      <ConflictDialog
        request={conflictRequest}
        onClose={(choice) => {
          conflictRequest?.resolve(choice);
          setConflictRequest(null);
        }}
      />
    </FileTransferContext.Provider>
  );
}

/** 文件夹作为拖放目标时用的事件处理和高亮状态 */
export function useDropTarget(targetDir: string) {
  const { canDropOn, dropOn } = useFileTransfer();
  const [isOver, setIsOver] = useState(false);

  const isOwnDrag = (e: DragEvent) =>
    Array.from(e.dataTransfer.types).includes(DRAG_MIME);

  return {
    isOver,
    dropProps: {
      onDragOver: (e: DragEvent) => {
        if (!isOwnDrag(e) || !canDropOn(targetDir)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
        if (!isOver) setIsOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsOver(false);
      },
      onDrop: (e: DragEvent) => {
        if (!isOwnDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setIsOver(false);
        if (canDropOn(targetDir)) dropOn(e, targetDir);
      },
    },
  };
}

function ConflictDialog({
  request,
  onClose,
}: {
  request: ConflictRequest | null;
  onClose: (choice: ConflictChoice | null) => void;
}) {
  const conflicts = request?.conflicts ?? [];
  const folderCount = conflicts.filter(
    (c) => c.fileType === FileType.Folder,
  ).length;
  const allFolders = conflicts.length > 0 && folderCount === conflicts.length;

  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && onClose(null)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {`「${request ? dirLabel(request.target) : ""}」中已有 ${conflicts.length} 个同名项目`}
          </DialogTitle>
          <DialogDescription>
            {allFolders
              ? "可以保留两者（自动重命名），或跳过这些文件夹。"
              : folderCount > 0
                ? "保留两者会自动重命名；替换会覆盖同名文件（同名文件夹会被跳过），无法恢复。"
                : "保留两者会自动重命名；替换会覆盖目标中的同名文件，无法恢复。"}
          </DialogDescription>
        </DialogHeader>
        <ul className="max-h-40 overflow-y-auto rounded-md border bg-muted/30 px-3 py-2 text-sm space-y-1">
          {conflicts.map((c) => (
            <li key={c.name} className="truncate">
              {c.fileType === FileType.Folder ? "📁 " : ""}
              {c.name}
            </li>
          ))}
        </ul>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => onClose(null)}>
            取消
          </Button>
          <Button variant="outline" onClick={() => onClose("skip")}>
            跳过
          </Button>
          {!allFolders && (
            <Button variant="destructive" onClick={() => onClose("replace")}>
              替换
            </Button>
          )}
          <Button onClick={() => onClose("rename")}>保留两者</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 底部浮动条：多选时显示批量操作（删除、下载、复制、移动），选好要移动/复制的项目后显示「放到这里」 */
export function FileTransferBar({
  items,
  onDelete,
  hidden = false,
  embedded = false,
}: {
  items: FileInfo[];
  /** 删除选中项 */
  onDelete: (items: FileInfo[]) => void;
  /** 当底部有更高优先级的条（如拖拽垃圾桶、危险删除确认）时暂隐 */
  hidden?: boolean;
  /** 嵌入统一底部容器时不再重复 fixed 定位 */
  embedded?: boolean;
}) {
  const {
    path,
    selected,
    isSelecting,
    selectAll,
    clearSelection,
    pending,
    isTransferring,
    startTransfer,
    cancelTransfer,
    pasteHere,
    pasteBlockedReason,
  } = useFileTransfer();

  const selectedItems = items.filter((i) => selected.has(i.name));
  const show = !hidden && (isSelecting || !!pending);

  if (embedded && !show) return null;

  return (
    <div
      className={cn(
        embedded
          ? "w-full sm:w-max max-w-full pointer-events-auto animate-in fade-in slide-in-from-bottom-2 duration-200"
          : cn(
              "fixed z-40 bottom-4 left-4 right-20 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-max sm:max-w-[calc(100%-2rem)]",
              "transition-all duration-200",
              show
                ? "opacity-100 translate-y-0"
                : "opacity-0 translate-y-4 pointer-events-none",
            ),
      )}
    >
      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-xl border bg-background/95 backdrop-blur p-2 pl-3 shadow-xl">
        {isSelecting ? (
          <>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              aria-label="取消选择"
              onClick={clearSelection}
            >
              <X />
            </Button>
            <span className="text-sm font-medium whitespace-nowrap">
              已选 {selected.size} 项
            </span>
            {selected.size < items.length && (
              <Button
                variant="ghost"
                size="sm"
                className="hidden sm:inline-flex"
                onClick={() => selectAll(items.map((i) => i.name))}
              >
                全选
              </Button>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                aria-label="删除"
                className="text-destructive hover:text-destructive"
                onClick={() => onDelete(selectedItems)}
              >
                <Trash2 />
                <span className="hidden sm:inline">删除</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                aria-label="下载"
                onClick={() => {
                  downloadItems(path, selectedItems);
                  clearSelection();
                }}
              >
                <Download />
                <span className="hidden sm:inline">下载</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => startTransfer("copy", selectedItems)}
              >
                <Copy />
                <span className="hidden sm:inline">复制到…</span>
              </Button>
              <Button
                size="sm"
                onClick={() => startTransfer("move", selectedItems)}
              >
                <FolderInput />
                <span className="hidden sm:inline">移动到…</span>
                <span className="sm:hidden">移动</span>
              </Button>
            </div>
          </>
        ) : pending ? (
          <>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              {pending.mode === "move" ? (
                <FolderInput className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
            </div>
            {/* 手机上文字独占一行，按钮换到第二行，避免两者都被截断 */}
            <div className="min-w-0 flex-1 basis-[calc(100%-2.5rem)] sm:basis-auto sm:max-w-80">
              <p className="text-sm font-medium truncate">
                {VERB[pending.mode]}
                {pending.items.length === 1
                  ? `「${pending.items[0].name}」`
                  : ` ${pending.items.length} 项`}
              </p>
              <p className="text-xs text-muted-foreground truncate">
                {pasteBlockedReason ?? "打开目标文件夹后点击按钮放入"}
              </p>
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={cancelTransfer}
                disabled={isTransferring}
              >
                取消
              </Button>
              <Button
                size="sm"
                onClick={pasteHere}
                disabled={!!pasteBlockedReason || isTransferring}
                className="max-w-48"
              >
                {isTransferring && <Loader2 className="animate-spin" />}
                <span className="truncate">
                  {VERB[pending.mode]}到「{dirLabel(path)}」
                </span>
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
