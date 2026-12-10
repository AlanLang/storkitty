import { deleteFile } from "@/api/file/delete";
import { type FileInfo, FileType } from "@/api/file/list";
import { deleteFolder } from "@/api/folder/delete";
import { Button } from "@/components/ui/button";
import { QUERY_KEY } from "@/hooks/use-file-list";
import { formatFileSize } from "@/lib/file";
import { token } from "@/lib/token";
import { urlJoin } from "@/lib/urlJoin";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { HTTPError } from "ky";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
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
import { FileIcon } from "./file-icon";
import { DRAG_MIME, FileTransferBar, useFileTransfer } from "./file-transfer";

/** 普通文件/空文件夹延迟删除的撤销窗口（毫秒） */
const UNDO_DURATION_MS = 5000;
/** 底部同时保留的撤销条上限，超出时最早一批立即落盘 */
const MAX_UNDO_STACK = 3;
/** 非空文件夹长按确认时长（毫秒） */
const HOLD_DURATION_MS = 900;
/** 撤销/恢复后列表行高亮闪烁时长（毫秒） */
const RESTORE_FLASH_MS = 850;
/** 批量退场时的错峰步进与最大延迟（毫秒） */
const STAGGER_STEP_MS = 35;
const STAGGER_MAX_MS = 210;

export function isNonEmptyFolder(item: FileInfo) {
  return item.fileType === FileType.Folder && (item.items ?? 0) > 0;
}

function itemKey(path: string, name: string) {
  return `${path}\0${name}`;
}

function summarizeItems(items: FileInfo[]) {
  const folderCount = items.filter(
    (i) => i.fileType === FileType.Folder,
  ).length;
  const fileCount = items.length - folderCount;
  return [
    fileCount > 0 && `${fileCount} 个文件`,
    folderCount > 0 && `${folderCount} 个文件夹`,
  ]
    .filter(Boolean)
    .join("、");
}

async function errorMessage(error: unknown) {
  if (error instanceof HTTPError) {
    const text = await error.response.text().catch(() => "");
    return text || `请求失败 (${error.response.status})`;
  }
  return error instanceof Error ? error.message : "未知错误";
}

function flushBatchKeepalive(path: string, items: FileInfo[]) {
  const files = items
    .filter((i) => i.fileType === FileType.File)
    .map((i) => i.name);
  const folders = items
    .filter((i) => i.fileType === FileType.Folder)
    .map((i) => i.name);
  const tokenStr = token.get();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(tokenStr ? { Authorization: `Bearer ${tokenStr}` } : {}),
  };

  if (files.length > 0) {
    fetch(`/api/file/${path}`, {
      method: "DELETE",
      headers,
      body: JSON.stringify({ targets: files }),
      keepalive: true,
    }).catch(() => {});
  }
  if (folders.length > 0) {
    fetch(`/api/folder/${path}`, {
      method: "DELETE",
      headers,
      body: JSON.stringify({ targets: folders }),
      keepalive: true,
    }).catch(() => {});
  }
}

export interface UndoDeleteBatch {
  id: string;
  path: string;
  items: FileInfo[];
  durationMs: number;
  paused: boolean;
  /** 本批次中各条目的序号，用来做批量错峰退场 */
  orderMap: Record<string, number>;
}

export interface DangerConfirmState {
  path: string;
  items: FileInfo[];
}

export interface DeletingProgress {
  path: string;
  items: FileInfo[];
  done: number;
  total: number;
}

export interface ItemDeleteState {
  /** 是否正处于待删除（退场/已收起）或提交中状态 */
  isHidden: boolean;
  /** 退场错峰延迟（毫秒） */
  exitDelayMs: number;
  /** 是否正处于底部危险删除确认态 */
  isConfirming: boolean;
  /** 是否刚被撤销或删除失败后弹回 */
  isRestoring: boolean;
}

interface CommittingBatch {
  id: string;
  path: string;
  items: FileInfo[];
  orderMap: Record<string, number>;
}

interface TimerEntry {
  timeoutId: number | null;
  remainingMs: number;
  startedAt: number | null;
}

