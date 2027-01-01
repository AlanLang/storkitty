import {
  buildSharePageUrl,
  createShare,
  type ShareItem,
} from "@/api/share";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { writeTextIntoClipboard } from "@/routes/list/$space/utils/writeTextIntoClipboard";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { Copy, Loader2, Share2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const EXPIRY_OPTIONS = [
  { label: "1 小时", hours: 1 },
  { label: "24 小时", hours: 24 },
  { label: "7 天", hours: 24 * 7 },
  { label: "30 天", hours: 24 * 30 },
  { label: "永久有效", hours: 0 },
];

export function ShareCreateDialog({
  filePath,
  fileName,
  onClose,
}: {
  filePath: string;
  fileName: string;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [expiresInHours, setExpiresInHours] = useState(24 * 7);
  const [maxDownloads, setMaxDownloads] = useState("");
  const [note, setNote] = useState("");
  const [created, setCreated] = useState<ShareItem | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      createShare({
        path: filePath,
        password: password.trim() || undefined,
        expiresInHours: expiresInHours || undefined,
        maxDownloads: maxDownloads ? Number(maxDownloads) : undefined,
        note: note.trim() || undefined,
      }),
    onSuccess: (item) => {
      setCreated(item);
      queryClient.invalidateQueries({ queryKey: ["shares"] });
      toast.success("分享链接已创建");
    },
    onError: async (error) => {
      const msg =
        error instanceof HTTPError
          ? (await error.response.text().catch(() => "")) || "创建分享失败"
          : "创建分享失败";
      toast.error(msg);
    },
  });

  const shareUrl = created ? buildSharePageUrl(created.token) : "";

  const handleCopy = async () => {
    const text =
      created && password.trim()
        ? `${shareUrl}\n提取码：${password.trim()}`
        : shareUrl;
    const ok = await writeTextIntoClipboard(text);
    if (ok) toast.success("分享链接已复制");
    else toast.error("复制失败");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Share2 className="size-4" />
            创建分享链接
          </DialogTitle>
          <DialogDescription className="truncate">{fileName}</DialogDescription>
        </DialogHeader>

        {!created ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              mutation.mutate();
            }}
          >
            <div className="space-y-2">
              <Label>有效期</Label>
              <div className="flex flex-wrap gap-1.5">
                {EXPIRY_OPTIONS.map((opt) => (
                  <Button
                    key={opt.hours}
                    type="button"
                    size="sm"
                    variant={
                      expiresInHours === opt.hours ? "default" : "outline"
                    }
                    onClick={() => setExpiresInHours(opt.hours)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="share-password">提取码（可选）</Label>
              <Input
                id="share-password"
                placeholder="留空则无需提取码"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="share-max-downloads">最大下载次数（可选）</Label>
              <Input
                id="share-max-downloads"
                type="number"
                min={1}
                placeholder="留空表示不限次数"
                value={maxDownloads}
                onChange={(e) => setMaxDownloads(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="share-note">备注（可选）</Label>
              <Input
                id="share-note"
                maxLength={120}
                placeholder="例如：发给外部合作方"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                取消
              </Button>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending && (
                  <Loader2 className="size-4 animate-spin" />
                )}
                生成链接
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>分享地址</Label>
              <Input
                readOnly
                value={shareUrl}
                onFocus={(e) => e.currentTarget.select()}
              />
              {password.trim() && (
                <p className="text-xs text-muted-foreground">
                  提取码：<span className="font-mono">{password.trim()}</span>
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                关闭
              </Button>
              <Button onClick={handleCopy}>
                <Copy className="size-4" />
                复制链接{password.trim() ? "和提取码" : ""}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
