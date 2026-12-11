import { http } from "@/api/http";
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
import { useState } from "react";
import { toast } from "sonner";
import { writeTextIntoClipboard } from "@/routes/list/$space/utils/writeTextIntoClipboard";

export function DirectoryUploadDialog({
  path,
  onClose,
  onChange,
}: {
  path: string;
  onClose: () => void;
  onChange?: () => void;
}) {
  const [credential, setCredential] = useState<{ id: string; token: string } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const url = new URL(
    `/api/directory-upload/files/${encodedPath}`,
    window.location.origin,
  ).href.replaceAll("'", "%27");
  const command = `curl --fail-with-body -H 'Authorization: Bearer ${credential?.token}' -F 'file=@./report.html' '${url}'`;

  async function issueToken() {
    setBusy(true);
    try {
      const result = await http
        .post("directory-upload/token", { json: { path, note } })
        .json<{ id: string; token: string }>();
      setCredential(result);
      onChange?.();
    } catch {
      toast.error("生成上传令牌失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>目录上传令牌</DialogTitle>
          <DialogDescription>
            {path} · 令牌仅可向此目录上传文件。同一目录可使用多个令牌。
          </DialogDescription>
        </DialogHeader>
        {!credential && (
          <div className="space-y-2">
            <label htmlFor="new-upload-token-note">备注（可选）</label>
            <Input
              id="new-upload-token-note"
              placeholder="例如 Codex 工作机"
              maxLength={120}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
        )}
        {credential && (
          <div className="space-y-2">
            <p className="text-sm">令牌编号 {credential.id.slice(0, 8)}。请保存命令，关闭后无法再次查看密钥。</p>
            <textarea
              aria-label="上传命令"
              className="w-full rounded-md border p-2 font-mono text-sm"
              readOnly
              rows={4}
              value={command}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
        )}
        <DialogFooter>
          {credential && (
            <Button
              variant="outline"
              onClick={async () => {
                const copied = await writeTextIntoClipboard(command);
                if (copied) toast.success("上传命令已复制");
                else toast.error("复制失败");
              }}
            >
              复制命令
            </Button>
          )}
          <Button disabled={busy || !!credential} onClick={issueToken}>
            生成新令牌
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
