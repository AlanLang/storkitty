use std::{
  fs, io,
  path::{Path, PathBuf},
};

use anyhow::Context;
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};

use crate::backend::{
  db::storage,
  error::AppError,
  state::AppState,
  utils::path::split_path,
  utils::validate::{is_safe_relative_path, validate_upload_filename},
};

/// 目标位置已有同名项时的处理方式
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Conflict {
  /// 报错，不做任何改动（默认）
  #[default]
  Fail,
  /// 删除目标中的同名项后再放入
  Replace,
  /// 保留两者：自动改名为 `名称 (1).ext`
  Rename,
}

#[derive(Deserialize)]
pub struct MoveFileDto {
  /// 源文件或文件夹，如 `files/a/b.txt`
  pub from: String,
  /// 目标文件夹，如 `files/c`
  pub to: String,
  #[serde(default)]
  pub conflict: Conflict,
  /// 放入后使用的名字，不传则沿用源名字（撤销「保留两者」时用来恢复原名）
  #[serde(default)]
  pub name: Option<String>,
}

#[derive(Serialize)]
pub struct TransferResult {
  /// 放入目标文件夹后的最终名字（Rename 时可能和源不同）
  pub name: String,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
  Copy,
  Move,
}

pub async fn copy_file(
  State(state): State<AppState>,
  Json(dto): Json<MoveFileDto>,
) -> Result<Json<TransferResult>, AppError> {
  transfer(state, dto, Mode::Copy).await
}

pub async fn move_file(
  State(state): State<AppState>,
  Json(dto): Json<MoveFileDto>,
) -> Result<Json<TransferResult>, AppError> {
  transfer(state, dto, Mode::Move).await
}

async fn transfer(
  state: AppState,
  dto: MoveFileDto,
  mode: Mode,
) -> Result<Json<TransferResult>, AppError> {
  let (src, src_rel) = resolve(&state, &dto.from).await?;
  if src_rel.is_none() {
    return Err(AppError::new("不能移动或复制存储根目录"));
  }
  let (to_dir, _) = resolve(&state, &dto.to).await?;
  let conflict = dto.conflict;
  let wanted = dto.name;

  // 文件操作可能很慢（大文件 / 跨盘），放到阻塞线程池里，避免卡住其他请求
  let name = tokio::task::spawn_blocking(move || {
    transfer_path(&src, &to_dir, mode, conflict, wanted.as_deref())
  })
  .await
  .context("任务执行失败")??;
  Ok(Json(TransferResult { name }))
}

/// 校验路径并解析成本地路径。只在查存储时持有数据库锁，不在文件 IO 期间占用
async fn resolve(state: &AppState, path: &str) -> Result<(PathBuf, Option<String>), AppError> {
  if !is_safe_relative_path(path) {
    return Err(AppError::new("路径不合法"));
  }
  let (storage_path, rel) = split_path(path);
  let storage = {
    let conn = state.conn.lock().await;
    storage::get_storage_by_path(&conn, &storage_path).context("存储不存在")?
  };
  if storage.disabled {
    return Err(AppError::new("存储已禁用"));
  }
  let local = PathBuf::from(&storage.local_path).join(rel.clone().unwrap_or_default());
  Ok((local, rel))
}

fn io_err(e: io::Error) -> AppError {
  AppError::new(&e.to_string())
}

