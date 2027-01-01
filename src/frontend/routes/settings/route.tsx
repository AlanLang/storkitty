import { AuthRouter } from "@/components/AuthRouter";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { createFileRoute, Outlet } from "@tanstack/react-router";
import { AppSidebar } from "./components/setting-sidebar";

export const Route = createFileRoute("/settings")({
  component: SettingsLayout,
});

function SettingsLayout() {
  return (
    <AuthRouter>
      <SidebarProvider>
        <div className="flex h-dvh w-full">
          <AppSidebar />
          <main className="flex flex-1 flex-col overflow-hidden bg-background">
            <div className="flex h-16 shrink-0 items-center border-b border-border bg-background/90 px-4 backdrop-blur-xs">
              <SidebarTrigger className="rounded-[6px]" />
            </div>
            <div className="flex-1 overflow-auto bg-background">
              <Outlet />
            </div>
          </main>
        </div>
      </SidebarProvider>
    </AuthRouter>
  );
}
