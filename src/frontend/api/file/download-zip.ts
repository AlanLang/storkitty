import { http } from "@/api/http";

/** 换取批量下载票据，凭票据通过 /download-zip/{token} 下载打包好的 zip */
export function createZipTicket(dto: { path: string; names: string[] }) {
  return http
    .post(`file/download-zip/${dto.path}`, { json: { names: dto.names } })
    .json<{ token: string }>();
}
