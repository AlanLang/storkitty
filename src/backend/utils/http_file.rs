use std::{
  io::SeekFrom,
  path::Path,
  time::{SystemTime, UNIX_EPOCH},
};

use anyhow::Context;
use axum::{
  body::Body,
  http::{
    HeaderMap, StatusCode,
    header::{
      ACCEPT_RANGES, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE,
      CONTENT_SECURITY_POLICY, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RANGE,
    },
  },
  response::Response,
};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::backend::error::AppError;

pub struct ServeFileOptions<'a> {
  pub content_type: &'a str,
  pub disposition: &'a str,
  pub cache_control: &'a str,
  pub csp: Option<&'a str>,
}

/// 生成 RFC 5987 兼容的 Content-Disposition，中文及特殊字符文件名在各浏览器中均可正常展示
pub fn content_disposition(disposition: &str, file_name: &str) -> String {
  let fallback: String = file_name
    .chars()
    .map(|c| {
      if c.is_ascii() && !c.is_ascii_control() && c != '"' && c != '\\' {
        c
      } else {
        '_'
      }
    })
    .collect();
  format!(
    "{disposition}; filename=\"{fallback}\"; filename*=UTF-8''{}",
    urlencoding::encode(file_name)
  )
}

fn build_etag(file_size: u64, modified: SystemTime) -> String {
  let dur = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
  format!("\"{:x}-{:x}-{:x}\"", file_size, dur.as_secs(), dur.subsec_nanos())
}

fn etag_matches(if_none_match: &str, etag: &str) -> bool {
  if_none_match
    .split(',')
    .map(str::trim)
    .any(|candidate| candidate == "*" || candidate == etag || candidate.strip_prefix("W/") == Some(etag))
}

/// 解析单个字节范围 `bytes=start-end`、`bytes=start-`、`bytes=-suffix`
pub fn parse_byte_range(header: &str, file_size: u64) -> Option<Result<(u64, u64), ()>> {
  let spec = header.trim().strip_prefix("bytes=")?;
  // 多段范围回退为完整响应
  if spec.contains(',') {
    return None;
  }
  let (start_str, end_str) = spec.split_once('-')?;
  let start_str = start_str.trim();
  let end_str = end_str.trim();

  if file_size == 0 {
    return Some(Err(()));
  }

  if start_str.is_empty() {
    let suffix: u64 = match end_str.parse() {
      Ok(v) if v > 0 => v,
      _ => return Some(Err(())),
    };
    let start = file_size.saturating_sub(suffix);
    return Some(Ok((start, file_size - 1)));
  }

  let start: u64 = match start_str.parse() {
    Ok(v) => v,
    Err(_) => return Some(Err(())),
  };
  if start >= file_size {
    return Some(Err(()));
  }

  let end = if end_str.is_empty() {
    file_size - 1
  } else {
    match end_str.parse::<u64>() {
      Ok(v) if v >= start => v.min(file_size - 1),
      _ => return Some(Err(())),
    }
  };

  Some(Ok((start, end)))
}

/// 流式返回本地文件，支持 ETag 协商缓存、HTTP Range（206 断点续传/音视频拖动）与 RFC 5987 文件名
pub async fn serve_file(
  file_path: &Path,
  headers: &HeaderMap,
  opts: ServeFileOptions<'_>,
) -> Result<Response, AppError> {
  let mut file = tokio::fs::File::open(file_path)
    .await
    .context("无法打开文件")?;
  let metadata = file.metadata().await.context("无法获取文件元数据")?;
  let file_size = metadata.len();
  let modified = metadata.modified().unwrap_or(UNIX_EPOCH);
  let etag = build_etag(file_size, modified);

  let file_name = file_path
    .file_name()
    .and_then(|name| name.to_str())
    .unwrap_or("file");

  if let Some(inm) = headers.get(IF_NONE_MATCH).and_then(|v| v.to_str().ok())
    && etag_matches(inm, &etag)
  {
    let mut builder = Response::builder()
      .status(StatusCode::NOT_MODIFIED)
      .header(ETAG, &etag)
      .header(CACHE_CONTROL, opts.cache_control)
      .header(ACCEPT_RANGES, "bytes");
    if let Some(csp) = opts.csp {
      builder = builder.header(CONTENT_SECURITY_POLICY, csp);
    }
    return Ok(builder.body(Body::empty()).context("无法构建响应")?);
  }

  let disposition = content_disposition(opts.disposition, file_name);

  if let Some(range_raw) = headers.get(RANGE).and_then(|v| v.to_str().ok())
    && let Some(parsed) = parse_byte_range(range_raw, file_size)
  {
    match parsed {
      Ok((start, end)) => {
        let length = end - start + 1;
        file.seek(SeekFrom::Start(start)).await.context("文件定位失败")?;
        let limited = file.take(length);
        let body = Body::from_stream(ReaderStream::new(limited));
        let mut builder = Response::builder()
          .status(StatusCode::PARTIAL_CONTENT)
          .header(CONTENT_TYPE, opts.content_type)
          .header(CONTENT_DISPOSITION, disposition)
          .header(CONTENT_LENGTH, length.to_string())
          .header(CONTENT_RANGE, format!("bytes {start}-{end}/{file_size}"))
          .header(ACCEPT_RANGES, "bytes")
          .header(ETAG, &etag)
          .header(CACHE_CONTROL, opts.cache_control);
        if let Some(csp) = opts.csp {
          builder = builder.header(CONTENT_SECURITY_POLICY, csp);
        }
        return Ok(builder.body(body).context("无法构建响应")?);
      }
      Err(()) => {
        return Ok(
          Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(CONTENT_RANGE, format!("bytes */{file_size}"))
            .header(ACCEPT_RANGES, "bytes")
            .body(Body::empty())
            .context("无法构建响应")?,
        );
      }
    }
  }

  let body = Body::from_stream(ReaderStream::new(file));
  let mut builder = Response::builder()
    .status(StatusCode::OK)
    .header(CONTENT_TYPE, opts.content_type)
    .header(CONTENT_DISPOSITION, disposition)
    .header(CONTENT_LENGTH, file_size.to_string())
    .header(ACCEPT_RANGES, "bytes")
    .header(ETAG, &etag)
    .header(CACHE_CONTROL, opts.cache_control);
  if let Some(csp) = opts.csp {
    builder = builder.header(CONTENT_SECURITY_POLICY, csp);
  }
  Ok(builder.body(body).context("无法构建响应")?)
}

