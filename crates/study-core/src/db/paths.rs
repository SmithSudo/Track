use std::ffi::OsString;
use std::path::PathBuf;

use crate::error::CoreError;

/// Canonical bundle identifier shared by `study-desktop` and `study-cli`.
pub const APP_IDENTIFIER: &str = "com.yourname.studytracker";

/// Resolved filesystem paths for SQLite storage, backups, crash marker, and logs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub backups_dir: PathBuf,
    pub lock_file: PathBuf,
    pub logs_dir: PathBuf,
}

/// Resolves canonical storage paths honoring `STUDY_TRACKER_DB_PATH` and `STUDY_TRACKER_DATA_DIR`.
pub fn resolve_paths() -> Result<AppPaths, CoreError> {
    let db_path_env = std::env::var_os("STUDY_TRACKER_DB_PATH");
    let data_dir_env = std::env::var_os("STUDY_TRACKER_DATA_DIR");
    let home_env = std::env::var_os("HOME");

    resolve_paths_from_env(db_path_env, data_dir_env, home_env)
}

fn non_empty_path_var(name: &'static str, value: Option<OsString>) -> Result<Option<PathBuf>, CoreError> {
    match value {
        None => Ok(None),
        Some(raw) => {
            if raw.is_empty() {
                return Err(CoreError::Validation {
                    field: name,
                    message: "environment variable must not be empty".to_string(),
                });
            }
            Ok(Some(PathBuf::from(raw)))
        }
    }
}

fn resolve_paths_from_env(
    db_path_env: Option<OsString>,
    data_dir_env: Option<OsString>,
    home_env: Option<OsString>,
) -> Result<AppPaths, CoreError> {
    let db_override = non_empty_path_var("STUDY_TRACKER_DB_PATH", db_path_env)?;
    let data_dir_override = non_empty_path_var("STUDY_TRACKER_DATA_DIR", data_dir_env)?;

    let (data_dir, db_path, logs_dir) = if let Some(db_path) = db_override {
        let data_dir = match db_path.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => parent.to_path_buf(),
            _ => PathBuf::from("."),
        };
        let logs_dir = data_dir.join("logs");
        (data_dir, db_path, logs_dir)
    } else if let Some(data_dir) = data_dir_override {
        let db_path = data_dir.join("study.db");
        let logs_dir = data_dir.join("logs");
        (data_dir, db_path, logs_dir)
    } else {
        let home = match home_env {
            Some(raw) if !raw.is_empty() => PathBuf::from(raw),
            _ => {
                return Err(CoreError::Io(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "HOME environment variable is not set",
                )));
            }
        };

        #[cfg(target_os = "macos")]
        let (data_dir, logs_dir) = (
            home.join("Library")
                .join("Application Support")
                .join(APP_IDENTIFIER),
            home.join("Library").join("Logs").join(APP_IDENTIFIER),
        );

        #[cfg(not(target_os = "macos"))]
        let (data_dir, logs_dir) = {
            let dir = home.join(".local").join("share").join(APP_IDENTIFIER);
            let logs = dir.join("logs");
            (dir, logs)
        };

        let db_path = data_dir.join("study.db");
        (data_dir, db_path, logs_dir)
    };

    let backups_dir = data_dir.join("backups");
    let lock_file = data_dir.join("desktop.lock");

    Ok(AppPaths {
        data_dir,
        db_path,
        backups_dir,
        lock_file,
        logs_dir,
    })
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    static ENV_MUTEX: Mutex<()> = Mutex::new(());

    #[test]
    fn resolve_paths_respects_study_tracker_data_dir_override() {
        let _guard = ENV_MUTEX.lock().unwrap();
        let prev_db = std::env::var_os("STUDY_TRACKER_DB_PATH");
        let prev_data = std::env::var_os("STUDY_TRACKER_DATA_DIR");

        let temp_dir = tempfile::tempdir().unwrap();
        std::env::remove_var("STUDY_TRACKER_DB_PATH");
        std::env::set_var("STUDY_TRACKER_DATA_DIR", temp_dir.path());

        let paths = resolve_paths().unwrap();
        assert_eq!(paths.data_dir, temp_dir.path());
        assert_eq!(paths.db_path, temp_dir.path().join("study.db"));
        assert_eq!(paths.backups_dir, temp_dir.path().join("backups"));
        assert_eq!(paths.lock_file, temp_dir.path().join("desktop.lock"));
        assert_eq!(paths.logs_dir, temp_dir.path().join("logs"));

        match prev_db {
            Some(v) => std::env::set_var("STUDY_TRACKER_DB_PATH", v),
            None => std::env::remove_var("STUDY_TRACKER_DB_PATH"),
        }
        match prev_data {
            Some(v) => std::env::set_var("STUDY_TRACKER_DATA_DIR", v),
            None => std::env::remove_var("STUDY_TRACKER_DATA_DIR"),
        }
    }

    #[test]
    fn resolve_paths_respects_study_tracker_db_path_override() {
        let temp_dir = tempfile::tempdir().unwrap();
        let custom_db = temp_dir.path().join("custom.sqlite");

        let paths = resolve_paths_from_env(
            Some(custom_db.as_os_str().to_os_string()),
            Some(OsString::from("/ignored/data/dir")),
            None,
        )
        .unwrap();

        assert_eq!(paths.data_dir, temp_dir.path());
        assert_eq!(paths.db_path, custom_db);
        assert_eq!(paths.backups_dir, temp_dir.path().join("backups"));
        assert_eq!(paths.lock_file, temp_dir.path().join("desktop.lock"));
        assert_eq!(paths.logs_dir, temp_dir.path().join("logs"));
    }
}
