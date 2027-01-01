use std::{path::PathBuf, time::SystemTime};

use anyhow::Context;
use axum::{Json, extract::Query};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::backend::{
  api::file::list::FileType, error::AppError, extractor::storage::StoragePath, utils,
};

const DEFAULT_LIMIT: usize = 100;
const MAX_LIMIT: usize = 200;

#[derive(Deserialize)]
pub struct SearchQuery {
  pub q: String,
  pub limit: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileInfo {
  pub name: String,
  /// 相对于当前搜索目录的父级子路径（根目录结果为空字符串）
  pub parent_path: String,
  pub file_type: FileType,
  pub size: Option<u64>,
  pub modified: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
  pub files: Vec<SearchFileInfo>,
  pub truncated: bool,
}

pub async fn search_files(
  StoragePath(local_path): StoragePath,
  Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, AppError> {
  let needle = query.q.trim().to_lowercase();
  if needle.is_empty() {
    return Ok(Json(SearchResponse {
      files: Vec::new(),
      truncated: false,
    }));
  }
  let limit = query.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
  let root = local_path.get_path();

  let response = tokio::task::spawn_blocking(move || search_in_dir(&root, &needle, limit))
    .await
    .context("搜索任务失败")??;

  Ok(Json(response))
}

fn search_in_dir(
  root: &PathBuf,
  needle: &str,
  limit: usize,
) -> Result<SearchResponse, AppError> {
  if !root.is_dir() {
    return Err(AppError::new("目标目录不存在"));
  }

  let mut files = Vec::new();
  let mut truncated = false;

  let walker = WalkDir::new(root)
    .min_depth(1)
    .follow_links(false)
    .into_iter()
    .filter_entry(|entry| {
      entry
        .file_name()
        .to_str()
        .is_some_and(|name| !utils::file::is_system_file(name))
    });

  for entry in walker.flatten() {
    let Some(name) = entry.file_name().to_str() else {
      continue;
    };
    if !name.to_lowercase().contains(needle) {
      continue;
    }
    if files.len() >= limit {
      truncated = true;
      break;
    }
    let Ok(metadata) = entry.metadata() else {
      continue;
    };
    let Ok(rel) = entry.path().strip_prefix(root) else {
      continue;
    };
    let parent_path = rel
      .parent()
      .map(|p| {
        p.components()
          .filter_map(|c| c.as_os_str().to_str())
          .collect::<Vec<_>>()
          .join("/")
      })
      .unwrap_or_default();

    let (file_type, size) = if metadata.is_dir() {
      (FileType::Folder, None)
    } else {
      (FileType::File, Some(metadata.len()))
    };
    let modified =
      utils::time::format_modified_time(metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH));

    files.push(SearchFileInfo {
      name: name.to_string(),
      parent_path,
      file_type,
      size,
      modified,
    });
  }

  files.sort_by(|a, b| match (&a.file_type, &b.file_type) {
    (FileType::Folder, FileType::File) => std::cmp::Ordering::Less,
    (FileType::File, FileType::Folder) => std::cmp::Ordering::Greater,
    _ => a
      .parent_path
      .to_lowercase()
      .cmp(&b.parent_path.to_lowercase())
      .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase())),
  });

  Ok(SearchResponse { files, truncated })
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn search_in_dir_recurses_and_skips_system_dirs() {
    let dir = std::env::temp_dir().join(format!("storkitty-search-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(dir.join("docs/2027")).unwrap();
    std::fs::create_dir_all(dir.join(".storkitty/hidden")).unwrap();
    std::fs::write(dir.join("docs/2027/report.md"), "hi").unwrap();
    std::fs::write(dir.join(".storkitty/hidden/report.md"), "secret").unwrap();

    let res = search_in_dir(&dir, "report", 50).unwrap();
    assert!(!res.truncated);
    assert_eq!(res.files.len(), 1);
    assert_eq!(res.files[0].name, "report.md");
    assert_eq!(res.files[0].parent_path, "docs/2027");

    let _ = std::fs::remove_dir_all(&dir);
  }
}
