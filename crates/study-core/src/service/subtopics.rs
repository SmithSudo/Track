use rusqlite::Connection;

use crate::clock::Clock;
use crate::domain::validate_non_empty_title;
use crate::dto::{MutationEffects, ServiceOutcome, StudyItemSummary, SubtopicDto};
use crate::error::CoreError;
use crate::repo;
use crate::service::{require_item, require_subtopic, verify_exact_id_set};

/// Appends a new subtopic, unconditionally clears manual completion on the parent (0 -> N -> 0 rule),
/// and bumps parent `updated_at`.
pub fn add_subtopic(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    title: String,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let clean_title = validate_non_empty_title("title", &title)?;
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let _existing = require_item(&tx, item_id, today)?;

    let next_order = repo::subtopics::next_sort_order(&tx, item_id)?;
    repo::subtopics::insert_subtopic(&tx, item_id, &clean_title, next_order)?;
    repo::items::clear_manual_completed(&tx, item_id, now)?;

    let focus_changed = repo::focus::is_item_staged(&tx, item_id)?;
    let summary = require_item(&tx, item_id, today)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: summary,
        effects: MutationEffects {
            backlog_item_id: Some(item_id),
            focus_changed,
            session_changed: false,
        },
    })
}

/// Toggles completion on a subtopic and bumps parent `updated_at`.
pub fn toggle_subtopic(
    conn: &mut Connection,
    clock: &dyn Clock,
    subtopic_id: i64,
    completed: bool,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let subtopic = require_subtopic(&tx, subtopic_id)?;
    repo::subtopics::set_subtopic_completed(&tx, subtopic_id, completed, now)?;
    repo::items::bump_updated_at(&tx, subtopic.item_id, now)?;

    let focus_changed = repo::focus::is_item_staged(&tx, subtopic.item_id)?;
    let summary = require_item(&tx, subtopic.item_id, today)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: summary,
        effects: MutationEffects {
            backlog_item_id: Some(subtopic.item_id),
            focus_changed,
            session_changed: false,
        },
    })
}

/// Reorders subtopics belonging to `item_id` after verifying exact set equality without duplicates.
pub fn reorder_subtopics(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    ordered_ids: Vec<i64>,
) -> Result<ServiceOutcome<Vec<SubtopicDto>>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let _existing = require_item(&tx, item_id, today)?;
    let existing_ids = repo::subtopics::list_subtopic_ids_for_item(&tx, item_id)?;
    verify_exact_id_set("ordered_ids", &existing_ids, &ordered_ids)?;

    for (idx, sub_id) in ordered_ids.iter().enumerate() {
        repo::subtopics::update_subtopic_sort_order(&tx, *sub_id, idx as i64)?;
    }
    repo::items::bump_updated_at(&tx, item_id, now)?;

    let focus_changed = repo::focus::is_item_staged(&tx, item_id)?;
    let updated = repo::subtopics::list_subtopics_for_item(&tx, item_id)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: updated,
        effects: MutationEffects {
            backlog_item_id: Some(item_id),
            focus_changed,
            session_changed: false,
        },
    })
}

/// Deletes a subtopic, bumping parent `updated_at` and reporting focus/session effects.
pub fn delete_subtopic(
    conn: &mut Connection,
    clock: &dyn Clock,
    subtopic_id: i64,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let subtopic = require_subtopic(&tx, subtopic_id)?;
    let item_id = subtopic.item_id;

    let focus_changed = repo::focus::is_item_staged(&tx, item_id)?;
    let session_changed = repo::sessions::has_active_session_for_subtopic(&tx, subtopic_id)?;

    repo::sessions::snapshot_subtopic_title(&tx, subtopic_id, &subtopic.title)?;
    repo::subtopics::delete_subtopic(&tx, subtopic_id)?;
    repo::items::bump_updated_at(&tx, item_id, now)?;

    let summary = require_item(&tx, item_id, today)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: summary,
        effects: MutationEffects {
            backlog_item_id: Some(item_id),
            focus_changed,
            session_changed,
        },
    })
}
