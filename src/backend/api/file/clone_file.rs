use std::path::Path;

use chrono::Utc;
use tokio::fs;

use crate::backend::{error::AppError, extractor::storage::StoragePath};

fn build_cloned_file_name(path: &Path, timestamp: &str) -> String {
  let stem = path
    .file_stem()
    .map(|s| s.to_string_lossy().into_owned())
    .unwrap_or_default();
  match path.extension().and_then(|e| e.to_str()) {
    Some(ext) if !ext.is_empty() => format!("{stem}_{timestamp}.{ext}"),
    _ => format!("{stem}_{timestamp}"),
  }
}

pub async fn clone_file(StoragePath(local_path): StoragePath) -> Result<(), AppError> {
  let local_path = local_path.get_path();
  if !local_path.exists() {
    return Err(AppError::new("文件不存在"));
  }
  if !local_path.is_file() {
    return Err(AppError::new("不是文件"));
  }

  let ts = Utc::now().format("%Y%m%d%H%M%S").to_string();
  let new_file_name = build_cloned_file_name(&local_path, &ts);
  let new_file_path = local_path.with_file_name(new_file_name);
  if new_file_path.exists() {
    return Err(AppError::new("文件已存在"));
  }
  fs::copy(&local_path, &new_file_path).await?;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn clone_file_name_uses_stem_and_handles_no_extension() {
    assert_eq!(
      build_cloned_file_name(Path::new("/tmp/foo.txt"), "20270101120000"),
      "foo_20270101120000.txt"
    );
    assert_eq!(
      build_cloned_file_name(Path::new("/tmp/archive.tar.gz"), "20270101120000"),
      "archive.tar_20270101120000.gz"
    );
    assert_eq!(
      build_cloned_file_name(Path::new("/tmp/Makefile"), "20270101120000"),
      "Makefile_20270101120000"
    );
  }
}
