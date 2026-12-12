pub mod backup;
pub mod migrate;
pub mod paths;

pub use rusqlite::Connection;

use crate::clock::Clock;
use crate::db::paths::AppPaths;
use crate::error::CoreError;

/// Applies standard SQLite connection pragmas (WAL, NORMAL sync, foreign keys, 5s busy timeout).
pub fn configure_connection(conn: &Connection) -> Result<(), CoreError> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )?;
    Ok(())
}

/// Creates storage directories, opens the SQLite database, configures pragmas, and runs migrations.
pub fn open_and_migrate(paths: &AppPaths, clock: &dyn Clock) -> Result<Connection, CoreError> {
    std::fs::create_dir_all(&paths.data_dir)?;
    std::fs::create_dir_all(&paths.backups_dir)?;

    let mut conn = Connection::open(&paths.db_path)?;
    configure_connection(&conn)?;
    migrate::run_migrations(&mut conn, Some(paths), clock)?;
    Ok(conn)
}

/// Opens an in-memory SQLite database with foreign keys enabled and all migrations applied.
pub fn open_in_memory(clock: &dyn Clock) -> Result<Connection, CoreError> {
    let mut conn = Connection::open_in_memory()?;
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    migrate::run_migrations(&mut conn, None, clock)?;
    Ok(conn)
}

/// Reads SQLite's `PRAGMA data_version` to detect external process writes (e.g. `study-cli`).
pub fn read_data_version(conn: &Connection) -> Result<i64, CoreError> {
    let version: i64 = conn.query_row("PRAGMA data_version;", [], |row| row.get(0))?;
    Ok(version)
}

#[cfg(test)]
mod tests {
    use chrono::{FixedOffset, TimeZone, Utc};

    use super::*;
    use crate::clock::FixedClock;

    #[test]
    fn open_in_memory_applies_schema_and_reads_data_version() {
        let now = Utc.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap();
        let clock = FixedClock::new(now, FixedOffset::east_opt(0).unwrap());

        let conn = open_in_memory(&clock).unwrap();
        let data_version = read_data_version(&conn).unwrap();
        assert!(data_version >= 1);
    }
}
