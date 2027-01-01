import type { Storage, StorageStats } from "@/api/storage";
import { formatFileSize } from "@/lib/file";
import { cn } from "@/lib/utils";
import { HardDriveIcon } from "lucide-react";

interface StorageItemProps {
  storage: Storage;
  stats?: StorageStats;
  onClick: () => void;
}

export function StorageItem({ storage, stats, onClick }: StorageItemProps) {
  const iconElement = storage.icon ? (
    <span className="text-lg">{storage.icon}</span>
  ) : (
    <HardDriveIcon className="size-4 text-muted-foreground" />
  );
  const usedPercent =
    stats && stats.totalBytes > 0
      ? Math.min(100, (stats.usedBytes / stats.totalBytes) * 100)
      : 0;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "group relative flex flex-col gap-2 rounded-lg border bg-card px-3 py-2.5 transition-all hover:shadow-md text-left w-full cursor-pointer",
        storage.disabled && "opacity-60",
      )}
    >
      <div className="flex items-center gap-3 w-full">
        {/* Icon */}
        <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          {iconElement}
        </div>

        {/* Content */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-medium">{storage.name}</h3>
            <span className="shrink-0 rounded bg-primary/10 px-1 py-0.5 text-[10px] text-primary">
              {storage.kind === "local" ? "本地" : storage.kind}
            </span>
            {storage.disabled && (
              <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                已禁用
              </span>
            )}
          </div>
          <p
            className="truncate text-xs text-muted-foreground mt-0.5"
            title={storage.localPath}
          >
            /{storage.path}
          </p>
        </div>
      </div>

      {stats && stats.totalBytes > 0 && (
        <div className="w-full space-y-1 pt-1 border-t border-border/50">
          <div className="h-1 w-full rounded-full bg-muted overflow-hidden">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${usedPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
            <span>
              {formatFileSize(stats.usedBytes)} /{" "}
              {formatFileSize(stats.totalBytes)}
            </span>
            <span>可用 {formatFileSize(stats.freeBytes)}</span>
          </div>
        </div>
      )}
    </button>
  );
}
