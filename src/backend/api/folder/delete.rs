use axum::{Json, extract::State};
use serde::Deserialize;

use crate::backend::{
  api::trash::move_to_trash, error::AppError, extractor::storage::Storage, state::AppState,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteFolderDto {
  targets: Vec<String>,
}

#[axum::debug_handler(state = AppState)]
pub async fn delete_folder(
  State(state): State<AppState>,
  Storage {
    path: local_path,
    root,
    config,
  }: Storage,
  Json(dto): Json<DeleteFolderDto>,
) -> Result<(), AppError> {
  for target in dto.targets {
    let target_path = local_path.safe_join(&target)?;
    if !target_path.exists() {
      log::error!("folder not found: {}", target_path.display());
      continue;
    }
    if target_path.is_file() {
      log::error!("folder is a file: {}", target_path.display());
      continue;
    }
    move_to_trash(&state, &config, &root, &target_path).await?;
  }
  Ok(())
}
