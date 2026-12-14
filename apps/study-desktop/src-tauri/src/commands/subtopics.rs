use study_core::dto::{StudyItemSummary, SubtopicDto};
use study_core::service::subtopics;
use tauri::{AppHandle, State};

use crate::error::ApiError;
use crate::events::Revisioned;
use crate::state::AppState;

#[tauri::command]
pub async fn add_subtopic(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    title: String,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            subtopics::add_subtopic(conn, clock, item_id, title)
        })
        .await
}

#[tauri::command]
pub async fn toggle_subtopic(
    app: AppHandle,
    state: State<'_, AppState>,
    subtopic_id: i64,
    completed: bool,
    auto_archive: Option<bool>,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    let auto_archive = auto_archive.unwrap_or(false);
    state
        .write_db(&app, move |conn, clock| {
            subtopics::toggle_subtopic_with_auto_archive(
                conn,
                clock,
                subtopic_id,
                completed,
                auto_archive,
            )
        })
        .await
}

#[tauri::command]
pub async fn reorder_subtopics(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    ordered_ids: Vec<i64>,
) -> Result<Revisioned<Vec<SubtopicDto>>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            subtopics::reorder_subtopics(conn, clock, item_id, ordered_ids)
        })
        .await
}

#[tauri::command]
pub async fn delete_subtopic(
    app: AppHandle,
    state: State<'_, AppState>,
    subtopic_id: i64,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            subtopics::delete_subtopic(conn, clock, subtopic_id)
        })
        .await
}