interface FileDeleteContextValue {
  undoBatches: UndoDeleteBatch[];
  confirming: DangerConfirmState | null;
  progress: DeletingProgress | null;
  /** 发起删除：普通文件/空文件夹进入可撤销缓冲；含非空文件夹进入底部长按确认 */
  requestDelete: (items: FileInfo[], targetPath?: string) => void;
  undoBatch: (id: string) => void;
  undoLatest: () => void;
  pauseBatch: (id: string) => void;
  resumeBatch: (id: string) => void;
  commitBatchNow: (id: string) => void;
  confirmDangerDelete: () => void;
  removeFromConfirming: (name: string) => void;
  cancelConfirming: () => void;
  isItemHidden: (path: string, name: string) => boolean;
  getItemDeleteState: (path: string, name: string) => ItemDeleteState;
}

const FileDeleteContext = createContext<FileDeleteContextValue | null>(null);

export function useFileDelete() {
  const ctx = useContext(FileDeleteContext);
  if (!ctx) {
    throw new Error("useFileDelete 必须在 FileDeleteProvider 中使用");
  }
  return ctx;
}

let batchSeq = 0;
function nextBatchId() {
  batchSeq += 1;
  return `del-${Date.now()}-${batchSeq}`;
}

export function FileDeleteProvider({ children }: { children: ReactNode }) {
  const { space, _splat } = useParams({ from: "/list/$space/$" });
  const currentPath = urlJoin(space, _splat ?? "");
  const queryClient = useQueryClient();
  const transfer = useFileTransfer();

  const [undoBatches, setUndoBatches] = useState<UndoDeleteBatch[]>([]);
  const [committingBatches, setCommittingBatches] = useState<CommittingBatch[]>(
    [],
  );
  const [confirming, setConfirming] = useState<DangerConfirmState | null>(null);
  const [progress, setProgress] = useState<DeletingProgress | null>(null);
  const [restoringKeys, setRestoringKeys] = useState<Set<string>>(new Set());

  const undoBatchesRef = useRef<UndoDeleteBatch[]>([]);
  undoBatchesRef.current = undoBatches;
  const committingRef = useRef<CommittingBatch[]>([]);
  committingRef.current = committingBatches;
  const timersRef = useRef<Map<string, TimerEntry>>(new Map());
  const flushedIdsRef = useRef<Set<string>>(new Set());
  const restoreTimersRef = useRef<Map<string, number>>(new Map());

  // 切换目录时自动取消尚未确认的危险删除，避免在别的目录误删看不到的文件夹
  // biome-ignore lint/correctness/useExhaustiveDependencies: 仅路径变化时取消
  useEffect(() => {
    setConfirming(null);
  }, [currentPath]);

  const markRestoring = useCallback((path: string, names: string[]) => {
    if (names.length === 0) return;
    const keys = names.map((n) => itemKey(path, n));
    setRestoringKeys((prev) => {
      const next = new Set(prev);
      for (const k of keys) next.add(k);
      return next;
    });
    for (const key of keys) {
      const existing = restoreTimersRef.current.get(key);
      if (existing) window.clearTimeout(existing);
      const tid = window.setTimeout(() => {
        restoreTimersRef.current.delete(key);
        setRestoringKeys((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }, RESTORE_FLASH_MS);
      restoreTimersRef.current.set(key, tid);
    }
  }, []);

  const executeDelete = useCallback(
    async (
      targetPath: string,
      items: FileInfo[],
      orderMap: Record<string, number>,
      options: { showProgress: boolean },
    ) => {
      if (items.length === 0) return;
      const commitId = nextBatchId();
      setCommittingBatches((prev) => [
        ...prev,
        { id: commitId, path: targetPath, items, orderMap },
      ]);

      if (options.showProgress) {
        setProgress({
          path: targetPath,
          items,
          done: 0,
          total: items.length,
        });
      }

      const succeeded: string[] = [];
      const failed: { name: string; message: string }[] = [];

      for (const item of items) {
        try {
          const api =
            item.fileType === FileType.Folder ? deleteFolder : deleteFile;
          await api({ path: targetPath, name: item.name });
          succeeded.push(item.name);
        } catch (error) {
          failed.push({ name: item.name, message: await errorMessage(error) });
        }
        if (options.showProgress) {
          setProgress((prev) =>
            prev ? { ...prev, done: prev.done + 1 } : null,
          );
        }
      }

      // 先乐观更新列表缓存再移除 committing 态，保证已删行绝不闪回
      if (succeeded.length > 0) {
        const succeededSet = new Set(succeeded);
        queryClient.setQueryData<{ files: FileInfo[] }>(
          [QUERY_KEY, targetPath],
          (old) =>
            old
              ? {
                  ...old,
                  files: old.files.filter((f) => !succeededSet.has(f.name)),
                }
              : old,
        );
        queryClient.invalidateQueries({ queryKey: [QUERY_KEY] });
        if (succeeded.some((n) => n.toUpperCase() === "README.MD")) {
          queryClient.invalidateQueries({
            queryKey: [
              "readme-content",
              `${targetPath}/README.md`.toUpperCase(),
            ],
          });
        }
      }

      setCommittingBatches((prev) => prev.filter((b) => b.id !== commitId));
      if (options.showProgress) {
        setProgress(null);
      }

      if (failed.length > 0) {
        // 删除失败的项平滑弹回列表，方便用户看到哪些没删掉
        markRestoring(
          targetPath,
          failed.map((f) => f.name),
        );
        toast.error(`${failed.length} 项删除失败`, {
          description: failed
            .slice(0, 3)
            .map((f) => `${f.name}：${f.message}`)
            .join("\n"),
        });
      } else if (options.showProgress && succeeded.length > 0) {
        toast.success(
          items.length === 1
            ? `已永久删除「${items[0].name}」`
            : `已永久删除 ${succeeded.length} 项`,
        );
      }
    },
    [queryClient, markRestoring],
  );

  const commitBatchNow = useCallback(
    (id: string) => {
      const batch = undoBatchesRef.current.find((b) => b.id === id);
      if (!batch || flushedIdsRef.current.has(id)) return;
      flushedIdsRef.current.add(id);

      const entry = timersRef.current.get(id);
      if (entry?.timeoutId != null) window.clearTimeout(entry.timeoutId);
      timersRef.current.delete(id);

      setUndoBatches((prev) => prev.filter((b) => b.id !== id));
      void executeDelete(batch.path, batch.items, batch.orderMap, {
        showProgress: false,
      });
    },
    [executeDelete],
  );

  const enqueueUndoBatch = useCallback(
    (targetPath: string, items: FileInfo[]) => {
      const id = nextBatchId();
      const orderMap: Record<string, number> = {};
      items.forEach((item, index) => {
        orderMap[item.name] = index;
      });

      const batch: UndoDeleteBatch = {
        id,
        path: targetPath,
        items,
        durationMs: UNDO_DURATION_MS,
        paused: false,
        orderMap,
      };

      // 超过上限时把最早的一批立即落盘，避免底部堆叠过高
      const existing = undoBatchesRef.current;
      if (existing.length >= MAX_UNDO_STACK) {
        commitBatchNow(existing[0].id);
      }

      const timeoutId = window.setTimeout(() => {
        commitBatchNow(id);
      }, UNDO_DURATION_MS);

      timersRef.current.set(id, {
        timeoutId,
        remainingMs: UNDO_DURATION_MS,
        startedAt: performance.now(),
      });

      setUndoBatches((prev) => [...prev, batch]);
    },
    [commitBatchNow],
  );

  const undoBatch = useCallback(
    (id: string) => {
      const batch = undoBatchesRef.current.find((b) => b.id === id);
      if (!batch) return;

      const entry = timersRef.current.get(id);
      if (entry?.timeoutId != null) window.clearTimeout(entry.timeoutId);
      timersRef.current.delete(id);

      setUndoBatches((prev) => prev.filter((b) => b.id !== id));
      markRestoring(
        batch.path,
        batch.items.map((i) => i.name),
      );
    },
    [markRestoring],
  );

  const undoLatest = useCallback(() => {
    const latest = undoBatchesRef.current.at(-1);
    if (latest) undoBatch(latest.id);
  }, [undoBatch]);

  const pauseBatch = useCallback((id: string) => {
    const entry = timersRef.current.get(id);
    if (!entry || entry.timeoutId == null || entry.startedAt == null) return;
    window.clearTimeout(entry.timeoutId);
    const elapsed = performance.now() - entry.startedAt;
    entry.timeoutId = null;
    entry.remainingMs = Math.max(120, entry.remainingMs - elapsed);
    entry.startedAt = null;
    setUndoBatches((prev) =>
      prev.map((b) => (b.id === id ? { ...b, paused: true } : b)),
    );
  }, []);

  const resumeBatch = useCallback(
    (id: string) => {
      const entry = timersRef.current.get(id);
      if (!entry || entry.timeoutId != null) return;
      entry.startedAt = performance.now();
      entry.timeoutId = window.setTimeout(() => {
        commitBatchNow(id);
      }, entry.remainingMs);
      setUndoBatches((prev) =>
        prev.map((b) => (b.id === id ? { ...b, paused: false } : b)),
      );
    },
    [commitBatchNow],
  );

  // 页面关闭/刷新或离开列表区时，把尚未过期的待删除队列通过 keepalive 落盘，防止刷新后文件“复活”
  useEffect(() => {
    const flushAllOnExit = () => {
      for (const batch of undoBatchesRef.current) {
        if (flushedIdsRef.current.has(batch.id)) continue;
        flushedIdsRef.current.add(batch.id);
        const entry = timersRef.current.get(batch.id);
        if (entry?.timeoutId != null) window.clearTimeout(entry.timeoutId);
        timersRef.current.delete(batch.id);
        flushBatchKeepalive(batch.path, batch.items);
      }
    };
    window.addEventListener("pagehide", flushAllOnExit);
    return () => {
      window.removeEventListener("pagehide", flushAllOnExit);
      flushAllOnExit();
      for (const tid of restoreTimersRef.current.values()) {
        window.clearTimeout(tid);
      }
      restoreTimersRef.current.clear();
    };
  }, []);

  const requestDelete = useCallback(
    (rawItems: FileInfo[], targetPath?: string) => {
      const path = targetPath ?? currentPath;
      // 过滤重复项以及已经在退场/提交中的项
      const hidden = new Set<string>();
      for (const b of undoBatchesRef.current) {
        if (b.path === path) {
          for (const i of b.items) hidden.add(i.name);
        }
      }
      for (const b of committingRef.current) {
        if (b.path === path) {
          for (const i of b.items) hidden.add(i.name);
        }
      }

      const seen = new Set<string>();
      const items = rawItems.filter((item) => {
        if (seen.has(item.name) || hidden.has(item.name)) return false;
        seen.add(item.name);
        return true;
      });

      if (items.length === 0) return;

      if (items.some(isNonEmptyFolder)) {
        // 含非空文件夹：进入底部长按确认条（保留多选，取消后不丢选择）
        setConfirming({ path, items });
        return;
      }

      // 普通文件 / 空文件夹：立即退场 + 5 秒可撤销
      if (path === currentPath) {
        transfer.deselect(items.map((i) => i.name));
      }
      setConfirming(null);
      enqueueUndoBatch(path, items);
    },
    [currentPath, transfer, enqueueUndoBatch],
  );

  const confirmDangerDelete = useCallback(() => {
    if (!confirming) return;
    const { path, items } = confirming;
    setConfirming(null);
    if (path === currentPath) {
      transfer.deselect(items.map((i) => i.name));
    }

    // 如果用户在确认清单里移除了全部非空文件夹，退化回轻量的可撤销删除
    if (!items.some(isNonEmptyFolder)) {
      enqueueUndoBatch(path, items);
      return;
    }

    const orderMap: Record<string, number> = {};
    items.forEach((item, index) => {
      orderMap[item.name] = index;
    });
    void executeDelete(path, items, orderMap, { showProgress: true });
  }, [confirming, currentPath, transfer, enqueueUndoBatch, executeDelete]);

  const removeFromConfirming = useCallback((name: string) => {
    setConfirming((prev) => {
      if (!prev) return null;
      const next = prev.items.filter((i) => i.name !== name);
      return next.length > 0 ? { ...prev, items: next } : null;
    });
  }, []);

  const cancelConfirming = useCallback(() => {
    setConfirming(null);
  }, []);

  // 预计算查询索引，避免每次渲染遍历全部队列
  const hiddenDelayLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of undoBatches) {
      for (const i of b.items) {
        const order = b.orderMap[i.name] ?? 0;
        map.set(
          itemKey(b.path, i.name),
          Math.min(order * STAGGER_STEP_MS, STAGGER_MAX_MS),
        );
      }
    }
    for (const b of committingBatches) {
      for (const i of b.items) {
        const order = b.orderMap[i.name] ?? 0;
        map.set(
          itemKey(b.path, i.name),
          Math.min(order * STAGGER_STEP_MS, STAGGER_MAX_MS),
        );
      }
    }
    return map;
  }, [undoBatches, committingBatches]);

  const confirmingKeys = useMemo(() => {
    const set = new Set<string>();
    if (confirming) {
      for (const i of confirming.items) {
        set.add(itemKey(confirming.path, i.name));
      }
    }
    return set;
  }, [confirming]);

  const isItemHidden = useCallback(
    (path: string, name: string) => hiddenDelayLookup.has(itemKey(path, name)),
    [hiddenDelayLookup],
  );

  const getItemDeleteState = useCallback(
    (path: string, name: string): ItemDeleteState => {
      const key = itemKey(path, name);
      const delay = hiddenDelayLookup.get(key);
      return {
        isHidden: delay !== undefined,
        exitDelayMs: delay ?? 0,
        isConfirming: confirmingKeys.has(key),
        isRestoring: restoringKeys.has(key),
      };
    },
    [hiddenDelayLookup, confirmingKeys, restoringKeys],
  );

  const value = useMemo<FileDeleteContextValue>(
    () => ({
      undoBatches,
      confirming,
      progress,
      requestDelete,
      undoBatch,
      undoLatest,
      pauseBatch,
      resumeBatch,
      commitBatchNow,
      confirmDangerDelete,
      removeFromConfirming,
      cancelConfirming,
      isItemHidden,
      getItemDeleteState,
    }),
    [
      undoBatches,
      confirming,
      progress,
      requestDelete,
      undoBatch,
      undoLatest,
      pauseBatch,
      resumeBatch,
      commitBatchNow,
      confirmDangerDelete,
      removeFromConfirming,
      cancelConfirming,
      isItemHidden,
      getItemDeleteState,
    ],
  );

  return (
    <FileDeleteContext.Provider value={value}>
      {children}
    </FileDeleteContext.Provider>
  );
}

