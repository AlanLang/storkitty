import { http } from "@/api/http";

export interface TrashItem {
  id: string;
  storagePath: string;
  originalRelPath: string;
  name: string;
  isDir: boolean;
  size: number;
  trashRelPath: string;
  deletedAt: string;
}

export function listTrashItems() {
  return http.get("trash").json<TrashItem[]>();
}

export function restoreTrashItem(id: string) {
  return http.post(`trash/${id}/restore`).json<{ restoredPath: string }>();
}

export function purgeTrashItem(id: string) {
  return http.delete(`trash/${id}`);
}

export function emptyTrash() {
  return http.delete("trash");
}
