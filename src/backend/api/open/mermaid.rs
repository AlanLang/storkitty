use std::path::Path;

use askama::Template;
use axum::{
  body::Body,
  http::{StatusCode, header::CONTENT_TYPE},
  response::Response,
};

use crate::backend::error::AppError;

#[derive(Template)]
#[template(path = "mermaid.html.askama")]
struct IndexTemplate<'a> {
  title: &'a str,
  data: &'a str,
}

pub fn is_mermaid_file(path: &Path) -> bool {
  path
    .extension()
    .and_then(|ext| ext.to_str())
    .map(|ext| ext.to_lowercase())
    == Some("mermaid".to_string())
}

pub async fn open_mermaid_file(path: &Path) -> Result<axum::response::Response, AppError> {
  let content = tokio::fs::read_to_string(path).await.map_err(|e| {
    log::error!("Failed to read mermaid file: {}", e);
    AppError::new("Failed to read mermaid file")
  })?;

  let template = IndexTemplate {
    title: path
      .file_name()
      .unwrap_or_default()
      .to_str()
      .unwrap_or("mermaid"),
    data: &content,
  };
  let html = template.render().map_err(|e| {
    log::error!("Failed to render mermaid template: {}", e);
    AppError::new("Failed to render mermaid template")
  })?;
  Ok(
    Response::builder()
      .status(StatusCode::OK)
      .header(CONTENT_TYPE, "text/html; charset=utf-8")
      .body(Body::from(html))
      .unwrap(),
  )
}
