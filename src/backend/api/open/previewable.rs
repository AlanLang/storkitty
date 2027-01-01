use std::path::Path;

use axum::http::HeaderMap;

use crate::backend::{
  error::AppError,
  utils::http_file::{ServeFileOptions, serve_file},
};

fn needs_sandbox_csp(content_type: &str) -> bool {
  content_type.starts_with("text/html") || content_type.starts_with("image/svg+xml")
}

/// 获取可在浏览器中直接预览的文件的 MIME 类型
pub fn get_previewable_mime_type(extension: &str) -> Option<&str> {
  match extension {
    // 图片文件
    "jpg" | "jpeg" => Some("image/jpeg"),
    "png" => Some("image/png"),
    "gif" => Some("image/gif"),
    "webp" => Some("image/webp"),
    "svg" => Some("image/svg+xml"),
    "bmp" => Some("image/bmp"),
    "ico" => Some("image/x-icon"),
    "avif" => Some("image/avif"),

    // PDF 文件
    "pdf" => Some("application/pdf"),

    // 视频文件
    "mp4" => Some("video/mp4"),
    "webm" => Some("video/webm"),
    "ogg" | "ogv" => Some("video/ogg"),
    "mov" => Some("video/quicktime"),

    // 音频文件
    "mp3" => Some("audio/mpeg"),
    "wav" => Some("audio/wav"),
    "oga" => Some("audio/ogg"),
    "m4a" => Some("audio/mp4"),
    "aac" => Some("audio/aac"),
    "flac" => Some("audio/flac"),
    "opus" => Some("audio/opus"),

    // 纯文本文件
    "txt" => Some("text/plain; charset=utf-8"),
    "md" => Some("text/markdown; charset=utf-8"),
    "log" => Some("text/plain; charset=utf-8"),
    "csv" => Some("text/csv; charset=utf-8"),
    "d2" => Some("text/plain; charset=utf-8"),

    // 代码文件
    "json" => Some("application/json; charset=utf-8"),
    "xml" => Some("application/xml; charset=utf-8"),
    "html" | "htm" => Some("text/html; charset=utf-8"),
    "css" => Some("text/css; charset=utf-8"),
    "js" | "mjs" => Some("text/javascript; charset=utf-8"),
    "ts" => Some("text/typescript; charset=utf-8"),
    "jsx" => Some("text/jsx; charset=utf-8"),
    "tsx" => Some("text/tsx; charset=utf-8"),
    "yaml" | "yml" => Some("text/yaml; charset=utf-8"),
    "toml" => Some("text/toml; charset=utf-8"),
    "ini" => Some("text/plain; charset=utf-8"),
    "conf" => Some("text/plain; charset=utf-8"),

    // 编程语言源代码
    "py" => Some("text/x-python; charset=utf-8"),
    "rs" => Some("text/x-rust; charset=utf-8"),
    "go" => Some("text/x-go; charset=utf-8"),
    "java" => Some("text/x-java; charset=utf-8"),
    "c" => Some("text/x-c; charset=utf-8"),
    "cpp" | "cc" | "cxx" => Some("text/x-c++; charset=utf-8"),
    "h" | "hpp" => Some("text/x-c++; charset=utf-8"),
    "sh" | "bash" => Some("text/x-shellscript; charset=utf-8"),
    "php" => Some("text/x-php; charset=utf-8"),
    "rb" => Some("text/x-ruby; charset=utf-8"),
    "swift" => Some("text/x-swift; charset=utf-8"),
    "kt" | "kts" => Some("text/x-kotlin; charset=utf-8"),
    "lua" => Some("text/x-lua; charset=utf-8"),
    "r" => Some("text/x-r; charset=utf-8"),
    "sql" => Some("text/x-sql; charset=utf-8"),

    _ => None,
  }
}

/// 打开可在浏览器中预览的文件（支持 Range、ETag 协商缓存与 HTML/SVG 沙箱隔离）
pub async fn open_previewable_file(
  file_path: &Path,
  content_type: &str,
  headers: &HeaderMap,
) -> Result<axum::response::Response, AppError> {
  let csp = needs_sandbox_csp(content_type)
    .then_some("sandbox allow-scripts allow-forms allow-popups allow-modals");
  serve_file(
    file_path,
    headers,
    ServeFileOptions {
      content_type,
      disposition: "inline",
      cache_control: "no-cache",
      csp,
    },
  )
  .await
}
