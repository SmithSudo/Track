use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

use crate::domain::{FocusBucket, ItemCategory, UtcTimestamp};

/// Tracks cross-domain side effects produced by a service mutation so delivery layers
/// (Tauri event bus, tray ticker) know exactly which domains changed.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MutationEffects {
    pub backlog_item_id: Option<i64>,
    #[serde(default)]
    pub backlog_changed: bool,
    pub focus_changed: bool,
    pub session_changed: bool,
}

/// Result of batch-archiving all completed, non-archived study items.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveCompletedResult {
    pub archived_count: usize,
    pub archived_item_ids: Vec<i64>,
    pub stopped_session_id: Option<i64>,
}

/// Service return wrapper carrying both the response payload and its `MutationEffects`.
#[derive(Debug, Clone)]
pub struct ServiceOutcome<T> {
    pub data: T,
    pub effects: MutationEffects,
}

/// Read model for a study item backed by `v_study_items_effective`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudyItemSummary {
    pub id: i64,
    pub title: String,
    pub category: ItemCategory,
    pub priority: u8,
    pub deadline: Option<NaiveDate>,
    pub notes: Option<String>,
    pub is_archived: bool,
    pub created_at: UtcTimestamp,
    pub updated_at: UtcTimestamp,
    pub total_subtopics: i64,
    pub completed_subtopics: i64,
    pub effective_completed: bool,
    pub effective_completed_at: Option<UtcTimestamp>,
    pub is_overdue: bool,
}

/// Checklist child belonging to a `study_items` parent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SubtopicDto {
    pub id: i64,
    pub item_id: i64,
    pub title: String,
    pub is_completed: bool,
    pub completed_at: Option<UtcTimestamp>,
    pub sort_order: i64,
}

/// Execution log entry with duration derived in Rust from `[started_at, COALESCE(ended_at, now)]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudySessionDto {
    pub id: i64,
    pub item_id: Option<i64>,
    pub item_title: String,
    pub item_category: ItemCategory,
    pub subtopic_id: Option<i64>,
    pub subtopic_title: Option<String>,
    pub started_at: UtcTimestamp,
    pub ended_at: Option<UtcTimestamp>,
    pub duration_secs: i64,
    pub notes: Option<String>,
}

/// Filter parameters for study history queries.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryFilter {
    pub category: Option<ItemCategory>,
    pub search: Option<String>,
}

/// Complete state snapshot for the Study History Window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudyHistoryView {
    pub sessions: Vec<StudySessionDto>,
    pub total_sessions: i64,
    pub total_logged_secs: i64,
    pub today_logged_secs: i64,
}

/// Full item view combining summary, ordered subtopics, and recent sessions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StudyItemDetail {
    pub item: StudyItemSummary,
    pub subtopics: Vec<SubtopicDto>,
    pub recent_sessions: Vec<StudySessionDto>,
}

/// Currently running study session (`ended_at IS NULL`) hydrated with parent/subtopic titles.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ActiveSessionDto {
    pub id: i64,
    pub item_id: i64,
    pub item_title: String,
    pub item_category: ItemCategory,
    pub subtopic_id: Option<i64>,
    pub subtopic_title: Option<String>,
    pub started_at: UtcTimestamp,
}

/// Result of stopping an active timer, flagging backward NTP clock skew if clamped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StopSessionResult {
    pub session: StudySessionDto,
    pub clock_skew_detected: bool,
}

/// Single staged entry in the Focus Window (`now` or `today`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FocusEntryDto {
    pub focus_id: i64,
    pub bucket: FocusBucket,
    pub sort_order: i64,
    pub added_at: UtcTimestamp,
    pub item: StudyItemSummary,
    pub subtopic: Option<SubtopicDto>,
}

/// Complete state snapshot for the Focus Window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FocusQueueView {
    pub selected_date: NaiveDate,
    pub now: Vec<FocusEntryDto>,
    pub today: Vec<FocusEntryDto>,
    pub active_session: Option<ActiveSessionDto>,
    pub today_logged_secs: i64,
}

/// Filter parameters for backlog queries.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemFilter {
    pub category: Option<ItemCategory>,
    #[serde(default)]
    pub archived: bool,
    pub completed: Option<bool>,
}

/// Ordering modes for backlog queries.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ItemSort {
    #[default]
    PriorityDeadline,
    CreatedDesc,
    UpdatedDesc,
}

/// Typed creation payload for a new `study_items` record and optional initial subtopics.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateItemInput {
    pub title: String,
    pub category: ItemCategory,
    pub priority: u8,
    pub deadline: Option<NaiveDate>,
    pub notes: Option<String>,
    #[serde(default)]
    pub initial_subtopics: Vec<String>,
}
