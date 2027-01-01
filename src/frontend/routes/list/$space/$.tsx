import { DirectoryUploadDialog } from "@/components/directory-upload-dialog";
import { ShareCreateDialog } from "@/components/share-create-dialog";
import { PrecisionCrosshairs } from "@/components/storkitty-mark";
import { cloneFile } from "@/api/file/clone";
import { compressDirectory } from "@/api/file/compress";
import { extractFile } from "@/api/file/extract";
import { type FileInfo, FileType } from "@/api/file/list";
import { type SearchFileInfo, searchFiles } from "@/api/file/search";
import { generateUploadToken } from "@/api/file/upload-script";
import { MenuList, type MenuListProps } from "@/components/menu-list";
import { TimeDisplay } from "@/components/time-display";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useApp } from "@/hooks/use-app";
import { QUERY_KEY, useFileList } from "@/hooks/use-file-list";
import { useIsMobile } from "@/hooks/use-mobile";
import { TaskProvider, useFileUploadDialog } from "@/hooks/use-task";
import { formatFileSize } from "@/lib/file";
import { urlJoin } from "@/lib/urlJoin";
import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ChevronRight,
  KeyRound,
  CloudDownload,
  Copy,
  FileArchive,
  FilePlus,
  FolderOpen,
  FolderPen,
  FolderPlus,
  FolderUp,
  Home,
  Link,
  MoreHorizontalIcon,
  MoreVertical,
  Eye,
  Check,
  FolderInput,
  FolderSearch,
  Search,
  Share2,
  SquareCheckBig,
  SquarePen,
  Timer,
  Trash2,
  UploadIcon,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { toast } from "sonner";
import { FetchingDrawer } from "./components/fetching-drawer";
import {
  FileBottomDock,
  FileDeleteProvider,
  type ItemDeleteState,
  isNonEmptyFolder,
  useFileDelete,
} from "./components/file-delete";
import { FileDropZone } from "./components/file-drop-zone";
import { FileIcon } from "./components/file-icon";
import { FileListEmpty } from "./components/file-list-empty";
import {
  FileTransferProvider,
  useDropTarget,
  useFileTransfer,
} from "./components/file-transfer";
import {
  isApplePlatform,
  ListContextMenu,
  modifierShortcut,
} from "./components/list-context-menu";
import { ListDialog, type ListDialogProps } from "./components/list-dialog";
import { ReadmePreview } from "./components/readme-preview";
import { FileListSidebar } from "./components/sidebar";
import { createDownloadUrl, downloadItems } from "./utils/downloadFile";
import { writeTextIntoClipboard } from "./utils/writeTextIntoClipboard";

export const Route = createFileRoute("/list/$space/$")({
  component: RouteComponent,
});

function RouteComponent() {
  const { space } = Route.useParams();
  const appInfo = useApp();
  if (!appInfo.storages?.some((storage) => storage.path === space)) {
    return (
      <Navigate
        to="/list/$space/$"
        params={{ space: appInfo.storages?.at(0)?.path ?? "data" }}
      />
    );
  }

  return (
    <TaskProvider>
      <FileTransferProvider>
        <FileDeleteProvider>
          <FilePage />
        </FileDeleteProvider>
      </FileTransferProvider>
    </TaskProvider>
  );
}