/** 统一协调底部所有浮动条：拖拽垃圾桶、撤销条、删除进度条、危险删除确认条、多选/移动复制条 */
export function FileBottomDock({ items }: { items: FileInfo[] }) {
  const transfer = useFileTransfer();
  const {
    undoBatches,
    confirming,
    progress,
    requestDelete,
    undoBatch,
    pauseBatch,
    resumeBatch,
    commitBatchNow,
    confirmDangerDelete,
    removeFromConfirming,
    cancelConfirming,
  } = useFileDelete();

  const isDragging = !!transfer.draggingTransfer;

  return (
    <div className="fixed z-40 bottom-4 left-4 right-20 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-max sm:max-w-[calc(100%-2rem)] flex flex-col items-center gap-2 pointer-events-none">
      {isDragging ? (
        <TrashDropZone />
      ) : (
        <>
          {undoBatches.map((batch, index) => (
            <UndoDeleteBar
              key={batch.id}
              batch={batch}
              isLatest={index === undoBatches.length - 1}
              onUndo={() => undoBatch(batch.id)}
              onPause={() => pauseBatch(batch.id)}
              onResume={() => resumeBatch(batch.id)}
              onCommitNow={() => commitBatchNow(batch.id)}
            />
          ))}

          {progress && <DeletingProgressBar progress={progress} />}

          {confirming && !progress && (
            <DangerConfirmBar
              confirming={confirming}
              onConfirm={confirmDangerDelete}
              onRemoveItem={removeFromConfirming}
              onCancel={cancelConfirming}
            />
          )}

          <FileTransferBar
            embedded
            hidden={!!confirming}
            items={items}
            onDelete={(selected) => requestDelete(selected)}
          />
        </>
      )}
    </div>
  );
}

