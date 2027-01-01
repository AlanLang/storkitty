use std::path::{Path, PathBuf};

use anyhow::Context;
use axum::{
  Json, Router,
  extract::{Path as UrlPath, State},
  routing::{delete, get, post},
};
use serde::Serialize;
use tokio::fs;
use uuid::Uuid;

use crate::backend::{
  db::{self, storage::StorageDatabase, trash::TrashItem},
  error::AppError,
  extractor::storage::ensure_within_root,
  state::AppState,
};

pub fn create_trash_router() -> Router<AppState> {
  Router::<AppState>::new()
    .route("/", get(list_trash).delete(empty_trash))
    .route("/{id}", delete(purge_trash_item))
    .route("/{id}/restore", post(restore_trash_item))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreTrashResponse {
  pub restored_path: String,
}

/// 把文件或文件夹移入 `<storage_root>/.storkitty/trash/<id>` 并在数据库中登记元数据
pub async fn move_to_trash(
  state: &AppState,
  storage: &StorageDatabase,
  root: &Path,
  target: &Path,
) -> Result<(), AppError> {
  let meta = fs::symlink_metadata(target)
    .await
    .map_err(|_| AppError::new("目标不存在"))?;
  let rel = target
    .strip_prefix(root)
    .map_err(|_| AppError::new("路径不在存储目录内"))?;
  let original_rel_path = rel
    .components()
    .filter_map(|c| c.as_os_str().to_str())
    .collect::<Vec<_>>()
    .join("/");
  let name = target
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or_else(|| AppError::new("无效的文件名"))?
    .to_string();

  let id = Uuid::new_v4().to_string();
  let trash_dir = root.join(".storkitty").join("trash");
  fs::create_dir_all(&trash_dir).await?;
  let trash_dest = trash_dir.join(&id);

  fs::rename(target, &trash_dest).await?;

  let item = TrashItem {
    id: id.clone(),
    storage_path: storage.path.clone(),
    original_rel_path,
    name,
    is_dir: meta.is_dir(),
    size: if meta.is_file() { meta.len() } else { 0 },
    trash_rel_path: id,
    deleted_at: String::new(),
  };

  let conn = state.conn.lock().await;
  if let Err(err) = db::trash::insert_trash_item(&conn, &item) {
    // 写库失败时尝试还原，避免文件凭空消失
    let _ = fs::rename(&trash_dest, target).await;
    return Err(err.into());
  }

  Ok(())
}

async fn list_trash(State(state): State<AppState>) -> Result<Json<Vec<TrashItem>>, AppError> {
  let conn = state.conn.lock().await;
  let items = db::trash::list_trash_items(&conn)?;
  Ok(Json(items))
}

fn free_restore_path(parent: &Path, name: &str, is_dir: bool) -> PathBuf {
  let direct = parent.join(name);
  if !direct.exists() {
    return direct;
  }
  let (stem, ext) = match name.rfind('.') {
    Some(i) if !is_dir && i > 0 => name.split_at(i),
    _ => (name, ""),
  };
  (1..)
    .map(|n| parent.join(format!("{stem} ({n}){ext}")))
    .find(|candidate| !candidate.exists())
    .unwrap_or_else(|| parent.join(format!("{stem}_{}{ext}", Uuid::new_v4())))
}

async fn restore_trash_item(
  State(state): State<AppState>,
  UrlPath(id): UrlPath<String>,
) -> Result<Json<RestoreTrashResponse>, AppError> {
  let (item, storage) = {
    let conn = state.conn.lock().await;
    let item = db::trash::get_trash_item(&conn, &id)?
      .ok_or_else(|| AppError::new("回收站项目不存在"))?;
    let storage = db::storage::get_storage_by_path(&conn, &item.storage_path)
      .context("所属存储不存在，无法还原")?;
    (item, storage)
  };

  let root = PathBuf::from(&storage.local_path);
  let trash_src = root
    .join(".storkitty")
    .join("trash")
    .join(&item.trash_rel_path);
  if !trash_src.exists() {
    let conn = state.conn.lock().await;
    let _ = db::trash::delete_trash_item(&conn, &id);
    return Err(AppError::new("回收站文件已丢失，已清理无效记录"));
  }

  let original_target = root.join(&item.original_rel_path);
  ensure_within_root(&root, &original_target)?;
  let parent = original_target.parent().unwrap_or(&root);
  fs::create_dir_all(parent).await?;

  let final_target = free_restore_path(parent, &item.name, item.is_dir);
  ensure_within_root(&root, &final_target)?;
  fs::rename(&trash_src, &final_target).await?;

  {
    let conn = state.conn.lock().await;
    db::trash::delete_trash_item(&conn, &id)?;
  }

  let restored_rel = final_target
    .strip_prefix(&root)
    .ok()
    .map(|p| p.to_string_lossy().into_owned())
    .unwrap_or(item.original_rel_path);

  Ok(Json(RestoreTrashResponse {
    restored_path: format!("{}/{}", item.storage_path, restored_rel),
  }))
}

async fn remove_disk_entry(path: &Path) -> Result<(), AppError> {
  let Ok(meta) = fs::symlink_metadata(path).await else {
    return Ok(());
  };
  if meta.is_dir() {
    fs::remove_dir_all(path).await?;
  } else {
    fs::remove_file(path).await?;
  }
  Ok(())
}

async fn purge_trash_item(
  State(state): State<AppState>,
  UrlPath(id): UrlPath<String>,
) -> Result<(), AppError> {
  let (item, local_root) = {
    let conn = state.conn.lock().await;
    let item = db::trash::get_trash_item(&conn, &id)?
      .ok_or_else(|| AppError::new("回收站项目不存在"))?;
    let local_root = db::storage::get_storage_by_path(&conn, &item.storage_path)
      .ok()
      .map(|s| PathBuf::from(s.local_path));
    (item, local_root)
  };

  if let Some(root) = local_root {
    let trash_path = root
      .join(".storkitty")
      .join("trash")
      .join(&item.trash_rel_path);
    remove_disk_entry(&trash_path).await?;
  }

  let conn = state.conn.lock().await;
  db::trash::delete_trash_item(&conn, &id)?;
  Ok(())
}

async fn empty_trash(State(state): State<AppState>) -> Result<(), AppError> {
  let (items, storage_roots) = {
    let conn = state.conn.lock().await;
    let items = db::trash::list_trash_items(&conn)?;
    let storages = db::storage::get_all_storage(&conn)?;
    let map: std::collections::HashMap<String, PathBuf> = storages
      .into_iter()
      .map(|s| (s.path, PathBuf::from(s.local_path)))
      .collect();
    (items, map)
  };

  for item in items {
    if let Some(root) = storage_roots.get(&item.storage_path) {
      let trash_path = root
        .join(".storkitty")
        .join("trash")
        .join(&item.trash_rel_path);
      if let Err(err) = remove_disk_entry(&trash_path).await {
        log::warn!("清理回收站条目 {} 失败: {:?}", item.id, err);
      }
    }
  }

  let conn = state.conn.lock().await;
  db::trash::clear_trash_items(&conn)?;
  Ok(())
}
