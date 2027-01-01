import { type InputHTMLAttributes, useRef, useState } from "react";
import { v4 as uuid } from "uuid";

export interface PreparedUpload {
  file: File;
  replace: boolean;
}

interface UseFileUploadOptions {
  path: string;
  prepare: (path: string, files: File[]) => Promise<PreparedUpload[]>;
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

export function useFileUpload(options: UseFileUploadOptions) {
  const [tasks, setTasks] = useState<UploadFileTask[]>([]);
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const updateTask = (id: string, patch: Partial<UploadFileTask>) => {
    setTasks((previous) =>
      previous.map((task) => (task.id === id ? { ...task, ...patch } : task)),
    );
  };

  const runTask = (task: UploadFileTask) => {
    options.uploadFunc(
      task.id,
      task.path,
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

  const prepare = async (path: string, files: File[]) => {
    if (checkingRef.current || files.length === 0) return [];
    checkingRef.current = true;
    setChecking(true);
    try {
      return await options.prepare(path, files);
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  };

  const uploadFiles = async (files: File[]) => {
    const path = options.path;
    const approved = await prepare(path, files);
    const newTasks = approved.map(
      (upload): UploadFileTask => ({
        id: uuid(),
        ...upload,
        path,
        status: "in_progress",
        percent: 0,
        uploaded: 0,
      }),
    );
    setTasks((previous) => [...previous, ...newTasks]);
    for (const task of newTasks) runTask(task);
    return newTasks.length > 0;
  };

  const retryTask = async (task: UploadFileTask) => {
    if (task.status !== "failed") return;
    const approved = await prepare(task.path, [task.file]);
    if (approved.length === 0) return;
    const restarted = {
      ...task,
      ...approved[0],
      status: "in_progress" as const,
      percent: 0,
      uploaded: 0,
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

  return {
    openFileDialog: () => inputRef.current?.click(),
    getInputProps,
    uploadFiles,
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
