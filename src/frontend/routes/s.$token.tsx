import { FileType } from "@/api/file/list";
import {
  buildShareDownloadUrl,
  createShareTicket,
  getPublicShare,
} from "@/api/share";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ThemeSwitch } from "@/components/ui/theme-switch-button";
import { formatFileSize } from "@/lib/file";
import { FileIcon } from "@/routes/list/$space/components/file-icon";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { HTTPError } from "ky";
import { CloudDownload, HardDrive, Loader2, Lock } from "lucide-react";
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

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-muted/20">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-primary font-semibold">
              <HardDrive className="size-5" />
              <span>Storkitty 分享</span>
            </div>
            <ThemeSwitch />
          </div>
          {data && (
            <>
              <CardTitle className="flex items-center gap-2 pt-3 text-lg break-all">
                <FileIcon
                  fileInfo={{ name: data.name, fileType: FileType.File }}
                />
                <span>{data.name}</span>
              </CardTitle>
              <CardDescription className="space-y-1">
                <span>大小：{formatFileSize(data.size)}</span>
                {data.expiresAt && (
                  <span className="block">
                    有效期至：
                    {new Date(data.expiresAt * 1000).toLocaleString("zh-CN")}
                  </span>
                )}
                {data.maxDownloads != null && (
                  <span className="block">
                    剩余下载次数：
                    {Math.max(0, data.maxDownloads - data.downloadCount)} /{" "}
                    {data.maxDownloads}
                  </span>
                )}
              </CardDescription>
            </>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : isError || !data ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              该分享链接不存在、已被撤销或源文件已移除。
            </p>
          ) : unavailable ? (
            <p className="py-6 text-center text-sm text-destructive">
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
                <div className="space-y-2">
                  <Label
                    htmlFor="extract-password"
                    className="flex items-center gap-1.5"
                  >
                    <Lock className="size-3.5" />
                    提取码
                  </Label>
                  <Input
                    id="extract-password"
                    type="password"
                    required
                    placeholder="请输入提取码"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}
              <Button
                type="submit"
                className="w-full"
                disabled={downloadMutation.isPending}
              >
                {downloadMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CloudDownload className="size-4" />
                )}
                下载文件
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
