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
  open: {
    type:
      | "rename"
      | "create-folder"
      | "create-file"
      | "edit"
      | "preview"
      | "remote-download";
    file: FileInfo | null;
    defaultName?: string;
  } | null;
  onCancel: () => void;
  onFinish: () => void;
  onEdit: (file: FileInfo) => void;
}

export function ListDialog({
  path,
  open,
  onCancel,
  onFinish,
  onEdit,
}: ListDialogProps) {
  const file = open?.file;

  return (
    <>
      <FileRenameDialog
        path={path}
        name={file?.name ?? ""}
        isOpen={open?.type === "rename" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <FolderRenameDialog
        path={path}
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
          key={`${path}/${file.name}`}
          path={path}
          fileName={file.name}
          isOpen
          onCancel={onCancel}
          onFinish={onFinish}
        />
      )}

      <FilePreviewDialog
        path={path}
        file={file ?? null}
        isOpen={open?.type === "preview" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onEdit={onEdit}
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
