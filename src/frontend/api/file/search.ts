import type { FileType } from "@/api/file/list";
import { http } from "@/api/http";

export interface SearchFileInfo {
  name: string;
  parentPath: string;
  fileType: FileType;
  size: number | null;
  modified: string;
}

export interface SearchResponse {
  files: SearchFileInfo[];
  truncated: boolean;
}

export async function searchFiles(path: string, q: string) {
  const encodedPath = path
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return http
    .get(`file/search/${encodedPath}`, { searchParams: { q } })
    .json<SearchResponse>();
}
