pub mod storage;
pub mod user;
use std::sync::Arc;

use rusqlite::Connection;
use tokio::sync::Mutex;

pub type DBConnection = Arc<Mutex<Connection>>;

pub fn init_db() -> anyhow::Result<DBConnection> {
  let conn = Connection::open("./data.db")?;

  user::create_user_database(&conn)?;
  user::create_passkey_table(&conn)?;
  storage::create_storage_database(&conn)?;
  conn.execute("CREATE TABLE IF NOT EXISTS directory_upload_tokens (id TEXT PRIMARY KEY NOT NULL, path TEXT NOT NULL, digest TEXT NOT NULL UNIQUE)", [])?;
  Ok(Arc::new(Mutex::new(conn)))
}
