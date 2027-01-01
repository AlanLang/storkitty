use crate::backend::api::remote_download::REMOTE_DOWNLOAD_STATE;
use axum::{Json, extract::Path};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct CancelRemoteDownloadRequest {
  pub id: String,
}

pub async fn cancel_remote_download(
  Path(_path): Path<String>,
  Json(payload): Json<CancelRemoteDownloadRequest>,
) -> Json<()> {
  let part_to_cleanup = {
    let mut state = REMOTE_DOWNLOAD_STATE.lock().unwrap();
    if let Some(pos) = state.iter().position(|t| t.id == payload.id) {
      let task = &state[pos];
      if task.status == "downloading" || task.status == "pending" {
        if let Some(abort_handle) = &state[pos].abort_handle {
          abort_handle.abort();
        }
        let part_path = state[pos]
          .local_dir
          .join(format!(".storkitty-remote-{}.part", state[pos].id));
        state[pos].status = "cancelled".to_string();
        state[pos].abort_handle = None;
        Some(part_path)
      } else {
        state.remove(pos);
        None
      }
    } else {
      None
    }
  };

  if let Some(part_path) = part_to_cleanup {
    let _ = tokio::fs::remove_file(part_path).await;
  }

  Json(())
}
