use anyhow::Context;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageDatabase {
  pub id: i64,
  pub name: String,
  pub path: String,
  pub local_path: String,
  pub icon: String,
  pub kind: String,
  pub max_file_size: u64,
  pub allow_extensions: String,
  pub block_extensions: String,
  pub disabled: bool,
  pub sort_index: i64,
  pub created_at: String,
  pub updated_at: String,
}

fn parse_extensions(raw: &str) -> Vec<String> {
  raw
    .split([',', ';', ' ', '\n', '\t'])
    .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
    .filter(|s| !s.is_empty())
    .collect()
}

impl StorageDatabase {
  /// 校验文件名扩展名及文件大小是否符合该存储的配置规则
  pub fn validate_upload(&self, filename: &str, file_size: Option<u64>) -> Result<(), String> {
    let ext = std::path::Path::new(filename)
      .extension()
      .and_then(|e| e.to_str())
      .map(|e| e.to_ascii_lowercase());

    let allowed = parse_extensions(&self.allow_extensions);
    if !allowed.is_empty() {
      let matched = ext.as_deref().is_some_and(|e| allowed.iter().any(|a| a == e));
      if !matched {
        return Err(format!("仅允许上传以下类型文件：{}", allowed.join(", ")));
      }
    }

    let blocked = parse_extensions(&self.block_extensions);
    if !blocked.is_empty()
      && let Some(ext_str) = ext.as_deref()
      && blocked.iter().any(|b| b == ext_str)
    {
      return Err(format!("禁止上传 .{ext_str} 类型文件"));
    }

    if self.max_file_size > 0
      && let Some(size) = file_size
      && size > self.max_file_size
    {
      return Err(format!("文件大小超过存储限制（最大 {} 字节）", self.max_file_size));
    }

    Ok(())
  }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStorageDto {
  pub name: String,
  pub path: String,
  pub local_path: String,
  pub icon: String,
  pub kind: String,
  pub max_file_size: u64,
  pub allow_extensions: String,
  pub block_extensions: String,
  pub sort_index: i64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStorageDto {
  pub name: String,
  pub path: String,
  pub local_path: String,
  pub icon: String,
  pub kind: String,
  #[serde(default)]
  pub max_file_size: Option<u64>,
  #[serde(default)]
  pub allow_extensions: Option<String>,
  #[serde(default)]
  pub block_extensions: Option<String>,
  #[serde(default)]
  pub sort_index: Option<i64>,
}

pub fn create_storage_database(conn: &Connection) -> anyhow::Result<()> {
  // path 唯一
  conn.execute(
    "CREATE TABLE IF NOT EXISTS storage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      local_path TEXT NOT NULL,
      icon TEXT DEFAULT '',
      kind TEXT DEFAULT 'local',
      max_file_size INTEGER DEFAULT 0,
      allow_extensions TEXT DEFAULT '',
      block_extensions TEXT DEFAULT '',
      disabled BOOLEAN NOT NULL DEFAULT FALSE,
      sort_index INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )",
    (),
  )?;
  Ok(())
}

pub fn create_storage(conn: &Connection, storage: CreateStorageDto) -> anyhow::Result<()> {
  // 校验 storage.path 只能包含英文或数字
  if !storage
    .path
    .chars()
    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
  {
    return Err(anyhow::anyhow!("应用路径只能包含英文或数字"));
  }

  conn.execute(
    "INSERT INTO storage (name, path, local_path, icon, kind, max_file_size, allow_extensions, block_extensions, sort_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    (storage.name, storage.path, storage.local_path, storage.icon, storage.kind, storage.max_file_size, storage.allow_extensions, storage.block_extensions, storage.sort_index),
  )?;
  Ok(())
}

pub fn get_all_enabled_storage(conn: &Connection) -> anyhow::Result<Vec<StorageDatabase>> {
  let mut stmt = conn
    .prepare("SELECT * FROM storage WHERE disabled = FALSE ORDER BY sort_index ASC, id ASC")
    .context("获取存储失败")?;

  let storages = stmt
    .query_map([], |row| {
      Ok(StorageDatabase {
        id: row.get("id")?,
        name: row.get("name")?,
        path: row.get("path")?,
        local_path: row.get("local_path")?,
        icon: row.get("icon")?,
        kind: row.get("kind")?,
        max_file_size: row.get("max_file_size")?,
        allow_extensions: row.get("allow_extensions")?,
        block_extensions: row.get("block_extensions")?,
        disabled: row.get("disabled")?,
        sort_index: row.get("sort_index")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
      })
    })?
    .collect::<Result<Vec<_>, _>>()?;

  Ok(storages)
}

pub fn get_all_storage(conn: &Connection) -> anyhow::Result<Vec<StorageDatabase>> {
  let mut stmt = conn
    .prepare("SELECT * FROM storage ORDER BY sort_index ASC, id ASC")
    .context("获取存储失败")?;

  let storages = stmt
    .query_map([], |row| {
      Ok(StorageDatabase {
        id: row.get("id")?,
        name: row.get("name")?,
        path: row.get("path")?,
        local_path: row.get("local_path")?,
        icon: row.get("icon")?,
        kind: row.get("kind")?,
        max_file_size: row.get("max_file_size")?,
        allow_extensions: row.get("allow_extensions")?,
        block_extensions: row.get("block_extensions")?,
        disabled: row.get("disabled")?,
        sort_index: row.get("sort_index")?,
        created_at: row.get("created_at")?,
        updated_at: row.get("updated_at")?,
      })
    })?
    .collect::<Result<Vec<_>, _>>()?;

  Ok(storages)
}

pub fn get_storage_by_path(conn: &Connection, path: &str) -> anyhow::Result<StorageDatabase> {
  let mut stmt = conn
    .prepare("SELECT * FROM storage WHERE path = ?")
    .context("获取存储失败")?;
  let storage = stmt.query_one((path,), |row| {
    Ok(StorageDatabase {
      id: row.get("id")?,
      name: row.get("name")?,
      path: row.get("path")?,
      local_path: row.get("local_path")?,
      icon: row.get("icon")?,
      kind: row.get("kind")?,
      max_file_size: row.get("max_file_size")?,
      allow_extensions: row.get("allow_extensions")?,
      block_extensions: row.get("block_extensions")?,
      disabled: row.get("disabled")?,
      sort_index: row.get("sort_index")?,
      created_at: row.get("created_at")?,
      updated_at: row.get("updated_at")?,
    })
  })?;
  Ok(storage)
}

pub fn delete(conn: &Connection, id: i64) -> anyhow::Result<()> {
  let all_storages = get_all_enabled_storage(conn)?;
  if all_storages.len() <= 1 {
    return Err(anyhow::anyhow!("至少保留一个存储"));
  }
  conn.execute("DELETE FROM storage WHERE id = ?", (id,))?;
  Ok(())
}

pub fn update_storage(conn: &Connection, id: i64, storage: UpdateStorageDto) -> anyhow::Result<()> {
  if storage.path.is_empty()
    || !storage
      .path
      .chars()
      .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
  {
    return Err(anyhow::anyhow!("应用路径只能包含英文、数字、下划线或连字符"));
  }
  let affected = conn.execute(
    "UPDATE storage
     SET name = ?,
         path = ?,
         local_path = ?,
         icon = ?,
         kind = ?,
         max_file_size = COALESCE(?, max_file_size),
         allow_extensions = COALESCE(?, allow_extensions),
         block_extensions = COALESCE(?, block_extensions),
         sort_index = COALESCE(?, sort_index),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?",
    (
      storage.name,
      storage.path,
      storage.local_path,
      storage.icon,
      storage.kind,
      storage.max_file_size,
      storage.allow_extensions,
      storage.block_extensions,
      storage.sort_index,
      id,
    ),
  )?;
  if affected == 0 {
    return Err(anyhow::anyhow!("存储不存在"));
  }
  Ok(())
}

pub fn disable_storage(conn: &Connection, id: i64) -> anyhow::Result<()> {
  let all_storages = get_all_enabled_storage(conn)?;
  if !all_storages.iter().any(|s| s.id == id) {
    return Err(anyhow::anyhow!("存储不存在或已禁用"));
  }
  if all_storages.len() <= 1 {
    return Err(anyhow::anyhow!("至少保留一个启用中的存储"));
  }
  conn.execute(
    "UPDATE storage SET disabled = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    (id,),
  )?;
  Ok(())
}

pub fn enable_storage(conn: &Connection, id: i64) -> anyhow::Result<()> {
  let affected = conn.execute(
    "UPDATE storage SET disabled = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    (id,),
  )?;
  if affected == 0 {
    return Err(anyhow::anyhow!("存储不存在"));
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn setup_conn() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    create_storage_database(&conn).unwrap();
    conn
  }

  fn sample_storage(name: &str, path: &str, sort_index: i64) -> CreateStorageDto {
    CreateStorageDto {
      name: name.into(),
      path: path.into(),
      local_path: format!("/tmp/{path}"),
      icon: "📁".into(),
      kind: "local".into(),
      max_file_size: 1024,
      allow_extensions: "txt,md".into(),
      block_extensions: "exe".into(),
      sort_index,
    }
  }

  #[test]
  fn update_disable_enable_and_sort_storage() {
    let conn = setup_conn();
    create_storage(&conn, sample_storage("B", "b", 2)).unwrap();
    create_storage(&conn, sample_storage("A", "a", 1)).unwrap();

    let all = get_all_enabled_storage(&conn).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].path, "a");
    assert_eq!(all[1].path, "b");

