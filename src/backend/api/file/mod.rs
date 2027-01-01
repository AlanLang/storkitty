mod clone_file;
mod content;
mod create;
mod delete;
mod extract;
mod list;
mod move_file;
mod rename;
mod search;
mod upload;
use axum::{
  Router,
  extract::DefaultBodyLimit,
  routing::{delete, get, patch, post, put},
};

use crate::backend::state::AppState;

/// 文本/绘图内容保存接口最大请求体（50MB）
const MAX_CONTENT_BODY_BYTES: usize = 50 * 1024 * 1024;

pub fn create_file_router() -> Router<AppState> {
  Router::<AppState>::new()
    .route("/{*path}", delete(delete::delete_file))
    .route("/{*path}", get(content::get_content))
    .route(
      "/{*path}",
      put(content::save_content).layer(DefaultBodyLimit::max(MAX_CONTENT_BODY_BYTES)),
    )
    .route("/{*path}", patch(rename::rename))
    .route("/{*path}", post(create::create_file))
    .route(
      "/upload/{*path}",
      post(upload::upload_file).layer(DefaultBodyLimit::disable()),
    )
    .route("/abort/{*path}", post(upload::abort_file))
    .route("/list/{*path}", get(list::list_files))
    .route("/search/{*path}", get(search::search_files))
    .route("/copy", post(move_file::copy_file))
    .route("/move", post(move_file::move_file))
    .route("/extract/{*path}", post(extract::extract_file))
    .route("/compress/{*path}", post(extract::compress_directory))
    .route("/clone/{*path}", post(clone_file::clone_file))
}