#[cfg(test)]
mod tests {
  use super::*;
  use axum::http::HeaderValue;
  use uuid::Uuid;

  #[test]
  fn parse_byte_range_handles_standard_cases() {
    assert_eq!(parse_byte_range("bytes=0-9", 100), Some(Ok((0, 9))));
    assert_eq!(parse_byte_range("bytes=50-", 100), Some(Ok((50, 99))));
    assert_eq!(parse_byte_range("bytes=-20", 100), Some(Ok((80, 99))));
    assert_eq!(parse_byte_range("bytes=0-500", 100), Some(Ok((0, 99))));
    assert_eq!(parse_byte_range("bytes=100-110", 100), Some(Err(())));
    assert_eq!(parse_byte_range("bytes=20-10", 100), Some(Err(())));
    assert_eq!(parse_byte_range("bytes=0-0", 0), Some(Err(())));
    assert_eq!(parse_byte_range("bytes=0-1,2-3", 100), None);
  }

  #[test]
  fn content_disposition_encodes_unicode_and_quotes() {
    let header = content_disposition("attachment", "测试\"文件?.txt");
    assert!(header.starts_with("attachment; filename=\"_____?.txt\"; filename*=UTF-8''"));
    assert!(header.contains("%E6%B5%8B%E8%AF%95"));
  }

  #[tokio::test]
  async fn serve_file_supports_range_etag_and_csp() {
    let path = std::env::temp_dir().join(format!("storkitty-range-{}.html", Uuid::new_v4()));
    tokio::fs::write(&path, b"0123456789").await.unwrap();

    let opts = ServeFileOptions {
      content_type: "text/html; charset=utf-8",
      disposition: "inline",
      cache_control: "no-cache",
      csp: Some("sandbox allow-scripts"),
    };

    // 1. 完整请求 -> 200 + ETag + CSP
    let resp = serve_file(&path, &HeaderMap::new(), opts).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers().get(ACCEPT_RANGES).unwrap(), "bytes");
    assert_eq!(
      resp.headers().get(CONTENT_SECURITY_POLICY).unwrap(),
      "sandbox allow-scripts"
    );
    let etag = resp.headers().get(ETAG).unwrap().to_str().unwrap().to_string();

    // 2. If-None-Match 命中 -> 304
    let mut inm_headers = HeaderMap::new();
    inm_headers.insert(IF_NONE_MATCH, HeaderValue::from_str(&etag).unwrap());
    let resp_304 = serve_file(
      &path,
      &inm_headers,
      ServeFileOptions {
        content_type: "text/html; charset=utf-8",
        disposition: "inline",
        cache_control: "no-cache",
        csp: None,
      },
    )
    .await
    .unwrap();
    assert_eq!(resp_304.status(), StatusCode::NOT_MODIFIED);

    // 3. Range 请求 -> 206 + 部分字节
    let mut range_headers = HeaderMap::new();
    range_headers.insert(RANGE, HeaderValue::from_static("bytes=2-5"));
    let resp_206 = serve_file(
      &path,
      &range_headers,
      ServeFileOptions {
        content_type: "application/octet-stream",
        disposition: "attachment",
        cache_control: "no-cache",
        csp: None,
      },
    )
    .await
    .unwrap();
    assert_eq!(resp_206.status(), StatusCode::PARTIAL_CONTENT);
    assert_eq!(resp_206.headers().get(CONTENT_RANGE).unwrap(), "bytes 2-5/10");
    let bytes = axum::body::to_bytes(resp_206.into_body(), usize::MAX)
      .await
      .unwrap();
    assert_eq!(&bytes[..], b"2345");

    // 4. 越界 Range -> 416
    let mut bad_range = HeaderMap::new();
    bad_range.insert(RANGE, HeaderValue::from_static("bytes=50-60"));
    let resp_416 = serve_file(
      &path,
      &bad_range,
      ServeFileOptions {
        content_type: "application/octet-stream",
        disposition: "attachment",
        cache_control: "no-cache",
        csp: None,
      },
    )
    .await
    .unwrap();
    assert_eq!(resp_416.status(), StatusCode::RANGE_NOT_SATISFIABLE);

    let _ = tokio::fs::remove_file(&path).await;
  }
}