/// 把 `src` 移动/复制到 `to_dir` 下（可指定新名字 `wanted`），返回最终名字
fn transfer_path(
  src: &Path,
  to_dir: &Path,
  mode: Mode,
  conflict: Conflict,
  wanted: Option<&str>,
) -> Result<String, AppError> {
  // symlink_metadata：不跟随符号链接，链接本身按文件处理
  let meta = fs::symlink_metadata(src).map_err(|_| AppError::new("源文件不存在"))?;
  if !to_dir.is_dir() {
    return Err(AppError::new("目标文件夹不存在"));
  }
  let name = src
    .file_name()
    .and_then(|n| n.to_str())
    .ok_or_else(|| AppError::new("无效的源路径"))?;
  let src_parent = src
    .parent()
    .ok_or_else(|| AppError::new("无效的源路径"))?
    .canonicalize()
    .map_err(io_err)?;
  // 规范化后再比较，避免 a/../a 之类的写法绕过检查（只规范化父目录，不跟随 src 自身的链接）
  let src_real = src_parent.join(name);
  let to_real = to_dir.canonicalize().map_err(io_err)?;

  if meta.is_dir() && to_real.starts_with(&src_real) {
    return Err(AppError::new("不能移动或复制到自身或其子文件夹中"));
  }
  let wanted = wanted.unwrap_or(name);
  if !validate_upload_filename(wanted) {
    return Err(AppError::new("文件名不合法"));
  }
  if src_parent == to_real && wanted == name && mode == Mode::Move {
    return Err(AppError::new("已在目标文件夹中"));
  }

  let mut target_name = wanted.to_string();
  let mut target = to_real.join(wanted);
  if fs::symlink_metadata(&target).is_ok() {
    match conflict {
      Conflict::Fail => return Err(AppError::new("目标位置已存在同名项目")),
      Conflict::Rename => {
        target_name = free_name(&to_real, wanted, meta.is_dir());
        target = to_real.join(&target_name);
      }
      Conflict::Replace => {
        // 目标就是源本身（同目录同名复制），或目标包含源：删除目标会连源一起删掉
        if src_real.starts_with(&target) {
          return Err(AppError::new("目标包含源文件，无法替换"));
        }
        remove_path(&target)?;
      }
    }
  }

  match mode {
    Mode::Copy => copy_path(src, &target, meta.is_dir())?,
    Mode::Move => move_path(src, &target, meta.is_dir())?,
  }
  Ok(target_name)
}

/// 找一个不冲突的名字：`a.txt` -> `a (1).txt`，文件夹 `a` -> `a (1)`
fn free_name(dir: &Path, name: &str, is_dir: bool) -> String {
  let (stem, ext) = match name.rfind('.') {
    Some(i) if !is_dir && i > 0 => name.split_at(i),
    _ => (name, ""),
  };
  (1..)
    .map(|n| format!("{stem} ({n}){ext}"))
    .find(|candidate| fs::symlink_metadata(dir.join(candidate)).is_err())
    .expect("总能找到可用的名字")
}

fn remove_path(path: &Path) -> Result<(), AppError> {
  let meta = fs::symlink_metadata(path).map_err(io_err)?;
  if meta.is_dir() {
    fs::remove_dir_all(path).map_err(io_err)
  } else {
    fs::remove_file(path).map_err(io_err)
  }
}

fn copy_path(src: &Path, dst: &Path, is_dir: bool) -> Result<(), AppError> {
  if is_dir {
    copy_dir_recursive(src, dst)
  } else {
    fs::copy(src, dst).map(|_| ()).map_err(io_err)
  }
}