const sortLabels = {
  name: "名称",
  size: "大小",
  modified: "修改时间",
} as const;
type SortField = keyof typeof sortLabels;
const nameCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function FilePage() {
  const queryClient = useQueryClient();
  const [uploadTokenPath, setUploadTokenPath] = useState<string | null>(null);
  const [shareTarget, setShareTarget] = useState<{
    filePath: string;
    fileName: string;
  } | null>(null);
  const [open, setOpen] = useState<ListDialogProps["open"]>(null);
  const { space, _splat } = Route.useParams();
  const path = urlJoin(space, _splat ?? "");
  const [sortField, setSortField] = useState<SortField>("name");
  const [ascending, setAscending] = useState(true);
  const [search, setSearch] = useState("");
  const [recursiveSearch, setRecursiveSearch] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const navigate = useNavigate();
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset search when navigating to another directory
  useEffect(() => {
    setSearch("");
    setDebouncedSearch("");
  }, [path]);
  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) {
      setDebouncedSearch("");
      return;
    }
    const tid = window.setTimeout(() => setDebouncedSearch(trimmed), 250);
    return () => window.clearTimeout(tid);
  }, [search]);
  const searchTerm = search.trim().toLowerCase();
  const isRecursiveActive = recursiveSearch && debouncedSearch.length > 0;
  const recursiveQuery = useQuery({
    queryKey: ["file-search", path, debouncedSearch],
    queryFn: () => searchFiles(path, debouncedSearch),
    enabled: isRecursiveActive,
  });
  const { openFileDialog, openFolderDialog } = useFileUploadDialog();
  const isMobile = useIsMobile();
  const list = useFileList({ path });
  const files = (list.data?.files ?? [])
    .filter(
      (file) => !searchTerm || file.name.toLowerCase().includes(searchTerm),
    )
    .sort((a, b) => {
      if (a.fileType === "folder" && b.fileType !== "folder") return -1;
      if (b.fileType === "folder" && a.fileType !== "folder") return 1;
      const byName = nameCollator.compare(a.name, b.name);
      const comparison =
        sortField === "size"
          ? (a.size ?? 0) - (b.size ?? 0)
          : sortField === "modified"
            ? a.modified.localeCompare(b.modified)
            : byName;
      return (comparison || byName) * (ascending ? 1 : -1);
    });
  const transfer = useFileTransfer();
  const fileDelete = useFileDelete();
  const visibleFiles = files.filter(
    (f) => !fileDelete.isItemHidden(path, f.name),
  );
  const previewableFiles = visibleFiles.filter(
    (f) => f.fileType === FileType.File,
  );

  const handleDelete = (items: FileInfo[]) => {
    fileDelete.requestDelete(items);
  };
  const selectableFiles = list.isPlaceholderData ? [] : visibleFiles;
  const selectAll =
    selectableFiles.length > 0
      ? () => transfer.selectAll(selectableFiles.map((file) => file.name))
      : undefined;
  useTransferHotkeys(selectableFiles, handleDelete);

  const cloning = useRef(false);
  const { mutate: cloneFileMutation } = useMutation({
    mutationFn: cloneFile,
    onSettled: () => {
      cloning.current = false;
    },
    onError: () => toast.error("创建版本失败"),
    onSuccess: () => {
      toast.success("版本已创建");
      queryClient.invalidateQueries({ queryKey: [QUERY_KEY, path] });
    },
  });

  const handleRefresh = () => {
    queryClient.invalidateQueries({ queryKey: [QUERY_KEY, path] });
  };

  const handleCopyUploadCommand = async () => {
    try {
      const { token } = await generateUploadToken(path);
      const scriptUrl = `${window.location.origin}/api/upload-script/${token}`;
      const command = `bash <(curl -s "${scriptUrl}")`;
      await writeTextIntoClipboard(command);
      toast.success("上传命令已复制，1小时内有效，支持多文件上传");
    } catch {
      toast.error("复制失败");
    }
  };

  return (
    <div className="flex h-full w-full">
      <FileListSidebar />
      <ListContextMenu
        disabled={isMobile}
        onUpload={openFileDialog}
        onUploadFolder={openFolderDialog}
        onCopyUploadCommand={handleCopyUploadCommand}
        onCreateFolder={() => setOpen({ type: "create-folder", file: null })}
        onCreateFile={(defaultName) =>
          setOpen({ type: "create-file", file: null, defaultName })
        }
        onRemoteDownload={() =>
          setOpen({ type: "remote-download", file: null })
        }
        onRefresh={handleRefresh}
        onSelectAll={selectAll}
      >
        <SidebarInset className="flex-1 flex flex-col bg-background">
          <div className="flex h-16 shrink-0 items-center border-b border-border bg-background/90 px-4 backdrop-blur-xs">
            <FileToolbar
              search={search}
              recursiveSearch={recursiveSearch}
              onToggleRecursiveSearch={() =>
                setRecursiveSearch((prev) => !prev)
              }
              sortField={sortField}
              ascending={ascending}
              onSort={(field) => {
                setAscending(
                  field === sortField ? !ascending : field === "name",
                );
                setSortField(field);
              }}
              mobile={isMobile}
              onRefresh={handleRefresh}
              onSelectAll={selectAll}
              onSearchChange={(value) => {
                transfer.clearSelection();
                setSearch(value);
              }}
              onOpenFileUpload={openFileDialog}
              onOpenFolderUpload={openFolderDialog}
              onCopyUploadCommand={handleCopyUploadCommand}
              onManageUploadToken={() => setUploadTokenPath(path)}
              onCreateFolder={() =>
                setOpen({ type: "create-folder", file: null })
              }
              onCreateFile={(defaultName) =>
                setOpen({ type: "create-file", file: null, defaultName })
              }
              onRemoteDownload={() =>
                setOpen({ type: "remote-download", file: null })
              }
            />
          </div>
          <FileDropZone className="flex-1 p-4 sm:p-5 flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-3">
              <FileBreadcrumb />
              {!isRecursiveActive && !list.isLoading && (
                <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                  {visibleFiles.length} 项
                </span>
              )}
            </div>
            {list.isPlaceholderData && <FetchingDrawer />}
            {isRecursiveActive ? (
              <RecursiveSearchList
                basePath={path}
                space={space}
                baseSplat={_splat ?? ""}
                isLoading={recursiveQuery.isLoading}
                isError={recursiveQuery.isError}
                results={recursiveQuery.data?.files ?? []}
                truncated={recursiveQuery.data?.truncated ?? false}
                onOpenFolder={(splat) =>
                  navigate({
                    to: "/list/$space/$",
                    params: { space, _splat: splat },
                  })
                }
                onPreviewFile={(item, targetPath) =>
                  setOpen({
                    type: "preview",
                    targetPath,
                    file: {
                      name: item.name,
                      fileType: item.fileType,
                      size: item.size,
                      items: null,
                      modified: item.modified,
                    },
                  })
                }
              />
            ) : (
              <FileList
                searchTerm={searchTerm}
                list={list}
                allRawFiles={files}
                visibleFiles={visibleFiles}
                sortField={sortField}
                ascending={ascending}
                onSort={(field) => {
                  setAscending(
                    field === sortField ? !ascending : field === "name",
                  );
                  setSortField(field);
                }}
                onDelete={handleDelete}
                onRename={(file) => setOpen({ type: "rename", file })}
                onEdit={(file) => setOpen({ type: "edit", file })}
                onPreview={(file) => setOpen({ type: "preview", file })}
                onShare={(file) =>
                  setShareTarget({
                    filePath: urlJoin(path, file.name),
                    fileName: file.name,
                  })
                }
                onClone={(file) => {
                  if (cloning.current) return;
                  cloning.current = true;
                  cloneFileMutation({ path, fileName: file.name });
                }}
              />
            )}
          </FileDropZone>
        </SidebarInset>
      </ListContextMenu>
      <FileBottomDock items={visibleFiles} />
      {uploadTokenPath && (
        <DirectoryUploadDialog
          path={uploadTokenPath}
          onClose={() => setUploadTokenPath(null)}
        />
      )}
      {shareTarget && (
        <ShareCreateDialog
          filePath={shareTarget.filePath}
          fileName={shareTarget.fileName}
          onClose={() => setShareTarget(null)}
        />
      )}
      <ListDialog
        path={path}
        previewFiles={previewableFiles}
        open={open}
        onCancel={() => setOpen(null)}
        onEdit={(file, targetPath) =>
          setOpen({ type: "edit", file, targetPath })
        }
        onPreviewChange={(file) => setOpen({ type: "preview", file })}
        onFinish={() => {
          setOpen(null);
          queryClient.invalidateQueries({
            queryKey: [QUERY_KEY, path],
          });
          queryClient.invalidateQueries({
            queryKey: ["readme-content", `${path}/README.md`.toUpperCase()],
          });
        }}
      />
    </div>
  );
}

