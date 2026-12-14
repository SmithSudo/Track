use chrono::NaiveDate;
use study_core::domain::{ItemCategory, UpdateItemPatch};
use study_core::dto::{
    ArchiveCompletedResult, CreateItemInput, ItemFilter, ItemSort, StudyItemDetail,
    StudyItemSummary,
};
use study_core::service::items;
use tauri::{AppHandle, State};

use crate::error::ApiError;
use crate::events::Revisioned;
use crate::state::AppState;

#[tauri::command]
pub async fn list_items(
    state: State<'_, AppState>,
    filter: ItemFilter,
    sort: ItemSort,
) -> Result<Revisioned<Vec<StudyItemSummary>>, ApiError> {
    state
        .read_db(move |conn, clock| items::list_items(conn, clock, &filter, sort))
        .await
}

#[tauri::command]
pub async fn get_item_detail(
    state: State<'_, AppState>,
    item_id: i64,
) -> Result<Revisioned<StudyItemDetail>, ApiError> {
    state
        .read_db(move |conn, clock| items::get_item_detail(conn, clock, item_id))
        .await
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_item(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    category: ItemCategory,
    priority: u8,
    deadline: Option<NaiveDate>,
    notes: Option<String>,
    initial_subtopics: Vec<String>,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    let input = CreateItemInput {
        title,
        category,
        priority,
        deadline,
        notes,
        initial_subtopics,
    };
    state
        .write_db(&app, move |conn, clock| {
            items::create_item(conn, clock, input)
        })
        .await
}

#[tauri::command]
pub async fn update_item(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    patch: UpdateItemPatch,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            items::update_item(conn, clock, item_id, patch)
        })
        .await
}

#[tauri::command]
pub async fn toggle_item_manual(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    completed: bool,
    auto_archive: Option<bool>,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    let auto_archive = auto_archive.unwrap_or(false);
    state
        .write_db(&app, move |conn, clock| {
            items::toggle_item_manual_with_auto_archive(
                conn,
                clock,
                item_id,
                completed,
                auto_archive,
            )
        })
        .await
}

#[tauri::command]
pub async fn archive_completed_tasks(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Revisioned<ArchiveCompletedResult>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            items::archive_completed_tasks(conn, clock)
        })
        .await
}

#[tauri::command]
pub async fn archive_item(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
    archived: bool,
) -> Result<Revisioned<StudyItemSummary>, ApiError> {
    state
        .write_db(&app, move |conn, clock| {
            items::archive_item(conn, clock, item_id, archived)
        })
        .await
}

#[tauri::command]
pub async fn delete_item(
    app: AppHandle,
    state: State<'_, AppState>,
    item_id: i64,
) -> Result<Revisioned<()>, ApiError> {
    state
        .write_db(&app, move |conn, _clock| items::delete_item(conn, item_id))
        .await
}
