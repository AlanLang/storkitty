pub mod share;
pub mod storage;
pub mod trash;
pub mod user;
use std::sync::Arc;

use rusqlite::Connection;
use tokio::sync::Mutex;

pub type DBConnection = Arc<Mutex<Connection>>;

pub fn init_db() -> anyhow::Result<DBConnection> {
  let mut conn = Connection::open("./data.db")?;
  conn.execute_batch(
    "PRAGMA journal_mode = WAL;
     PRAGMA foreign_keys = ON;
     PRAGMA busy_timeout = 5000;",
  )?;

  user::create_user_database(&conn)?;
  user::create_passkey_table(&conn)?;
  storage::create_storage_database(&conn)?;
  trash::create_trash_table(&conn)?;
  share::create_share_table(&conn)?;
  let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
  tx.execute(
    "CREATE TABLE IF NOT EXISTS directory_upload_tokens (
      id TEXT PRIMARY KEY NOT NULL,
      path TEXT NOT NULL,
      digest TEXT NOT NULL UNIQUE,
      note TEXT NOT NULL DEFAULT ''
    )",
    [],
  )?;
  let has_note: bool = tx.query_row(
    "SELECT EXISTS(SELECT 1 FROM pragma_table_info('directory_upload_tokens') WHERE name = 'note')",
    [],
    |row| row.get(0),
  )?;
  if !has_note {
    tx.execute(
      "ALTER TABLE directory_upload_tokens ADD COLUMN note TEXT NOT NULL DEFAULT ''",
      [],
    )?;
  }
  tx.commit()?;
  Ok(Arc::new(Mutex::new(conn)))
}