/** 多选、移动/复制与删除（含撤销）的快捷键 */
function useTransferHotkeys(
  files: FileInfo[],
  onDelete: (items: FileInfo[]) => void,
) {
  const transfer = useFileTransfer();
  const fileDelete = useFileDelete();
  // 有弹窗（预览、编辑、冲突确认等）打开时不处理列表快捷键
  const blocked = () => !!document.querySelector('[role="dialog"]');
  const selectedItems = () =>
    files.filter((f) => transfer.selected.has(f.name));

  useHotkeys("mod+a", (e) => {
    if (blocked() || files.length === 0) return;
    e.preventDefault();
    transfer.selectAll(files.map((f) => f.name));
  });
  useHotkeys("escape", () => {
    if (blocked()) return;
    if (fileDelete.confirming) fileDelete.cancelConfirming();
    else if (transfer.isSelecting) transfer.clearSelection();
    else if (transfer.pending && !transfer.isTransferring) {
      transfer.cancelTransfer();
    }
  });
  useHotkeys("mod+z", (e) => {
    if (blocked() || fileDelete.undoBatches.length === 0) return;
    e.preventDefault();
    fileDelete.undoLatest();
  });
  const cutOrCopy = (e: KeyboardEvent, mode: "move" | "copy") => {
    // 页面上选中了文字时保留浏览器原本的复制行为
    if (blocked() || !transfer.isSelecting || window.getSelection()?.toString())
      return;
    e.preventDefault();
    transfer.startTransfer(mode, selectedItems());
  };
  useHotkeys("mod+x", (e) => cutOrCopy(e, "move"));
  useHotkeys("mod+c", (e) => cutOrCopy(e, "copy"));
  useHotkeys("mod+v", (e) => {
    if (blocked() || !transfer.pending || transfer.pasteBlockedReason) return;
    e.preventDefault();
    transfer.pasteHere();
  });
  // Delete，或 macOS 访达习惯的 ⌘⌫：普通文件直接退场并可撤销，含非空文件夹进入底部长按确认
  useHotkeys(["delete", "mod+backspace"], (e) => {
    if (blocked() || !transfer.isSelecting) return;
    e.preventDefault();
    onDelete(selectedItems());
  });
}

interface FileToolbarProps {
  sortField: SortField;
  ascending: boolean;
  onSort: (field: SortField) => void;
  mobile: boolean;
  onRefresh: () => void;
  onSelectAll?: () => void;
  search: string;
  recursiveSearch: boolean;
  onToggleRecursiveSearch: () => void;
  onSearchChange: (value: string) => void;
  onOpenFileUpload: () => void;
  onOpenFolderUpload: () => void;
  onCopyUploadCommand: () => void;
  onManageUploadToken: () => void;
  onCreateFolder: () => void;
  onCreateFile: (defaultName: string) => void;
  onRemoteDownload: () => void;
}

