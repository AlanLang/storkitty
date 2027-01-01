import { type InputHTMLAttributes, useRef, useState } from "react";
import { v4 as uuid } from "uuid";

export interface UploadInputItem {
  file: File;
  /** 相对于当前目录的子路径，如 "photos/2026"；普通单文件上传为空 */
  relativeDir?: string;
}

export interface PreparedUpload {
  file: File;
  replace: boolean;
  /** 最终上传的目标目录路径（已拼接 relativeDir） */
  targetPath: string;
  /** 队列展示名（文件夹上传时带相对路径） */
  displayName?: string;
  createDirs?: boolean;
}

interface UseFileUploadOptions {
  path: string;
  prepare: (
    path: string,
    items: UploadInputItem[],
  ) => Promise<PreparedUpload[]>;
  uploadFunc: (
    id: string,
    path: string,
    upload: PreparedUpload,
    onProgress: (p: Progress) => void,
    onError: (error: unknown) => void,
  ) => void;
  abortFunc: (id: string) => void;
}

export interface Progress {
  percent: number;
  transferredBytes: number;
}

interface UploadFileTask extends PreparedUpload {
  id: string;
  path: string;
  status: "completed" | "failed" | "in_progress";
  percent: number;
  uploaded: number;
  error?: string;
}

function relativeDirFromFile(file: File): string | undefined {
  const rel = file.webkitRelativePath;
  if (!rel) return undefined;
  const parts = rel.split("/").filter(Boolean);
  if (parts.length <= 1) return undefined;
  return parts.slice(0, -1).join("/");
}

export function useFileUpload(options: UseFileUploadOptions) {
  const [tasks, setTasks] = useState<UploadFileTask[]>([]);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const updateTask = (id: string, patch: Partial<UploadFileTask>) => {
    setTasks((previous) =>
      previous.map((task) => (task.id === id ? { ...task, ...patch } : task)),
    );
  };

  const runTask = (task: UploadFileTask) => {
    options.uploadFunc(
      task.id,
      task.targetPath,
      task,
      (progress) =>
        updateTask(task.id, {
          status: progress.percent === 1 ? "completed" : "in_progress",
          percent: progress.percent,
          uploaded: progress.transferredBytes,
          error: undefined,
        }),
      (error) =>
        updateTask(task.id, {
          status: "failed",
          error: error instanceof Error ? error.message : "上传失败",
        }),
    );
  };

  const prepare = async (path: string, items: UploadInputItem[]) => {
    if (checkingRef.current || items.length === 0) return [];
    checkingRef.current = true;
    setChecking(true);
    try {
      return await options.prepare(path, items);
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  };

  const uploadEntries = async (items: UploadInputItem[]) => {
    const basePath = options.path;
    const approved = await prepare(basePath, items);
    const newTasks = approved.map(
      (upload): UploadFileTask => ({
        id: uuid(),
        ...upload,
        path: upload.targetPath,
        status: "in_progress",
        percent: 0,
        uploaded: 0,
      }),
    );
    setTasks((previous) => [...previous, ...newTasks]);
    for (const task of newTasks) runTask(task);
    return newTasks.length > 0;
  };

  const uploadFiles = (files: File[]) =>
    uploadEntries(
      files.map((file) => ({
        file,
        relativeDir: relativeDirFromFile(file),
      })),
    );

  const retryTask = async (task: UploadFileTask) => {
    if (task.status !== "failed") return;
    const approved = await prepare(task.targetPath, [{ file: task.file }]);
    if (approved.length === 0) return;
    const restarted: UploadFileTask = {
      ...task,
      ...approved[0],
      createDirs: task.createDirs || approved[0].createDirs,
      displayName: task.displayName,
      status: "in_progress",
      percent: 0,
      uploaded: 0,
      error: undefined,
    };
    updateTask(task.id, restarted);
    runTask(restarted);
  };

  const removeTask = (task: UploadFileTask) => {
    if (task.status === "in_progress") options.abortFunc(task.id);
    setTasks((previous) => previous.filter(({ id }) => id !== task.id));
  };

  const getInputProps = (
    props: InputHTMLAttributes<HTMLInputElement> = {},
  ): InputHTMLAttributes<HTMLInputElement> & { ref: typeof inputRef } => ({
    ...props,
    type: "file",
    onChange: (event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      void uploadFiles(files);
    },
    multiple: true,
    ref: inputRef,
  });

  const getFolderInputProps = (
    props: InputHTMLAttributes<HTMLInputElement> = {},
  ): InputHTMLAttributes<HTMLInputElement> & {
    ref: typeof folderInputRef;
    webkitdirectory?: string;
    directory?: string;
  } => ({
    ...props,
    type: "file",
    webkitdirectory: "",
    directory: "",
    multiple: true,
    onChange: (event) => {
      const files = Array.from(event.target.files ?? []).filter(
        (f) => f.name !== ".DS_Store",
      );
      event.target.value = "";
      void uploadFiles(files);
    },
    ref: folderInputRef,
  });

  return {
    openFileDialog: () => inputRef.current?.click(),
    openFolderDialog: () => folderInputRef.current?.click(),
    getInputProps,
    getFolderInputProps,
    uploadFiles,
    uploadEntries,
    tasks,
    checking,
    cleanTasks: () =>
      setTasks((previous) =>
        previous.filter((task) => task.status === "in_progress"),
      ),
    removeTask,
    retryTask,
  };
}
