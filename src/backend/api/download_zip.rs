//! 多选批量下载：把选中的文件 / 文件夹边打包边以 zip 流式返回。
//!
//! 浏览器的下载只能通过链接跳转发起，带不上 Authorization 头，所以分两步：
//! 1. 已登录的前端 POST `/api/file/download-zip/{*path}` 提交要下载的条目，换一张短期票据；
//! 2. 用 `/download-zip/{token}` 链接触发浏览器下载，凭票据拿到 zip。
//!
//! 单文件下载 `/download` 是公开的，但打包整个文件夹会暴露文件夹里的全部内容，
//! 所以这里要求先登录换票据。

use std::{
  collections::HashSet,
  io::{self, Write},
  path::Path,
  time::{Duration, Instant},
};

use anyhow::Context;
use axum::{
  Json,
  body::{Body, Bytes},
  extract::{Path as UrlPath, State},
  http::{StatusCode, header::CONTENT_DISPOSITION},
  response::Response,
};
use chrono::{Datelike, Timelike};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::backend::{
  error::AppError,
  extractor::storage::StoragePath,
  state::{AppState, DownloadTicket},
};

/// 票据有效期：前端拿到后立即跳转下载，留足余量即可
const TICKET_TTL: Duration = Duration::from_secs(5 * 60);
/// 攒够这么多字节再发给客户端，避免每次小写入都发一个分片
const CHUNK_SIZE: usize = 256 * 1024;

#[derive(Deserialize)]
pub struct CreateZipTicketDto {
  names: Vec<String>,
}

#[derive(Serialize)]
pub struct CreateZipTicketResponse {
  token: String,
}

/// 条目名只能是当前文件夹下的直接子项
fn is_plain_name(name: &str) -> bool {
  !name.is_empty()
    && name != "."
    && name != ".."
    && !name.contains('/')
    && !name.contains('\\')
    && !name.contains('\0')
}

#[axum::debug_handler(state = AppState)]
pub async fn create_zip_ticket(
  State(state): State<AppState>,
  StoragePath(dir): StoragePath,
  Json(dto): Json<CreateZipTicketDto>,
) -> Result<Json<CreateZipTicketResponse>, AppError> {
  let dir = dir.get_path();
  if !dir.is_dir() {
    return Err(AppError::new("文件夹不存在"));
  }

  let mut seen = HashSet::new();
  let names: Vec<String> = dto
    .names
    .into_iter()
    .filter(|n| seen.insert(n.clone()))
    .collect();
  if names.is_empty() {
    return Err(AppError::new("没有选择要下载的项目"));
  }
  for name in &names {
    if !is_plain_name(name) {
      return Err(AppError::new("文件名不合法"));
    }
    if !dir.join(name).exists() {
      return Err(AppError::new(&format!("「{}」不存在", name)));
    }
  }

  // 只选了一项时用它的名字，否则用所在文件夹的名字
  let base = if names.len() == 1 {
    names[0].clone()
  } else {
    dir
      .file_name()
      .and_then(|n| n.to_str())
      .unwrap_or("download")
      .to_string()
  };
  let zip_name = format!("{}.zip", base);

  let token = Uuid::new_v4().to_string();
  let mut tickets = state.download_tickets.lock().await;
  tickets.retain(|_, t| t.created_at.elapsed() <= TICKET_TTL);
  tickets.insert(
    token.clone(),
    DownloadTicket {
      dir,
      names,
      zip_name,
      created_at: Instant::now(),
    },
  );

  Ok(Json(CreateZipTicketResponse { token }))
}

pub async fn download_zip(
  State(state): State<AppState>,
  UrlPath(token): UrlPath<String>,
) -> Result<Response, AppError> {
  let ticket = {
    let tickets = state.download_tickets.lock().await;
    match tickets.get(&token) {
      Some(t) if t.created_at.elapsed() <= TICKET_TTL => {
        (t.dir.clone(), t.names.clone(), t.zip_name.clone())
      }
      _ => {
        return Ok(
          Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header("Content-Type", "text/plain; charset=utf-8")
            .body(Body::from("下载链接已失效，请回到页面重新下载"))
            .context("Failed to build response")?,
        );
      }
    }
  };
  let (dir, names, zip_name) = ticket;

  let (tx, mut rx) = mpsc::channel::<io::Result<Bytes>>(8);
  tokio::task::spawn_blocking(move || {
    let error_tx = tx.clone();
    let writer = ChannelWriter {
      tx,
      buf: Vec::with_capacity(CHUNK_SIZE),
    };
    if let Err(e) = write_zip(writer, &dir, &names) {
      // 客户端中途取消时写入会失败，这时不用再报错
      if e.kind() != io::ErrorKind::BrokenPipe {
        log::error!("打包下载失败 {:?}: {}", dir, e);
        // 让响应体以错误结束，浏览器会把下载标记为失败，而不是留下一个残缺的 zip
        let _ = error_tx.blocking_send(Err(e));
      }
    }
  });

  let stream = futures_util::stream::poll_fn(move |cx| rx.poll_recv(cx));
  let response = Response::builder()
    .status(StatusCode::OK)
    .header("Content-Type", "application/zip")
    .header(CONTENT_DISPOSITION, content_disposition(&zip_name))
    .header("Cache-Control", "no-cache")
    .body(Body::from_stream(stream))
    .context("Failed to build response")?;
  Ok(response)
}

