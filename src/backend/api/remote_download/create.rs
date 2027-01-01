use std::path::{Path, PathBuf};

use anyhow::Context;
use axum::{
  Json,
  extract::{Path as UrlPath, State},
};
use futures_util::StreamExt;
use serde::Deserialize;
use tokio::io::AsyncWriteExt;

use crate::backend::{
  api::remote_download::{REMOTE_DOWNLOAD_STATE, RemoteDownloadTask},
  db::storage,
  error::AppError,
  extractor::storage::ensure_within_root,
  state::AppState,
  utils::{
    path::split_path,
    validate::{is_safe_relative_path, validate_upload_filename},
  },
};

#[derive(Deserialize)]
pub struct CreateRemoteDownloadRequest {
  pub urls: Vec<String>,
}

/// 从 Content-Disposition 或 URL 路径解析出安全可用的文件名
pub(crate) fn derive_filename(url: &str, content_disposition: Option<&str>) -> String {
  if let Some(cd) = content_disposition
    && let Some(name) = parse_content_disposition_filename(cd)
  {
    let cleaned = sanitize_filename(&name);
    if !cleaned.is_empty() {
      return cleaned;
    }
  }

  if let Ok(parsed) = reqwest::Url::parse(url)
    && let Some(seg) = parsed
      .path_segments()
      .and_then(|mut s| s.rfind(|part| !part.is_empty()))
  {
    let decoded = urlencoding::decode(seg)
      .map(|s| s.into_owned())
      .unwrap_or_else(|_| seg.to_string());
    let cleaned = sanitize_filename(&decoded);
    if !cleaned.is_empty() {
      return cleaned;
    }
  }

  "download".to_string()
}

fn parse_content_disposition_filename(header: &str) -> Option<String> {
  for part in header.split(';').map(str::trim) {
    if let Some(rest) = part
      .strip_prefix("filename*=")
      .or_else(|| part.strip_prefix("FILENAME*="))
    {
      let value = rest.trim().trim_matches('"');
      let encoded = value
        .split_once("''")
        .map(|(_, v)| v)
        .unwrap_or(value);
      if let Ok(decoded) = urlencoding::decode(encoded)
        && !decoded.trim().is_empty()
      {
        return Some(decoded.into_owned());
      }
    }
  }
  for part in header.split(';').map(str::trim) {
    if let Some(rest) = part
      .strip_prefix("filename=")
      .or_else(|| part.strip_prefix("FILENAME="))
    {
      let value = rest.trim().trim_matches('"');
      if !value.is_empty() {
        return Some(value.to_string());
      }
    }
  }
  None
}

fn sanitize_filename(raw: &str) -> String {
  let trimmed = raw.trim();
  let replaced: String = trimmed
    .chars()
    .map(|c| {
      if c == '/' || c == '\\' || c.is_control() {
        '_'
      } else {
        c
      }
    })
    .collect();
  if replaced.is_empty() || replaced == "." || replaced == ".." {
    return String::new();
  }
  let truncated = if replaced.len() > 240 {
    replaced.chars().take(120).collect()
  } else {
    replaced
  };
  if validate_upload_filename(&truncated) {
    truncated
  } else {
    String::new()
  }
}

fn free_file_name(dir: &Path, name: &str) -> String {
  if !dir.join(name).exists() {
    return name.to_string();
  }
  let (stem, ext) = match name.rfind('.') {
    Some(i) if i > 0 => name.split_at(i),
    _ => (name, ""),
  };
  (1..)
    .map(|n| format!("{stem} ({n}){ext}"))
    .find(|candidate| !dir.join(candidate).exists())
    .unwrap_or_else(|| format!("{stem}_{}{ext}", uuid::Uuid::new_v4()))
}

pub async fn create_remote_download(
  State(state): State<AppState>,
  UrlPath(raw_path): UrlPath<String>,
  Json(payload): Json<CreateRemoteDownloadRequest>,
) -> Result<Json<Vec<String>>, AppError> {
  if !is_safe_relative_path(&raw_path) {
    return Err(AppError::new("存储路径不合法"));
  }
  let (storage_path, rel_path) = split_path(&raw_path);
  let storage = {
    let conn = state.conn.lock().await;
    storage::get_storage_by_path(&conn, &storage_path).context("存储不存在")?
  };
  if storage.disabled {
    return Err(AppError::new("存储已禁用"));
  }
  let root = PathBuf::from(&storage.local_path);
  let target_dir = match rel_path {
    Some(rel) if !rel.is_empty() => root.join(rel),
    _ => root.clone(),
  };
  ensure_within_root(&root, &target_dir)?;

  let _ = tokio::fs::create_dir_all(&target_dir)
    .await
    .context("Failed to create directory");

  let mut ids = Vec::new();
  for url in payload.urls {
    let url = url.trim().to_string();
    if url.is_empty() {
      continue;
    }
    let initial_name = derive_filename(&url, None);
    let id = uuid::Uuid::new_v4().to_string();
    ids.push(id.clone());

    let task = RemoteDownloadTask {
      id: id.clone(),
      url: url.clone(),
      path: raw_path.clone(),
      local_dir: target_dir.clone(),
      name: initial_name,
      size: None,
      downloaded: 0,
      status: "pending".to_string(),
      created_at: chrono::Utc::now().timestamp_millis(),
      error: None,
      abort_handle: None,
    };

    {
      let mut list = REMOTE_DOWNLOAD_STATE.lock().unwrap();
      list.push(task);
    }

    spawn_download_task(id, url, target_dir.clone());
  }

  Ok(Json(ids))
}