    let b_id = all[1].id;
    update_storage(
      &conn,
      b_id,
      UpdateStorageDto {
        name: "B2".into(),
        path: "b2".into(),
        local_path: "/tmp/b2".into(),
        icon: "🚀".into(),
        kind: "local".into(),
        max_file_size: Some(2048),
        allow_extensions: Some("png".into()),
        block_extensions: Some("sh".into()),
        sort_index: Some(0),
      },
    )
    .unwrap();

    let updated = get_storage_by_path(&conn, "b2").unwrap();
    assert_eq!(updated.name, "B2");
    assert_eq!(updated.icon, "🚀");
    assert_eq!(updated.max_file_size, 2048);
    assert_eq!(updated.allow_extensions, "png");
    assert_eq!(updated.block_extensions, "sh");
    assert_eq!(updated.sort_index, 0);

    // 禁用存在的存储应成功；再次禁用最后一个启用存储应失败
    disable_storage(&conn, b_id).unwrap();
    assert_eq!(get_all_enabled_storage(&conn).unwrap().len(), 1);
    assert!(disable_storage(&conn, all[0].id).is_err());

    // 重新启用应恢复
    enable_storage(&conn, b_id).unwrap();
    assert_eq!(get_all_enabled_storage(&conn).unwrap().len(), 2);
  }

  #[test]
  fn validate_upload_enforces_extensions_and_size() {
    let conn = setup_conn();
    create_storage(&conn, sample_storage("A", "a", 0)).unwrap();
    let storage = get_storage_by_path(&conn, "a").unwrap();

    assert!(storage.validate_upload("note.txt", Some(512)).is_ok());
    assert!(storage.validate_upload("README.MD", Some(1024)).is_ok());
    assert!(storage.validate_upload("photo.png", Some(100)).is_err());
    assert!(storage.validate_upload("virus.exe", Some(100)).is_err());
    assert!(storage.validate_upload("note.txt", Some(2048)).is_err());
  }
}
