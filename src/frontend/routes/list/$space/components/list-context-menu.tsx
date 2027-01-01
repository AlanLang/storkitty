import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useTaskDrawer } from "@/hooks/use-task";
import { useFileTransfer } from "./file-transfer";

interface ListContextMenuProps {
  children: React.ReactNode;
  onUpload: () => void;
  onUploadFolder: () => void;
  onCopyUploadCommand: () => void;
  onCreateFolder: () => void;
  onCreateFile: (defaultName?: string) => void;
  onRemoteDownload: () => void;
  onRefresh: () => void;
  onSelectAll?: () => void;
  disabled: boolean;
}
export function isApplePlatform() {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

export function modifierShortcut(key: string) {
  return isApplePlatform() ? `⌘${key}` : `Ctrl+${key}`;
}

export function ListContextMenu({
  children,
  disabled,
  ...props
}: ListContextMenuProps) {
  const { open, setOpen } = useTaskDrawer();
  const { pending, pasteHere, pasteBlockedReason } = useFileTransfer();
  if (disabled) {
    return children;
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {pending && (
          <>
            <ContextMenuItem
              inset
              disabled={!!pasteBlockedReason}
              onClick={pasteHere}
            >
              {pending.mode === "move" ? "移动" : "复制"} {pending.items.length}{" "}
              项到这里
              <ContextMenuShortcut>{modifierShortcut("V")}</ContextMenuShortcut>
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        <ContextMenuItem inset onClick={props.onUpload}>
          上传文件
        </ContextMenuItem>
        <ContextMenuItem inset onClick={props.onUploadFolder}>
          上传文件夹
        </ContextMenuItem>
        <ContextMenuItem inset onClick={props.onCopyUploadCommand}>
          复制上传命令
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem inset onClick={props.onCreateFolder}>
          新建文件夹
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger inset>新建</ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            <ContextMenuItem onClick={() => props.onCreateFile("新文件.txt")}>
              文本(.txt)
            </ContextMenuItem>
            <ContextMenuItem onClick={() => props.onCreateFile("新文件.md")}>
              Markdown(.md)
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => props.onCreateFile("新文件.excalidraw")}
            >
              Excalidraw(.excalidraw)
            </ContextMenuItem>
            <ContextMenuItem onClick={() => props.onCreateFile("新文件.d2")}>
              D2(.d2)
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() => props.onCreateFile("新文件.mermaid")}
            >
              Mermaid(.mermaid)
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem inset onClick={props.onRemoteDownload}>
          离线下载
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuCheckboxItem
          checked={open === "upload-file"}
          onClick={() => setOpen("upload-file")}
        >
          文件上传指示器
        </ContextMenuCheckboxItem>
        <ContextMenuCheckboxItem
          checked={open === "remote-download"}
          onClick={() => setOpen("remote-download")}
        >
          离线下载指示器
        </ContextMenuCheckboxItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          inset
          disabled={!props.onSelectAll}
          onClick={props.onSelectAll}
        >
          全选
          <ContextMenuShortcut>{modifierShortcut("A")}</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem inset onClick={props.onRefresh}>
          刷新
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
