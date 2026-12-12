use std::sync::Arc;

use serde::Deserialize;
use study_core::db::backup::{backup_sqlite, export_json, BackupReport};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::ApiError;
use crate::state::AppState;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackupFormat {
    Sqlite,
    Json,
}

#[tauri::command]
pub async fn export_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    format: BackupFormat,
) -> Result<Option<BackupReport>, ApiError> {
    let now_compact = state.clock.now_utc().to_compact_filename_string();
    let (default_name, filter_name, ext) = match format {
        BackupFormat::Sqlite => (
            format!("study-tracker-backup-{now_compact}.db"),
            "SQLite Database",
            "db",
        ),
        BackupFormat::Json => (
            format!("study-tracker-export-{now_compact}.json"),
            "JSON Export",
            "json",
        ),
    };

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter(filter_name, &[ext])
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = rx
        .await
        .map_err(|_| ApiError::internal("backup save dialog channel closed unexpectedly"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };

    let dest_path = file_path
        .into_path()
        .map_err(|err| ApiError::internal(format!("unsupported save destination path: {err}")))?;

    let report = match format {
        BackupFormat::Sqlite => {
            let clock = Arc::clone(&state.clock);
            let db_path = state.paths.db_path.clone();
            tokio::task::spawn_blocking(move || backup_sqlite(&db_path, &dest_path, clock.as_ref()))
                .await
                .map_err(|err| ApiError::internal(format!("backup task failed: {err}")))?
                .map_err(ApiError::from)?
        }
        BackupFormat::Json => {
            let revisioned = state
                .read_db(move |conn, clock| export_json(conn, &dest_path, clock))
                .await?;
            revisioned.data
        }
    };

    Ok(Some(report))
}
