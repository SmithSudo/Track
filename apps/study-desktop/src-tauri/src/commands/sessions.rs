use study_core::domain::UtcTimestamp;
use study_core::dto::{
    ActiveSessionDto, HistoryFilter, StopSessionResult, StudyHistoryView, StudySessionDto,
};
use study_core::service::sessions;
use tauri::{AppHandle, State};

use crate::error::ApiError;
use crate::events::Revisioned;
use crate::state::AppState;
use crate::windows;

#[tauri::command]
pub async fn get_active_session(
    state: State<'_, AppState>,
) -> Result<Revisioned<Option<ActiveSessionDto>>, ApiError> {
    state
        .read_db(|conn, _clock| sessions::get_active_session(conn))
        .await
}

#[tauri::command]
pub async fn start_session(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    subtopic_id: Option<i64>,
) -> Result<Revisioned<ActiveSessionDto>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            sessions::start_session(conn, clock, item_id, subtopic_id)
        })
        .await
}

#[tauri::command]
pub async fn stop_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: i64,
    notes: Option<String>,
) -> Result<Revisioned<StopSessionResult>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            sessions::stop_session(conn, clock, session_id, notes)
        })
        .await
}

#[tauri::command]
pub async fn trim_active_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: i64,
    ended_at: UtcTimestamp,
    notes: Option<String>,
) -> Result<Revisioned<StudySessionDto>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            sessions::trim_active_session(conn, clock, session_id, ended_at, notes)
        })
        .await
}

#[tauri::command]
pub async fn discard_active_session(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: i64,
) -> Result<Revisioned<()>, ApiError> {
    state
        .write_db(&app, move |conn, _clock| {
            sessions::discard_active_session(conn, session_id)
        })
        .await
}

#[tauri::command]
pub async fn list_session_history(
    state: State<'_, AppState>,
    filter: HistoryFilter,
) -> Result<Revisioned<StudyHistoryView>, ApiError> {
    state
        .read_db(move |conn, clock| sessions::list_session_history(conn, clock, &filter))
        .await
}

#[tauri::command]
pub fn toggle_history_window(app: AppHandle) -> bool {
    windows::toggle_window(&app, windows::WINDOW_HISTORY)
}