/// 同时给出 ASCII 的 filename 和 UTF-8 的 filename*，中文文件名在各浏览器都能正确显示
fn content_disposition(file_name: &str) -> String {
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
    "attachment; filename=\"{}\"; filename*=UTF-8''{}",
    fallback,
    urlencoding::encode(file_name)
  )
}

fn zip_err(e: zip::result::ZipError) -> io::Error {
  match e {
    zip::result::ZipError::Io(e) => e,
    e => io::Error::other(e),
  }
}

fn write_zip(writer: ChannelWriter, dir: &Path, names: &[String]) -> io::Result<()> {
  let mut zip = zip::ZipWriter::new_stream(writer);
  // 用最快的压缩级别：下载时瓶颈通常在网络，图片视频等也基本压不动
  let base_options = zip::write::SimpleFileOptions::default()
    .compression_method(zip::CompressionMethod::Deflated)
    .compression_level(Some(1));

  for name in names {
    let root = dir.join(name);
    if root.is_file() {
      add_file(&mut zip, &root, name, base_options)?;
      continue;
    }
    for entry in walkdir::WalkDir::new(&root).sort_by_file_name() {
      let entry = entry.map_err(io::Error::other)?;
      let path = entry.path();
      let relative = path.strip_prefix(&root).map_err(io::Error::other)?;
      // zip 里统一用 / 分隔，并以所选文件夹名开头
      let mut entry_name = name.clone();
      for part in relative.components() {
        entry_name.push('/');
        entry_name.push_str(
          part
            .as_os_str()
            .to_str()
            .ok_or_else(|| io::Error::other(format!("路径包含无效字符: {:?}", path)))?,
        );
      }
      if path.is_dir() {
        add_empty_dir(&mut zip, path, &entry_name, base_options)?;
      } else if path.is_file() {
        add_file(&mut zip, path, &entry_name, base_options)?;
      }
    }
  }

  let mut writer = zip.finish().map_err(zip_err)?.into_inner();
  writer.flush()
}

fn add_file(
  zip: &mut zip::ZipWriter<zip::write::StreamWriter<ChannelWriter>>,
  path: &Path,
  entry_name: &str,
  options: zip::write::SimpleFileOptions,
) -> io::Result<()> {
  let mut file = std::fs::File::open(path)?;
  let size = file.metadata()?.len();
  // 超过 4GB 的文件需要 zip64
  let options = with_mtime(options, path).large_file(size >= u32::MAX as u64);
  zip.start_file(entry_name, options).map_err(zip_err)?;
  io::copy(&mut file, zip)?;
  Ok(())
}

/// 只给空文件夹写目录条目，有内容的文件夹由其中文件的路径隐含。
///
/// 不用 `add_directory`：流式模式下它写出的条目标记了 data descriptor 却没有真的写，
/// macOS 的「归档实用工具」/ ditto 顺序读取时会因此解压失败。
/// 这里改为写一个空的 Deflated 条目，会正常带上 data descriptor
fn add_empty_dir(
  zip: &mut zip::ZipWriter<zip::write::StreamWriter<ChannelWriter>>,
  path: &Path,
  entry_name: &str,
  options: zip::write::SimpleFileOptions,
) -> io::Result<()> {
  if std::fs::read_dir(path)?.next().is_some() {
    return Ok(());
  }
  let options = with_mtime(options, path).unix_permissions(0o755);
  zip
    .start_file(format!("{}/", entry_name), options)
    .map_err(zip_err)
}

/// 保留文件的修改时间（取不到时用 zip 的默认时间）
fn with_mtime(
  options: zip::write::SimpleFileOptions,
  path: &Path,
) -> zip::write::SimpleFileOptions {
  let Ok(modified) = std::fs::metadata(path).and_then(|m| m.modified()) else {
    return options;
  };
  let t: chrono::DateTime<chrono::Local> = modified.into();
  match zip::DateTime::from_date_and_time(
    t.year().clamp(1980, 2107) as u16,
    t.month() as u8,
    t.day() as u8,
    t.hour() as u8,
    t.minute() as u8,
    t.second() as u8,
  ) {
    Ok(dt) => options.last_modified_time(dt),
    Err(_) => options,
  }
}

/// 把 zip 写出的字节按块发到响应体；客户端断开后写入返回 BrokenPipe，打包随之停止
struct ChannelWriter {
  tx: mpsc::Sender<io::Result<Bytes>>,
  buf: Vec<u8>,
}

impl ChannelWriter {
  fn send_buf(&mut self) -> io::Result<()> {
    if self.buf.is_empty() {
      return Ok(());
    }
    let chunk = std::mem::replace(&mut self.buf, Vec::with_capacity(CHUNK_SIZE));
    self
      .tx
      .blocking_send(Ok(Bytes::from(chunk)))
      .map_err(|_| io::Error::from(io::ErrorKind::BrokenPipe))
  }
}

impl Write for ChannelWriter {
  fn write(&mut self, data: &[u8]) -> io::Result<usize> {
    self.buf.extend_from_slice(data);
    if self.buf.len() >= CHUNK_SIZE {
      self.send_buf()?;
    }
    Ok(data.len())
  }

  fn flush(&mut self) -> io::Result<()> {
    self.send_buf()
  }
}
