#[cfg(windows)]
pub mod protected_sync;

use rusqlite::{Connection, TransactionBehavior};
use serde::Serialize;
use std::{fs, io::Write, path::Path, time::Duration};

pub const LIMIT: u64 = 32 * 1024 * 1024;
const SCHEMA_VERSION: i64 = 1;

pub fn database(directory: &Path) -> Result<Connection, Box<dyn std::error::Error>> {
    fs::create_dir_all(directory)?;
    let mut db = Connection::open(directory.join("budget.sqlite3"))?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "synchronous", "FULL")?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    match version {
        0 => {
            tx.execute_batch(
                "CREATE TABLE document (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, body TEXT);
                 INSERT INTO document VALUES (1,0,NULL);",
            )?;
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        }
        SCHEMA_VERSION => (),
        _ => return Err("unsupported database version".into()),
    }
    tx.commit()?;
    Ok(db)
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Document {
    revision: i64,
    body: Option<String>,
}

pub fn read_document(db: &Connection) -> rusqlite::Result<Document> {
    db.query_row("SELECT revision,body FROM document WHERE id=1", [], |row| {
        Ok(Document {
            revision: row.get(0)?,
            body: row.get(1)?,
        })
    })
}

pub fn write_document(db: &Connection, revision: i64, body: &str) -> Result<i64, String> {
    let version = (body.len() as u64 <= LIMIT)
        .then(|| serde_json::from_str::<serde_json::Value>(body).ok())
        .flatten()
        .and_then(|value| value.get("schemaVersion").and_then(|v| v.as_i64()));
    if version != Some(SCHEMA_VERSION) {
        return Err("保存データの形式またはサイズが無効です。".into());
    }
    let count = db
        .execute(
            "UPDATE document SET body=?1, revision=revision+1 WHERE id=1 AND revision=?2",
            rusqlite::params![body, revision],
        )
        .map_err(|_| "保存できませんでした。".to_string())?;
    if count != 1 {
        return Err("別の画面でデータが更新されました。アプリを開き直してください。".into());
    }
    Ok(revision + 1)
}

pub fn write_backup(path: &Path, body: &str) -> std::io::Result<()> {
    let parent = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(body.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_persistence_and_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let body = r#"{"schemaVersion":1,"test":"架空"}"#;
        let db = database(dir.path()).unwrap();
        assert_eq!(
            read_document(&db).unwrap(),
            Document {
                revision: 0,
                body: None
            }
        );
        assert_eq!(write_document(&db, 0, body), Ok(1));
        let reopened = database(dir.path()).unwrap();
        assert!(write_document(&reopened, 0, r#"{"schemaVersion":1}"#).is_err());
        assert!(write_document(&reopened, 1, r#"{"schemaVersion":2}"#).is_err());
        assert_eq!(
            read_document(&reopened).unwrap(),
            Document {
                revision: 1,
                body: Some(body.into())
            }
        );
    }

    #[test]
    fn backup_replaces_the_previous_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("budget.backup.json");
        write_backup(&path, r#"{"schemaVersion":1}"#).unwrap();
        let body = r#"{"schemaVersion":1,"test":"架空"}"#;
        write_backup(&path, body).unwrap();
        assert_eq!(fs::read_to_string(path).unwrap(), body);
    }
}
