import type {
  CreateStorageDto,
  Storage,
  UpdateStorageDto,
} from "@/api/storage";
import {
  createStorage,
  deleteStorage,
  disableStorage,
  enableStorage,
  updateStorage,
} from "@/api/storage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { ArrowLeftIcon, Loader2Icon, PowerIcon, TrashIcon } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

async function extractError(error: unknown, fallback: string) {
  if (error instanceof HTTPError) {
    const text = await error.response.text().catch(() => "");
    return text || fallback;
  }
  return error instanceof Error ? error.message : fallback;
}

interface StorageEditProps {
  storage: Storage | null;
  onClose: () => void;
}

interface FormValues {
  name: string;
  path: string;
  localPath: string;
  icon: string;
  kind: string;
  maxFileSize: number;
  allowExtensions: string;
  blockExtensions: string;
  sortIndex: number;
}

export function StorageEdit({ storage, onClose }: StorageEditProps) {
  const isEditing = storage !== null;
  const queryClient = useQueryClient();
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const form = useForm<FormValues>({
    defaultValues: {
      name: storage?.name ?? "",
      path: storage?.path ?? "",
      localPath: storage?.localPath ?? "",
      icon: storage?.icon ?? "",
      kind: storage?.kind ?? "local",
      maxFileSize: storage?.maxFileSize ?? 0,
      allowExtensions: storage?.allowExtensions ?? "",
      blockExtensions: storage?.blockExtensions ?? "",
      sortIndex: storage?.sortIndex ?? 0,
    },
  });

  const invalidateStorageQueries = () => {
    queryClient.invalidateQueries({ queryKey: ["storageList"] });
    queryClient.invalidateQueries({ queryKey: ["app", "info"] });
  };

  const createMutation = useMutation({
    mutationFn: (data: CreateStorageDto) => createStorage(data),
    onSuccess: () => {
      invalidateStorageQueries();
      toast.success("存储已创建");
      onClose();
    },
    onError: async (error) => {
      toast.error(await extractError(error, "创建存储失败"));
    },
  });

  const updateMutation = useMutation({
    mutationFn: (data: UpdateStorageDto) => {
      if (!storage) throw new Error("Storage not found");
      return updateStorage(storage.id, data);
    },
    onSuccess: () => {
      invalidateStorageQueries();
      toast.success("存储配置已保存");
      onClose();
    },
    onError: async (error) => {
      toast.error(await extractError(error, "保存存储失败"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => {
      if (!storage) throw new Error("Storage not found");
      return deleteStorage(storage.id);
    },
    onSuccess: () => {
      invalidateStorageQueries();
      toast.success("存储已删除");
      onClose();
    },
    onError: async (error) => {
      toast.error(await extractError(error, "删除存储失败"));
    },
  });

  const toggleDisabledMutation = useMutation({
    mutationFn: () => {
      if (!storage) throw new Error("Storage not found");
      return storage.disabled
        ? enableStorage(storage.id)
        : disableStorage(storage.id);
    },
    onSuccess: () => {
      invalidateStorageQueries();
      toast.success(storage?.disabled ? "存储已启用" : "存储已禁用");
      onClose();
    },
    onError: async (error) => {
      toast.error(await extractError(error, "切换存储状态失败"));
    },
  });

  const isPending = createMutation.isPending || updateMutation.isPending;

  const onSubmit = (values: FormValues) => {
    if (isEditing) {
      updateMutation.mutate({
        name: values.name,
        path: values.path,
        localPath: values.localPath,
        icon: values.icon,
        kind: values.kind,
        maxFileSize: values.maxFileSize,
        allowExtensions: values.allowExtensions,
        blockExtensions: values.blockExtensions,
        sortIndex: values.sortIndex,
      });
    } else {
      createMutation.mutate({
        name: values.name,
        path: values.path,
        localPath: values.localPath,
        icon: values.icon,
        kind: values.kind,
        maxFileSize: values.maxFileSize,
        allowExtensions: values.allowExtensions,
        blockExtensions: values.blockExtensions,
        sortIndex: values.sortIndex,
      });
    }
  };

  return (
    <div className="p-8 max-w-2xl">
      {/* Header */}
      <div className="mb-8">
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
        >
          <ArrowLeftIcon className="size-4" />
          返回列表
        </button>
        <h1 className="text-3xl font-bold">
          {isEditing ? "编辑存储" : "添加存储"}
        </h1>
        <p className="text-muted-foreground mt-2">
          {isEditing ? "修改存储空间的配置信息" : "创建一个新的存储空间"}
        </p>
      </div>

      {/* Form */}
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
          <FormField
            control={form.control}
            name="name"
            rules={{ required: "请输入存储名称" }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>名称</FormLabel>
                <FormControl>
                  <Input placeholder="我的存储" {...field} />
                </FormControl>
                <FormDescription>存储空间的显示名称</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="path"
            rules={{
              required: "请输入访问路径",
              pattern: {
                value: /^[a-zA-Z0-9_-]+$/,
                message: "路径只能包含英文字母、数字、下划线和连字符",
              },
            }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>访问路径</FormLabel>
                <FormControl>
                  <Input placeholder="my-storage" {...field} />
                </FormControl>
                <FormDescription>
                  用于 URL 访问的路径，例如：/list/my-storage
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="localPath"
            rules={{ required: "请输入本地路径" }}
            render={({ field }) => (
              <FormItem>
                <FormLabel>本地路径</FormLabel>
                <FormControl>
                  <Input placeholder="/path/to/storage" {...field} />
                </FormControl>
                <FormDescription>服务器上存储文件的实际路径</FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="icon"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>图标 (Emoji)</FormLabel>
                  <FormControl>
                    <Input placeholder="📁" {...field} />
                  </FormControl>
                  <FormDescription>侧边栏展示的可选图标</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="sortIndex"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>排序权重</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      placeholder="0"
                      {...field}
                      onChange={(e) => field.onChange(Number(e.target.value))}
                    />
                  </FormControl>
                  <FormDescription>数值越小越靠前展示</FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          <FormField
            control={form.control}
            name="maxFileSize"
            render={({ field }) => (
              <FormItem>
                <FormLabel>最大文件大小 (字节)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0"
                    {...field}
                    onChange={(e) => field.onChange(Number(e.target.value))}
                  />
                </FormControl>
                <FormDescription>
                  0 表示不限制，例如 104857600 = 100MB
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="allowExtensions"
            render={({ field }) => (
              <FormItem>
                <FormLabel>允许的扩展名</FormLabel>
                <FormControl>
                  <Input placeholder="jpg,png,pdf" {...field} />
                </FormControl>
                <FormDescription>
                  用逗号分隔，留空表示允许所有类型
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="blockExtensions"
            render={({ field }) => (
              <FormItem>
                <FormLabel>禁止的扩展名</FormLabel>
                <FormControl>
                  <Input placeholder="exe,bat,sh" {...field} />
                </FormControl>
                <FormDescription>
                  用逗号分隔，这些类型的文件将被拒绝上传
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />

          {/* Actions */}
          <div className="flex items-center justify-between pt-4">
            <div className="flex items-center gap-2">
              {isEditing && (
                <>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    <TrashIcon className="size-4" />
                    删除存储
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={toggleDisabledMutation.isPending}
                    onClick={() => toggleDisabledMutation.mutate()}
                  >
                    {toggleDisabledMutation.isPending ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      <PowerIcon className="size-4" />
                    )}
                    {storage?.disabled ? "启用存储" : "禁用存储"}
                  </Button>
                </>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" variant="outline" onClick={onClose}>
                取消
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2Icon className="size-4 animate-spin" />}
                {isEditing ? "保存更改" : "创建存储"}
              </Button>
            </div>
          </div>
        </form>
      </Form>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>确认删除</DialogTitle>
            <DialogDescription>
              您确定要删除存储「{storage?.name}
              」吗？此操作无法撤销，但不会删除实际的文件。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending && (
                <Loader2Icon className="size-4 animate-spin" />
              )}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