fn move_path(src: &Path, dst: &Path, is_dir: bool) -> Result<(), AppError> {
  match fs::rename(src, dst) {
    Ok(()) => Ok(()),
    // 跨磁盘无法 rename，退回到复制后删除
    Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {
      copy_path(src, dst, is_dir)?;
      remove_path(src)
    }
    Err(e) => Err(io_err(e)),
  }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), AppError> {
  fs::create_dir_all(dst).map_err(io_err)?;
  for entry in fs::read_dir(src).map_err(io_err)? {
    let entry = entry.map_err(io_err)?;
    let src_path = entry.path();
    let dst_path = dst.join(entry.file_name());
    if entry.file_type().map_err(io_err)?.is_dir() {
      copy_dir_recursive(&src_path, &dst_path)?;
    } else {
      fs::copy(&src_path, &dst_path).map_err(io_err)?;
    }
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  /// 每个测试一个独立的临时目录
  fn sandbox(name: &str) -> PathBuf {
    let dir =
      std::env::temp_dir().join(format!("storkitty-move-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
  }

  fn ok(r: Result<String, AppError>) -> String {
    r.unwrap_or_else(|_| panic!("应该成功"))
  }

  fn assert_fails(r: Result<String, AppError>) {
    if let Ok(name) = r {
      panic!("应该失败，却成功了：{name}");
    }
  }

  #[test]
  fn copy_into_same_dir_never_truncates() {
    let d = sandbox("same-dir");
    fs::write(d.join("a.txt"), "hello").unwrap();
    // 以前 fs::copy 源和目标相同会把文件清空
    assert_fails(transfer_path(
      &d.join("a.txt"),
      &d,
      Mode::Copy,
      Conflict::Fail,
      None,
    ));
    assert_fails(transfer_path(
      &d.join("a.txt"),
      &d,
      Mode::Copy,
      Conflict::Replace,
      None,
    ));
    assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "hello");
    // 保留两者：生成副本
    let name = ok(transfer_path(
      &d.join("a.txt"),
      &d,
      Mode::Copy,
      Conflict::Rename,
      None,
    ));
    assert_eq!(name, "a (1).txt");
    assert_eq!(fs::read_to_string(d.join("a (1).txt")).unwrap(), "hello");
    assert_eq!(fs::read_to_string(d.join("a.txt")).unwrap(), "hello");
  }

  #[test]
  fn folder_cannot_go_into_itself() {
    let d = sandbox("into-self");
    fs::create_dir_all(d.join("a/sub")).unwrap();
    assert_fails(transfer_path(
      &d.join("a"),
      &d.join("a"),
      Mode::Copy,
      Conflict::Fail,
      None,
    ));
    assert_fails(transfer_path(
      &d.join("a"),
      &d.join("a/sub"),
      Mode::Move,
      Conflict::Fail,
      None,
    ));
    assert!(d.join("a/sub").is_dir());
    assert!(!d.join("a/sub/a").exists());
  }

  #[test]
  fn conflict_strategies() {
    let d = sandbox("conflict");
    fs::create_dir_all(d.join("src")).unwrap();
    fs::create_dir_all(d.join("dst")).unwrap();
    fs::write(d.join("src/f.txt"), "new").unwrap();
    fs::write(d.join("dst/f.txt"), "old").unwrap();

    // 默认不覆盖
    assert_fails(transfer_path(
      &d.join("src/f.txt"),
      &d.join("dst"),
      Mode::Copy,
      Conflict::Fail,
      None,
    ));
    assert_eq!(fs::read_to_string(d.join("dst/f.txt")).unwrap(), "old");
    // 保留两者
    let name = ok(transfer_path(
      &d.join("src/f.txt"),
      &d.join("dst"),
      Mode::Copy,
      Conflict::Rename,
      None,
    ));
    assert_eq!(name, "f (1).txt");
    // 替换
    ok(transfer_path(
      &d.join("src/f.txt"),
      &d.join("dst"),
      Mode::Move,
      Conflict::Replace,
      None,
    ));
    assert_eq!(fs::read_to_string(d.join("dst/f.txt")).unwrap(), "new");
    assert!(!d.join("src/f.txt").exists());
  }

  #[test]
  fn replace_refuses_target_that_contains_source() {
    // 把 x/sub/x 移到 . 并替换 ./x：删除 ./x 会连源一起删掉
    let d = sandbox("contains-src");
    fs::create_dir_all(d.join("x/sub/x")).unwrap();
    fs::write(d.join("x/sub/x/keep.txt"), "keep").unwrap();
    assert_fails(transfer_path(
      &d.join("x/sub/x"),
      &d,
      Mode::Move,
      Conflict::Replace,
      None,
    ));
    assert_eq!(
      fs::read_to_string(d.join("x/sub/x/keep.txt")).unwrap(),
      "keep"
    );
  }

  #[test]
  fn move_back_with_original_name() {
    // 撤销「保留两者」：把 dst/f (1).txt 移回 src 并恢复成 f.txt
    let d = sandbox("move-back");
    fs::create_dir_all(d.join("src")).unwrap();
    fs::create_dir_all(d.join("dst")).unwrap();
    fs::write(d.join("dst/f (1).txt"), "mine").unwrap();
    let name = ok(transfer_path(
      &d.join("dst/f (1).txt"),
      &d.join("src"),
      Mode::Move,
      Conflict::Fail,
      Some("f.txt"),
    ));
    assert_eq!(name, "f.txt");
    assert_eq!(fs::read_to_string(d.join("src/f.txt")).unwrap(), "mine");
    // 指定的名字不能逃出目标文件夹
    fs::write(d.join("dst/g.txt"), "").unwrap();
    assert_fails(transfer_path(
      &d.join("dst/g.txt"),
      &d.join("src"),
      Mode::Move,
      Conflict::Fail,
      Some("../g.txt"),
    ));
  }

  #[test]
  fn free_name_keeps_extension_and_dotfiles() {
    let d = sandbox("free-name");
    fs::write(d.join("a.tar.gz"), "").unwrap();
    fs::write(d.join("a.tar (1).gz"), "").unwrap();
    assert_eq!(free_name(&d, "a.tar.gz", false), "a.tar (2).gz");
    assert_eq!(free_name(&d, ".env", false), ".env (1)");
    assert_eq!(free_name(&d, "dir.v2", true), "dir.v2 (1)");
  }
}
