use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use tracing::info;

use crate::clock::Clock;
use crate::domain::UtcTimestamp;
use crate::error::CoreError;

/// Metadata returned after completing a SQLite or JSON backup.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupReport {
    pub destination: String,
    pub bytes_written: u64,
    pub created_at: UtcTimestamp,
}

#[derive(Debug, Serialize, Deserialize)]
struct ExportStudyItem {
    id: i64,
    title: String,
    category: String,
    priority: i64,
    deadline: Option<String>,
    notes: Option<String>,
    manual_completed: bool,
    manual_completed_at: Option<String>,
    is_archived: bool,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct ExportSubtopic {
    id: i64,
    item_id: i64,
    title: String,
    is_completed: bool,
    completed_at: Option<String>,
    sort_order: i64,
}

#[derive(Debug, Serialize, Deserialize)]
struct ExportFocusQueueRow {
    id: i64,
    selected_date: String,
    item_id: i64,
    subtopic_id: Option<i64>,
    bucket: String,
    sort_order: i64,
    added_at: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct ExportStudySession {
    id: i64,
    item_id: Option<i64>,
    item_title: String,
    item_category: String,
    subtopic_id: Option<i64>,
    subtopic_title: Option<String>,
    started_at: String,
    ended_at: Option<String>,
    notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct JsonExportEnvelope {
    schema_version: u32,
    exported_at: UtcTimestamp,
    study_items: Vec<ExportStudyItem>,
    subtopics: Vec<ExportSubtopic>,
    focus_queue: Vec<ExportFocusQueueRow>,
    study_sessions: Vec<ExportStudySession>,
}

fn path_to_utf8_string(path: &Path) -> Result<String, CoreError> {
    path.to_str().map(ToOwned::to_owned).ok_or_else(|| {
        CoreError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "filesystem path is not valid UTF-8",
        ))
    })
}

fn resolve_dest_paths(dest_path: &Path, now: UtcTimestamp) -> Result<(PathBuf, PathBuf), CoreError> {
    let dest_parent = dest_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(dest_parent)?;

    let abs_parent = std::fs::canonicalize(dest_parent)?;
    let file_name = dest_path.file_name().ok_or_else(|| CoreError::Validation {
        field: "destination",
        message: "backup destination must include a file name".to_string(),
    })?;

    let abs_dest = abs_parent.join(file_name);
    let temp_path = abs_parent.join(format!(
        ".study-backup-{}-{}.tmp",
        std::process::id(),
        now.to_compact_filename_string()
    ));

    Ok((abs_dest, temp_path))
}

/// Creates a non-blocking, consistent SQLite snapshot using `PRAGMA query_only = ON`,
/// parameterized `VACUUM INTO ?1` to a sibling temp file, and atomic `std::fs::rename`.
pub fn backup_sqlite(
    db_path: &Path,
    dest_path: &Path,
    clock: &dyn Clock,
) -> Result<BackupReport, CoreError> {
    let now = clock.now_utc();
    let (abs_dest, temp_path) = resolve_dest_paths(dest_path, now)?;
    let temp_path_str = path_to_utf8_string(&temp_path)?;

    // Never open with SQLITE_OPEN_READ_ONLY so cold WAL databases without an active -shm open cleanly.
    // Note: PRAGMA query_only = ON cannot be enabled before VACUUM INTO because SQLite treats
    // writing the destination database inside VACUUM INTO as a write on the same connection
    // (returning SQLITE_READONLY). VACUUM INTO only takes a read snapshot on the source DB.
    let conn = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    conn.execute_batch("PRAGMA busy_timeout = 5000;")?;

    if let Err(err) = conn.execute("VACUUM INTO ?1", [&temp_path_str]) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(err.into());
    }
    drop(conn);

    if let Err(err) = std::fs::rename(&temp_path, &abs_dest) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(err.into());
    }

    let bytes_written = std::fs::metadata(&abs_dest)?.len();
    let destination = path_to_utf8_string(&abs_dest)?;
    info!(destination = %destination, bytes_written, "completed SQLite backup");

    Ok(BackupReport {
        destination,
        bytes_written,
        created_at: now,
    })
}

