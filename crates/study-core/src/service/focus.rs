use rusqlite::Connection;

use crate::clock::Clock;
use crate::domain::FocusBucket;
use crate::dto::{FocusEntryDto, FocusQueueView, MutationEffects, ServiceOutcome};
use crate::error::CoreError;
use crate::repo;
use crate::service::{require_item, require_subtopic, verify_exact_id_set};

/// Builds the Focus Window view strictly read-only, filtering `selected_date = clock.local_today()`
/// and clamping all overlapping session intervals to `clock.local_day_utc_bounds(today)`.
pub fn get_focus_queue(conn: &Connection, clock: &dyn Clock) -> Result<FocusQueueView, CoreError> {
    let today = clock.local_today();

    let rows = repo::focus::list_focus_rows_for_date(conn, today)?;
    let mut now_entries = Vec::new();
    let mut today_entries = Vec::new();

    for row in rows {
        let item = require_item(conn, row.item_id, today)?;
        let subtopic = row
            .subtopic_id
            .map(|sid| require_subtopic(conn, sid))
            .transpose()?;

        let entry = FocusEntryDto {
            focus_id: row.id,
            bucket: row.bucket,
            sort_order: row.sort_order,
            added_at: row.added_at,
            item,
            subtopic,
        };

        match row.bucket {
            FocusBucket::Now => now_entries.push(entry),
            FocusBucket::Today => today_entries.push(entry),
        }
    }

    let active_session = repo::sessions::get_active_session(conn)?;
    let today_logged_secs = crate::service::sessions::compute_today_logged_secs(conn, clock)?;

    Ok(FocusQueueView {
        selected_date: today,
        now: now_entries,
        today: today_entries,
        active_session,
        today_logged_secs,
    })
}

/// Deletes all `focus_queue` rows whose `selected_date != clock.local_today()`.
pub fn prune_stale_focus_queue(
    conn: &mut Connection,
    clock: &dyn Clock,
) -> Result<usize, CoreError> {
    let tx = conn.transaction()?;
    let deleted = repo::focus::prune_stale_dates(&tx, clock.local_today())?;
    tx.commit()?;
    Ok(deleted)
}

/// Stages a whole item or specific subtopic into `focus_queue`, pruning stale dates and enforcing
/// whole-item vs. subtopic mutual exclusion.
pub fn stage_for_focus(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    subtopic_id: Option<i64>,
    bucket: FocusBucket,
) -> Result<ServiceOutcome<FocusQueueView>, CoreError> {
    let today = clock.local_today();
    let now = clock.now_utc();

    {
        let tx = conn.transaction()?;
        repo::focus::prune_stale_dates(&tx, today)?;

        let item = require_item(&tx, item_id, today)?;
        if item.is_archived {
            return Err(CoreError::Conflict(
                "cannot stage an archived study item for focus".to_string(),
            ));
        }

        if let Some(sid) = subtopic_id {
            let subtopic = require_subtopic(&tx, sid)?;
            if subtopic.item_id != item_id {
                return Err(CoreError::Validation {
                    field: "subtopic_id",
                    message: format!("subtopic {sid} does not belong to study_item {item_id}"),
                });
            }
        }

        if subtopic_id.is_none() {
            repo::focus::delete_subtopics_for_item(&tx, item_id)?;
        } else {
            repo::focus::delete_whole_item_for_item(&tx, item_id)?;
        }

        let next_order = repo::focus::next_sort_order(&tx, today, bucket)?;
        if let Some(existing) = repo::focus::find_target(&tx, item_id, subtopic_id)? {
            let sort_order = if existing.bucket != bucket {
                next_order
            } else {
                existing.sort_order
            };
            repo::focus::refresh_staged_row(&tx, existing.id, today, bucket, sort_order)?;
        } else {
            repo::focus::insert_focus_row(
                &tx,
                today,
                item_id,
                subtopic_id,
                bucket,
                next_order,
                now,
            )?;
        }

        tx.commit()?;
    }

    let view = get_focus_queue(conn, clock)?;
    Ok(ServiceOutcome {
        data: view,
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: false,
        },
    })
}

/// Moves a staged focus entry to `bucket`, appending at `MAX(sort_order) + 1`.
pub fn set_focus_bucket(
    conn: &mut Connection,
    clock: &dyn Clock,
    focus_id: i64,
    bucket: FocusBucket,
) -> Result<ServiceOutcome<FocusQueueView>, CoreError> {
    let today = clock.local_today();

    {
        let tx = conn.transaction()?;
        repo::focus::prune_stale_dates(&tx, today)?;

        let existing =
            repo::focus::get_focus_row(&tx, focus_id)?.ok_or(CoreError::NotFound {
                entity: "focus_queue",
                id: focus_id,
            })?;

        if existing.bucket != bucket {
            let next_order = repo::focus::next_sort_order(&tx, today, bucket)?;
            repo::focus::move_focus_bucket(&tx, focus_id, bucket, next_order)?;
        }

        tx.commit()?;
    }

    let view = get_focus_queue(conn, clock)?;
    Ok(ServiceOutcome {
        data: view,
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: false,
        },
    })
}

/// Reorders entries within `bucket` for today after verifying exact set equality without duplicates.
pub fn reorder_focus_queue(
    conn: &mut Connection,
    clock: &dyn Clock,
    bucket: FocusBucket,
    ordered_ids: Vec<i64>,
) -> Result<ServiceOutcome<FocusQueueView>, CoreError> {
    let today = clock.local_today();

    {
        let tx = conn.transaction()?;
        repo::focus::prune_stale_dates(&tx, today)?;

        let existing_ids = repo::focus::list_ids_in_bucket(&tx, today, bucket)?;
        verify_exact_id_set("ordered_ids", &existing_ids, &ordered_ids)?;

        for (idx, focus_id) in ordered_ids.iter().enumerate() {
            repo::focus::update_focus_sort_order(&tx, *focus_id, idx as i64)?;
        }

        tx.commit()?;
    }

    let view = get_focus_queue(conn, clock)?;
    Ok(ServiceOutcome {
        data: view,
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: false,
        },
    })
}

/// Removes a single entry from `focus_queue` without touching the backlog.
pub fn remove_from_focus(
    conn: &mut Connection,
    clock: &dyn Clock,
    focus_id: i64,
) -> Result<ServiceOutcome<FocusQueueView>, CoreError> {
    let today = clock.local_today();

    {
        let tx = conn.transaction()?;
        repo::focus::prune_stale_dates(&tx, today)?;
        if !repo::focus::delete_focus_row(&tx, focus_id)? {
            return Err(CoreError::NotFound {
                entity: "focus_queue",
                id: focus_id,
            });
        }
        tx.commit()?;
    }

    let view = get_focus_queue(conn, clock)?;
    Ok(ServiceOutcome {
        data: view,
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: false,
        },
    })
}

/// Clears all entries from `focus_queue` without affecting any active timer.
pub fn clear_focus_queue(conn: &mut Connection) -> Result<ServiceOutcome<()>, CoreError> {
    let tx = conn.transaction()?;
    repo::focus::delete_all(&tx)?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: (),
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: false,
        },
    })
}
