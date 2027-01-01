use std::path::{Path as FsPath, PathBuf};

use crate::backend::{
  db::storage::{self, CreateStorageDto, StorageDatabase, UpdateStorageDto},
  error::AppError,
  state::AppState,
};
use anyhow::Context;
use axum::{
  Json, Router,
  extract::{Path, State},
  routing::{delete, get, post, put},
};
use serde::Serialize;
use tokio::fs;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageStatsDto {
  pub id: i64,
  pub path: String,
  pub total_bytes: u64,
  pub free_bytes: u64,
  pub used_bytes: u64,
}

pub fn create_storage_router() -> Router<AppState> {
  Router::<AppState>::new()
    .route("/", get(get_storage_list))
    .route("/", post(create_storage))
    .route("/stats", get(get_storage_stats))
    .route("/{id}", delete(delete_storage))
    .route("/{id}", put(update_storage))
    .route("/disable/{id}", post(disable_storage))
    .route("/enable/{id}", post(enable_storage))
}

#[cfg(unix)]
fn disk_usage(path: &FsPath) -> Option<(u64, u64, u64)> {
  use std::ffi::CString;
  use std::os::unix::ffi::OsStrExt;

  let mut cursor = path.to_path_buf();
  while !cursor.exists() {
    if !cursor.pop() {
      return None;
    }
  }
  let c_path = CString::new(cursor.as_os_str().as_bytes()).ok()?;
  let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
  let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
  if rc != 0 {
    return None;
  }
  let block_size = if stat.f_frsize > 0 {
    stat.f_frsize as u64
  } else {
    stat.f_bsize as u64
  };
  let total = (stat.f_blocks as u64).saturating_mul(block_size);
  let free = (stat.f_bavail as u64).saturating_mul(block_size);
  let used = total.saturating_sub(free);
  Some((total, free, used))
}

#[cfg(not(unix))]
fn disk_usage(_path: &FsPath) -> Option<(u64, u64, u64)> {
  None
}

#[axum::debug_handler(state = AppState)]
async fn get_storage_stats(
  State(state): State<AppState>,
) -> Result<Json<Vec<StorageStatsDto>>, AppError> {
  let storages = {
    let conn = state.conn.lock().await;
    storage::get_all_storage(&conn).context("获取存储失败")?
  };
  let stats = tokio::task::spawn_blocking(move || {
    storages
      .into_iter()
      .filter_map(|s| {
        let (total_bytes, free_bytes, used_bytes) = disk_usage(FsPath::new(&s.local_path))?;
        Some(StorageStatsDto {
          id: s.id,
          path: s.path,
          total_bytes,
          free_bytes,
          used_bytes,
        })
      })
      .collect::<Vec<_>>()
  })
  .await
  .context("统计存储空间失败")?;

  Ok(Json(stats))
}

#[axum::debug_handler(state = AppState)]
async fn get_storage_list(
  State(state): State<AppState>,
) -> Result<Json<Vec<StorageDatabase>>, AppError> {
  let conn = state.conn.lock().await;
  let storages = storage::get_all_storage(&conn).context("获取存储失败")?;
  Ok(Json(storages))
}

#[axum::debug_handler(state = AppState)]
async fn delete_storage(
  State(state): State<AppState>,
  Path(id): Path<i64>,
) -> Result<Json<()>, AppError> {
  let conn = state.conn.lock().await;
  storage::delete(&conn, id)?;
  Ok(Json(()))
}

#[axum::debug_handler(state = AppState)]
async fn create_storage(
  State(state): State<AppState>,
  Json(dto): Json<CreateStorageDto>,
) -> Result<Json<()>, AppError> {
  let local_path = dto.local_path.clone();
  // 判断路径是否存在
  if !PathBuf::from(&local_path).exists() {
    fs::create_dir_all(&local_path).await?;
  }

  let conn = state.conn.lock().await;
  storage::create_storage(&conn, dto)?;
  Ok(Json(()))
}

#[axum::debug_handler(state = AppState)]
async fn update_storage(
  State(state): State<AppState>,
  Path(id): Path<i64>,
  Json(dto): Json<UpdateStorageDto>,
) -> Result<Json<()>, AppError> {
  if !PathBuf::from(&dto.local_path).exists() {
    fs::create_dir_all(&dto.local_path).await?;
  }
  let conn = state.conn.lock().await;
  storage::update_storage(&conn, id, dto)?;
  Ok(Json(()))
}

#[axum::debug_handler(state = AppState)]
async fn disable_storage(
  State(state): State<AppState>,
  Path(id): Path<i64>,
) -> Result<Json<()>, AppError> {
  let conn = state.conn.lock().await;
  storage::disable_storage(&conn, id)?;
  Ok(Json(()))
}

#[axum::debug_handler(state = AppState)]
async fn enable_storage(
  State(state): State<AppState>,
  Path(id): Path<i64>,
) -> Result<Json<()>, AppError> {
  let conn = state.conn.lock().await;
  storage::enable_storage(&conn, id)?;
  Ok(Json(()))
}
