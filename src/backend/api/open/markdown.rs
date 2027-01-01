use std::path::Path;

use askama::Template;
use axum::{
  body::Body,
  http::{StatusCode, header::CONTENT_TYPE},
  response::Response,
};

use crate::backend::error::AppError;

#[derive(Template)]
#[template(path = "markdown.html.askama")]
struct IndexTemplate<'a> {
  title: &'a str,
  data: &'a str,
}

pub fn is_markdown_file(path: &Path) -> bool {
  path
    .extension()
    .and_then(|ext| ext.to_str())
    .map(|ext| ext.to_lowercase())
    == Some("md".to_string())
}

pub async fn open_markdown_file(path: &Path) -> Result<axum::response::Response, AppError> {
  let content = tokio::fs::read_to_string(path).await.map_err(|e| {
    log::error!("Failed to read markdown file: {}", e);
    AppError::new("Failed to read markdown file")
  })?;

  let template = IndexTemplate {
    title: path
      .file_name()
      .unwrap_or_default()
      .to_str()
      .unwrap_or("Markdown"),
    data: &content,
  };
  let html = template.render().map_err(|e| {
    log::error!("Failed to render markdown template: {}", e);
    AppError::new("Failed to render markdown template")
  })?;
  Ok(
    Response::builder()
      .status(StatusCode::OK)
      .header(CONTENT_TYPE, "text/html; charset=utf-8")
      .body(Body::from(html))
      .unwrap(),
  )
}