pub async fn retry_remote_download(UrlPath(id): UrlPath<String>) -> Result<Json<()>, AppError> {
  let (url, local_dir) = {
    let mut list = REMOTE_DOWNLOAD_STATE.lock().unwrap();
    let task = list
      .iter_mut()
      .find(|t| t.id == id)
      .ok_or_else(|| AppError::new("下载任务不存在"))?;
    if task.status == "downloading" || task.status == "pending" {
      return Err(AppError::new("任务正在下载中"));
    }
    task.status = "pending".to_string();
    task.downloaded = 0;
    task.size = None;
    task.error = None;
    task.abort_handle = None;
    (task.url.clone(), task.local_dir.clone())
  };

  spawn_download_task(id, url, local_dir);
  Ok(Json(()))
}

fn spawn_download_task(id: String, url: String, target_dir: PathBuf) {
  let state = REMOTE_DOWNLOAD_STATE.clone();
  let id_clone = id.clone();

  let task_handle = tokio::spawn(async move {
    let client = reqwest::Client::new();

    {
      let mut list = state.lock().unwrap();
      if let Some(task) = list.iter_mut().find(|t| t.id == id_clone) {
        task.status = "downloading".to_string();
      }
    }

    let response = match client.get(&url).send().await {
      Ok(resp) => resp,
      Err(e) => {
        mark_failed(&state, &id_clone, e.to_string());
        return;
      }
    };

    if !response.status().is_success() {
      mark_failed(
        &state,
        &id_clone,
        format!("远端返回 HTTP {}", response.status().as_u16()),
      );
      return;
    }

    let cd_header = response
      .headers()
      .get(reqwest::header::CONTENT_DISPOSITION)
      .and_then(|v| v.to_str().ok());
    let derived_name = derive_filename(&url, cd_header);
    let total_size = response.content_length();

    {
      let mut list = state.lock().unwrap();
      if let Some(task) = list.iter_mut().find(|t| t.id == id_clone) {
        task.name = derived_name.clone();
        task.size = total_size.map(|s| s as i64);
      }
    }

    let part_path = target_dir.join(format!(".storkitty-remote-{id_clone}.part"));
    let mut file = match tokio::fs::File::create(&part_path).await {
      Ok(f) => f,
      Err(e) => {
        mark_failed(&state, &id_clone, e.to_string());
        return;
      }
    };

    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;

    while let Some(item) = stream.next().await {
      match item {
        Ok(chunk) => {
          if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            mark_failed(&state, &id_clone, e.to_string());
            return;
          }
          downloaded += chunk.len() as u64;

          if downloaded % (512 * 1024) < chunk.len() as u64 {
            let cancelled = {
              let mut list = state.lock().unwrap();
              if let Some(task) = list.iter_mut().find(|t| t.id == id_clone) {
                if task.status == "cancelled" {
                  true
                } else {
                  task.downloaded = downloaded as i64;
                  false
                }
              } else {
                true
              }
            };
            if cancelled {
              drop(file);
              let _ = tokio::fs::remove_file(&part_path).await;
              return;
            }
          }
        }
        Err(e) => {
          drop(file);
          let _ = tokio::fs::remove_file(&part_path).await;
          mark_failed(&state, &id_clone, e.to_string());
          return;
        }
      }
    }

    if let Err(e) = file.flush().await {
      drop(file);
      let _ = tokio::fs::remove_file(&part_path).await;
      mark_failed(&state, &id_clone, e.to_string());
      return;
    }
    drop(file);

    let final_name = free_file_name(&target_dir, &derived_name);
    let final_path = target_dir.join(&final_name);
    if let Err(e) = tokio::fs::rename(&part_path, &final_path).await {
      let _ = tokio::fs::remove_file(&part_path).await;
      mark_failed(&state, &id_clone, e.to_string());
      return;
    }

    let mut list = state.lock().unwrap();
    if let Some(task) = list.iter_mut().find(|t| t.id == id_clone) {
      if task.status == "cancelled" {
        return;
      }
      task.name = final_name;
      task.status = "completed".to_string();
      task.downloaded = downloaded as i64;
      task.abort_handle = None;
    }
  });

  let mut list = REMOTE_DOWNLOAD_STATE.lock().unwrap();
  if let Some(task) = list.iter_mut().find(|t| t.id == id) {
    task.abort_handle = Some(task_handle.abort_handle());
  }
}

fn mark_failed(
  state: &crate::backend::api::remote_download::RemoteDownloadState,
  id: &str,
  error: String,
) {
  let mut list = state.lock().unwrap();
  if let Some(task) = list.iter_mut().find(|t| t.id == id) {
    if task.status == "cancelled" {
      return;
    }
    task.status = "failed".to_string();
    task.error = Some(error);
    task.abort_handle = None;
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn derive_filename_prefers_content_disposition_and_strips_query() {
    assert_eq!(
      derive_filename("https://example.com/dl/file.zip?token=123#frag", None),
      "file.zip"
    );
    assert_eq!(
      derive_filename("https://example.com/download/", None),
      "download"
    );
    assert_eq!(
      derive_filename(
        "https://example.com/dl?id=1",
        Some("attachment; filename=\"report.pdf\"")
      ),
      "report.pdf"
    );
    assert_eq!(
      derive_filename(
        "https://example.com/dl?id=1",
        Some("attachment; filename=\"fallback.pdf\"; filename*=UTF-8''%E6%B5%8B%E8%AF%95.pdf")
      ),
      "测试.pdf"
    );
    assert_eq!(
      derive_filename("https://example.com/..%2F..%2Fetc%2Fpasswd", None),
      ".._.._etc_passwd"
    );
  }
}
