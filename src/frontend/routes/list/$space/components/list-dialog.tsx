import { FileType, type FileInfo } from "@/api/file/list";
import { BatchDeleteDialog } from "./batch-delete-dialog";
import { FileCreateDialog } from "./file-create-dialog";
import { FileDeleteDialog } from "./file-delete-dialog";
import { FileEditDialog } from "./file-edit/file-edit-dialog";
import { FilePreviewDialog } from "./file-preview-dialog";
import { FileRenameDialog } from "./file-rename-dialog";
import { FolderCreateDialog } from "./folder-create-dialog";
import { FolderDeleteDialog } from "./folder-delete-dialog";
import { FolderRenameDialog } from "./folder-rename-dialog";
import { RemoteDownloadDialog } from "./remote-download-dialog";

export interface ListDialogProps {
  path: string;
  open: {
    type:
      | "delete"
      | "delete-batch"
      | "rename"
      | "create-folder"
      | "create-file"
      | "edit"
      | "preview"
      | "remote-download";
    file: FileInfo | null;
    /** delete-batch 时要删除的全部项目 */
    files?: FileInfo[];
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
      <FolderDeleteDialog
        path={path}
        name={file?.name ?? ""}
        count={file?.items ?? 0}
        isOpen={open?.type === "delete" && file?.fileType === FileType.Folder}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <FileDeleteDialog
        path={path}
        name={file?.name ?? ""}
        size={file?.size ?? undefined}
        isOpen={open?.type === "delete" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onFinish={onFinish}
      />

      <BatchDeleteDialog
        path={path}
        items={open?.type === "delete-batch" ? (open.files ?? []) : []}
        isOpen={open?.type === "delete-batch"}
        onCancel={onCancel}
        onFinish={onFinish}
      />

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

      <FileEditDialog
        path={path}
        fileName={file?.name ?? ""}
        isOpen={open?.type === "edit" && file?.fileType === FileType.File}
        onCancel={onCancel}
        onFinish={onFinish}
      />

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
