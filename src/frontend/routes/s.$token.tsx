import { FileType } from "@/api/file/list";
import {
  buildShareDownloadUrl,
  createShareTicket,
  getPublicShare,
} from "@/api/share";
import {
  PrecisionCrosshairs,
  StorkittyMark,
} from "@/components/storkitty-mark";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { formatFileSize } from "@/lib/file";
import { FileIcon } from "@/routes/list/$space/components/file-icon";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { HTTPError } from "ky";
import { CloudDownload, Loader2, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/s/$token")({
  component: PublicSharePage,
});

function PublicSharePage() {
  const { token } = Route.useParams();
  const [password, setPassword] = useState("");

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => getPublicShare(token),
    retry: false,
  });

  const downloadMutation = useMutation({
    mutationFn: () => createShareTicket(token, password.trim() || undefined),
    onSuccess: ({ ticket }) => {
      const url = buildShareDownloadUrl(token, ticket);
      const link = document.createElement("a");
      link.href = url;
      link.download = data?.name ?? "";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => void refetch(), 800);
    },
    onError: async (error) => {
      const msg =
        error instanceof HTTPError
          ? (await error.response.text().catch(() => "")) || "验证失败"
          : "下载失败，请稍后重试";
      toast.error(msg);
    },
  });

  const unavailable = data?.expired || data?.exhausted;
  const hostLabel =
    typeof window !== "undefined" && window.location.host
      ? window.location.host
      : "storkitty";

  return (
    <div className="sk-login-stage relative flex min-h-dvh w-full flex-col overflow-x-hidden">
      <div
        className="sk-login-grid-base pointer-events-none fixed inset-0"
        aria-hidden="true"
      />
      <div
        className="sk-login-ambient-top pointer-events-none fixed top-[-120px] left-1/2 h-[260px] w-[560px] -translate-x-1/2"
        aria-hidden="true"
      />
      <div
        className="sk-login-vignette pointer-events-none fixed inset-0"
        aria-hidden="true"
      />

      <header
        className="relative z-10 flex items-center justify-between px-4 py-3 sm:px-6"
        style={{
          borderBottom: "1px solid var(--sk-l-border)",
          backgroundColor:
            "color-mix(in srgb, var(--sk-l-bg) 84%, transparent)",
          backdropFilter: "blur(8px)",
        }}
      >
        <div
          className="flex min-w-0 items-center gap-2.5 font-mono text-xs"
          style={{ color: "var(--sk-l-muted-fg)" }}
        >
          <span
            className="h-[7px] w-[7px] shrink-0 rounded-full"
            style={{ backgroundColor: "var(--sk-l-teal)" }}
            aria-hidden="true"
          />
          <span className="truncate">{hostLabel}</span>
          <span className="opacity-40">/</span>
          <span className="shrink-0">share</span>
        </div>

        <div
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[6px]"
          style={{
            border: "1px solid var(--sk-l-border)",
            backgroundColor: "var(--sk-l-card)",
          }}
        >
          <ThemeSwitch className="h-8 w-8 rounded-[6px]" />
        </div>
      </header>

      <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div
          className="relative w-full max-w-[420px]"
          style={{
            backgroundColor: "var(--sk-l-card)",
            border: "1px solid var(--sk-l-border)",
            boxShadow: "var(--sk-l-shadow)",
          }}
        >
          <PrecisionCrosshairs active={!unavailable && !isError} />

          <div
            className="flex items-center gap-3 px-5 py-[18px] sm:px-6"
            style={{ borderBottom: "1px solid var(--sk-l-border)" }}
          >
            <StorkittyMark size="sm" />
            <div className="min-w-0">
              <h1
                className="truncate text-[15px] font-semibold tracking-tight"
                style={{ color: "var(--sk-l-fg)" }}
              >
                Storkitty 分享
              </h1>
              <p
                className="truncate text-xs"
                style={{ color: "var(--sk-l-muted-fg)" }}
              >
                私有文件直链下载
              </p>
            </div>
          </div>

          <div className="px-5 py-5 sm:px-6 sm:py-6 space-y-5">
            {isLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
              </div>
            ) : isError || !data ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                该分享链接不存在、已被撤销或源文件已移除。
              </p>
            ) : (
              <>
                <div
                  className="flex items-start gap-3 p-3.5"
                  style={{
                    backgroundColor: "var(--sk-l-card-subtle)",
                    border: "1px solid var(--sk-l-border)",
                  }}
                >
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] border border-border bg-background">
                    <FileIcon
                      fileInfo={{ name: data.name, fileType: FileType.File }}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p
                      className="text-sm font-semibold break-all leading-snug"
                      style={{ color: "var(--sk-l-fg)" }}
                    >
                      {data.name}
                    </p>
                    <div
                      className="space-y-0.5 font-mono text-[11.5px] tabular-nums"
                      style={{ color: "var(--sk-l-muted-fg)" }}
                    >
                      <p>大小：{formatFileSize(data.size)}</p>
                      {data.expiresAt && (
                        <p>
                          有效期至：
                          {new Date(data.expiresAt * 1000).toLocaleString(
                            "zh-CN",
                          )}
                        </p>
                      )}
                      {data.maxDownloads != null && (
                        <p>
                          剩余下载：
                          {Math.max(0, data.maxDownloads - data.downloadCount)}{" "}
                          / {data.maxDownloads}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {unavailable ? (
                  <p
                    className="py-2 text-center text-sm font-medium"
                    style={{ color: "var(--sk-l-destructive)" }}
                  >
                    {data.expired
                      ? "该分享链接已过期。"
                      : "该分享链接已达到最大下载次数限制。"}
                  </p>
                ) : (
                  <form
                    className="space-y-4"
                    onSubmit={(e) => {
                      e.preventDefault();
                      downloadMutation.mutate();
                    }}
                  >
                    {data.hasPassword && (
                      <div className="space-y-1.5">
                        <label
                          htmlFor="extract-password"
                          className="flex items-center gap-1.5 text-[12.5px] font-medium"
                          style={{ color: "var(--sk-l-fg)" }}
                        >
                          <Lock className="size-3.5" />
                          提取码
                        </label>
                        <input
                          id="extract-password"
                          type="password"
                          required
                          placeholder="请输入提取码"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="sk-login-input h-11 w-full rounded-[6px] px-3 text-base sm:h-10 sm:text-sm"
                        />
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={downloadMutation.isPending}
                      className="sk-login-submit inline-flex h-11 w-full items-center justify-center gap-2 rounded-[6px] text-sm font-semibold active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-75 sm:h-[41px]"
                    >
                      {downloadMutation.isPending ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <CloudDownload className="size-4" />
                      )}
                      <span>下载文件</span>
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
