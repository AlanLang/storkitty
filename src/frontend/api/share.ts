import { http } from "@/api/http";

export interface ShareItem {
  token: string;
  path: string;
  name: string;
  hasPassword: boolean;
  expiresAt: number | null;
  maxDownloads: number | null;
  downloadCount: number;
  note: string;
  createdAt: string;
  expired: boolean;
  exhausted: boolean;
}

export interface CreateShareDto {
  path: string;
  password?: string;
  expiresInHours?: number;
  maxDownloads?: number;
  note?: string;
}

export interface PublicShareInfo {
  token: string;
  name: string;
  size: number;
  hasPassword: boolean;
  expiresAt: number | null;
  maxDownloads: number | null;
  downloadCount: number;
  expired: boolean;
  exhausted: boolean;
}

export function createShare(dto: CreateShareDto) {
  return http.post("share", { json: dto }).json<ShareItem>();
}

export function listShares() {
  return http.get("share").json<ShareItem[]>();
}

export function revokeShare(token: string) {
  return http.delete(`share/${token}`);
}

export function getPublicShare(token: string) {
  return http.get(`share/public/${token}`).json<PublicShareInfo>();
}

export function createShareTicket(token: string, password?: string) {
  return http
    .post(`share/public/${token}/ticket`, { json: { password } })
    .json<{ ticket: string }>();
}

export function buildSharePageUrl(token: string) {
  return `${window.location.origin}/s/${token}`;
}

export function buildShareDownloadUrl(token: string, ticket: string) {
  return `${window.location.origin}/api/share/public/${encodeURIComponent(token)}/download?ticket=${encodeURIComponent(ticket)}`;
}
