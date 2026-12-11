use std::{
  io::ErrorKind,
  path::{Component, Path as FsPath},
};

use axum::{
  Json, Router,
  extract::{Multipart, Path, State},
  http::{HeaderMap, StatusCode, header::AUTHORIZATION},
  middleware,
  response::{IntoResponse, Response},
  routing::post,
};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio::{fs, io::AsyncWriteExt};
use uuid::Uuid;

use super::cli_upload::resolve_root_and_dir;
use crate::backend::{
  error::AppError, extractor::auth::auth_middleware, state::AppState,
  utils::validate::validate_upload_filename,
};

pub fn router() -> Router<AppState> {
  Router::new()
    .route("/token", post(issue).get(list))
    .route("/token/{id}", axum::routing::delete(revoke))
    .layer(middleware::from_fn(auth_middleware))
    .route("/files/{*path}", post(upload))
}

#[derive(Deserialize)]
struct Directory {
  path: String,
}

async fn checked_dir(state: &AppState, path: &str) -> Option<std::path::PathBuf> {
  if path.trim() != path
    || path.split('/').any(|part| {
      !validate_upload_filename(part)
        || !matches!(
          FsPath::new(part).components().next(),
          Some(Component::Normal(_))
        )
    })
  {
    return None;
  }
  let (root, dir) = resolve_root_and_dir(state, path).await.ok()??;
  let root = fs::canonicalize(root).await.ok()?;
  let dir = fs::canonicalize(dir).await.ok()?;
  (dir.starts_with(root) && fs::metadata(&dir).await.ok()?.is_dir()).then_some(dir)
}

fn digest(token: &str) -> String {
  hex::encode(Sha256::digest(token.as_bytes()))
}

#[derive(Serialize)]
struct TokenInfo {
  id: String,
  path: String,
}

async fn list(State(state): State<AppState>) -> Result<Json<Vec<TokenInfo>>, AppError> {
  let conn = state.conn.lock().await;
  let mut stmt =
    conn.prepare("SELECT id, path FROM directory_upload_tokens ORDER BY path, rowid DESC")?;
  let tokens = stmt
    .query_map([], |row| {
      Ok(TokenInfo {
        id: row.get(0)?,
        path: row.get(1)?,
      })
    })?
    .collect::<Result<Vec<_>, _>>()?;
  Ok(Json(tokens))
}

async fn issue(
  State(state): State<AppState>,
  Json(Directory { path }): Json<Directory>,
) -> Result<Response, AppError> {
  if checked_dir(&state, &path).await.is_none() {
    return Ok(StatusCode::NOT_FOUND.into_response());
  }
  let id = Uuid::new_v4().to_string();
  let token = Uuid::new_v4().to_string();
  state.conn.lock().await.execute(
    "INSERT INTO directory_upload_tokens (id, path, digest) VALUES (?1, ?2, ?3)",
    params![id, path, digest(&token)],
  )?;
  Ok(Json(json!({ "id": id, "token": token })).into_response())
}

async fn revoke(
  State(state): State<AppState>,
  Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
  state
    .conn
    .lock()
    .await
    .execute("DELETE FROM directory_upload_tokens WHERE id = ?1", [&id])?;
  Ok(StatusCode::NO_CONTENT)
}

async fn upload(
  State(state): State<AppState>,
  Path(path): Path<String>,
  headers: HeaderMap,
  mut multipart: Multipart,
) -> Result<Response, AppError> {
  let Some(token) = headers
    .get(AUTHORIZATION)
    .and_then(|value| value.to_str().ok())
    .and_then(|value| value.strip_prefix("Bearer "))
  else {
    return Ok(StatusCode::UNAUTHORIZED.into_response());
  };
  let hash = digest(token);
  let authorized = state
    .conn
    .lock()
    .await
    .query_row(
      "SELECT 1 FROM directory_upload_tokens WHERE path = ?1 AND digest = ?2",
      params![path, hash],
      |_| Ok(()),
    )
    .optional()?
    .is_some();
  if !authorized {
    return Ok(StatusCode::UNAUTHORIZED.into_response());
  }
  let Some(dir) = checked_dir(&state, &path).await else {
    return Ok(StatusCode::FORBIDDEN.into_response());
  };
  while let Some(mut field) = multipart.next_field().await? {
    if field.name() != Some("file") {
      continue;
    }
    let Some(filename) = field
      .file_name()
      .filter(|name| validate_upload_filename(name))
      .map(str::to_owned)
    else {
      return Ok((StatusCode::BAD_REQUEST, "Invalid filename").into_response());
    };
    let temp = tempfile::Builder::new()
      .prefix(".storkitty-upload-")
      .tempfile_in(&dir)?;
    let mut writer = fs::File::from_std(temp.reopen()?);
    while let Some(chunk) = field.chunk().await? {
      writer.write_all(&chunk).await?;
    }
    writer.flush().await?;
    drop(writer);
    match temp.persist_noclobber(dir.join(&filename)) {
      Ok(_) => {
        return Ok(
          (
            StatusCode::CREATED,
            Json(json!({ "path": format!("{path}/{filename}") })),
          )
            .into_response(),
        );
      }
      Err(err) if err.error.kind() == ErrorKind::AlreadyExists => {
        return Ok((StatusCode::CONFLICT, "File already exists").into_response());
      }
      Err(err) => {
        return Err(
          anyhow::Error::new(err)
            .context("Could not save upload")
            .into(),
        );
      }
    }
  }
  Ok((StatusCode::BAD_REQUEST, "No file field in request").into_response())
}
