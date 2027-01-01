import { FileType, type FileInfo } from "@/api/file/list";
import { FileCreateDialog } from "./file-create-dialog";
import { FileEditDialog } from "./file-edit/file-edit-dialog";
import { FilePreviewDialog } from "./file-preview-dialog";
import { FileRenameDialog } from "./file-rename-dialog";
import { FolderCreateDialog } from "./folder-create-dialog";
import { FolderRenameDialog } from "./folder-rename-dialog";
import { RemoteDownloadDialog } from "./remote-download-dialog";

export interface ListDialogProps {
  path: string;
  previewFiles?: FileInfo[];
  open: {
    type:
      | "rename"
      | "create-folder"
      | "create-file"
      | "edit"
      | "preview"
      | "remote-download";
    file: FileInfo | null;
    targetPath?: string;
    defaultName?: string;
  } | null;
  onCancel: () => void;
  onFinish: () => void;
  onEdit: (file: FileInfo, targetPath?: string) => void;
  onPreviewChange?: (file: FileInfo) => void;
}

export function ListDialog({
  path,
  previewFiles,
  open,
  onCancel,
  onFinish,
  onEdit,
  onPreviewChange,
}: ListDialogProps) {
  const file = open?.file;
  const effectivePath = open?.targetPath ?? path;

  return (
    <>
      <FileRenameDialog
        path={effectivePath}
        name={file?.name ?? ""}
        isOpen={open?.type === "rename" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <FolderRenameDialog
        path={effectivePath}
        name={file?.name ?? ""}
        isOpen={open?.type === "rename" && file?.fileType === FileType.Folder}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <FolderCreateDialog
        path={path}
        isOpen={open?.type === "create-folder"}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <FileCreateDialog
        path={path}
        isOpen={open?.type === "create-file"}
        defaultName={open?.defaultName}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      {open?.type === "edit" && file?.fileType === FileType.File && (
        <FileEditDialog
          key={`${effectivePath}/${file.name}`}
          path={effectivePath}
          fileName={file.name}
          isOpen
          onCancel={onCancel}
          onFinish={onFinish}
        />
      )}

      <FilePreviewDialog
        path={effectivePath}
        file={file ?? null}
        files={open?.targetPath ? [] : previewFiles}
        isOpen={open?.type === "preview" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onEdit={(targetFile) => onEdit(targetFile, open?.targetPath)}
        onSelectFile={onPreviewChange}
      />

      <RemoteDownloadDialog
        path={path}
        isOpen={open?.type === "remote-download"}
        onCancel={onCancel}
        onFinish={onFinish}
      />
    </>
  );
}
