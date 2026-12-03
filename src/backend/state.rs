use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use tokio::sync::Mutex;
use webauthn_rs::Webauthn;

use crate::backend::db::DBConnection;

pub struct UploadTokenEntry {
  pub path: String,
  pub created_at: Instant,
  pub used: bool,
  /// 分片上传时记录文件名，防止同一 token 被用于不同文件
  pub uploading_filename: Option<String>,
}

pub type UploadTokens = Arc<Mutex<HashMap<String, UploadTokenEntry>>>;

/// 批量下载票据：登录后换取，凭它通过普通链接下载打包好的 zip
pub struct DownloadTicket {
  /// 条目所在文件夹的本地路径
  pub dir: std::path::PathBuf,
  pub names: Vec<String>,
  pub zip_name: String,
  pub created_at: Instant,
}

pub type DownloadTickets = Arc<Mutex<HashMap<String, DownloadTicket>>>;

#[derive(Clone)]
pub struct AppState {
  pub conn: DBConnection,
  pub webauthn: Arc<Webauthn>,
  pub upload_tokens: UploadTokens,
  pub download_tickets: DownloadTickets,
}
