pub mod focus;
pub mod items;
pub mod sessions;
pub mod subtopics;

use std::collections::HashSet;

use chrono::NaiveDate;
use rusqlite::Connection;

pub use crate::dto::{MutationEffects, ServiceOutcome};
use crate::dto::{StudyItemSummary, SubtopicDto};
use crate::error::CoreError;
use crate::repo;

pub(crate) fn validate_priority(priority: u8) -> Result<(), CoreError> {
    if !(1..=4).contains(&priority) {
        return Err(CoreError::Validation {
            field: "priority",
            message: format!("priority must be in 1..=4, got {priority}"),
        });
    }
    Ok(())
}

pub(crate) fn verify_exact_id_set(
    field: &'static str,
    existing_ids: &[i64],
    ordered_ids: &[i64],
) -> Result<(), CoreError> {
    if ordered_ids.len() != existing_ids.len() {
        return Err(CoreError::Validation {
            field,
            message: format!(
                "expected {} ids, got {}",
                existing_ids.len(),
                ordered_ids.len()
            ),
        });
    }

    let existing_set: HashSet<i64> = existing_ids.iter().copied().collect();
    let mut seen = HashSet::with_capacity(ordered_ids.len());

    for &id in ordered_ids {
        if !seen.insert(id) {
            return Err(CoreError::Validation {
                field,
                message: format!("duplicate id {id} in reorder list"),
            });
        }
        if !existing_set.contains(&id) {
            return Err(CoreError::Validation {
                field,
                message: format!("unexpected id {id} in reorder list"),
            });
        }
    }

    Ok(())
}

pub(crate) fn require_item(
    conn: &Connection,
    item_id: i64,
    local_today: NaiveDate,
) -> Result<StudyItemSummary, CoreError> {
    repo::items::get_item_summary(conn, item_id, local_today)?
        .ok_or(CoreError::NotFound {
            entity: "study_item",
            id: item_id,
        })
}

pub(crate) fn require_subtopic(
    conn: &Connection,
    subtopic_id: i64,
) -> Result<SubtopicDto, CoreError> {
    repo::subtopics::get_subtopic(conn, subtopic_id)?
        .ok_or(CoreError::NotFound {
            entity: "subtopic",
            id: subtopic_id,
        })
}
