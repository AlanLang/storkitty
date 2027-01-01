"use client";
import { StorkittyMark } from "@/components/storkitty-mark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { useApp } from "@/hooks/use-app";
import { cn } from "@/lib/utils";
import { useMatchRoute, useNavigate } from "@tanstack/react-router";
import {
  ChevronLeft,
  HardDrive,
  KeyRound,
  Share2,
  Trash2,
  User,
} from "lucide-react";
import type * as React from "react";

const settingsNav = [
  {
    title: "用户设置",
    href: "/settings/user",
    icon: User,
  },
  {
    title: "存储设置",
    href: "/settings/storage",
    icon: HardDrive,
  },
  {
    title: "上传令牌",
    href: "/settings/upload-tokens",
    icon: KeyRound,
  },
  {
    title: "分享链接",
    href: "/settings/shares",
    icon: Share2,
  },
  {
    title: "回收站",
    href: "/settings/trash",
    icon: Trash2,
  },
];

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const navigate = useNavigate();
  const matchRoute = useMatchRoute();

  const appInfo = useApp();
  const version = appInfo.version;

  return (
    <Sidebar
      collapsible="offcanvas"
      className="z-0 border-r border-sidebar-border"
      {...props}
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

      <SidebarContent className="px-2 py-3">
        <SidebarGroup>
          <div className="mb-2 px-2 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            系统设置
          </div>
          <SidebarGroupContent className="flex flex-col gap-1">
            <SidebarMenu className="gap-1">
              {settingsNav.map((item) => {
                const isActive = !!matchRoute({ to: item.href, fuzzy: true });

                return (
                  <SidebarMenuItem key={item.title}>
                    <button
                      type="button"
                      onClick={() => navigate({ to: item.href })}
                      className={cn(
                        "group relative flex h-9 w-full items-center gap-2.5 rounded-[6px] px-2.5 text-left text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActive
                          ? "border border-sidebar-border bg-background font-medium text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                          : "border border-transparent text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground",
                      )}
                    >
                      {isActive && (
                        <span
                          className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full"
                          style={{ backgroundColor: "var(--sk-teal)" }}
                          aria-hidden="true"
                        />
                      )}
                      <item.icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors",
                          isActive
                            ? "text-primary"
                            : "text-muted-foreground group-hover:text-foreground",
                        )}
                      />
                      <span>{item.title}</span>
                    </button>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border p-3">
        <button
          type="button"
          onClick={() => navigate({ to: "/" })}
          className="group flex h-10 w-full items-center justify-center gap-2 rounded-[6px] border border-sidebar-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-sidebar-accent/70 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeft className="h-4 w-4 text-muted-foreground transition-transform duration-150 group-hover:-translate-x-0.5 group-hover:text-foreground" />
          <span>返回文件空间</span>
        </button>
      </SidebarFooter>
    </Sidebar>
  );
}
