use study_core::domain::FocusBucket;
use study_core::dto::FocusQueueView;
use study_core::service::focus;
use tauri::{AppHandle, State};

use crate::error::ApiError;
use crate::events::Revisioned;
use crate::state::AppState;
use crate::windows;

#[tauri::command]
pub async fn get_focus_queue(
    state: State<'_, AppState>,
) -> Result<Revisioned<FocusQueueView>, ApiError> {
    state.read_db(focus::get_focus_queue).await
}

#[tauri::command]
pub async fn stage_for_focus(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    subtopic_id: Option<i64>,
    bucket: FocusBucket,
    open_window: bool,
) -> Result<Revisioned<FocusQueueView>, ApiError> {
    let result = state
        .write_db(&app, move |conn, clock| {
            focus::stage_for_focus(conn, clock, item_id, subtopic_id, bucket)
        })
        .await?;

    if open_window {
        windows::show_and_focus(&app, windows::WINDOW_FOCUS);
    }

    Ok(result)
}

#[tauri::command]
pub async fn set_focus_bucket(
    app: AppHandle,
    state: State<'_, AppState>,
    focus_id: i64,
    bucket: FocusBucket,
) -> Result<Revisioned<FocusQueueView>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            focus::set_focus_bucket(conn, clock, focus_id, bucket)
        })
        .await
}

#[tauri::command]
pub async fn reorder_focus_queue(
    app: AppHandle,
    state: State<'_, AppState>,
    bucket: FocusBucket,
    ordered_ids: Vec<i64>,
) -> Result<Revisioned<FocusQueueView>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            focus::reorder_focus_queue(conn, clock, bucket, ordered_ids)
        })
        .await
}

#[tauri::command]
pub async fn remove_from_focus(
    app: AppHandle,
    state: State<'_, AppState>,
    focus_id: i64,
) -> Result<Revisioned<FocusQueueView>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            focus::remove_from_focus(conn, clock, focus_id)
        })
        .await
}

#[tauri::command]
pub async fn clear_focus_queue(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Revisioned<()>, ApiError> {
    state
        .write_db(&app, |conn, _clock| focus::clear_focus_queue(conn))
        .await
}

#[tauri::command]
pub fn toggle_focus_window(app: AppHandle) -> bool {
    windows::toggle_window(&app, windows::WINDOW_FOCUS)
}
