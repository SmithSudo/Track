use std::path::Path;

use rusqlite::Connection;
use tracing::info;

use crate::clock::Clock;
use crate::db::paths::AppPaths;
use crate::error::CoreError;

/// A forward-only SQLite schema migration.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    pub version: u32,
    pub name: &'static str,
    pub sql: &'static str,
}

/// Ordered list of all schema migrations embedded in the binary.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "init",
        sql: include_str!("../../migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        name: "decouple_sessions",
        sql: include_str!("../../migrations/0002_decouple_sessions.sql"),
    },
];

/// RAII guard that disables `PRAGMA foreign_keys` outside a transaction and unconditionally
/// restores `PRAGMA foreign_keys = ON` when dropped (including on error unwinds).
struct ForeignKeyOffGuard<'a>(&'a Connection);

impl<'a> ForeignKeyOffGuard<'a> {
    fn new(conn: &'a Connection) -> Result<Self, CoreError> {
        if !conn.is_autocommit() {
            return Err(CoreError::Conflict(
                "cannot toggle PRAGMA foreign_keys inside an active transaction".to_string(),
            ));
        }
        conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
        Ok(Self(conn))
    }
}

impl Drop for ForeignKeyOffGuard<'_> {
    fn drop(&mut self) {
        let _ = self.0.execute_batch("PRAGMA foreign_keys = ON;");
    }
}

/// Runs all pending embedded forward-only migrations.
pub fn run_migrations(
    conn: &mut Connection,
    paths: Option<&AppPaths>,
    clock: &dyn Clock,
) -> Result<(), CoreError> {
    run_migration_list(conn, MIGRATIONS, paths, clock)
}

fn path_to_utf8_string(path: &Path) -> Result<String, CoreError> {
    path.to_str().map(ToOwned::to_owned).ok_or_else(|| {
        CoreError::Io(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "filesystem path is not valid UTF-8",
        ))
    })
}

fn apply_single_migration(conn: &Connection, migration: &Migration) -> Result<(), CoreError> {
    conn.execute_batch(migration.sql)?;

    let fk_violations = {
        let mut stmt = conn.prepare("PRAGMA foreign_key_check;")?;
        let mut rows = stmt.query([])?;
        let mut count = 0usize;
        while rows.next()?.is_some() {
            count += 1;
        }
        count
    };

    if fk_violations > 0 {
        return Err(CoreError::Conflict(format!(
            "migration v{} ({}) failed PRAGMA foreign_key_check with {} violation(s)",
            migration.version, migration.name, fk_violations
        )));
    }

    conn.execute_batch(&format!("PRAGMA user_version = {};", migration.version))?;
    Ok(())
}

/// Applies pending migrations from `migrations` safely with pre-migration backup and RAII FK guard.
pub(crate) fn run_migration_list(
    conn: &mut Connection,
    migrations: &[Migration],
    paths: Option<&AppPaths>,
    clock: &dyn Clock,
) -> Result<(), CoreError> {
    let current_version: u32 = conn.query_row("PRAGMA user_version;", [], |row| row.get(0))?;

    let pending: Vec<&Migration> = migrations
        .iter()
        .filter(|m| m.version > current_version)
        .collect();

    if pending.is_empty() {
        return Ok(());
    }

    if current_version > 0 {
        if let Some(app_paths) = paths {
            std::fs::create_dir_all(&app_paths.backups_dir)?;
            let abs_backups_dir = std::fs::canonicalize(&app_paths.backups_dir)?;
            let target_version = pending
                .last()
                .map(|m| m.version)
                .unwrap_or(current_version);
            let backup_file = abs_backups_dir.join(format!(
                "pre-v{}-{}.db",
                target_version,
                clock.now_utc().to_compact_filename_string()
            ));
            let backup_path_str = path_to_utf8_string(&backup_file)?;

            info!(
                current_version,
                target_version,
                backup_path = %backup_path_str,
                "creating pre-migration backup"
            );
            conn.execute("VACUUM INTO ?1", [&backup_path_str])?;
        }
    }

    let fk_guard = ForeignKeyOffGuard::new(conn)?;

    for migration in pending {
        info!(
            version = migration.version,
            name = migration.name,
            "applying SQLite migration"
        );
        conn.execute_batch("BEGIN IMMEDIATE;")?;

        match apply_single_migration(conn, migration) {
            Ok(()) => {
                conn.execute_batch("COMMIT;")?;
            }
            Err(err) => {
                let _ = conn.execute_batch("ROLLBACK;");
                return Err(err);
            }
        }
    }

    drop(fk_guard);
    Ok(())
}

