use rusqlite::{Connection, OptionalExtension, params};

#[derive(Clone)]
pub struct ShareRecord {
  pub token: String,
  pub storage_path: String,
  pub rel_path: String,
  pub name: String,
  pub password_hash: Option<String>,
  pub expires_at: Option<i64>,
  pub max_downloads: Option<i64>,
  pub download_count: i64,
  pub note: String,
  pub created_at: String,
}

pub fn create_share_table(conn: &Connection) -> anyhow::Result<()> {
  conn.execute(
    "CREATE TABLE IF NOT EXISTS shares (
      token TEXT PRIMARY KEY NOT NULL,
      storage_path TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT,
      expires_at INTEGER,
      max_downloads INTEGER,
      download_count INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )",
    [],
  )?;
  Ok(())
}

pub fn insert_share(conn: &Connection, share: &ShareRecord) -> anyhow::Result<()> {
  conn.execute(
    "INSERT INTO shares (token, storage_path, rel_path, name, password_hash, expires_at, max_downloads, note)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
    params![
      share.token,
      share.storage_path,
      share.rel_path,
      share.name,
      share.password_hash,
      share.expires_at,
      share.max_downloads,
      share.note
    ],
  )?;
  Ok(())
}

pub fn list_shares(conn: &Connection) -> anyhow::Result<Vec<ShareRecord>> {
  let mut stmt = conn.prepare(
    "SELECT token, storage_path, rel_path, name, password_hash, expires_at, max_downloads, download_count, note, created_at
     FROM shares
     ORDER BY created_at DESC, rowid DESC",
  )?;
  let rows = stmt
    .query_map([], |row| {
      Ok(ShareRecord {
        token: row.get(0)?,
        storage_path: row.get(1)?,
        rel_path: row.get(2)?,
        name: row.get(3)?,
        password_hash: row.get(4)?,
        expires_at: row.get(5)?,
        max_downloads: row.get(6)?,
        download_count: row.get(7)?,
        note: row.get(8)?,
        created_at: row.get(9)?,
      })
    })?
    .collect::<Result<Vec<_>, _>>()?;
  Ok(rows)
}

pub fn get_share(conn: &Connection, token: &str) -> anyhow::Result<Option<ShareRecord>> {
  conn
    .query_row(
      "SELECT token, storage_path, rel_path, name, password_hash, expires_at, max_downloads, download_count, note, created_at
       FROM shares WHERE token = ?1",
      [token],
      |row| {
        Ok(ShareRecord {
          token: row.get(0)?,
          storage_path: row.get(1)?,
          rel_path: row.get(2)?,
          name: row.get(3)?,
          password_hash: row.get(4)?,
          expires_at: row.get(5)?,
          max_downloads: row.get(6)?,
          download_count: row.get(7)?,
          note: row.get(8)?,
          created_at: row.get(9)?,
        })
      },
    )
    .optional()
    .map_err(Into::into)
}

/// 原子累加下载次数，超过上限时返回 false
pub fn increment_download_count(conn: &Connection, token: &str) -> anyhow::Result<bool> {
  let updated = conn.execute(
    "UPDATE shares
     SET download_count = download_count + 1
     WHERE token = ?1 AND (max_downloads IS NULL OR download_count < max_downloads)",
    [token],
  )?;
  Ok(updated > 0)
}

pub fn delete_share(conn: &Connection, token: &str) -> anyhow::Result<()> {
  conn.execute("DELETE FROM shares WHERE token = ?1", [token])?;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn share_crud_and_download_limit() {
    let conn = Connection::open_in_memory().unwrap();
    create_share_table(&conn).unwrap();
    let rec = ShareRecord {
      token: "abc123".into(),
      storage_path: "data".into(),
      rel_path: "docs/spec.pdf".into(),
      name: "spec.pdf".into(),
      password_hash: None,
      expires_at: None,
      max_downloads: Some(2),
      download_count: 0,
      note: "给外部同事".into(),
      created_at: String::new(),
    };
    insert_share(&conn, &rec).unwrap();
    assert_eq!(list_shares(&conn).unwrap().len(), 1);
    assert!(increment_download_count(&conn, "abc123").unwrap());
    assert!(increment_download_count(&conn, "abc123").unwrap());
    assert!(!increment_download_count(&conn, "abc123").unwrap());
    delete_share(&conn, "abc123").unwrap();
    assert!(get_share(&conn, "abc123").unwrap().is_none());
  }
}
