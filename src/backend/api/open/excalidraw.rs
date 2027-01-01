use std::path::Path;

use askama::Template;
use axum::{
  body::Body,
  http::{StatusCode, header::CONTENT_TYPE},
  response::Response,
};

use crate::backend::error::AppError;

#[derive(Template)]
#[template(path = "excalidraw.html.askama")]
struct IndexTemplate<'a> {
  title: &'a str,
  data: &'a str,
}

pub fn is_excalidraw_file(path: &Path) -> bool {
  path
    .extension()
    .and_then(|ext| ext.to_str())
    .map(|ext| ext.to_lowercase())
    == Some("excalidraw".to_string())
}

/// 校验并安全转义嵌入 `<script>` 中的 JSON，阻止 `</script>` 及行分隔符注入
fn sanitize_inline_json(raw: &str) -> Result<String, AppError> {
  let trimmed = raw.trim();
  let json_text = if trimmed.is_empty() {
    "{}".to_string()
  } else {
    serde_json::from_str::<serde_json::Value>(trimmed)
      .map_err(|_| AppError::new("Excalidraw 文件不是合法的 JSON"))?;
    trimmed.to_string()
  };
  Ok(
    json_text
      .replace('<', "\\u003c")
      .replace('>', "\\u003e")
      .replace('\u{2028}', "\\u2028")
      .replace('\u{2029}', "\\u2029"),
  )
}

pub async fn open_excalidraw_file(path: &Path) -> Result<axum::response::Response, AppError> {
  let content = tokio::fs::read_to_string(path).await.map_err(|e| {
    log::error!("Failed to read excalidraw file: {}", e);
    AppError::new("Failed to read excalidraw file")
  })?;
  let safe_json = sanitize_inline_json(&content)?;

  let template = IndexTemplate {
    title: "Excalidraw",
    data: &safe_json,
  };
  let html = template.render().map_err(|e| {
    log::error!("Failed to render excalidraw template: {}", e);
    AppError::new("Failed to render excalidraw template")
  })?;
  Ok(
    Response::builder()
      .status(StatusCode::OK)
      .header(CONTENT_TYPE, "text/html; charset=utf-8")
      .body(Body::from(html))
      .unwrap(),
  )
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::env;
  use uuid::Uuid;

  #[tokio::test]
  async fn test_open_excalidraw_file() {
    // Create a temporary file with some JSON content
    let mut path = env::temp_dir();
    path.push(format!("{}.excalidraw", Uuid::new_v4()));

    let json_content =
      r#"{"type": "excalidraw", "version": 2, "source": "https://excalidraw.com"}"#;
    tokio::fs::write(&path, json_content).await.unwrap();

    // Call the function
    let result = open_excalidraw_file(&path).await;

    // Clean up
    let _ = tokio::fs::remove_file(&path).await;

    let response = result.map_err(|_| "failed").unwrap();

    // Check status code
    assert_eq!(response.status(), StatusCode::OK);

    // Check content type
    assert_eq!(
      response.headers().get(CONTENT_TYPE).unwrap(),
      "text/html; charset=utf-8"
    );

    // Read body
    let body_bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
      .await
      .unwrap();
    let body_str = String::from_utf8(body_bytes.to_vec()).unwrap();

    // Verify the JSON content is injected
    assert!(body_str.contains(json_content));
  }

  #[test]
  fn sanitize_inline_json_neutralizes_script_breakout() {
    let payload = r#"{"text":"</script><script>alert(1)</script>"}"#;
    let sanitized = sanitize_inline_json(payload).unwrap();
    assert!(!sanitized.contains("</script>"));
    assert!(sanitized.contains("\\u003c/script\\u003e"));
    assert!(sanitize_inline_json("not json").is_err());
    assert_eq!(sanitize_inline_json("   ").unwrap(), "{}");
  }
}
