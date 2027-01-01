import { getStorageStats } from "@/api/storage";
import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { useApp } from "@/hooks/use-app";
import { formatFileSize } from "@/lib/file";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Folder, HardDrive, Trash2 } from "lucide-react";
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

  return (
    <Sidebar collapsible="offcanvas" className="z-0">
      <div className="flex items-center justify-between border-b p-4 h-18">
        <div className="flex items-center space-x-2">
          <HardDrive className="h-6 w-6 text-primary" />
          <h1 data-testid="app-title" className="text-xl font-semibold">
            Storkitty
          </h1>
          {version && (
            <span className="text-xs text-muted-foreground font-medium px-1.5 py-0.5 bg-muted/60 rounded border border-border/50 translate-y-0.5">
              v{version}
            </span>
          )}
        </div>
        <ThemeSwitch className="translate-y-0.5" />
      </div>

      <SidebarContent className="space-y-2 p-4 gap-0">
        <div className="text-xs font-medium text-muted-foreground mb-2 px-2">
          存储目录
        </div>
        {appInfo.storages?.map((storage) => {
          const isSelected = space === storage.path;

          return (
            <Button
              key={storage.name}
              variant={isSelected ? "default" : "ghost"}
              className="w-full justify-start gap-2"
              onClick={() =>
                navigate({
                  to: "/list/$space/$",
                  params: { space: storage.path },
                })
              }
              title={storage.name}
            >
              {storage.icon ? (
                <span className="text-lg pt-0.5">{storage.icon}</span>
              ) : (
                <Folder className="h-4 w-4" />
              )}
              {storage.name}
            </Button>
          );
        })}
        <div className="pt-4 mt-4 border-t">
          <Button
            variant="ghost"
            className="w-full justify-start gap-2 text-muted-foreground hover:text-foreground"
            onClick={() => navigate({ to: "/settings/trash" })}
          >
            <Trash2 className="h-4 w-4" />
            回收站
          </Button>
        </div>
      </SidebarContent>

      <SidebarFooter className="border-t space-y-2">
        {activeStats && activeStats.totalBytes > 0 && (
          <div className="px-2 pt-2 space-y-1.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>磁盘空间</span>
              <span className="tabular-nums">{usedPercent.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            <p className="text-[11px] text-muted-foreground tabular-nums">
              已用 {formatFileSize(activeStats.usedBytes)} / 共{" "}
              {formatFileSize(activeStats.totalBytes)}
            </p>
          </div>
        )}
        {appInfo.user && <NavUser user={appInfo.user} />}
      </SidebarFooter>
    </Sidebar>
  );
}
