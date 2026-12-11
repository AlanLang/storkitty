import { http } from "@/api/http";
import { DirectoryUploadDialog } from "@/components/directory-upload-dialog";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";

export const Route = createFileRoute("/settings/upload-tokens")({
  component: UploadTokensSettings,
});

const queryKey = ["directory-upload-tokens"];

function UploadTokensSettings() {
  const [path, setPath] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [noteEdit, setNoteEdit] = useState<{
    id: string;
    path: string;
    note: string;
  } | null>(null);
  const queryClient = useQueryClient();
  const tokens = useQuery({
    queryKey,
    queryFn: () =>
      http
        .get("directory-upload/token")
        .json<{ id: string; path: string; note: string }[]>(),
  });

  const updateNote = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      http.patch(`directory-upload/token/${id}`, { json: { note } }),
    onSuccess: async () => {
      setNoteEdit(null);
      await queryClient.invalidateQueries({ queryKey });
      toast.success("备注已保存");
    },
    onError: () => toast.error("保存备注失败"),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => http.delete(`directory-upload/token/${id}`),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey });
      toast.success("上传令牌已撤销");
    },
    onError: () => toast.error("撤销上传令牌失败"),
  });

  return (
    <div className="space-y-6 p-8">
      <div>
        <h1 className="text-3xl font-bold">上传令牌</h1>
        <p className="mt-2 text-muted-foreground">
          管理允许 AI 向指定目录上传文件的令牌。
        </p>
      </div>
      <form
        className="flex max-w-lg items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const directory = path.trim().replace(/^\/+|\/+$/g, "");
          if (directory) setEditing(directory);
        }}
      >
        <label htmlFor="upload-directory" className="flex-1 space-y-2 text-sm">
          <span>目录路径</span>
          <Input
            id="upload-directory"
            required
            placeholder="存储标识/目录，例如 data/AI Inbox"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
        </label>
        <Button type="submit">新增令牌</Button>
      </form>
      {tokens.isPending && <output>正在加载上传令牌…</output>}
      {tokens.isError && <p role="alert">无法加载上传令牌。</p>}
      {tokens.data?.length === 0 && (
        <p className="text-muted-foreground">暂无目录上传令牌。</p>
      )}
      {!!tokens.data?.length && (
        <ul className="divide-y rounded-md border">
          {tokens.data.map(({ id, path: directory, note }) => (
            <li
              key={id}
              className="flex items-center justify-between gap-4 p-3"
            >
              <div className="min-w-0">
                {note && (
                  <p className="break-all text-sm font-medium">{note}</p>
                )}
                <span className="min-w-0 break-all font-mono text-sm">
                  {directory}
                  <span className="ml-2 text-muted-foreground">
                    {id.slice(0, 8)}
                  </span>
                </span>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    setNoteEdit({ id, path: directory, note: note ?? "" })
                  }
                >
                  编辑备注
                </Button>
                <Button
                  variant="outline"
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        `撤销 ${directory} 的令牌 ${note ? `${note}（${id.slice(0, 8)}）` : id.slice(0, 8)}？`,
                      )
                    ) {
                      revoke.mutate(id);
                    }
                  }}
                >
                  撤销
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {noteEdit && (
        <Dialog open onOpenChange={(open) => !open && setNoteEdit(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>编辑令牌备注</DialogTitle>
              <DialogDescription>
                {noteEdit.path} · {noteEdit.id.slice(0, 8)}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                updateNote.mutate({ id: noteEdit.id, note: noteEdit.note });
              }}
            >
              <div className="space-y-2">
                <label htmlFor="edit-upload-token-note">备注（可选）</label>
                <Input
                  id="edit-upload-token-note"
                  maxLength={120}
                  value={noteEdit.note}
                  onChange={(event) =>
                    setNoteEdit({ ...noteEdit, note: event.target.value })
                  }
                />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={updateNote.isPending}>
                  保存备注
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {editing && (
        <DirectoryUploadDialog
          path={editing}
          onClose={() => setEditing(null)}
          onChange={() => queryClient.invalidateQueries({ queryKey })}
        />
      )}
    </div>
  );
}
