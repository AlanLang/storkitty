use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashItem {
  pub id: String,
  pub storage_path: String,
  pub original_rel_path: String,
  pub name: String,
  pub is_dir: bool,
  pub size: u64,
  pub trash_rel_path: String,
  pub deleted_at: String,
}

pub fn create_trash_table(conn: &Connection) -> anyhow::Result<()> {
  conn.execute(
    "CREATE TABLE IF NOT EXISTS trash_items (
      id TEXT PRIMARY KEY NOT NULL,
      storage_path TEXT NOT NULL,
      original_rel_path TEXT NOT NULL,
      name TEXT NOT NULL,
      is_dir BOOLEAN NOT NULL DEFAULT FALSE,
      size INTEGER NOT NULL DEFAULT 0,
      trash_rel_path TEXT NOT NULL,
      deleted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )",
    [],
  )?;
  Ok(())
}

pub fn insert_trash_item(conn: &Connection, item: &TrashItem) -> anyhow::Result<()> {
  conn.execute(
    "INSERT INTO trash_items (id, storage_path, original_rel_path, name, is_dir, size, trash_rel_path)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    params![
      item.id,
      item.storage_path,
      item.original_rel_path,
      item.name,
      item.is_dir,
      item.size as i64,
      item.trash_rel_path
    ],
  )?;
  Ok(())
}

pub fn list_trash_items(conn: &Connection) -> anyhow::Result<Vec<TrashItem>> {
  let mut stmt = conn.prepare(
    "SELECT id, storage_path, original_rel_path, name, is_dir, size, trash_rel_path, deleted_at
     FROM trash_items
     ORDER BY deleted_at DESC, rowid DESC",
  )?;
  let items = stmt
    .query_map([], |row| {
      Ok(TrashItem {
        id: row.get(0)?,
        storage_path: row.get(1)?,
        original_rel_path: row.get(2)?,
        name: row.get(3)?,
        is_dir: row.get(4)?,
        size: row.get::<_, i64>(5)?.max(0) as u64,
        trash_rel_path: row.get(6)?,
        deleted_at: row.get(7)?,
      })
    })?
    .collect::<Result<Vec<_>, _>>()?;
  Ok(items)
}

pub fn get_trash_item(conn: &Connection, id: &str) -> anyhow::Result<Option<TrashItem>> {
  conn
    .query_row(
      "SELECT id, storage_path, original_rel_path, name, is_dir, size, trash_rel_path, deleted_at
       FROM trash_items WHERE id = ?1",
      [id],
      |row| {
        Ok(TrashItem {
          id: row.get(0)?,
          storage_path: row.get(1)?,
          original_rel_path: row.get(2)?,
          name: row.get(3)?,
          is_dir: row.get(4)?,
          size: row.get::<_, i64>(5)?.max(0) as u64,
          trash_rel_path: row.get(6)?,
          deleted_at: row.get(7)?,
        })
      },
    )
    .optional()
    .map_err(Into::into)
}

pub fn delete_trash_item(conn: &Connection, id: &str) -> anyhow::Result<()> {
  conn.execute("DELETE FROM trash_items WHERE id = ?1", [id])?;
  Ok(())
}

pub fn clear_trash_items(conn: &Connection) -> anyhow::Result<()> {
  conn.execute("DELETE FROM trash_items", [])?;
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn trash_crud_roundtrip() {
    let conn = Connection::open_in_memory().unwrap();
    create_trash_table(&conn).unwrap();
    let item = TrashItem {
      id: "id-1".into(),
      storage_path: "data".into(),
      original_rel_path: "docs/a.txt".into(),
      name: "a.txt".into(),
      is_dir: false,
      size: 42,
      trash_rel_path: "id-1".into(),
      deleted_at: String::new(),
    };
    insert_trash_item(&conn, &item).unwrap();
    let list = list_trash_items(&conn).unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].original_rel_path, "docs/a.txt");
    assert!(get_trash_item(&conn, "id-1").unwrap().is_some());
    delete_trash_item(&conn, "id-1").unwrap();
    assert!(get_trash_item(&conn, "id-1").unwrap().is_none());
  }
}
