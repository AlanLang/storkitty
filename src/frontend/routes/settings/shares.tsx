import { buildSharePageUrl, listShares, revokeShare } from "@/api/share";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { writeTextIntoClipboard } from "@/routes/list/$space/utils/writeTextIntoClipboard";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Copy, Lock, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/settings/shares")({
  component: SharesSettingsPage,
});

function SharesSettingsPage() {
  const queryClient = useQueryClient();
  const {
    data: shares = [],
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["shares"],
    queryFn: listShares,
  });

  const revokeMutation = useMutation({
    mutationFn: revokeShare,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["shares"] });
      toast.success("分享链接已撤销");
    },
    onError: () => toast.error("撤销失败"),
  });

  return (
    <div className="space-y-6 p-8">
      <div>
        <h1 className="text-3xl font-bold">分享链接</h1>
        <p className="mt-2 text-muted-foreground">
          集中管理已创建的文件分享链接，支持随时复制或撤销。
        </p>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : isError ? (
        <p role="alert" className="text-destructive">
          无法加载分享链接。
        </p>
      ) : shares.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-muted-foreground">
          <Share2 className="mx-auto mb-3 size-8 opacity-40" />
          <p>暂无分享链接，可在文件列表右键菜单中为文件创建分享。</p>
        </div>
      ) : (
        <ul className="divide-y rounded-md border">
          {shares.map((share) => {
            const url = buildSharePageUrl(share.token);
            const inactive = share.expired || share.exhausted;
            return (
              <li
                key={share.token}
                className="flex flex-wrap items-center justify-between gap-4 p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {share.name}
                    </span>
                    {share.hasPassword && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <Lock className="size-3" />
                        需提取码
                      </span>
                    )}
                    {inactive && (
                      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">
                        {share.expired ? "已过期" : "次数已用尽"}
                      </span>
                    )}
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {share.path}
                    {share.note ? ` · ${share.note}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    已下载 {share.downloadCount}
                    {share.maxDownloads != null
                      ? ` / ${share.maxDownloads} 次`
                      : " 次"}
                    {" · "}
                    {share.expiresAt
                      ? `有效期至 ${new Date(share.expiresAt * 1000).toLocaleString("zh-CN")}`
                      : "永久有效"}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      const ok = await writeTextIntoClipboard(url);
                      if (ok) toast.success("分享链接已复制");
                      else toast.error("复制失败");
                    }}
                  >
                    <Copy className="size-3.5" />
                    复制链接
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    disabled={revokeMutation.isPending}
                    onClick={() => {
                      if (
                        window.confirm(`确定撤销「${share.name}」的分享链接？`)
                      ) {
                        revokeMutation.mutate(share.token);
                      }
                    }}
                  >
                    <Trash2 className="size-3.5" />
                    撤销
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
