use anyhow::Context;
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};

use crate::backend::{
  db::{self},
  error::AppError,
  state::AppState,
  utils::auth,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginResponseDto {
  user: UserDto,
  token: String,
  storages: Vec<StorageDto>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDto {
  pub id: i64,
  pub name: String,
  pub avatar: String,
  pub email: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginDto {
  pub email: String,
  pub password: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDto {
  pub id: i64,
  pub name: String,
  pub path: String,
  pub sort_index: i64,
  pub icon: String,
}

const MAX_LOGIN_FAILURES: i64 = 5;
const LOCKOUT_DURATION_SECS: i64 = 15 * 60;

pub async fn login(
  State(state): State<AppState>,
  Json(user): Json<LoginDto>,
) -> Result<Json<LoginResponseDto>, AppError> {
  let user_info = {
    let conn = state.conn.lock().await;
    db::user::get_user_by_email(&conn, &user.email).context("用户不存在")?
  };

  if user_info.disabled {
    return Err(AppError::new("账户已被禁用，请联系管理员"));
  }

  let now = chrono::Utc::now().timestamp();
  if user_info.locked_until > now {
    let remaining_mins = ((user_info.locked_until - now) + 59) / 60;
    return Err(AppError::new(&format!(
      "账户已临时锁定，请 {} 分钟后再试",
      remaining_mins
    )));
  }

  let password = user.password.clone();
  let stored_hash = user_info.password.clone();
  let is_valid = tokio::task::spawn_blocking(move || bcrypt::verify(password, &stored_hash))
    .await
    .context("密码验证失败")?
    .unwrap_or(false);

  if !is_valid {
    let base_count = if user_info.locked_until > 0 && user_info.locked_until <= now {
      0
    } else {
      user_info.login_failure_count
    };
    let next_count = base_count + 1;
    let locked_until = if next_count >= MAX_LOGIN_FAILURES {
      now + LOCKOUT_DURATION_SECS
    } else {
      0
    };
    {
      let conn = state.conn.lock().await;
      db::user::record_login_failure(&conn, user_info.id, next_count, locked_until)
        .context("更新登录失败次数失败")?;
    }
    if next_count >= MAX_LOGIN_FAILURES {
      return Err(AppError::new("密码错误次数过多，账户已临时锁定 15 分钟"));
    }
    if next_count >= 3 {
      return Err(AppError::new(&format!(
        "密码错误，再失败{}次将临时锁定账户",
        MAX_LOGIN_FAILURES - next_count
      )));
    }
    return Err(AppError::new("密码错误"));
  }

  let storages = {
    let conn = state.conn.lock().await;
    db::user::reset_login_failure(&conn, user_info.id).context("重置登录失败次数失败")?;
    db::storage::get_all_enabled_storage(&conn).context("获取存储失败")?
  };

  let token = auth::generate_token(user_info.id)?;

  Ok(Json(LoginResponseDto {
    user: UserDto {
      id: user_info.id,
      name: user_info.name,
      avatar: user_info.avatar,
      email: user_info.email,
    },
    token,
    storages: storages
      .into_iter()
      .map(|storage| StorageDto {
        id: storage.id,
        name: storage.name,
        path: storage.path,
        sort_index: storage.sort_index,
        icon: storage.icon,
      })
      .collect(),
  }))
}
