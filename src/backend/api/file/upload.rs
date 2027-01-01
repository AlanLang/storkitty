use axum::{
  Json,
  http::StatusCode,
  response::{IntoResponse, Response},
};
use serde::Deserialize;
use tokio::{
  fs::{self, OpenOptions},
  io::AsyncWriteExt,
};

use crate::backend::{error::AppError, extractor::storage::Storage, state::AppState, utils};

/// 单个文件允许的最大分片数，防止恶意超大值触发内存分配 DoS
const MAX_TOTAL_CHUNKS: usize = 100_000;

#[axum::debug_handler(state = AppState)]
pub async fn upload_file(
  Storage {
    path: local_path,
    root,
    config,
  }: Storage,
  headers: axum::http::HeaderMap,
  body: axum::body::Bytes,
) -> Result<impl IntoResponse, AppError> {
  let create_dirs = headers
    .get("X-Create-Dirs")
    .is_some_and(|v| v == "1" || v == "true");
  if !local_path.0.exists() {
    if create_dirs {
      fs::create_dir_all(&local_path.0).await?;
    } else if let Some(parent) = local_path.0.parent()
      && !parent.exists()
    {
      return Err(AppError::new("Target directory does not exist"));
    }
  }

  let chunk_index: usize = headers
    .get("X-Chunk-Index")
    .and_then(|h| h.to_str().ok())
    .and_then(|s| s.parse().ok())
    .ok_or_else(|| AppError::new("Missing X-Chunk-Index header"))?;

  let total_chunks: usize = headers
    .get("X-Total-Chunks")
    .and_then(|h| h.to_str().ok())
    .and_then(|s| s.parse().ok())
    .ok_or_else(|| AppError::new("Missing X-Total-Chunks header"))?;

  if total_chunks == 0 || total_chunks > MAX_TOTAL_CHUNKS || chunk_index >= total_chunks {
    return Err(AppError::new("分片参数不合法"));
  }

  let filename_encoded = headers
    .get("X-Filename")
    .and_then(|h| h.to_str().ok())
    .ok_or_else(|| AppError::new("Missing X-Filename header"))?;

  // Decode filename
  let filename = urlencoding::decode(filename_encoded)
    .map_err(|_| AppError::new("Failed to decode filename"))?
    .to_string();
  if !utils::validate::validate_upload_filename(&filename) {
    return Err(AppError::new("文件名不合法"));
  }

  let declared_size = headers
    .get("X-File-Size")
    .and_then(|h| h.to_str().ok())
    .and_then(|s| s.parse::<u64>().ok())
    .or_else(|| (total_chunks == 1).then_some(body.len() as u64));
  if let Err(msg) = config.validate_upload(&filename, declared_size) {
    return Ok((StatusCode::BAD_REQUEST, msg).into_response());
  }

  // Calculate chunk hash
  use sha2::{Digest, Sha256};
  let mut hasher = Sha256::new();
  hasher.update(&body);
  let chunk_hash = hex::encode(hasher.finalize());

  let upload_id = headers
    .get("X-Upload-Id")
    .map(|value| {
      value
        .to_str()
        .map_err(|_| AppError::new("Invalid upload ID"))
    })
    .transpose()?;
  let file_chunks_dir = upload_chunks_dir(&root, &filename, upload_id)?;

  if !file_chunks_dir.exists() {
    fs::create_dir_all(&file_chunks_dir).await?;
  }

  // 2. Save chunk: {index}_{chunk_hash}
  let chunk_filename = format!("{}_{}", chunk_index, chunk_hash);
  let chunk_path = file_chunks_dir.join(&chunk_filename);

  if !chunk_path.exists() {
    fs::write(&chunk_path, body).await?;
    log::info!("Saved chunk: {}", chunk_filename);
  }

  // 3. Check completion
  // We need to find if we have files for all indices 0..total_chunks
  let mut found_chunks = vec![None; total_chunks];
  let mut entries = fs::read_dir(&file_chunks_dir).await?;

  while let Some(entry) = entries.next_entry().await? {
    let name = entry.file_name().to_string_lossy().to_string();
    // name format: {index}_{hash}
    if let Some((idx_str, _)) = name.split_once('_')
      && let Ok(idx) = idx_str.parse::<usize>()
      && idx < total_chunks
    {
      found_chunks[idx] = Some(entry.path());
    }
  }

  if found_chunks.iter().all(|c| c.is_some()) {
    // 原子创建合并锁文件，防止并发到达的多个分片同时合并并删除临时目录
    let merge_lock_path = file_chunks_dir.join(".merging");
    match OpenOptions::new()
      .create_new(true)
      .write(true)
      .open(&merge_lock_path)
      .await
    {
      Ok(_) => {}
      Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
        return Ok(
          Response::builder()
            .status(StatusCode::OK)
            .body(axum::body::Body::from(chunk_hash))
            .unwrap_or_default(),
        );
      }
      Err(err) => return Err(err.into()),
    }

    let save_file_path = local_path.0.join(&filename);
    log::info!(
      "All chunks received, merging to {}",
      save_file_path.display()
    );

    let output_path = if upload_id.is_some() {
      file_chunks_dir.join("assembled")
    } else {
      save_file_path.clone()
    };
    let mut final_file = OpenOptions::new()
      .create(true)
      .write(true)
      .truncate(true)
      .open(&output_path)
      .await?;

    let mut total_written: u64 = 0;
    for path in found_chunks.iter().flatten() {
      let chunk_data = fs::read(path).await?;
      total_written += chunk_data.len() as u64;
      if let Err(msg) = config.validate_upload(&filename, Some(total_written)) {
        drop(final_file);
        let _ = fs::remove_dir_all(&file_chunks_dir).await;
        return Ok((StatusCode::BAD_REQUEST, msg).into_response());
      }
      final_file.write_all(&chunk_data).await?;
    }

    final_file.flush().await?;
    drop(final_file);
    if upload_id.is_some() {
      if !headers
        .get("X-Upload-Conflict")
        .is_some_and(|mode| mode == "replace")
      {
        match fs::hard_link(&output_path, &save_file_path).await {
          Ok(()) => (),
          Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let _ = fs::remove_dir_all(&file_chunks_dir).await;
            return Ok((StatusCode::CONFLICT, "同名项目已存在，请重试").into_response());
          }
          Err(error) => {
            let _ = fs::remove_file(&merge_lock_path).await;
            return Err(error.into());
          }
        }
      } else {
        if let Err(error) = fs::rename(&output_path, &save_file_path).await {
          let _ = fs::remove_file(&merge_lock_path).await;
          return Err(error.into());
        }
      }
    }

    // Cleanup
    fs::remove_dir_all(&file_chunks_dir).await?;
    log::info!("Merge complete");
  }

  Ok(
    Response::builder()
      .status(StatusCode::OK)
      .body(axum::body::Body::from(chunk_hash))
      .unwrap_or_default(),
  )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AbortFileDto {
  file: String,
  upload_id: Option<String>,
}

