import { getStorageStats } from "@/api/storage";
import { StorkittyMark } from "@/components/storkitty-mark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { useApp } from "@/hooks/use-app";
import { formatFileSize } from "@/lib/file";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Folder, Trash2 } from "lucide-react";
import { NavUser } from "./nav-user";

export function FileListSidebar() {
  const appInfo = useApp();
  const navigate = useNavigate();
  const { space } = useParams({ from: "/list/$space/$" });
  const version = appInfo.version;
  const { data: stats = [] } = useQuery({
    queryKey: ["storageStats"],
    queryFn: getStorageStats,
    staleTime: 60_000,
  });
  const activeStats = stats.find((s) => s.path === space);
  const usedPercent =
    activeStats && activeStats.totalBytes > 0
      ? Math.min(100, (activeStats.usedBytes / activeStats.totalBytes) * 100)
      : 0;
  const isCriticalUsage = usedPercent >= 92;
  const isHighUsage = usedPercent >= 80 && !isCriticalUsage;

  return (
    <Sidebar
      collapsible="offcanvas"
      className="z-0 border-r border-sidebar-border"
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <StorkittyMark size="sm" />
          <div className="flex min-w-0 items-center gap-1.5">
            <h1
              data-testid="app-title"
              className="truncate text-[15px] font-semibold tracking-tight text-sidebar-foreground"
            >
              Storkitty
            </h1>
            {version && (
              <span className="shrink-0 rounded-[4px] border border-sidebar-border bg-background/80 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground tabular-nums">
                v{version}
              </span>
            )}
          </div>
        </div>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-sidebar-border bg-background/80">
          <ThemeSwitch className="h-7 w-7 rounded-[5px]" />
        </div>
      </div>

      <SidebarContent className="gap-0 px-3 py-4">
        <div className="mb-2 px-2 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          存储目录
        </div>
        <nav className="flex flex-col gap-1" aria-label="存储目录列表">
          {appInfo.storages?.map((storage) => {
            const isSelected = space === storage.path;

            return (
              <button
                type="button"
                key={storage.name}
                onClick={() =>
                  navigate({
                    to: "/list/$space/$",
                    params: { space: storage.path },
                  })
                }
                title={storage.name}
                className={cn(
                  "group relative flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isSelected
                    ? "border border-sidebar-border bg-background font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                    : "border border-transparent text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
                )}
              >
                {isSelected && (
                  <span
                    className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full"
                    style={{ backgroundColor: "var(--sk-teal)" }}
                    aria-hidden="true"
                  />
                )}
                {storage.icon ? (
                  <span className="shrink-0 text-base leading-none">
                    {storage.icon}
                  </span>
                ) : (
                  <Folder
                    className={cn(
                      "h-4 w-4 shrink-0 transition-colors",
                      isSelected
                        ? "text-primary"
                        : "text-muted-foreground group-hover:text-foreground",
                    )}
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{storage.name}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-4 border-t border-sidebar-border pt-3">
          <button
            type="button"
            onClick={() => navigate({ to: "/settings/trash" })}
            className="flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent/70 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Trash2 className="h-4 w-4 shrink-0" />
            <span>回收站</span>
          </button>
        </div>
      </SidebarContent>

      <SidebarFooter className="gap-2 border-t border-sidebar-border p-3">
        {activeStats && activeStats.totalBytes > 0 && (
          <div className="border border-sidebar-border bg-background/70 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">磁盘空间</span>
              <span
                className={cn(
                  "font-mono text-[11.5px] font-medium tabular-nums",
                  isCriticalUsage
                    ? "text-destructive"
                    : isHighUsage
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-foreground",
                )}
              >
                {usedPercent.toFixed(0)}%
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden bg-muted">
              <div
                className={cn(
                  "h-full transition-all duration-300",
                  isCriticalUsage
                    ? "bg-destructive"
                    : isHighUsage
                      ? "bg-amber-500"
                      : "bg-primary",
                )}
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {formatFileSize(activeStats.usedBytes)} /{" "}
              {formatFileSize(activeStats.totalBytes)}
            </p>
          </div>
        )}
        {appInfo.user && <NavUser user={appInfo.user} />}
      </SidebarFooter>
    </Sidebar>
  );
}