/** 带开盖动效的垃圾桶图标 */
function AnimatedTrashIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn(
        "h-5 w-5 shrink-0 overflow-visible",
        open && "animate-trash-wiggle",
      )}
    >
      {/* 桶盖：悬停时沿左侧铰链向上掀开 */}
      <g
        className="transition-transform duration-200 ease-out"
        style={{
          transformOrigin: "4px 6px",
          transform: open
            ? "translateY(-1.5px) rotate(-24deg)"
            : "translateY(0) rotate(0deg)",
        }}
      >
        <path d="M3 6h18" />
        <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      </g>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <line x1="10" x2="10" y1="11" y2="17" />
      <line x1="14" x2="14" y1="11" y2="17" />
    </svg>
  );
}

/** 拖拽列表条目时浮现的底部垃圾桶投放区 */
function TrashDropZone() {
  const transfer = useFileTransfer();
  const { requestDelete } = useFileDelete();
  const [isOver, setIsOver] = useState(false);

  const dragging = transfer.draggingTransfer;
  const items = dragging?.items ?? [];
  const nonEmptyCount = items.filter(isNonEmptyFolder).length;

  const isOwnDrag = (e: DragEvent) =>
    Array.from(e.dataTransfer.types).includes(DRAG_MIME);

  const idleLabel =
    items.length === 1
      ? `拖到此处删除「${items[0].name}」`
      : `拖到此处删除 ${items.length} 项`;

  const activeLabel =
    nonEmptyCount > 0
      ? `松手进入确认（含 ${nonEmptyCount} 个非空文件夹）`
      : items.length === 1
        ? `松手删除「${items[0].name}」`
        : `松手删除 ${items.length} 项`;

  return (
    <section
      aria-label="拖放到此处删除文件"
      onDragOver={(e) => {
        if (!isOwnDrag(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!isOver) setIsOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsOver(false);
      }}
      onDrop={(e) => {
        if (!isOwnDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setIsOver(false);
        const drag = transfer.consumeDrag();
        if (drag && drag.items.length > 0) {
          requestDelete(drag.items, drag.from);
        }
      }}
      className={cn(
        "pointer-events-auto flex items-center justify-center gap-2.5 rounded-2xl px-6 py-3.5 shadow-xl",
        "transition-all duration-200 ease-out animate-in fade-in slide-in-from-bottom-4 zoom-in-95",
        isOver
          ? "scale-105 bg-destructive text-destructive-foreground border-2 border-solid border-destructive shadow-2xl shadow-destructive/25"
          : "bg-background/95 backdrop-blur-md text-destructive border-2 border-dashed border-destructive/45",
      )}
    >
      <AnimatedTrashIcon open={isOver} />
      <span className="text-sm font-medium max-w-64 sm:max-w-96 truncate">
        {isOver ? activeLabel : idleLabel}
      </span>
    </section>
  );
}

/** 延迟删除的倒计时撤销条：悬停暂停倒计时，支持 ⌘Z 撤销或立即落盘 */
function UndoDeleteBar({
  batch,
  isLatest,
  onUndo,
  onPause,
  onResume,
  onCommitNow,
}: {
  batch: UndoDeleteBatch;
  isLatest: boolean;
  onUndo: () => void;
  onPause: () => void;
  onResume: () => void;
  onCommitNow: () => void;
}) {
  const isSingle = batch.items.length === 1;
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);

  const syncPause = () => {
    if (hoveredRef.current || focusedRef.current) onPause();
    else onResume();
  };

  return (
    <output
      aria-live="polite"
      onMouseEnter={() => {
        hoveredRef.current = true;
        syncPause();
      }}
      onMouseLeave={() => {
        hoveredRef.current = false;
        syncPause();
      }}
      onFocus={() => {
        focusedRef.current = true;
        syncPause();
      }}
      onBlur={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        focusedRef.current = false;
        syncPause();
      }}
      className={cn(
        "block pointer-events-auto relative overflow-hidden w-full sm:w-max max-w-full",
        "rounded-xl border bg-background/95 backdrop-blur-md shadow-xl",
        "animate-in fade-in slide-in-from-bottom-3 zoom-in-95 duration-200",
      )}
    >
      <div className="flex items-center gap-2.5 px-3 py-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <Trash2 className="h-3.5 w-3.5" />
        </div>

        <div className="min-w-0 flex-1 sm:max-w-72">
          <p className="text-sm font-medium truncate">
            {isSingle
              ? `已删除「${batch.items[0].name}」`
              : `已删除 ${batch.items.length} 项`}
          </p>
          {!isSingle && (
            <p className="text-xs text-muted-foreground truncate">
              {summarizeItems(batch.items)}
              {batch.paused ? " · 已暂停倒计时" : ""}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 ml-1">
          <Button
            variant="secondary"
            size="sm"
            onClick={onUndo}
            className="h-8 gap-1.5 px-2.5 font-medium"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span>撤销</span>
            {isLatest && (
              <kbd className="hidden sm:inline-flex items-center rounded bg-background/80 px-1 py-0.5 text-[10px] font-mono text-muted-foreground border">
                ⌘Z
              </kbd>
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
            aria-label="立即永久删除"
            title="立即永久删除"
            onClick={onCommitNow}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* 底部倒计时进度条：悬停时与 JS 定时器同步暂停 */}
      <div className="h-[2.5px] w-full bg-muted/60">
        <div
          className="h-full w-full origin-left bg-destructive/75"
          style={{
            animationName: "deleteCountdown",
            animationDuration: `${batch.durationMs}ms`,
            animationTimingFunction: "linear",
            animationFillMode: "forwards",
            animationPlayState: batch.paused ? "paused" : "running",
          }}
        />
      </div>
    </output>
  );
}

/** 含非空文件夹时的底部就地确认条：可展开清单逐项移出，长按按钮填满进度确认 */
function DangerConfirmBar({
  confirming,
  onConfirm,
  onRemoveItem,
  onCancel,
}: {
  confirming: DangerConfirmState;
  onConfirm: () => void;
  onRemoveItem: (name: string) => void;
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [nudged, setNudged] = useState(false);
  const nudgeTimer = useRef<number | null>(null);

  const { items } = confirming;
  const nonEmptyFolders = items.filter(isNonEmptyFolder);
  const needsHold = nonEmptyFolders.length > 0;
  const isSingle = items.length === 1;

  useEffect(() => {
    return () => {
      if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current);
    };
  }, []);

  const triggerNudge = useCallback(() => {
    setNudged(false);
    // 让动画在连续轻点时也能重新触发
    requestAnimationFrame(() => setNudged(true));
    if (nudgeTimer.current) window.clearTimeout(nudgeTimer.current);
    nudgeTimer.current = window.setTimeout(() => setNudged(false), 1800);
  }, []);

  const title = isSingle
    ? `删除「${items[0].name}」`
    : `删除 ${items.length} 项`;

  const subtitle = nudged
    ? "请按住「按住删除」按钮不放以确认"
    : isSingle && nonEmptyFolders.length === 1
      ? `含 ${nonEmptyFolders[0].items} 个项目 · 永久删除无法恢复`
      : nonEmptyFolders.length > 0
        ? `含 ${nonEmptyFolders.length} 个非空文件夹 · 永久删除无法恢复`
        : `${summarizeItems(items)} · 点击即可移除（支持撤销）`;

  return (
    <div
      role="alertdialog"
      aria-label="确认删除非空文件夹"
      className={cn(
        "pointer-events-auto w-full sm:w-max max-w-full flex flex-col gap-1.5",
        "animate-in fade-in slide-in-from-bottom-3 zoom-in-95 duration-200",
      )}
    >
      {/* 可展开的待删清单，锚定在确认条正上方 */}
      {expanded && items.length > 1 && (
        <div className="w-full sm:min-w-[380px] rounded-xl border border-destructive/25 bg-background/95 backdrop-blur-md shadow-xl overflow-hidden animate-in fade-in slide-in-from-bottom-2 duration-150">
          <div className="flex items-center justify-between px-3 py-2 border-b bg-destructive/[0.04] text-xs text-muted-foreground">
            <span>将删除以下 {items.length} 项</span>
            <span>点击 × 可移出本次删除</span>
          </div>
          <ul className="max-h-48 overflow-y-auto divide-y divide-border/70">
            {items.map((item) => {
              const nonEmpty = isNonEmptyFolder(item);
              return (
                <li
                  key={item.name}
                  className="flex items-center gap-2.5 px-3 py-2 text-sm min-w-0"
                >
                  <FileIcon fileInfo={item} />
                  <span className="flex-1 min-w-0 truncate">{item.name}</span>
                  <span
                    className={cn(
                      "text-xs shrink-0",
                      nonEmpty
                        ? "rounded-full bg-destructive/10 text-destructive px-2 py-0.5 font-medium"
                        : "text-muted-foreground",
                    )}
                  >
                    {item.fileType === FileType.Folder
                      ? `含 ${item.items ?? 0} 项`
                      : item.size
                        ? formatFileSize(item.size)
                        : ""}
                  </span>
                  <button
                    type="button"
                    aria-label={`将 ${item.name} 移出删除列表`}
                    onClick={() => onRemoveItem(item.name)}
                    className="h-6 w-6 shrink-0 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 rounded-xl border border-destructive/30 bg-background/95 backdrop-blur-md p-2 pl-3 shadow-xl">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/12 text-destructive">
          <AlertTriangle className="h-4 w-4" />
        </div>

        <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-auto sm:max-w-80">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="text-sm font-medium truncate">{title}</p>
            {items.length > 1 && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <span>清单</span>
                {expanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronUp className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
          <p
            className={cn(
              "text-xs truncate transition-colors",
              nudged ? "text-destructive font-medium" : "text-muted-foreground",
            )}
          >
            {subtitle}
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2 shrink-0">
          <Button variant="ghost" size="sm" onClick={onCancel}>
            取消
          </Button>
          {needsHold ? (
            <HoldToDeleteButton
              nudged={nudged}
              onShortTap={triggerNudge}
              onComplete={onConfirm}
            />
          ) : (
            <Button
              variant="destructive"
              size="sm"
              className="gap-1.5"
              onClick={onConfirm}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>删除 {items.length} 项</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** 长按进度确认按钮：红波从左至右推进，文字在波前自动反色为白；轻点给予微震提示 */
function HoldToDeleteButton({
  nudged,
  onShortTap,
  onComplete,
}: {
  nudged: boolean;
  onShortTap: () => void;
  onComplete: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const stopHold = useCallback(
    (allowShortTapHint: boolean) => {
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const started = startTimeRef.current;
      startTimeRef.current = null;
      setHolding(false);
      setProgress(0);

      if (
        allowShortTapHint &&
        started != null &&
        !completedRef.current &&
        performance.now() - started < 240
      ) {
        onShortTap();
      }
    },
    [onShortTap],
  );

  const startHold = useCallback(() => {
    if (startTimeRef.current != null) return;
    completedRef.current = false;
    startTimeRef.current = performance.now();
    setHolding(true);

    const tick = (now: number) => {
      if (startTimeRef.current == null) return;
      const ratio = Math.min(
        1,
        (now - startTimeRef.current) / HOLD_DURATION_MS,
      );
      setProgress(ratio);
      if (ratio >= 1) {
        completedRef.current = true;
        rafRef.current = null;
        startTimeRef.current = null;
        setHolding(false);
        setProgress(0);
        onCompleteRef.current();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const handleGlobalUp = () => {
      if (startTimeRef.current != null) {
        stopHold(true);
      }
    };
    window.addEventListener("pointerup", handleGlobalUp);
    window.addEventListener("pointercancel", handleGlobalUp);
    return () => {
      window.removeEventListener("pointerup", handleGlobalUp);
      window.removeEventListener("pointercancel", handleGlobalUp);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [stopHold]);

  const label = holding ? "继续按住…" : "按住删除";

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        startHold();
      }}
      onPointerLeave={() => {
        if (startTimeRef.current != null) stopHold(false);
      }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          stopHold(true);
        }
      }}
      onBlur={() => {
        if (startTimeRef.current != null) stopHold(false);
      }}
      aria-label="按住按钮确认永久删除"
      className={cn(
        "relative inline-flex items-center justify-center h-8 min-w-[114px] rounded-md px-3",
        "text-xs font-medium select-none touch-none overflow-hidden cursor-pointer",
        "border border-destructive/45 bg-destructive/10 text-destructive",
        "hover:bg-destructive/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50",
        "transition-transform duration-150",
        holding && "scale-[0.97] border-destructive",
        nudged && "animate-hold-nudge",
      )}
    >
      {/* 底层（未填充区域）：红色文字 */}
      <span className="relative z-0 flex items-center gap-1.5">
        <Trash2 className="h-3.5 w-3.5" />
        <span>{label}</span>
      </span>

      {/* 顶层（填充进度波）：裁切出已填满部分，在进度前沿精准反色为白 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-1.5 bg-destructive text-destructive-foreground"
        style={{
          clipPath: `inset(0 ${(1 - progress) * 100}% 0 0)`,
        }}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>{label}</span>
      </span>
    </button>
  );
}

/** 正在永久删除非空文件夹时的紧凑进度条 */
function DeletingProgressBar({ progress }: { progress: DeletingProgress }) {
  const ratio =
    progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0;
  const label =
    progress.total === 1
      ? `正在删除「${progress.items[0].name}」…`
      : `正在删除 ${progress.done} / ${progress.total} 项…`;

  return (
    <output
      aria-live="polite"
      className="block pointer-events-auto relative overflow-hidden w-full sm:w-max max-w-full rounded-xl border bg-background/95 backdrop-blur-md shadow-xl animate-in fade-in slide-in-from-bottom-2 duration-150"
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        <Loader2 className="h-4 w-4 animate-spin text-destructive shrink-0" />
        <span className="text-sm font-medium truncate sm:max-w-72">
          {label}
        </span>
      </div>
      <div className="h-[2.5px] w-full bg-muted/60">
        <div
          className="h-full bg-destructive transition-[width] duration-200 ease-out"
          style={{ width: `${Math.max(8, ratio * 100)}%` }}
        />
      </div>
    </output>
  );
}