#[axum::debug_handler(state = AppState)]
pub async fn abort_file(
  Storage {
    path: _,
    root,
    config: _,
  }: Storage,
  Json(dto): Json<AbortFileDto>,
) -> Result<impl IntoResponse, AppError> {
  // 这里会 remove_dir_all，文件名带 `..` 能删掉整个存储目录
  if !utils::validate::validate_upload_filename(&dto.file) {
    return Err(AppError::new("文件名不合法"));
  }
  let file_chunks_dir = upload_chunks_dir(&root, &dto.file, dto.upload_id.as_deref())?;
  log::info!("Abort file: {}", file_chunks_dir.display());
  match fs::remove_dir_all(&file_chunks_dir).await {
    Ok(()) => Ok(()),
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
    Err(error) => Err(error.into()),
  }
}

fn upload_chunks_dir(
  root: &std::path::Path,
  filename: &str,
  upload_id: Option<&str>,
) -> Result<std::path::PathBuf, AppError> {
  let storkitty = root.join(".storkitty");
  match upload_id {
    Some(id) => {
      let id = uuid::Uuid::parse_str(id).map_err(|_| AppError::new("Invalid upload ID"))?;
      Ok(storkitty.join("web-uploads").join(id.to_string()))
    }
    None => Ok(storkitty.join("chunks").join(filename)),
  }
}
