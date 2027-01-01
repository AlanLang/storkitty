use std::path::{Component, Path as FsPath, PathBuf};

use anyhow::Context;
use axum::{
  body::Body,
  extract::{FromRef, FromRequestParts, Path},
  http::{StatusCode, request::Parts},
  response::Response,
};

use crate::backend::{
  db::{self},
  error::AppError,
  state::AppState,
  utils::{self, path::split_path},
};

// -------------------------------------------
// SafePath
// -------------------------------------------

pub struct SafePath(pub PathBuf);

impl SafePath {
  pub fn new(path: PathBuf) -> Self {
    Self(path)
  }

  /// 安全拼接相对子路径：拒绝绝对路径、前导分隔符、`..`、`.` 及非法控制字符，
  /// 允许系统合法字符（如 `?`、`:`），确保拼接结果不会逃出当前目录。
  pub fn safe_join(&self, input: &str) -> Result<PathBuf, AppError> {
    if input.is_empty() || input.starts_with('/') || input.starts_with('\\') {
      return Err(AppError::new("路径不合法"));
    }
    let mut joined = self.0.clone();
    let mut has_segment = false;
    for segment in input.split('/') {
      if segment.is_empty() || !utils::validate::validate_upload_filename(segment) {
        return Err(AppError::new("路径不合法"));
      }
      if !matches!(
        FsPath::new(segment).components().next(),
        Some(Component::Normal(_))
      ) {
        return Err(AppError::new("路径不合法"));
      }
      joined.push(segment);
      has_segment = true;
    }
    if !has_segment || !joined.starts_with(&self.0) {
      return Err(AppError::new("路径不合法"));
    }
    Ok(joined)
  }

  pub fn get_path(&self) -> PathBuf {
    self.0.clone()
  }
}

/// 校验目标路径（或其最近存在的祖先目录）不会通过符号链接逃出存储根目录
pub fn ensure_within_root(root: &FsPath, target: &FsPath) -> Result<(), AppError> {
  let canonical_root = match std::fs::canonicalize(root) {
    Ok(p) => p,
    Err(_) => return Ok(()),
  };
  let mut cursor = target.to_path_buf();
  loop {
    if let Ok(canonical) = std::fs::canonicalize(&cursor) {
      if !canonical.starts_with(&canonical_root) {
        return Err(AppError::new("存储路径不合法"));
      }
      return Ok(());
    }
    if !cursor.pop() {
      return Err(AppError::new("存储路径不合法"));
    }
  }
}

// -------------------------------------------
// 提取公共逻辑：解析 path + 查库 + 校验
// -------------------------------------------

struct StorageResolved {
  pub root: PathBuf,
  pub full: SafePath,
  pub config: db::storage::StorageDatabase,
}

async fn resolve_storage<S>(parts: &mut Parts, state: &S) -> Result<StorageResolved, Box<Response>>
where
  AppState: FromRef<S>,
  S: Send + Sync,
{
  // 1. 解析 {*path}
  let Path(raw_path) = Path::<String>::from_request_parts(parts, state)
    .await
    .map_err(|err| {
      Box::new(
        Response::builder()
          .status(StatusCode::BAD_REQUEST)
          .body(Body::from(err.to_string()))
          .unwrap(),
      )
    })?;

  if !utils::validate::is_safe_relative_path(&raw_path) {
    return Err(Box::new(
      Response::builder()
        .status(StatusCode::BAD_REQUEST)
        .body(Body::from("存储路径不合法"))
        .unwrap(),
    ));
  }

  // 2. 分割 path: storage_path + relative_path
  let state = AppState::from_ref(state);
  let (storage_path, path) = split_path(&raw_path);

  let storage = {
    let conn = state.conn.lock().await;
    db::storage::get_storage_by_path(&conn, &storage_path)
      .context("存储不存在")
      .map_err(|_| {
        Box::new(
          Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::from("存储不存在"))
            .unwrap(),
        )
      })?
  };

  if storage.disabled {
    return Err(Box::new(
      Response::builder()
        .status(StatusCode::FORBIDDEN)
        .body(Body::from("存储已禁用"))
        .unwrap(),
    ));
  }

  // 3. 拼接真实路径并校验不会通过符号链接越界
  let root_path = PathBuf::from(&storage.local_path);
  let joined = match path {
    Some(rel) if !rel.is_empty() => root_path.join(rel),
    _ => root_path.clone(),
  };
  if ensure_within_root(&root_path, &joined).is_err() {
    return Err(Box::new(
      Response::builder()
        .status(StatusCode::BAD_REQUEST)
        .body(Body::from("存储路径不合法"))
        .unwrap(),
    ));
  }
  let full_path = SafePath::new(joined);

  Ok(StorageResolved {
    root: root_path,
    full: full_path,
    config: storage,
  })
}

// -------------------------------------------
// StoragePath Extractor
// -------------------------------------------

pub struct StoragePath(pub SafePath);

impl<S> FromRequestParts<S> for StoragePath
where
  AppState: FromRef<S>,
  S: Send + Sync,
{
  type Rejection = Response;

  async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
    let resolved = resolve_storage(parts, state).await.map_err(|r| *r)?;
    Ok(Self(resolved.full))
  }
}

// -------------------------------------------
// Storage Extractor
// -------------------------------------------

pub struct Storage {
  pub path: SafePath,
  pub root: PathBuf,
  pub config: db::storage::StorageDatabase,
}

impl<S> FromRequestParts<S> for Storage
where
  AppState: FromRef<S>,
  S: Send + Sync,
{
  type Rejection = Response;

  async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
    let resolved = resolve_storage(parts, state).await.map_err(|r| *r)?;

    Ok(Self {
      path: resolved.full,
      root: resolved.root,
      config: resolved.config,
    })
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn safe_join_blocks_absolute_and_traversal_paths() {
    let base = SafePath::new(PathBuf::from("/tmp/storkitty-root"));
    assert_eq!(
      base.safe_join("hello.txt").unwrap(),
      PathBuf::from("/tmp/storkitty-root/hello.txt")
    );
    assert_eq!(
      base.safe_join("sub/你是谁?.pdf").unwrap(),
      PathBuf::from("/tmp/storkitty-root/sub/你是谁?.pdf")
    );
    for bad in [
      "",
      "/",
      "/etc/passwd",
      "\\windows\\system32",
      "..",
      "../escape",
      "a/../b",
      "a/./b",
      "a//b",
    ] {
      assert!(base.safe_join(bad).is_err(), "{bad:?} 应该被拒绝");
    }
  }

  #[test]
  fn ensure_within_root_allows_children_and_blocks_outside() {
    let dir = std::env::temp_dir().join(format!("storkitty-root-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("sub")).unwrap();
    assert!(ensure_within_root(&dir, &dir.join("sub/new.txt")).is_ok());
    assert!(ensure_within_root(&dir, &std::env::temp_dir()).is_err());
    let _ = std::fs::remove_dir_all(&dir);
  }
}
