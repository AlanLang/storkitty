import { http } from "@/api/http";

/** 目标位置已有同名项时：fail 报错（默认）、replace 替换、rename 保留两者（自动改名） */
export type ConflictStrategy = "fail" | "replace" | "rename";

interface TransferDto {
  /** 源文件或文件夹，如 files/a/b.txt */
  from: string;
  /** 目标文件夹，如 files/c */
  to: string;
  conflict?: ConflictStrategy;
  /** 放入后使用的名字，不传则沿用源名字（撤销时用来恢复原名） */
  name?: string;
}

/** 返回放入目标文件夹后的最终名字（保留两者时可能和源不同） */
type TransferResult = { name: string };

export function copyFile(dto: TransferDto): Promise<TransferResult> {
  return http.post("file/copy", { json: dto }).json();
}

export function moveFile(dto: TransferDto): Promise<TransferResult> {
  return http.post("file/move", { json: dto }).json();
}
