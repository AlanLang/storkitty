use std::{
  collections::HashMap,
  path::PathBuf,
  sync::Mutex,
  time::{Duration, Instant},
};

use anyhow::Context;
use axum::{
  Json, Router,
  extract::{Path as UrlPath, Query, State},
  http::{HeaderMap, StatusCode},
  middleware,
  response::{IntoResponse, Response},
  routing::{delete, get, post},
};
use lazy_static::lazy_static;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::backend::{
  db::{self, share::ShareRecord},
  error::AppError,
  extractor::{auth::auth_middleware, storage::ensure_within_root},
  state::AppState,
  utils::{
    http_file::{ServeFileOptions, serve_file},
    path::split_path,
    validate::is_safe_relative_path,
  },
};

struct ShareTicket {
  share_token: String,
  created_at: Instant,
}

const SHARE_TICKET_TTL: Duration = Duration::from_secs(5 * 60);

lazy_static! {
  static ref SHARE_TICKETS: Mutex<HashMap<String, ShareTicket>> = Mutex::new(HashMap::new());
}

pub fn create_share_router() -> Router<AppState> {
  let authed = Router::<AppState>::new()
    .route("/", get(list_shares).post(create_share))
    .route("/{token}", delete(revoke_share))
    .layer(middleware::from_fn(auth_middleware));

  let public = Router::<AppState>::new()
    .route("/public/{token}", get(get_public_share))
    .route("/public/{token}/ticket", post(create_share_ticket))
    .route("/public/{token}/download", get(download_shared_file));

  authed.merge(public)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateShareDto {
  /// 完整虚拟路径，例如 `data/docs/report.pdf`
  path: String,
  #[serde(default)]
  password: Option<String>,
  /// 有效期（小时），None 或 0 表示永久
  #[serde(default)]
  expires_in_hours: Option<i64>,
  /// 最大下载次数，None 或 0 表示不限制
  #[serde(default)]
  max_downloads: Option<i64>,
  #[serde(default)]
  note: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareItemDto {
  token: String,
  path: String,
  name: String,
  has_password: bool,
  expires_at: Option<i64>,
  max_downloads: Option<i64>,
  download_count: i64,
  note: String,
  created_at: String,
  expired: bool,
  exhausted: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicShareInfoDto {
  token: String,
  name: String,
  size: u64,
  has_password: bool,
  expires_at: Option<i64>,
  max_downloads: Option<i64>,
  download_count: i64,
  expired: bool,
  exhausted: bool,
}

#[derive(Deserialize)]
struct TicketRequestDto {
  #[serde(default)]
  password: Option<String>,
}

#[derive(Serialize)]
struct TicketResponseDto {
  ticket: String,
}

#[derive(Deserialize)]
struct DownloadQuery {
  ticket: String,
}

fn is_expired(share: &ShareRecord, now: i64) -> bool {
  share.expires_at.is_some_and(|exp| exp <= now)
}

fn is_exhausted(share: &ShareRecord) -> bool {
  share
    .max_downloads
    .is_some_and(|max| share.download_count >= max)
}

async fn resolve_share_file(
  state: &AppState,
  share: &ShareRecord,
) -> Result<PathBuf, AppError> {
  let storage = {
    let conn = state.conn.lock().await;
    db::storage::get_storage_by_path(&conn, &share.storage_path).context("存储不存在")?
  };
  if storage.disabled {
    return Err(AppError::new("所属存储已禁用"));
  }
  let root = PathBuf::from(&storage.local_path);
  let target = root.join(&share.rel_path);
  ensure_within_root(&root, &target)?;
  if !target.is_file() {
    return Err(AppError::new("分享的文件不存在或已被移除"));
  }
  Ok(target)
}

async fn create_share(
  State(state): State<AppState>,
  Json(dto): Json<CreateShareDto>,
) -> Result<Json<ShareItemDto>, AppError> {
  if !is_safe_relative_path(&dto.path) {
    return Err(AppError::new("路径不合法"));
  }
  let (storage_path, rel_opt) = split_path(&dto.path);
  let rel_path = rel_opt
    .filter(|s| !s.is_empty())
    .ok_or_else(|| AppError::new("不能分享存储根目录"))?;

  let storage = {
    let conn = state.conn.lock().await;
    db::storage::get_storage_by_path(&conn, &storage_path).context("存储不存在")?
  };
  if storage.disabled {
    return Err(AppError::new("存储已禁用"));
  }
  let root = PathBuf::from(&storage.local_path);
  let target = root.join(&rel_path);
  ensure_within_root(&root, &target)?;
  if !target.is_file() {
    return Err(AppError::new("当前仅支持为单个文件创建分享链接"));
  }

  let name = target
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or_else(|| AppError::new("无效的文件名"))?
    .to_string();

  let password_clean = dto
    .password
    .map(|p| p.trim().to_string())
    .filter(|p| !p.is_empty());
  let password_hash = if let Some(pwd) = password_clean {
    Some(
      tokio::task::spawn_blocking(move || bcrypt::hash(pwd, bcrypt::DEFAULT_COST))
        .await
        .context("密码加密失败")??,
    )
  } else {
    None
  };

  let now = chrono::Utc::now().timestamp();
  let expires_at = dto
    .expires_in_hours
    .filter(|&h| h > 0)
    .map(|h| now + h.saturating_mul(3600));
  let max_downloads = dto.max_downloads.filter(|&m| m > 0);
  let note = dto.note.trim().chars().take(120).collect::<String>();

  let token = Uuid::new_v4().simple().to_string()[..12].to_string();
  let record = ShareRecord {
    token: token.clone(),
    storage_path: storage_path.clone(),
    rel_path: rel_path.clone(),
    name: name.clone(),
    password_hash: password_hash.clone(),
    expires_at,
    max_downloads,
    download_count: 0,
    note: note.clone(),
    created_at: chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string(),
  };

  {
    let conn = state.conn.lock().await;
    db::share::insert_share(&conn, &record)?;
  }

  Ok(Json(ShareItemDto {
    token,
    path: format!("{storage_path}/{rel_path}"),
    name,
    has_password: password_hash.is_some(),
    expires_at,
    max_downloads,
    download_count: 0,
    note,
    created_at: record.created_at,
    expired: false,
    exhausted: false,
  }))
}

async fn list_shares(State(state): State<AppState>) -> Result<Json<Vec<ShareItemDto>>, AppError> {
  let now = chrono::Utc::now().timestamp();
  let records = {
    let conn = state.conn.lock().await;
    db::share::list_shares(&conn)?
  };
  let list = records
    .into_iter()
    .map(|r| {
      let expired = is_expired(&r, now);
      let exhausted = is_exhausted(&r);
      ShareItemDto {
        token: r.token,
        path: format!("{}/{}", r.storage_path, r.rel_path),
        name: r.name,
        has_password: r.password_hash.is_some(),
        expires_at: r.expires_at,
        max_downloads: r.max_downloads,
        download_count: r.download_count,
        note: r.note,
        created_at: r.created_at,
        expired,
        exhausted,
      }
    })
    .collect();
  Ok(Json(list))
}

async fn revoke_share(
  State(state): State<AppState>,
  UrlPath(token): UrlPath<String>,
) -> Result<StatusCode, AppError> {
  let conn = state.conn.lock().await;
  db::share::delete_share(&conn, &token)?;
  Ok(StatusCode::NO_CONTENT)
}

async fn get_public_share(
  State(state): State<AppState>,
  UrlPath(token): UrlPath<String>,
) -> Result<Response, AppError> {
  let share = {
    let conn = state.conn.lock().await;
    db::share::get_share(&conn, &token)?
  };
  let Some(share) = share else {
    return Ok((StatusCode::NOT_FOUND, "分享链接不存在或已失效").into_response());
  };
  let now = chrono::Utc::now().timestamp();
  let expired = is_expired(&share, now);
  let exhausted = is_exhausted(&share);

  let size = match resolve_share_file(&state, &share).await {
    Ok(file_path) => tokio::fs::metadata(&file_path)
      .await
      .map(|m| m.len())
      .unwrap_or(0),
    Err(_) => {
      return Ok((StatusCode::NOT_FOUND, "分享的文件已不存在").into_response());
    }
  };

  Ok(
    Json(PublicShareInfoDto {
      token: share.token,
      name: share.name,
      size,
      has_password: share.password_hash.is_some(),
      expires_at: share.expires_at,
      max_downloads: share.max_downloads,
      download_count: share.download_count,
      expired,
      exhausted,
    })
    .into_response(),
  )
}

async fn create_share_ticket(
  State(state): State<AppState>,
  UrlPath(token): UrlPath<String>,
  Json(dto): Json<TicketRequestDto>,
) -> Result<Response, AppError> {
  let share = {
    let conn = state.conn.lock().await;
    db::share::get_share(&conn, &token)?
  };
  let Some(share) = share else {
    return Ok((StatusCode::NOT_FOUND, "分享链接不存在或已失效").into_response());
  };
  let now = chrono::Utc::now().timestamp();
  if is_expired(&share, now) {
    return Ok((StatusCode::GONE, "分享链接已过期").into_response());
  }
  if is_exhausted(&share) {
    return Ok((StatusCode::GONE, "已达到最大下载次数限制").into_response());
  }

  if let Some(hash) = share.password_hash.clone() {
    let provided = dto.password.unwrap_or_default();
    if provided.is_empty() {
      return Ok((StatusCode::UNAUTHORIZED, "请输入提取码").into_response());
    }
    let valid = tokio::task::spawn_blocking(move || bcrypt::verify(provided, &hash))
      .await
      .context("提取码校验失败")?
      .unwrap_or(false);
    if !valid {
      return Ok((StatusCode::UNAUTHORIZED, "提取码错误").into_response());
    }
  }

  // 确认文件仍存在
  resolve_share_file(&state, &share).await?;

  let ticket = Uuid::new_v4().to_string();
  {
    let mut tickets = SHARE_TICKETS.lock().unwrap();
    tickets.retain(|_, t| t.created_at.elapsed() <= SHARE_TICKET_TTL);
    tickets.insert(
      ticket.clone(),
      ShareTicket {
        share_token: token,
        created_at: Instant::now(),
      },
    );
  }

  Ok(Json(TicketResponseDto { ticket }).into_response())
}

async fn download_shared_file(
  State(state): State<AppState>,
  UrlPath(token): UrlPath<String>,
  Query(query): Query<DownloadQuery>,
  headers: HeaderMap,
) -> Result<Response, AppError> {
  let valid_ticket = {
    let mut tickets = SHARE_TICKETS.lock().unwrap();
    tickets.retain(|_, t| t.created_at.elapsed() <= SHARE_TICKET_TTL);
    tickets
      .get(&query.ticket)
      .is_some_and(|t| t.share_token == token)
  };
  if !valid_ticket {
    return Ok((StatusCode::UNAUTHORIZED, "下载票据已失效，请重新获取").into_response());
  }

  let share = {
    let conn = state.conn.lock().await;
    db::share::get_share(&conn, &token)?
  };
  let Some(share) = share else {
    return Ok((StatusCode::NOT_FOUND, "分享链接不存在或已失效").into_response());
  };
  let now = chrono::Utc::now().timestamp();
  if is_expired(&share, now) {
    return Ok((StatusCode::GONE, "分享链接已过期").into_response());
  }

  let file_path = resolve_share_file(&state, &share).await?;

  // 仅在非续传（或首个字节范围）请求时计一次下载次数
  let count_as_download = headers
    .get(axum::http::header::RANGE)
    .and_then(|v| v.to_str().ok())
    .is_none_or(|r| r.starts_with("bytes=0-"));
  if count_as_download {
    let conn = state.conn.lock().await;
    if !db::share::increment_download_count(&conn, &token)? {
      return Ok((StatusCode::GONE, "已达到最大下载次数限制").into_response());
    }
  }

  serve_file(
    &file_path,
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
