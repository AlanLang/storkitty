import { http } from "@/api/http";
import type { PreparedUpload, Progress } from "@/hooks/use-file-upload";
import { token } from "@/lib/token";
import { v4 as uuid } from "uuid";

const CHUNK_SIZE = 3 * 1024 * 1024;
const MAX_ACTIVE_FILES = 3;

interface FileTask extends PreparedUpload {
  id: string;
  path: string;
  controller: AbortController;
  onProgress: (progress: Progress) => void;
  onError: (error: unknown) => void;
}

export class FileUploader {
  private pending: FileTask[] = [];
  private active = new Map<string, FileTask>();

  addFile(
    id: string,
    path: string,
    upload: PreparedUpload,
    onProgress: FileTask["onProgress"],
    onError: FileTask["onError"],
  ) {
    this.pending.push({
      id,
      path,
      ...upload,
      controller: new AbortController(),
      onProgress,
      onError,
    });
    this.schedule();
  }

  abortFile(id: string) {
    this.pending = this.pending.filter((task) => task.id !== id);
    this.active.get(id)?.controller.abort();
  }

  private schedule() {
    while (this.active.size < MAX_ACTIVE_FILES) {
      const index = this.pending.findIndex(
        (task) =>
          !Array.from(this.active.values()).some(
            (active) =>
              active.path === task.path && active.file.name === task.file.name,
          ),
      );
      if (index === -1) break;
      const [task] = this.pending.splice(index, 1);
      this.active.set(task.id, task);
      void this.run(task).finally(() => {
        this.active.delete(task.id);
        this.schedule();
      });
    }
  }

  private async run(task: FileTask) {
    const { file, path, controller, onProgress, onError } = task;
    const uploadId = uuid();
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    try {
      for (let chunk = 0; chunk < totalChunks; chunk += 1) {
        const start = chunk * CHUNK_SIZE;
        const blob = file.slice(start, start + CHUNK_SIZE);
        await uploadChunk(task, blob, chunk, totalChunks, uploadId);
      }
      onProgress({ percent: 1, transferredBytes: file.size });
    } catch (error) {
      try {
        await http.post(`file/abort/${path}`, {
          json: { file: file.name, uploadId },
        });
      } catch {
        // A new upload attempt uses a different staging directory.
      }
      if (!controller.signal.aborted) onError(error);
    }
  }
}

function uploadChunk(
  task: FileTask,
  blob: Blob,
  chunk: number,
  totalChunks: number,
  uploadId: string,
) {
  const { file, path, controller, onProgress } = task;
  const { signal } = controller;
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.open("POST", `/api/file/upload/${path}`, true);
    const tokenStr = token.get();
    if (tokenStr) xhr.setRequestHeader("Authorization", `Bearer ${tokenStr}`);
    xhr.setRequestHeader("X-Upload-Id", uploadId);
    xhr.setRequestHeader(
      "X-Upload-Conflict",
      task.replace ? "replace" : "fail",
    );
    if (task.createDirs) {
      xhr.setRequestHeader("X-Create-Dirs", "1");
    }
    xhr.setRequestHeader("X-Chunk-Index", String(chunk));
    xhr.setRequestHeader("X-Total-Chunks", String(totalChunks));
    xhr.setRequestHeader("X-File-Size", String(file.size));
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || file.size === 0) return;
      const uploaded = chunk * CHUNK_SIZE + event.loaded;
      onProgress({
        percent: Math.min(uploaded / file.size, 0.99),
        transferredBytes: uploaded,
      });
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else
        reject(
          new Error(
            xhr.responseText?.trim() ||
              `Upload failed with status ${xhr.status}`,
          ),
        );
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () => reject(new Error("Upload aborted"));
    xhr.send(blob);
  });
}
