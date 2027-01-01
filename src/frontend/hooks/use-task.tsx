import { FileType, listFiles } from "@/api/file/list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FileIcon } from "@/routes/list/$space/components/file-icon";
import { animated, config, useSpring } from "@react-spring/web";
import {
  BrushCleaning,
  ChevronDownIcon,
  Loader2,
  Maximize2,
  Minimize2,
  PackageOpen,
  Plus,
  RotateCcw,
  Trash2,
  XIcon,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { FileUploader } from "@/api/file/upload";
import {
  cancelRemoteDownload,
  clearRemoteDownloads,
  getRemoteDownloadList,
  retryRemoteDownload,
} from "@/api/remote-download";
import { QUERY_KEY } from "@/hooks/use-file-list";
import { formatFileSize } from "@/lib/file";
import { urlJoin } from "@/lib/urlJoin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  type PreparedUpload,
  type UploadInputItem,
  useFileUpload,
} from "./use-file-upload";
import { useIsMobile } from "./use-mobile";
import { useWindowSize } from "./use-window-size";

function usePrevious<T>(value: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref.current;
}

export function useTaskDrawer() {
  return useContext(DrawerContext);
}

export function useFileUploadDialog() {
  return useContext(FileUploadContext);
}

type UploadConflictChoice = "skip" | "replace" | "rename" | "cancel";

function renamedUpload(file: File, reserved: Set<string>) {
  const dot = file.name.lastIndexOf(".");
  const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
  const extension = dot > 0 ? file.name.slice(dot) : "";
  let index = 1;
  let name = `${stem} (${index})${extension}`;
  while (reserved.has(name)) {
    index += 1;
    name = `${stem} (${index})${extension}`;
  }
  reserved.add(name);
  return new File([file], name, {
    type: file.type,
    lastModified: file.lastModified,
  });
}

function renameFolderName(name: string, reserved: Set<string>) {
  let index = 1;
  let candidate = `${name} (${index})`;
  while (reserved.has(candidate)) {
    index += 1;
    candidate = `${name} (${index})`;
  }
  reserved.add(candidate);
  return candidate;
}

