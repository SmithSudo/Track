use rusqlite::Connection;

use crate::clock::Clock;
use crate::domain::{validate_non_empty_title, UpdateItemPatch};
use crate::dto::{
    CreateItemInput, ItemFilter, ItemSort, MutationEffects, ServiceOutcome, StudyItemDetail,
    StudyItemSummary,
};
use crate::error::CoreError;
use crate::repo;
use crate::repo::items::ItemUpdateFields;
use crate::service::{require_item, validate_priority};

const RECENT_SESSIONS_LIMIT: usize = 50;

/// Lists backlog items matching `filter` and `sort`. Strictly read-only.
pub fn list_items(
    conn: &Connection,
    clock: &dyn Clock,
    filter: &ItemFilter,
    sort: ItemSort,
) -> Result<Vec<StudyItemSummary>, CoreError> {
    repo::items::list_items(conn, filter, sort, clock.local_today())
}

/// Fetches full item detail including ordered subtopics and recent sessions. Strictly read-only.
pub fn get_item_detail(
    conn: &Connection,
    clock: &dyn Clock,
    item_id: i64,
) -> Result<StudyItemDetail, CoreError> {
    let item = require_item(conn, item_id, clock.local_today())?;
    let subtopics = repo::subtopics::list_subtopics_for_item(conn, item_id)?;
    let recent_sessions = repo::sessions::list_recent_sessions_for_item(
        conn,
        item_id,
        RECENT_SESSIONS_LIMIT,
        clock.now_utc(),
    )?;

    Ok(StudyItemDetail {
        item,
        subtopics,
        recent_sessions,
    })
}

/// Creates a new `study_items` record and any initial subtopics atomically.
pub fn create_item(
    conn: &mut Connection,
    clock: &dyn Clock,
    input: CreateItemInput,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let title = validate_non_empty_title("title", &input.title)?;
    validate_priority(input.priority)?;

    let mut clean_subtopics = Vec::with_capacity(input.initial_subtopics.len());
    for raw_sub in &input.initial_subtopics {
        clean_subtopics.push(validate_non_empty_title("subtopic_title", raw_sub)?);
    }

    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let item_id = repo::items::insert_item(
        &tx,
        &title,
        input.category,
        input.priority,
        input.deadline,
        input.notes.as_deref(),
        now,
    )?;

    for (idx, sub_title) in clean_subtopics.iter().enumerate() {
        repo::subtopics::insert_subtopic(&tx, item_id, sub_title, idx as i64)?;
    }

    let summary = require_item(&tx, item_id, today)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: summary,
        effects: MutationEffects {
            backlog_item_id: Some(item_id),
            focus_changed: false,
            session_changed: false,
        },
    })
}

/// Partially updates an existing `study_items` row, bumping `updated_at` and flagging
/// downstream focus/session effects if the item is staged or currently active.
pub fn update_item(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    patch: UpdateItemPatch,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let clean_title = patch
        .title
        .as_deref()
        .map(|raw| validate_non_empty_title("title", raw))
        .transpose()?;

    if let Some(priority) = patch.priority {
        validate_priority(priority)?;
    }

    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let _existing = require_item(&tx, item_id, today)?;

    let fields = ItemUpdateFields {
        title: clean_title.as_deref(),
        category: patch.category,
        priority: patch.priority,
        deadline: &patch.deadline,
        notes: &patch.notes,
        updated_at: now,
    };
    repo::items::update_item_fields(&tx, item_id, &fields)?;

    let focus_changed = repo::focus::is_item_staged(&tx, item_id)?;
    let session_changed = repo::sessions::has_active_session_for_item(&tx, item_id)?;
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

/// Toggles manual completion on an item with 0 subtopics; returns `Conflict` if subtopics exist.
pub fn toggle_item_manual(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    completed: bool,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let existing = require_item(&tx, item_id, today)?;
    if existing.total_subtopics > 0 {
        return Err(CoreError::Conflict(
            "cannot manually toggle completion when subtopics exist".to_string(),
        ));
    }

    repo::items::set_manual_completed(&tx, item_id, completed, now)?;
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

/// Archives or unarchives a study item. Archiving is blocked while a timer is active on the item
/// and removes any staged `focus_queue` rows for the item.
pub fn archive_item(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    archived: bool,
) -> Result<ServiceOutcome<StudyItemSummary>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let _existing = require_item(&tx, item_id, today)?;

    if archived && repo::sessions::has_active_session_for_item(&tx, item_id)? {
        return Err(CoreError::Conflict(
            "cannot archive an item with an active timer".to_string(),
        ));
    }

    repo::items::set_archived(&tx, item_id, archived, now)?;
    let focus_changed = if archived {
        repo::focus::delete_by_item_id(&tx, item_id)?;
        true
    } else {
        false
    };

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

/// Hard-deletes a study item unless an active timer is running on it (`Conflict`).
/// Recorded study sessions survive independently via `ON DELETE SET NULL` and saved snapshots.
pub fn delete_item(
    conn: &mut Connection,
    item_id: i64,
) -> Result<ServiceOutcome<()>, CoreError> {
    let tx = conn.transaction()?;

    // Verify existence before checking active timer state.
    let exists: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_items WHERE id = ?1)",
        [item_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(CoreError::NotFound {
            entity: "study_item",
            id: item_id,
        });
    }

    if repo::sessions::has_active_session_for_item(&tx, item_id)? {
        return Err(CoreError::Conflict(
            "cannot delete study item with an active timer".to_string(),
        ));
    }

    let focus_changed = repo::focus::is_item_staged(&tx, item_id)?;
    repo::sessions::snapshot_item_metadata(&tx, item_id)?;
    repo::items::delete_item(&tx, item_id)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: (),
        effects: MutationEffects {
            backlog_item_id: Some(item_id),
            focus_changed,
            session_changed: false,
        },
    })
}