/// Exports all tables from `conn` into a versioned JSON envelope via sibling temp file + atomic rename.
pub fn export_json(
    conn: &Connection,
    dest_path: &Path,
    clock: &dyn Clock,
) -> Result<BackupReport, CoreError> {
    let now = clock.now_utc();
    let (abs_dest, temp_path) = resolve_dest_paths(dest_path, now)?;

    let schema_version: u32 = conn.query_row("PRAGMA user_version;", [], |row| row.get(0))?;

    let study_items = {
        let mut stmt = conn.prepare(
            "SELECT id, title, category, priority, deadline, notes,
                    manual_completed, manual_completed_at, is_archived, created_at, updated_at
             FROM study_items
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ExportStudyItem {
                id: row.get(0)?,
                title: row.get(1)?,
                category: row.get(2)?,
                priority: row.get(3)?,
                deadline: row.get(4)?,
                notes: row.get(5)?,
                manual_completed: row.get(6)?,
                manual_completed_at: row.get(7)?,
                is_archived: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let subtopics = {
        let mut stmt = conn.prepare(
            "SELECT id, item_id, title, is_completed, completed_at, sort_order
             FROM subtopics
             ORDER BY item_id ASC, sort_order ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ExportSubtopic {
                id: row.get(0)?,
                item_id: row.get(1)?,
                title: row.get(2)?,
                is_completed: row.get(3)?,
                completed_at: row.get(4)?,
                sort_order: row.get(5)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let focus_queue = {
        let mut stmt = conn.prepare(
            "SELECT id, selected_date, item_id, subtopic_id, bucket, sort_order, added_at
             FROM focus_queue
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ExportFocusQueueRow {
                id: row.get(0)?,
                selected_date: row.get(1)?,
                item_id: row.get(2)?,
                subtopic_id: row.get(3)?,
                bucket: row.get(4)?,
                sort_order: row.get(5)?,
                added_at: row.get(6)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let study_sessions = {
        let mut stmt = conn.prepare(
            "SELECT id, item_id, item_title, item_category, subtopic_id, subtopic_title,
                    started_at, ended_at, notes
             FROM study_sessions
             ORDER BY id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(ExportStudySession {
                id: row.get(0)?,
                item_id: row.get(1)?,
                item_title: row.get(2)?,
                item_category: row.get(3)?,
                subtopic_id: row.get(4)?,
                subtopic_title: row.get(5)?,
                started_at: row.get(6)?,
                ended_at: row.get(7)?,
                notes: row.get(8)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    let envelope = JsonExportEnvelope {
        schema_version,
        exported_at: now,
        study_items,
        subtopics,
        focus_queue,
        study_sessions,
    };

    let json_bytes = serde_json::to_vec_pretty(&envelope).map_err(std::io::Error::other)?;

    let write_res = (|| -> Result<(), CoreError> {
        let mut file = File::create(&temp_path)?;
        file.write_all(&json_bytes)?;
        file.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&temp_path);
        return Err(err);
    }

    if let Err(err) = std::fs::rename(&temp_path, &abs_dest) {
        let _ = std::fs::remove_file(&temp_path);
        return Err(err.into());
    }

    let bytes_written = std::fs::metadata(&abs_dest)?.len();
    let destination = path_to_utf8_string(&abs_dest)?;
    info!(destination = %destination, bytes_written, "completed JSON export");

    Ok(BackupReport {
        destination,
        bytes_written,
        created_at: now,
    })
}

#[cfg(test)]
mod tests {
    use chrono::{FixedOffset, TimeZone, Utc};

    use super::*;
    use crate::clock::FixedClock;
    use crate::db::{open_and_migrate, open_in_memory};
    use crate::db::paths::AppPaths;

    fn test_clock() -> FixedClock {
        let now = Utc.with_ymd_and_hms(2026, 12, 10, 14, 30, 0).unwrap();
        FixedClock::new(now, FixedOffset::east_opt(0).unwrap())
    }

    fn test_paths(base: &Path) -> AppPaths {
        let data_dir = base.to_path_buf();
        AppPaths {
            db_path: data_dir.join("study.db"),
            backups_dir: data_dir.join("backups"),
            lock_file: data_dir.join("desktop.lock"),
            logs_dir: data_dir.join("logs"),
            data_dir,
        }
    }

    #[test]
    fn test_backup_sqlite_cold_wal_and_overwrite() {
        let temp_dir = tempfile::tempdir().unwrap();
        let paths = test_paths(&temp_dir.path().join("data"));
        let clock = test_clock();

        // Write a row and drop the connection so the database is in cold WAL state.
        {
            let conn = open_and_migrate(&paths, &clock).unwrap();
            conn.execute(
                "INSERT INTO study_items (title, category, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4)",
                (
                    "First Item",
                    "project",
                    "2026-12-10T14:30:00.000Z",
                    "2026-12-10T14:30:00.000Z",
                ),
            )
            .unwrap();
        }

        let dest = temp_dir.path().join("exports").join("snapshot.db");
        let report1 = backup_sqlite(&paths.db_path, &dest, &clock).unwrap();
        assert!(report1.bytes_written > 0);
        assert!(dest.exists());

        {
            let backup_conn = Connection::open(&dest).unwrap();
            let count: i64 = backup_conn
                .query_row("SELECT COUNT(*) FROM study_items", [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 1);
        }

        // Write a second row, close DB again, and overwrite the exact same destination path.
        clock.advance(chrono::Duration::seconds(5));
        {
            let conn = open_and_migrate(&paths, &clock).unwrap();
            conn.execute(
                "INSERT INTO study_items (title, category, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4)",
                (
                    "Second Item",
                    "skill",
                    "2026-12-10T14:30:05.000Z",
                    "2026-12-10T14:30:05.000Z",
                ),
            )
            .unwrap();
        }

        let report2 = backup_sqlite(&paths.db_path, &dest, &clock).unwrap();
        assert!(report2.bytes_written > 0);

        let backup_conn = Connection::open(&dest).unwrap();
        let count_after: i64 = backup_conn
            .query_row("SELECT COUNT(*) FROM study_items", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count_after, 2);
    }

    #[test]
    fn test_export_json_atomic_overwrite() {
        let temp_dir = tempfile::tempdir().unwrap();
        let clock = test_clock();
        let conn = open_in_memory(&clock).unwrap();

        conn.execute(
            "INSERT INTO study_items (title, category, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4)",
            (
                "Distributed Systems",
                "topic",
                "2026-12-10T14:30:00.000Z",
                "2026-12-10T14:30:00.000Z",
            ),
        )
        .unwrap();
        conn.execute(
            "INSERT INTO subtopics (item_id, title, sort_order) VALUES (1, 'Raft Consensus', 0)",
            [],
        )
        .unwrap();

        let dest = temp_dir.path().join("export.json");
        std::fs::write(&dest, b"stale non-json content").unwrap();

        let report = export_json(&conn, &dest, &clock).unwrap();
        assert!(report.bytes_written > 0);

        let raw = std::fs::read_to_string(&dest).unwrap();
        let parsed: JsonExportEnvelope = serde_json::from_str(&raw).unwrap();
        assert_eq!(parsed.schema_version, 2);
        assert_eq!(
            parsed.exported_at.to_fixed_string(),
            "2026-12-10T14:30:00.000Z"
        );
        assert_eq!(parsed.study_items.len(), 1);
        assert_eq!(parsed.study_items[0].title, "Distributed Systems");
        assert_eq!(parsed.subtopics.len(), 1);
        assert_eq!(parsed.subtopics[0].title, "Raft Consensus");
        assert!(parsed.focus_queue.is_empty());
        assert!(parsed.study_sessions.is_empty());
    }
}