#[cfg(test)]
mod tests {
    use chrono::{FixedOffset, TimeZone, Utc};

    use super::*;
    use crate::clock::FixedClock;
    use crate::db::{configure_connection, open_and_migrate};
    use crate::db::paths::AppPaths;

    fn test_clock() -> FixedClock {
        let now = Utc.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap();
        FixedClock::new(now, FixedOffset::east_opt(0).unwrap())
    }

    fn test_paths(base: &std::path::Path) -> AppPaths {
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
    fn test_fresh_migration_and_idempotency() {
        let temp_dir = tempfile::tempdir().unwrap();
        let paths = test_paths(temp_dir.path());
        let clock = test_clock();

        let mut conn = open_and_migrate(&paths, &clock).unwrap();

        let user_version: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode;", [], |row| row.get(0))
            .unwrap();
        let foreign_keys: i64 = conn
            .query_row("PRAGMA foreign_keys;", [], |row| row.get(0))
            .unwrap();

        assert_eq!(user_version, MIGRATIONS.len() as u32);
        assert_eq!(journal_mode.to_lowercase(), "wal");
        assert_eq!(foreign_keys, 1);

        // Running migrations again is a clean no-op and creates no pre-migration backup.
        run_migrations(&mut conn, Some(&paths), &clock).unwrap();

        let user_version_after: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        assert_eq!(user_version_after, MIGRATIONS.len() as u32);
        assert_eq!(
            std::fs::read_dir(&paths.backups_dir).unwrap().count(),
            0,
            "idempotent migration run should not create backup files"
        );
    }

    #[test]
    fn test_pre_migration_backup_with_special_chars_in_path() {
        let temp_dir = tempfile::tempdir().unwrap();
        let special_dir = temp_dir.path().join("user's data");
        let paths = test_paths(&special_dir);
        let clock = test_clock();

        let mut conn = open_and_migrate(&paths, &clock).unwrap();

        conn.execute(
            "INSERT INTO study_items (title, category, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4)",
            (
                "Learn SQLite",
                "topic",
                "2026-12-10T12:00:00.000Z",
                "2026-12-10T12:00:00.000Z",
            ),
        )
        .unwrap();

        let v3_migrations = [
            MIGRATIONS[0],
            MIGRATIONS[1],
            Migration {
                version: 3,
                name: "add_marker_table",
                sql: "CREATE TABLE migration_marker (id INTEGER PRIMARY KEY);",
            },
        ];

        run_migration_list(&mut conn, &v3_migrations, Some(&paths), &clock).unwrap();

        let user_version: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        assert_eq!(user_version, 3);

        let expected_backup = std::fs::canonicalize(&paths.backups_dir)
            .unwrap()
            .join("pre-v3-20261210T120000.000Z.db");
        assert!(
            expected_backup.exists(),
            "expected pre-migration backup at {:?}",
            expected_backup
        );

        let backup_conn = Connection::open(&expected_backup).unwrap();
        let title: String = backup_conn
            .query_row("SELECT title FROM study_items WHERE id = 1", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(title, "Learn SQLite");
        let backup_version: u32 = backup_conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        assert_eq!(backup_version, 2);
    }

    #[test]
    fn test_fk_guard_restores_on_failed_migration() {
        let temp_dir = tempfile::tempdir().unwrap();
        let paths = test_paths(temp_dir.path());
        let clock = test_clock();

        let mut conn = open_and_migrate(&paths, &clock).unwrap();
        configure_connection(&conn).unwrap();

        // Case 1: Invalid SQL inside v3 migration.
        let bad_sql_migrations = [
            MIGRATIONS[0],
            MIGRATIONS[1],
            Migration {
                version: 3,
                name: "broken_sql",
                sql: "CREATE TABLE partial_ok (id INTEGER PRIMARY KEY); THIS IS NOT VALID SQL;",
            },
        ];
        let err = run_migration_list(&mut conn, &bad_sql_migrations, Some(&paths), &clock)
            .unwrap_err();
        assert!(matches!(err, CoreError::Database(_)));

        let version_after_sql_err: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        let fk_after_sql_err: i64 = conn
            .query_row("PRAGMA foreign_keys;", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version_after_sql_err, 2);
        assert_eq!(fk_after_sql_err, 1);

        // Case 2: Migration introduces a foreign-key integrity violation caught by PRAGMA foreign_key_check.
        clock.advance(chrono::Duration::seconds(1));
        let bad_fk_migrations = [
            MIGRATIONS[0],
            MIGRATIONS[1],
            Migration {
                version: 3,
                name: "fk_violation",
                sql: "INSERT INTO subtopics (item_id, title) VALUES (999999, 'orphan subtopic');",
            },
        ];
        let fk_err =
            run_migration_list(&mut conn, &bad_fk_migrations, Some(&paths), &clock).unwrap_err();
        assert!(matches!(fk_err, CoreError::Conflict(_)));

        let version_after_fk_err: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        let fk_after_fk_err: i64 = conn
            .query_row("PRAGMA foreign_keys;", [], |row| row.get(0))
            .unwrap();
        let subtopic_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM subtopics", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version_after_fk_err, 2);
        assert_eq!(fk_after_fk_err, 1);
        assert_eq!(subtopic_count, 0);
    }

    #[test]
    fn test_v1_to_v2_decouple_sessions_preserves_and_backfills_history() {
        let temp_dir = tempfile::tempdir().unwrap();
        let paths = test_paths(temp_dir.path());
        let clock = test_clock();

        let mut conn = Connection::open(&paths.db_path).unwrap();
        configure_connection(&conn).unwrap();
        run_migration_list(&mut conn, &[MIGRATIONS[0]], Some(&paths), &clock).unwrap();

        conn.execute(
            "INSERT INTO study_items (id, title, category, created_at, updated_at)
             VALUES (1, 'Distributed Systems', 'topic', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO subtopics (id, item_id, title, sort_order)
             VALUES (10, 1, 'Raft Consensus', 0)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO study_sessions (id, item_id, subtopic_id, started_at, ended_at, notes)
             VALUES (100, 1, 10, '2026-12-10T10:00:00.000Z', '2026-12-10T10:30:00.000Z', 'read paper')",
            [],
        )
        .unwrap();

        run_migrations(&mut conn, Some(&paths), &clock).unwrap();

        let user_version: u32 = conn
            .query_row("PRAGMA user_version;", [], |row| row.get(0))
            .unwrap();
        assert_eq!(user_version, 2);

        // Deleting the item must now succeed and leave the migrated session intact.
        conn.execute("DELETE FROM study_items WHERE id = 1", [])
            .unwrap();

        let (item_id, item_title, item_category, sub_id, sub_title, notes): (
            Option<i64>,
            String,
            String,
            Option<i64>,
            Option<String>,
            Option<String>,
        ) = conn
            .query_row(
                "SELECT item_id, item_title, item_category, subtopic_id, subtopic_title, notes
                 FROM study_sessions WHERE id = 100",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                    ))
                },
            )
            .unwrap();

        assert_eq!(item_id, None);
        assert_eq!(item_title, "Distributed Systems");
        assert_eq!(item_category, "topic");
        assert_eq!(sub_id, None);
        assert_eq!(sub_title.as_deref(), Some("Raft Consensus"));
        assert_eq!(notes.as_deref(), Some("read paper"));
    }
}
