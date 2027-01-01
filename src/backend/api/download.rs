use crate::backend::{
  error::AppError,
  extractor::storage::StoragePath,
  utils::http_file::{ServeFileOptions, serve_file},
};
use axum::http::HeaderMap;

pub async fn download_file(
  StoragePath(path): StoragePath,
  headers: HeaderMap,
) -> Result<axum::response::Response, AppError> {
  let path = path.get_path();
  if !path.exists() || !path.is_file() {
    log::error!("File not found: {:?}", path);
    return Err(AppError::new("File not found"));
  }
  serve_file(
    &path,
    &headers,
    ServeFileOptions {
      content_type: "application/octet-stream",
      disposition: "attachment",
      cache_control: "no-cache",
      csp: None,
    },
  )
  .await
}