function FileToolbar(props: FileToolbarProps) {
  const { pending, pasteHere, pasteBlockedReason } = useFileTransfer();
  return (
    <div className="w-full flex items-center justify-between gap-3 sm:gap-4">
      <div className="flex-1 flex items-center gap-2 min-w-0">
        <SidebarTrigger className="rounded-[6px]" />
        <div className="relative min-w-0 flex-1 max-w-xl flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label={
                props.recursiveSearch ? "递归搜索子目录" : "搜索当前目录"
              }
              placeholder={
                props.recursiveSearch ? "搜索当前目录及子目录" : "搜索文件"
              }
              className="h-9 w-full rounded-[6px] bg-muted/40 pl-8 pr-8 text-base sm:text-sm border-border/80 focus-visible:bg-background"
              value={props.search}
              onChange={(event) => props.onSearchChange(event.target.value)}
            />
            {props.search && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="清空搜索"
                className="absolute right-0.5 top-1/2 h-8 w-8 -translate-y-1/2 rounded-[5px]"
                onClick={() => props.onSearchChange("")}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            title={
              props.recursiveSearch
                ? "已开启子目录递归搜索（点击切换）"
                : "仅搜索当前目录（点击包含子目录）"
            }
            aria-label="切换包含子目录搜索"
            aria-pressed={props.recursiveSearch}
            className={cn(
              "h-9 w-9 shrink-0 rounded-[6px] transition-colors",
              props.recursiveSearch
                ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                : "border-border/80 bg-background text-muted-foreground hover:text-foreground",
            )}
            onClick={props.onToggleRecursiveSearch}
          >
            <FolderSearch className="size-4" />
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <ButtonGroup>
          <Button
            type="button"
            className="sk-btn-ink h-9 rounded-l-[6px] rounded-r-none px-3.5 text-sm font-medium"
            onClick={props.onOpenFileUpload}
          >
            <UploadIcon className="h-3.5 w-3.5" />
            上传
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="More Options"
                className="h-9 w-9 rounded-l-none rounded-r-[6px] border-l-0 border-border/80 focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:border-border"
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {props.mobile && (
                <>
                  <DropdownMenuItem onClick={props.onRefresh}>
                    刷新
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!props.onSelectAll}
                    onClick={props.onSelectAll}
                  >
                    全选
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!pending || !!pasteBlockedReason}
                    onClick={pasteHere}
                  >
                    粘贴到这里
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>排序</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup value={props.sortField}>
                    {(Object.keys(sortLabels) as SortField[]).map((field) => (
                      <DropdownMenuRadioItem
                        key={field}
                        value={field}
                        onSelect={() => props.onSort(field)}
                      >
                        {sortLabels[field]}{" "}
                        {props.sortField === field &&
                          (props.ascending ? "↑" : "↓")}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={props.onOpenFileUpload}>
                  <UploadIcon />
                  上传文件
                </DropdownMenuItem>
                <DropdownMenuItem onClick={props.onOpenFolderUpload}>
                  <FolderUp />
                  上传文件夹
                </DropdownMenuItem>
                <DropdownMenuItem onClick={props.onCopyUploadCommand}>
                  <Copy />
                  复制上传命令
                </DropdownMenuItem>
                <DropdownMenuItem onClick={props.onManageUploadToken}>
                  <KeyRound />
                  目录上传令牌
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => props.onCreateFile("新文件.txt")}
                >
                  <FilePlus />
                  新建文件
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    props.onCreateFolder();
                  }}
                >
                  <FolderPlus />
                  新建文件夹
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem onClick={props.onRemoteDownload}>
                  <CloudDownload />
                  离线下载
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      </div>
    </div>
  );
}

