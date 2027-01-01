use anyhow::Context;
use axum::{
  extract::{FromRequest, Multipart, Path, State},
  http::{HeaderMap, StatusCode, header::AUTHORIZATION},
  response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use tokio::{
  fs::{self, OpenOptions},
  io::AsyncWriteExt,
};

use crate::backend::{
  db,
  error::AppError,
  state::AppState,
  utils::{self, path::split_path},
};

#[axum::debug_handler(state = AppState)]
pub async fn cli_upload(
  State(state): State<AppState>,
  Path(path): Path<String>,
  headers: HeaderMap,
  request: axum::extract::Request,
) -> Result<Response, AppError> {
  let token = match headers
    .get(AUTHORIZATION)
    .and_then(|h| h.to_str().ok())
    .and_then(|h| h.strip_prefix("Bearer "))
  {
    Some(t) => t.to_string(),
    None => return Ok(StatusCode::UNAUTHORIZED.into_response()),
  };

  let content_type = headers
    .get("Content-Type")
    .and_then(|h| h.to_str().ok())
    .unwrap_or("")
    .to_string();

  if content_type.starts_with("application/octet-stream") {
    handle_chunk(State(state), path, token, headers, request).await
  } else {
    let mut multipart = match Multipart::from_request(request, &state).await {
      Ok(m) => m,
      Err(_) => return Ok(StatusCode::BAD_REQUEST.into_response()),
    };
    handle_multipart(State(state), path, token, &mut multipart).await
  }
}

async fn validate_upload_token(state: &AppState, token: &str, path: &str) -> Option<String> {
  let tokens = state.upload_tokens.lock().await;
  let entry = tokens.get(token)?;
  if entry.created_at.elapsed().as_secs() > 3600 || entry.path != path {
    return None;
  }
  Some(entry.path.clone())
}

async fn handle_multipart(
  State(state): State<AppState>,
  path: String,
  token: String,
  multipart: &mut Multipart,
) -> Result<Response, AppError> {
  let Some(target_path) = validate_upload_token(&state, &token, &path).await else {
    return Ok(StatusCode::UNAUTHORIZED.into_response());
  };

  let Some((storage, _, dir_path)) = resolve_storage_root_and_dir(&state, &target_path).await?
  else {
    return Ok(StatusCode::FORBIDDEN.into_response());
  };

  while let Some(field) = multipart.next_field().await? {
    if field.name() == Some("file") {
      let filename = match field.file_name() {
        Some(n) => n.to_string(),
        None => continue,
      };
      if !utils::validate::validate_upload_filename(&filename) {
        return Ok((StatusCode::BAD_REQUEST, "Invalid filename").into_response());
      }
      if let Err(msg) = storage.validate_upload(&filename, None) {
        return Ok((StatusCode::BAD_REQUEST, msg).into_response());
      }
      let data = field.bytes().await?;
      if let Err(msg) = storage.validate_upload(&filename, Some(data.len() as u64)) {
        return Ok((StatusCode::BAD_REQUEST, msg).into_response());
      }
      fs::write(dir_path.join(&filename), data).await?;
      return Ok(StatusCode::OK.into_response());
    }
  }

  Ok((StatusCode::BAD_REQUEST, "No file field in request").into_response())
}

async fn handle_chunk(
  State(state): State<AppState>,
  path: String,
  token: String,
  headers: HeaderMap,
  request: axum::extract::Request,
) -> Result<Response, AppError> {
  let chunk_index: usize = match headers
    .get("X-Chunk-Index")
    .and_then(|h| h.to_str().ok())
    .and_then(|s| s.parse().ok())
  {
    Some(v) => v,
    None => return Ok((StatusCode::BAD_REQUEST, "Missing X-Chunk-Index").into_response()),
  };
  let total_chunks: usize = match headers
    .get("X-Total-Chunks")
    .and_then(|h| h.to_str().ok())
    .and_then(|s| s.parse().ok())
  {
    Some(v) if v > 0 && v <= 100_000 && chunk_index < v => v,
    _ => return Ok((StatusCode::BAD_REQUEST, "Invalid chunk headers").into_response()),
  };
  let filename_encoded = match headers.get("X-Filename").and_then(|h| h.to_str().ok()) {
    Some(v) => v.to_string(),
    None => return Ok((StatusCode::BAD_REQUEST, "Missing X-Filename").into_response()),
  };
  let filename = urlencoding::decode(&filename_encoded)
    .map_err(|_| AppError::new("Failed to decode filename"))?
    .to_string();
  if !utils::validate::validate_upload_filename(&filename) {
    return Ok((StatusCode::BAD_REQUEST, "Invalid filename").into_response());
  }

  let Some(target_path) = validate_upload_token(&state, &token, &path).await else {
    return Ok(StatusCode::UNAUTHORIZED.into_response());
  };

  let Some((storage, root_path, dir_path)) =
    resolve_storage_root_and_dir(&state, &target_path).await?
  else {
    return Ok(StatusCode::FORBIDDEN.into_response());
  };

  if let Err(msg) = storage.validate_upload(&filename, None) {
    return Ok((StatusCode::BAD_REQUEST, msg).into_response());
  }

  let body = axum::body::to_bytes(request.into_body(), usize::MAX).await?;

  let mut hasher = Sha256::new();
  hasher.update(&body);
  let chunk_hash = hex::encode(hasher.finalize());

  // 按 token + 文件名哈希隔离分片目录，避免不同文件/会话互相干扰
  let session_key = hex::encode(Sha256::digest(format!("{token}:{filename}").as_bytes()));
  let chunks_dir = root_path
    .join(".storkitty")
    .join("cli-chunks")
    .join(&session_key[..16]);
  if !chunks_dir.exists() {
    fs::create_dir_all(&chunks_dir).await?;
  }

  let chunk_path = chunks_dir.join(format!("{}_{}", chunk_index, chunk_hash));
  if !chunk_path.exists() {
    fs::write(&chunk_path, body).await?;
  }

  let mut found = vec![None; total_chunks];
  let mut entries = fs::read_dir(&chunks_dir).await?;
  while let Some(entry) = entries.next_entry().await? {
    let name = entry.file_name().to_string_lossy().to_string();
    if let Some((idx_str, _)) = name.split_once('_')
      && let Ok(idx) = idx_str.parse::<usize>()
      && idx < total_chunks
    {
      found[idx] = Some(entry.path());
    }
  }

  if found.iter().all(|c| c.is_some()) {
    let merge_lock_path = chunks_dir.join(".merging");
    match OpenOptions::new()
      .create_new(true)
      .write(true)
      .open(&merge_lock_path)
      .await
    {
      Ok(_) => {}
      Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
        return Ok(StatusCode::OK.into_response());
      }
      Err(err) => return Err(err.into()),
    }

    let assembled = chunks_dir.join("assembled");
    let mut final_file = OpenOptions::new()
      .create(true)
      .write(true)
      .truncate(true)
      .open(&assembled)
      .await?;
    let mut total_written: u64 = 0;
    for chunk in found.iter().flatten() {
      let data = fs::read(chunk).await?;
      total_written += data.len() as u64;
      if let Err(msg) = storage.validate_upload(&filename, Some(total_written)) {
        drop(final_file);
        let _ = fs::remove_dir_all(&chunks_dir).await;
        return Ok((StatusCode::BAD_REQUEST, msg).into_response());
      }
      final_file.write_all(&data).await?;
    }
    final_file.flush().await?;
    drop(final_file);

    fs::rename(&assembled, dir_path.join(&filename)).await?;
    fs::remove_dir_all(&chunks_dir).await?;
    log::info!("CLI chunked upload complete: {}", filename);
  }

  Ok(StatusCode::OK.into_response())
}

pub(super) async fn resolve_storage_root_and_dir(
  state: &AppState,
  target_path: &str,
) -> anyhow::Result<
  Option<(
    db::storage::StorageDatabase,
    std::path::PathBuf,
    std::path::PathBuf,
  )>,
> {
  if !utils::validate::is_safe_relative_path(target_path) {
    anyhow::bail!("路径不合法");
  }
  let (storage_key, rel_path) = split_path(target_path);
  let storage = {
    let conn = state.conn.lock().await;
    db::storage::get_storage_by_path(&conn, &storage_key).context("存储不存在")?
  };
  if storage.disabled {
    return Ok(None);
  }
  let root = std::path::PathBuf::from(&storage.local_path);
  let mut dir = root.clone();
  if let Some(rel) = rel_path {
    dir = dir.join(rel);
  }
  if crate::backend::extractor::storage::ensure_within_root(&root, &dir).is_err() {
    anyhow::bail!("路径不合法");
  }
  Ok(Some((storage, root, dir)))
}