export function TaskProvider({ children }: { children: React.ReactNode }) {
  const { space, _splat } = useParams({ from: "/list/$space/$" });
  const path = urlJoin(space, _splat ?? "");
  const [mini, setMini] = useState(false);
  const [open, setOpen] = useState<DrawerType | null>(null);
  const isMobile = useIsMobile();
  const { width: windowWidth, height: windowHeight } = useWindowSize();
  const [uploader] = useState<FileUploader>(() => new FileUploader());
  const queryClient = useQueryClient();
  const [conflict, setConflict] = useState<{
    path: string;
    names: string[];
    folders: string[];
    resolve: (choice: UploadConflictChoice) => void;
  } | null>(null);

  const resolveConflict = (choice: UploadConflictChoice) => {
    conflict?.resolve(choice);
    setConflict(null);
  };

  const {
    openFileDialog,
    openFolderDialog,
    getInputProps,
    getFolderInputProps,
    uploadFiles,
    uploadEntries,
    cleanTasks,
    removeTask,
    retryTask,
    checking,
    tasks: uploadTasks,
  } = useFileUpload({
    path,
    prepare: async (target, items) => {
      try {
        const { files: existing } = await listFiles(target);
        const folderNames = new Set(
          existing
            .filter((file) => file.fileType === FileType.Folder)
            .map((file) => file.name),
        );
        const occupied = new Set(existing.map((file) => file.name));
        for (const task of uploadTasks) {
          if (task.path === target && task.status === "in_progress")
            occupied.add(task.file.name);
        }

        const nestedItems = items.filter((item) => !!item.relativeDir);
        const flatItems = items.filter((item) => !item.relativeDir);

        // 文件夹上传：按顶层目录检测冲突（如同名文件夹已存在则询问重命名/覆盖合并/跳过）
        const preparedNested: PreparedUpload[] = [];
        if (nestedItems.length > 0) {
          const topDirs = new Set(
            nestedItems.map((item) => (item.relativeDir ?? "").split("/")[0]),
          );
          const conflictingDirs = [...topDirs].filter((d) => occupied.has(d));
          let dirChoice: UploadConflictChoice = "replace";
          if (conflictingDirs.length > 0) {
            dirChoice = await new Promise<UploadConflictChoice>((resolve) =>
              setConflict({
                path: target,
                names: [],
                folders: conflictingDirs,
                resolve,
              }),
            );
            if (dirChoice === "cancel") return [];
          }
          const reserved = new Set([...occupied, ...topDirs]);
          const renamedDirs = new Map<string, string>();
          for (const dir of conflictingDirs) {
            if (dirChoice === "rename") {
              renamedDirs.set(dir, renameFolderName(dir, reserved));
            }
          }
          for (const item of nestedItems) {
            const rel = item.relativeDir ?? "";
            const [top, ...rest] = rel.split("/");
            const isConflicting = conflictingDirs.includes(top);
            if (isConflicting && dirChoice === "skip") continue;
            const finalTop = renamedDirs.get(top) ?? top;
            const finalRel = [finalTop, ...rest].join("/");
            preparedNested.push({
              file: item.file,
              replace: isConflicting && dirChoice === "replace",
              targetPath: urlJoin(target, finalRel),
              displayName: `${finalRel}/${item.file.name}`,
              createDirs: true,
            });
          }
        }

        const preparedFlat: PreparedUpload[] = [];
        if (flatItems.length > 0) {
          const files = flatItems.map((i) => i.file);
          const names = new Set<string>();
          const conflicts = new Set<string>();
          const folders = new Set<string>();
          for (const file of files) {
            if (folderNames.has(file.name)) folders.add(file.name);
            else if (occupied.has(file.name) || names.has(file.name))
              conflicts.add(file.name);
            names.add(file.name);
          }
          if (!conflicts.size && !folders.size) {
            for (const file of files) {
              preparedFlat.push({
                file,
                replace: false,
                targetPath: target,
              });
            }
          } else {
            const choice = await new Promise<UploadConflictChoice>((resolve) =>
              setConflict({
                path: target,
                names: [...conflicts],
                folders: [...folders],
                resolve,
              }),
            );
            if (choice !== "cancel") {
              const reserved = new Set([...occupied, ...names]);
              const allowed = new Map<string, PreparedUpload>();
              for (const file of files) {
                const isExisting = occupied.has(file.name);
                const duplicate = allowed.has(file.name);
                if (choice === "rename" && (isExisting || duplicate)) {
                  const renamed = renamedUpload(file, reserved);
                  allowed.set(renamed.name, {
                    file: renamed,
                    replace: false,
                    targetPath: target,
                  });
                } else if (
                  !folders.has(file.name) &&
                  (choice === "replace" || !(isExisting || duplicate))
                ) {
                  allowed.set(file.name, {
                    file,
                    replace: isExisting,
                    targetPath: target,
                  });
                }
              }
              preparedFlat.push(...allowed.values());
            }
          }
        }

        return [...preparedNested, ...preparedFlat];
      } catch {
        toast.error("无法检查目标目录，请重试");
        return [];
      }
    },
    uploadFunc: (id, target, upload, onProgress, onError) => {
      uploader.addFile(
        id,
        target,
        upload,
        (progress) => {
          onProgress(progress);
          if (progress.percent === 1) {
            queryClient.invalidateQueries({
              queryKey: [QUERY_KEY],
            });
          }
        },
        onError,
      );
    },
    abortFunc: (id) => {
      uploader.abortFile(id);
    },
  });

  // Poll remote download tasks
  const { data: remoteDownloads = [] } = useQuery({
    queryKey: ["remote-downloads", path],
    queryFn: () => getRemoteDownloadList(path),
    refetchInterval: 1000,
    enabled: open === "remote-download",
  });

  const previousRemoteDownloads = usePrevious(remoteDownloads);

  useEffect(() => {
    if (
      previousRemoteDownloads &&
      remoteDownloads.filter((r) => r.status === "completed").length > 0 &&
      previousRemoteDownloads.filter((r) => r.status === "completed").length <
        remoteDownloads.filter((r) => r.status === "completed").length
    ) {
      queryClient.invalidateQueries({
        queryKey: [QUERY_KEY, path],
      });
    }
  }, [
    remoteDownloads,
    path,
    previousRemoteDownloads,
    queryClient.invalidateQueries,
  ]);

  const task = useMemo(() => {
    return {
      uploads: uploadTasks,
      downloads: remoteDownloads,
    };
  }, [uploadTasks, remoteDownloads]);

  const taskTitle = useMemo(() => {
    return open === "upload-file" ? "上传队列" : "离线下载";
  }, [open]);

  // Spring animation for the container
  const containerSpring = useSpring({
    width: mini ? "60px" : isMobile ? `${windowWidth}px` : "600px",
    height: mini ? "60px" : isMobile ? `${windowHeight}px` : "500px",
    borderRadius: mini ? "30px" : isMobile ? "0px" : "12px",
    right: mini ? "16px" : isMobile ? "0px" : "16px",
    bottom: mini ? "16px" : isMobile ? "0px" : "16px",
    opacity: open ? 1 : 0,
    transform: open ? "translateY(0px) scale(1)" : "translateY(120%) scale(1)",
    pointerEvents: (open ? "auto" : "none") as "auto" | "none",
    config: { ...config.stiff, tension: 280, friction: 30 },
  });

  // Spring for content opacity
  const contentSpring = useSpring({
    opacity: mini ? 0 : 1,
    pointerEvents: (mini ? "none" : "auto") as "auto" | "none",
    config: { duration: 200 },
  });

  // Spring for mini indicator opacity
  const miniSpring = useSpring({
    opacity: mini ? 1 : 0,
    pointerEvents: (mini ? "auto" : "none") as "auto" | "none",
    config: { duration: 200 },
  });

  // Spring for overlay opacity
  const overlaySpring = useSpring({
    opacity: open && !mini ? 1 : 0,
    pointerEvents: (open && !mini ? "auto" : "none") as "auto" | "none",
    config: { duration: 200 },
  });

  const inProgressCount = task.uploads.filter(
    (u) => u.status === "in_progress",
  ).length;

  const handleSetOpen = (open: DrawerType | null) => {
    setOpen(open);
    setMini(false);
  };
  const closeDrawer = () => {
    if (inProgressCount > 0) {
      setOpen("upload-file");
      setMini(true);
    } else {
      handleSetOpen(null);
    }
  };

  return (
    <DrawerContext.Provider value={{ open, setOpen: handleSetOpen }}>
      <FileUploadContext.Provider
        value={{
          openFileDialog: () => {
            openFileDialog();
            handleSetOpen("upload-file");
          },
          openFolderDialog: () => {
            openFolderDialog();
            handleSetOpen("upload-file");
          },
          uploadFiles: (files: File[]) => {
            if (files.length === 0) return;
            void uploadFiles(files);
            handleSetOpen("upload-file");
          },
          uploadEntries: (items: UploadInputItem[]) => {
            if (items.length === 0) return;
            void uploadEntries(items);
            handleSetOpen("upload-file");
          },
        }}
      >
        {children}
        {/* Overlay */}
        <animated.div
          style={overlaySpring}
          className="fixed inset-0 bg-black/10 backdrop-blur-xs z-40"
          onClick={closeDrawer}
        />

        {/* Fixed Container */}
        <div className="fixed inset-0 z-50 pointer-events-none overflow-hidden">
          <animated.div
            style={{
              ...containerSpring,
              position: "absolute",
              overflow: "hidden",
            }}
            className="bg-background border shadow-xl pointer-events-auto"
          >
            {/* Expanded Content */}
            <animated.div
              style={contentSpring}
              className="absolute inset-0 flex flex-col w-full h-full"
            >
              <div className="flex items-center justify-between bg-muted/50 p-3 border-b">
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-full hover:bg-background/80"
                    aria-label="关闭任务抽屉"
                    onClick={closeDrawer}
                  >
                    <XIcon className="size-4" />
                  </Button>
                  <span className="font-medium text-sm">{taskTitle}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 rounded-full -ml-1"
                      >
                        <ChevronDownIcon className="size-3" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuRadioGroup
                        value={open ?? "upload-file"}
                        onValueChange={(value) => setOpen(value as DrawerType)}
                      >
                        <DropdownMenuRadioItem value="upload-file">
                          上传队列
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="remote-download">
                          离线下载
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-full"
                    disabled={checking}
                    onClick={() => {
                      if (open === "upload-file") {
                        cleanTasks();
                      } else if (open === "remote-download") {
                        clearRemoteDownloads().then(() => {
                          queryClient.invalidateQueries({
                            queryKey: ["remote-downloads", path],
                          });
                        });
                      }
                    }}
                  >
                    <BrushCleaning />
                  </Button>

                  {open === "upload-file" && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 rounded-full"
                      aria-label="添加上传文件"
                      disabled={checking}
                      onClick={openFileDialog}
                    >
                      <Plus className="size-4" />
                    </Button>
                  )}

                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-full"
                    onClick={() => setMini(true)}
                  >
                    <Minimize2 className="size-4" />
                  </Button>
                </div>
              </div>

              {open === "upload-file" && task.uploads.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full">
                  <PackageOpen className="size-10 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">暂无上传任务</p>
                </div>
              )}

              {open === "remote-download" && task.downloads.length === 0 && (
                <div className="flex flex-col items-center justify-center h-full">
                  <PackageOpen className="size-10 text-muted-foreground" />
                  <p className="text-sm text-muted-foreground">暂无下载任务</p>
                </div>
              )}

              <ScrollArea className="flex-1">
                {open === "upload-file" &&
                  task.uploads.map((upload) => (
                    <div
                      key={upload.id}
                      className="flex items-center justify-between p-3 hover:bg-muted/50 group border-b border-border/50 last:border-0 relative"
                    >
                      {upload.status === "in_progress" && (
                        <div
                          className="absolute bottom-0 left-0 top-0 bg-primary/5 pointer-events-none transition-all duration-100"
                          style={{
                            width: `${upload.percent * 100}%`,
                          }}
                        />
                      )}
                      <div className="flex items-center gap-3 relative z-10">
                        <div className="w-8 h-8 flex items-center justify-center rounded bg-muted">
                          <FileIcon
                            fileInfo={{
                              fileType: "file" as FileType,
                              name: upload.file.name,
                            }}
                          />
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <p className="text-sm font-medium leading-none break-all">
                            {upload.displayName ?? upload.file.name}
                          </p>
                          <div className="flex items-center gap-2">
                            {upload.status === "in_progress" && (
                              <span className="text-xs text-muted-foreground">
                                {formatNumber(upload.percent * 100)}%，已上传
                                {formatFileSize(upload.uploaded)}，共
                                {formatFileSize(upload.file.size)}
                              </span>
                            )}
                            {upload.status === "completed" && (
                              <span className="text-xs text-green-500 flex items-center gap-1">
                                完成
                              </span>
                            )}
                            {upload.status === "failed" && (
                              <span
                                className="text-xs text-red-500 truncate max-w-80"
                                title={upload.error}
                              >
                                失败{upload.error ? `：${upload.error}` : ""}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      {upload.status === "failed" && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="重试上传"
                          disabled={checking}
                          onClick={() => void retryTask(upload)}
                        >
                          <RotateCcw className="size-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                        aria-label="移除上传任务"
                        disabled={checking}
                        onClick={() => removeTask(upload)}
                      >
                        <Trash2 className="size-4 text-muted-foreground hover:text-destructive" />
                      </Button>
                    </div>
                  ))}
                {open === "remote-download" &&
                  task.downloads.map((download) => (
                    <div
                      key={download.id}
                      className="flex items-center justify-between p-3 hover:bg-muted/50 group border-b border-border/50 last:border-0 relative"
                    >
                      {download.status === "downloading" && download.size && (
                        <div
                          className="absolute bottom-0 left-0 top-0 bg-primary/5 pointer-events-none transition-all duration-100"
                          style={{
                            width: `${(download.downloaded / download.size) * 100}%`,
                          }}
                        />
                      )}
                      <div className="flex items-center gap-3 relative z-10">
                        <div className="w-8 h-8 flex items-center justify-center rounded bg-muted">
                          <FileIcon
                            fileInfo={{
                              fileType: "file" as FileType,
                              name: download.name,
                            }}
                          />
                        </div>
                        <div className="flex flex-col gap-0.5">
                          <p className="text-sm font-medium leading-none">
                            {download.name}
                          </p>
                          <div className="flex items-center gap-2">
                            {download.status === "downloading" && (
                              <span className="text-xs text-muted-foreground">
                                已下载 {formatFileSize(download.downloaded)}
                                {download.size &&
                                  ` / ${formatFileSize(download.size)}`}
                              </span>
                            )}
                            {download.status === "completed" && (
                              <span className="text-xs text-green-500 flex items-center gap-1">
                                完成
                              </span>
                            )}
                            {download.status === "failed" && (
                              <span
                                className="text-xs text-red-500 truncate max-w-80"
                                title={download.error ?? undefined}
                              >
                                失败
                                {download.error ? `：${download.error}` : ""}
                              </span>
                            )}
                            {download.status === "cancelled" && (
                              <span className="text-xs text-gray-500">
                                已取消
                              </span>
                            )}
                            {download.status === "pending" && (
                              <span className="text-xs text-yellow-600">
                                等待中
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 relative z-10">
                        {(download.status === "failed" ||
                          download.status === "cancelled") && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label="重试下载"
                            onClick={() => {
                              retryRemoteDownload(download.id)
                                .then(() => {
                                  queryClient.invalidateQueries({
                                    queryKey: ["remote-downloads", path],
                                  });
                                })
                                .catch(() => toast.error("重试下载失败"));
                            }}
                          >
                            <RotateCcw className="size-4" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                          aria-label="取消或移除下载任务"
                          onClick={() => {
                            cancelRemoteDownload(path, download.id).then(() => {
                              queryClient.invalidateQueries({
                                queryKey: ["remote-downloads", path],
                              });
                            });
                          }}
                        >
                          <Trash2 className="size-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
              </ScrollArea>
            </animated.div>

            {/* Collapsed Content (Mini) */}
            <animated.button
              type="button"
              aria-label="展开任务抽屉"
              tabIndex={mini ? 0 : -1}
              style={miniSpring}
              className="absolute inset-0 flex items-center justify-center cursor-pointer hover:bg-muted/20 transition-colors"
              onClick={() => setMini(false)}
            >
              <div className="relative">
                {inProgressCount > 0 ? (
                  <div className="relative flex items-center justify-center">
                    <Loader2 className="size-6 animate-spin text-primary" />
                    <span className="absolute text-[10px] font-bold">
                      {inProgressCount}
                    </span>
                  </div>
                ) : (
                  <div className="bg-primary text-primary-foreground rounded-full p-2">
                    <Maximize2 className="size-5" />
                  </div>
                )}
              </div>
            </animated.button>
          </animated.div>
        </div>
      </FileUploadContext.Provider>
      <Dialog
        open={!!conflict}
        onOpenChange={(open) => {
          if (!open) resolveConflict("cancel");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>上传遇到同名项目</DialogTitle>
            <DialogDescription>
              {conflict?.path}{" "}
              中存在同名项。保留两者会自动重命名，替换会覆盖同名文件并跳过同名文件夹。
            </DialogDescription>
          </DialogHeader>
          <ul className="max-h-52 overflow-auto text-sm">
            {conflict?.names.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
            {conflict?.folders.map((name) => (
              <li key={name} className="break-all">
                {name}（文件夹）
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => resolveConflict("cancel")}>
              取消
            </Button>
            <Button variant="outline" onClick={() => resolveConflict("skip")}>
              跳过同名项
            </Button>
            {!!conflict?.names.length && (
              <Button
                variant="destructive"
                onClick={() => resolveConflict("replace")}
              >
                替换同名文件
              </Button>
            )}
            <Button onClick={() => resolveConflict("rename")}>保留两者</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <input
        {...getInputProps()}
        className="sr-only"
        aria-label="Upload files"
        tabIndex={-1}
      />
      <input
        {...getFolderInputProps()}
        className="sr-only"
        aria-label="Upload folder"
        tabIndex={-1}
      />
    </DrawerContext.Provider>
  );
}

type DrawerType = "upload-file" | "remote-download";

const DrawerContext = createContext<{
  open: DrawerType | null;
  setOpen: (open: DrawerType | null) => void;
}>({
  open: null,
  setOpen: () => {},
});

const FileUploadContext = createContext<{
  openFileDialog: () => void;
  openFolderDialog: () => void;
  uploadFiles: (files: File[]) => void;
  uploadEntries: (items: UploadInputItem[]) => void;
}>({
  openFileDialog: () => {},
  openFolderDialog: () => {},
  uploadFiles: () => {},
  uploadEntries: () => {},
});

function formatNumber(num: number) {
  // 判断是否为整数
  if (Number.isInteger(num)) {
    return num.toString(); // 如果是整数，直接转换为字符串
  } else {
    // 如果不是整数，保留两位小数并转换为字符串
    return num.toFixed(2);
  }
}