function FileBreadcrumb() {
  const { space, _splat } = Route.useParams();
  const navigate = useNavigate();
  const breadcrumbPaths = _splat === "" ? [] : _splat?.split("/") || [];
  const goTo = (splat: string) =>
    navigate({ to: "/list/$space/$", params: { space, _splat: splat } });

  return (
    <div className="flex min-w-0 items-center gap-1 whitespace-nowrap text-sm @container">
      <CrumbButton
        dir={space}
        onClick={() => goTo("")}
        className="p-1 h-6 hover:bg-muted"
      >
        <Home className="h-4 w-4" />
      </CrumbButton>

      {breadcrumbPaths.length === 2 && (
        <>
          <ChevronRight className="hidden size-3 shrink-0 text-muted-foreground @sm:block" />
          <CrumbButton
            dir={urlJoin(space, breadcrumbPaths[0])}
            onClick={() => goTo(breadcrumbPaths[0])}
            className="hidden h-6 min-w-0 max-w-1/3 px-1 text-muted-foreground @sm:inline-flex"
          >
            <span className="truncate">{breadcrumbPaths[0]}</span>
          </CrumbButton>
        </>
      )}
      {breadcrumbPaths.length > 1 && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1",
            breadcrumbPaths.length === 2 && "@sm:hidden",
          )}
        >
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label="上级目录"
                className="h-6 shrink-0 px-1"
              >
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {breadcrumbPaths.slice(0, -1).map((part, index) => {
                const splat = breadcrumbPaths.slice(0, index + 1).join("/");
                return (
                  <DropdownMenuItem
                    key={splat}
                    className="max-w-64"
                    onClick={() => goTo(splat)}
                  >
                    <span className="truncate">{part}</span>
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
      {breadcrumbPaths.length > 0 && (
        <>
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
          <CrumbButton
            dir={urlJoin(space, _splat ?? "")}
            onClick={() => goTo(_splat ?? "")}
            className="h-6 min-w-0 px-1 font-medium"
          >
            <span className="truncate">{breadcrumbPaths.at(-1)}</span>
          </CrumbButton>
        </>
      )}

      {breadcrumbPaths.length === 0 && (
        <>
          <ChevronRight className="h-3 w-3 text-muted-foreground" />
          <span className="text-foreground font-medium">根目录</span>
        </>
      )}
    </div>
  );
}

/** 面包屑按钮，同时是拖放目标：把文件拖到上层目录上即可移动过去 */
function CrumbButton({
  dir,
  className,
  onClick,
  children,
}: {
  dir: string;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const { isOver, dropProps } = useDropTarget(dir);
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      className={cn(className, isOver && "bg-primary/15 ring-2 ring-primary")}
      {...dropProps}
    >
      {children}
    </Button>
  );
}

function FileList({
  searchTerm,
  list,
  allRawFiles,
  visibleFiles,
  sortField,
  ascending,
  onSort,
  onDelete,
  onRename,
  onEdit,
  onPreview,
  onShare,
  onClone,
}: {
  searchTerm: string;
  list: ReturnType<typeof useFileList>;
  allRawFiles: FileInfo[];
  visibleFiles: FileInfo[];
  sortField: SortField;
  ascending: boolean;
  onSort: (field: SortField) => void;
  onDelete: (items: FileInfo[]) => void;
  onRename: (file: FileInfo) => void;
  onEdit: (file: FileInfo) => void;
  onPreview: (file: FileInfo) => void;
  onShare: (file: FileInfo) => void;
  onClone: (file: FileInfo) => void;
}) {
  const queryClient = useQueryClient();
  const { space, _splat } = Route.useParams();
  const navigate = useNavigate();
  const path = urlJoin(space, _splat ?? "");
  const { data, isLoading, error, isPlaceholderData, refetch, isFetching } =
    list;
  const { selected, isSelecting, toggleSelect, selectRange } =
    useFileTransfer();
  const fileDelete = useFileDelete();
  const orderedNames = visibleFiles.map((f) => f.name);
  const lastVisibleName = visibleFiles.at(-1)?.name;

  // 全部条目被暂删时等退场动画播完再淡入空态；撤销时立刻切回列表展开动效
  const allHidden = allRawFiles.length > 0 && visibleFiles.length === 0;
  const [showEmptyAfterExit, setShowEmptyAfterExit] = useState(false);
  useEffect(() => {
    if (!allHidden) {
      setShowEmptyAfterExit(false);
      return;
    }
    const tid = window.setTimeout(() => setShowEmptyAfterExit(true), 320);
    return () => window.clearTimeout(tid);
  }, [allHidden]);

  const handleExtract = async (file: FileInfo) => {
    const extractPromise = extractFile({ path, name: file.name });

    toast.promise(extractPromise, {
      loading: "解压中...",
      success: () => {
        queryClient.invalidateQueries({ queryKey: [QUERY_KEY, path] });
        return "解压成功";
      },
      error: "解压失败",
    });
  };

  const handleCompress = async (file: FileInfo) => {
    const compressPromise = compressDirectory({ path, name: file.name });

    toast.promise(compressPromise, {
      loading: "压缩中...",
      success: () => {
        queryClient.invalidateQueries({ queryKey: [QUERY_KEY, path] });
        return "压缩成功";
      },
      error: "压缩失败",
    });
  };

  const handleClick = (file: FileInfo, e: React.MouseEvent) => {
    // 只响应连击中的第一下：双击目录时第一下已进入目录，新列表若在双击间隔内加载完，
    // 第二下（detail === 2）会落到新目录同位置的文件上，不能把它当成对该文件的单击
    if (e.detail > 1) return;
    if (e.shiftKey) {
      selectRange(file.name, orderedNames);
      return;
    }
    // 按住 ⌘/Ctrl 点击，或已经在多选状态时，单击就是勾选/取消
    if (e.metaKey || e.ctrlKey || isSelecting) {
      toggleSelect(file.name);
      return;
    }
    if (file.fileType === "folder") {
      if (!isPlaceholderData) {
        navigate({
          to: "/list/$space/$",
          params: { space, _splat: `${_splat}/${file.name}` },
        });
      }
      return;
    }
    onPreview(file);
  };

  if (isLoading) {
    return (
      <div className="divide-y divide-border animate-fade-in-delayed">
        {Array.from({ length: 5 }, (_, index) => index + 1).map((step) => (
          <div
            key={step}
            className="flex items-center p-3 hover:bg-muted/50 cursor-pointer group mt-0 gap-3"
          >
            <Skeleton className="w-8 h-8 flex items-center justify-center rounded bg-muted group-hover:bg-muted/80" />
            <div className="space-y-2 w-full">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-[200px]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-full flex flex-col items-center justify-center py-12">
        <FolderOpen className="h-12 w-12 text-muted-foreground mb-4" />
        <h3 className="text-lg font-medium mb-2">加载失败</h3>
        <p className="text-muted-foreground text-center">
          无法获取文件列表，请检查网络连接或重试
        </p>
        <Button
          className="mt-4"
          variant="outline"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          重试
        </Button>
      </div>
    );
  }

  if (
    searchTerm &&
    !isPlaceholderData &&
    (allRawFiles.length === 0 || (allHidden && showEmptyAfterExit))
  ) {
    return (
      <output className="block py-12 text-center text-muted-foreground">
        没有匹配的文件或文件夹
      </output>
    );
  }

  if (data && data.files.length === 0) {
    return <FileListEmpty />;
  }

  const readmeFile = visibleFiles.find(
    (file) => file.name.toUpperCase() === "README.md".toUpperCase(),
  );

  return (
    <>
      <div
        className={cn(
          "relative border border-border bg-card transition-[border-color] duration-200",
          allHidden && "border-transparent bg-transparent",
        )}
      >
        {!allHidden && <PrecisionCrosshairs subtle />}
        {!allHidden && (
          <div className="hidden md:flex items-center justify-between border-b border-border bg-muted/35 px-3 py-2 font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground select-none">
            <button
              type="button"
              onClick={() => onSort("name")}
              className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
            >
              <span>名称</span>
              {sortField === "name" && (
                <span className="text-primary">{ascending ? "↑" : "↓"}</span>
              )}
            </button>
            <div className="flex items-center gap-6 pr-14">
              <button
                type="button"
                onClick={() => onSort("size")}
                className="inline-flex w-20 justify-end items-center gap-1 hover:text-foreground transition-colors"
              >
                <span>大小</span>
                {sortField === "size" && (
                  <span className="text-primary">{ascending ? "↑" : "↓"}</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => onSort("modified")}
                className="inline-flex w-28 justify-end items-center gap-1 hover:text-foreground transition-colors"
              >
                <span>修改时间</span>
                {sortField === "modified" && (
                  <span className="text-primary">{ascending ? "↑" : "↓"}</span>
                )}
              </button>
            </div>
          </div>
        )}
        <ul inert={isPlaceholderData} data-testid="file-list">
          {allRawFiles.map((file) => (
            <FileListItem
              path={path}
              key={file.name}
              file={file}
              allFiles={visibleFiles}
              selected={selected.has(file.name)}
              isSelecting={isSelecting}
              isLastVisible={file.name === lastVisibleName}
              deleteState={fileDelete.getItemDeleteState(path, file.name)}
              onClick={handleClick}
              onToggleSelect={(e) =>
                e.shiftKey
                  ? selectRange(file.name, orderedNames)
                  : toggleSelect(file.name)
              }
              onDelete={onDelete}
              onRename={onRename}
              onEdit={onEdit}
              onPreview={onPreview}
              onExtract={handleExtract}
              onCompress={handleCompress}
              onShare={onShare}
              onClone={onClone}
            />
          ))}
        </ul>
      </div>
      {showEmptyAfterExit && (
        <div className="animate-in fade-in duration-300">
          <FileListEmpty />
        </div>
      )}
      {readmeFile && !isPlaceholderData && (
        <ReadmePreview
          file={readmeFile}
          path={path}
          onEdit={() => onEdit(readmeFile)}
        />
      )}
    </>
  );
}

interface FileListItemProps {
  path: string;
  file: FileInfo;
  allFiles: FileInfo[];
  selected: boolean;
  isSelecting: boolean;
  isLastVisible: boolean;
  deleteState: ItemDeleteState;
  onDelete: (items: FileInfo[]) => void;
  onRename: (file: FileInfo) => void;
  onClick: (file: FileInfo, e: React.MouseEvent) => void;
  onToggleSelect: (e: React.MouseEvent) => void;
  onEdit: (file: FileInfo) => void;
  onPreview: (file: FileInfo) => void;
  onExtract: (file: FileInfo) => void;
  onCompress: (file: FileInfo) => void;
  onShare: (file: FileInfo) => void;
  onClone: (file: FileInfo) => void;
}

function FileListItem({
  path,
  file,
  allFiles,
  selected,
  isSelecting,
  isLastVisible,
  deleteState,
  onClick,
  onToggleSelect,
  onDelete,
  onRename,
  onEdit,
  onPreview,
  onExtract,
  onCompress,
  onShare,
  onClone,
}: FileListItemProps) {
  const isFolder = file.fileType === "folder";
  const isCompressed = !isFolder && /\.(zip|tar\.gz|tgz|tar)$/i.test(file.name);
  const isMobile = useIsMobile();
  const transfer = useFileTransfer();
  const { isOver, dropProps } = useDropTarget(urlJoin(path, file.name));
  const { isHidden, exitDelayMs, isConfirming, isRestoring } = deleteState;

  // 对已选中的条目操作时作用于全部选中项，否则只作用于当前条目
  const targetItems = () =>
    selected ? allFiles.filter((f) => transfer.selected.has(f.name)) : [file];

  const baseItems: MenuListProps["items"] = [
    ...(isFolder
      ? [
          {
            label: "下载",
            icon: <CloudDownload className="mr-2 h-4 w-4" />,
            onClick: () => downloadItems(path, targetItems()),
          },
        ]
      : []),
    {
      label: "重命名",
      icon: <FolderPen className="mr-2 h-4 w-4" />,
      onClick: () => onRename(file),
    },
    {
      label: "移动到…",
      shortcut: selected ? modifierShortcut("X") : undefined,
      icon: <FolderInput className="mr-2 h-4 w-4" />,
      onClick: () => transfer.startTransfer("move", targetItems()),
    },
    {
      label: "复制到…",
      shortcut: selected ? modifierShortcut("C") : undefined,
      icon: <Copy className="mr-2 h-4 w-4" />,
      onClick: () => transfer.startTransfer("copy", targetItems()),
    },
    {
      label: selected ? "取消选择" : "选择",
      icon: <SquareCheckBig className="mr-2 h-4 w-4" />,
      onClick: () => transfer.toggleSelect(file.name),
    },
    ...(isCompressed
      ? [
          {
            label: "解压缩",
            icon: <Archive className="mr-2 h-4 w-4" />,
            onClick: () => onExtract(file),
          },
        ]
      : []),
    ...(isFolder
      ? [
          {
            label: "压缩",
            icon: <FileArchive className="mr-2 h-4 w-4" />,
            onClick: () => onCompress(file),
          },
        ]
      : []),
    {
      type: "separator",
    },
    {
      label: "删除",
      shortcut: selected ? (isApplePlatform() ? "⌘⌫" : "Delete") : undefined,
      icon: <Trash2 className="mr-2 h-4 w-4" />,
      variant: "destructive",
      onClick: () => onDelete(targetItems()),
    },
  ];

  const items: MenuListProps["items"] = isFolder
    ? baseItems
    : [
        {
          label: "预览",
          icon: <Eye className="mr-2 h-4 w-4" />,
          onClick: () => onPreview(file),
        },
        {
          label: "编辑",
          icon: <SquarePen className="mr-2 h-4 w-4" />,
          onClick: () => onEdit(file),
        },

        {
          label: "下载",
          icon: <CloudDownload className="mr-2 h-4 w-4" />,
          onClick: () => downloadItems(path, targetItems()),
        },
        {
          label: "复制直链",
          icon: <Link className="mr-2 h-4 w-4" />,
          onClick: () => {
            const url = createDownloadUrl(path, file.name);
            writeTextIntoClipboard(url).then(() => {
              toast.success("链接已复制到剪贴板");
            });
          },
        },
        {
          label: "创建分享链接",
          icon: <Share2 className="mr-2 h-4 w-4" />,
          onClick: () => onShare(file),
        },
        {
          type: "separator",
        },
        {
          label: "创建版本",
          icon: <Timer className="mr-2 h-4 w-4" />,
          onClick: () => onClone(file),
        },
        {
          type: "separator",
        },
        ...baseItems,
      ];

  return (
    <MenuList type="context" items={items} onClick={(e) => onClick(file, e)}>
      <li
        aria-hidden={isHidden || undefined}
        draggable={!isMobile && !isHidden}
        onDragStart={(e) => transfer.beginDrag(e, targetItems())}
        onDragEnd={transfer.endDrag}
        {...(isFolder ? dropProps : {})}
        style={{
          transitionDelay: isHidden ? `${exitDelayMs}ms` : "0ms",
        }}
        className={cn(
          "group grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
          isHidden
            ? "grid-rows-[0fr] opacity-0 pointer-events-none"
            : "grid-rows-[1fr] opacity-100",
        )}
      >
        <div className="overflow-hidden min-h-0">
          <div
            style={{
              transitionDelay: isHidden ? `${exitDelayMs}ms` : "0ms",
            }}
            className={cn(
              "flex items-center justify-between p-3 border-b border-border hover:bg-muted/50 group-data-[state=open]:bg-muted/50 has-data-[[state=open]]:bg-muted/50 cursor-pointer mt-0",
              "transition-[transform,background-color,box-shadow] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
              isLastVisible && "border-b-0",
              selected && !isConfirming && "bg-primary/5 hover:bg-primary/10",
              isConfirming &&
                "bg-destructive/[0.06] hover:bg-destructive/[0.10] shadow-[inset_3px_0_0_var(--destructive)]",
              isHidden && "-translate-x-4 scale-[0.985] bg-destructive/10",
              isRestoring && "animate-row-restore",
              isOver &&
                "bg-primary/10 outline-2 -outline-offset-2 outline-primary",
            )}
          >
            <div className="flex items-center space-x-3 flex-1 min-w-0">
              {/* 图标兼作勾选框：仅悬停图标或多选时显示勾选框 */}
              <button
                type="button"
                aria-pressed={selected}
                aria-label={`选择 ${file.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSelect(e);
                }}
                className="group/icon relative w-8 h-8 shrink-0 flex items-center justify-center rounded bg-muted hover:bg-muted/80 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className={cn(
                    "flex transition-[opacity,transform] duration-150 ease-out",
                    selected || isSelecting
                      ? "opacity-0 scale-75 pointer-events-none"
                      : "opacity-100 scale-100 group-hover/icon:opacity-0 group-hover/icon:scale-75 group-focus-visible/icon:opacity-0 group-focus-visible/icon:scale-75",
                  )}
                >
                  <FileIcon fileInfo={file} />
                </span>
                <span
                  className={cn(
                    "absolute inset-0 flex items-center justify-center transition-[opacity,transform] duration-150 ease-out",
                    selected || isSelecting
                      ? "opacity-100 scale-100"
                      : "opacity-0 scale-75 pointer-events-none group-hover/icon:opacity-100 group-hover/icon:scale-100 group-focus-visible/icon:opacity-100 group-focus-visible/icon:scale-100",
                  )}
                >
                  <span
                    className={cn(
                      "size-[18px] rounded border flex items-center justify-center transition-colors",
                      selected
                        ? "bg-primary border-primary text-primary-foreground"
                        : "border-muted-foreground/50 group-hover/icon:border-primary/70 bg-background",
                    )}
                  >
                    {selected && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                </span>
              </button>
              <div className="flex-1 min-w-0">
                <p
                  className={cn(
                    "text-sm font-medium min-w-0 truncate flex-1",
                    isConfirming && "text-destructive",
                  )}
                >
                  {file.name}
                </p>
                <p className="font-mono text-xs text-muted-foreground tabular-nums md:hidden">
                  {file.fileType === "folder"
                    ? `${file.items || 0} 项`
                    : file.size != null
                      ? formatFileSize(file.size)
                      : "未知大小"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 md:gap-6">
              {isConfirming && (
                <span className="rounded-[4px] bg-destructive/12 text-destructive px-2 py-0.5 text-[11px] font-medium shrink-0 animate-in fade-in zoom-in-95 duration-150">
                  {isNonEmptyFolder(file)
                    ? `含 ${file.items} 项 · 待删除`
                    : "待删除"}
                </span>
              )}
              <div className="hidden md:block w-20 text-right font-mono text-xs text-muted-foreground tabular-nums shrink-0">
                {file.fileType === "folder"
                  ? `${file.items || 0} 项`
                  : file.size != null
                    ? formatFileSize(file.size)
                    : "—"}
              </div>
              <div className="font-mono text-xs text-muted-foreground tabular-nums md:w-28 md:text-right shrink-0">
                <TimeDisplay timeString={file.modified} />
              </div>
              <div className="flex items-center opacity-100 md:opacity-0 md:group-hover:opacity-100 [&:has([data-state=open])]:opacity-100 transition-opacity">
                <MenuList type="dropdown" items={items}>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-[6px] p-0"
                    onClick={(e) => e.stopPropagation()}
                    data-testid={`file-more-actions-button-${file.name}`}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </MenuList>
              </div>
            </div>
          </div>
        </div>
      </li>
    </MenuList>
  );
}

function RecursiveSearchList({
  basePath,
  baseSplat,
  isLoading,
  isError,
  results,
  truncated,
  onOpenFolder,
  onPreviewFile,
}: {
  basePath: string;
  space: string;
  baseSplat: string;
  isLoading: boolean;
  isError: boolean;
  results: SearchFileInfo[];
  truncated: boolean;
  onOpenFolder: (splat: string) => void;
  onPreviewFile: (item: SearchFileInfo, targetPath: string) => void;
}) {
  if (isLoading) {
    return (
      <div className="divide-y divide-border">
        {Array.from({ length: 4 }, (_, index) => index + 1).map((step) => (
          <div key={step} className="flex items-center p-3 gap-3">
            <Skeleton className="w-8 h-8 rounded bg-muted" />
            <div className="space-y-2 w-full">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <output className="block py-12 text-center text-destructive">
        搜索失败，请稍后重试
      </output>
    );
  }

  if (results.length === 0) {
    return (
      <output className="block py-12 text-center text-muted-foreground">
        在当前目录及子目录中未找到匹配项
      </output>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="font-mono text-xs text-muted-foreground px-0.5 tabular-nums">
        找到 {results.length} 个匹配项
        {truncated ? "（结果过多，仅展示前 100 条）" : ""}
      </div>
      <div className="relative border border-border bg-card">
        <PrecisionCrosshairs subtle />
        <ul className="divide-y divide-border">
          {results.map((item) => {
            const key = `${item.parentPath}/${item.name}`;
            const targetDir = item.parentPath
              ? urlJoin(basePath, item.parentPath)
              : basePath;
            const folderSplat = [baseSplat, item.parentPath, item.name]
              .filter(Boolean)
              .join("/");
            const parentSplat = [baseSplat, item.parentPath]
              .filter(Boolean)
              .join("/");

            return (
              <li
                key={key}
                className="flex items-center justify-between p-3 hover:bg-muted/50 gap-3"
              >
                <button
                  type="button"
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                  onClick={() => {
                    if (item.fileType === FileType.Folder) {
                      onOpenFolder(folderSplat);
                    } else {
                      onPreviewFile(item, targetDir);
                    }
                  }}
                >
                  <div className="w-8 h-8 shrink-0 flex items-center justify-center rounded-[5px] bg-muted">
                    <FileIcon fileInfo={item} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{item.name}</p>
                    <p className="font-mono text-xs text-muted-foreground truncate tabular-nums">
                      {item.parentPath ? `./${item.parentPath}` : "当前目录"}
                      {item.fileType === FileType.File && item.size != null
                        ? ` · ${formatFileSize(item.size)}`
                        : ""}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-3 shrink-0">
                  {item.parentPath && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="rounded-[6px]"
                      onClick={() => onOpenFolder(parentSplat)}
                    >
                      定位目录
                    </Button>
                  )}
                  <div className="font-mono text-xs text-muted-foreground tabular-nums">
                    <TimeDisplay timeString={item.modified} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
