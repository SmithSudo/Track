use rusqlite::{Connection, OptionalExtension};

use crate::domain::UtcTimestamp;
use crate::dto::SubtopicDto;
use crate::error::CoreError;
use crate::repo::parse_opt_utc;

struct RawSubtopicRow {
    id: i64,
    item_id: i64,
    title: String,
    is_completed: bool,
    completed_at: Option<String>,
    sort_order: i64,
}

impl RawSubtopicRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            item_id: row.get(1)?,
            title: row.get(2)?,
            is_completed: row.get(3)?,
            completed_at: row.get(4)?,
            sort_order: row.get(5)?,
        })
    }

    fn into_dto(self) -> Result<SubtopicDto, CoreError> {
        Ok(SubtopicDto {
            id: self.id,
            item_id: self.item_id,
            title: self.title,
            is_completed: self.is_completed,
            completed_at: parse_opt_utc(self.completed_at)?,
            sort_order: self.sort_order,
        })
    }
}

/// Lists all subtopics belonging to `item_id` ordered by `sort_order ASC, id ASC`.
pub fn list_subtopics_for_item(
    conn: &Connection,
    item_id: i64,
) -> Result<Vec<SubtopicDto>, CoreError> {
    let mut stmt = conn.prepare(
        "SELECT id, item_id, title, is_completed, completed_at, sort_order
         FROM subtopics
         WHERE item_id = ?1
         ORDER BY sort_order ASC, id ASC",
    )?;
    let raw_rows = stmt
        .query_map([item_id], RawSubtopicRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;
    raw_rows.into_iter().map(RawSubtopicRow::into_dto).collect()
}

/// Fetches a single subtopic by `subtopic_id`.
pub fn get_subtopic(conn: &Connection, subtopic_id: i64) -> Result<Option<SubtopicDto>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT id, item_id, title, is_completed, completed_at, sort_order
             FROM subtopics
             WHERE id = ?1",
            [subtopic_id],
            RawSubtopicRow::from_row,
        )
        .optional()?;
    raw.map(RawSubtopicRow::into_dto).transpose()
}

/// Computes the next `sort_order` (`COALESCE(MAX(sort_order), -1) + 1`) for an item's subtopics.
pub fn next_sort_order(conn: &Connection, item_id: i64) -> Result<i64, CoreError> {
    let next: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM subtopics WHERE item_id = ?1",
        [item_id],
        |row| row.get(0),
    )?;
    Ok(next)
}

/// Inserts a new subtopic and returns its generated `id`.
pub fn insert_subtopic(
    conn: &Connection,
    item_id: i64,
    title: &str,
    sort_order: i64,
) -> Result<i64, CoreError> {
    conn.execute(
        "INSERT INTO subtopics (item_id, title, sort_order) VALUES (?1, ?2, ?3)",
        (item_id, title, sort_order),
    )?;
    Ok(conn.last_insert_rowid())
}

/// Updates completion state on a subtopic.
pub fn set_subtopic_completed(
    conn: &Connection,
    subtopic_id: i64,
    completed: bool,
    now: UtcTimestamp,
) -> Result<bool, CoreError> {
    let completed_at = if completed {
        Some(now.to_fixed_string())
    } else {
        None
    };
    let changed = conn.execute(
        "UPDATE subtopics
         SET is_completed = ?2, completed_at = ?3
         WHERE id = ?1",
        (subtopic_id, i64::from(completed), completed_at),
    )?;
    Ok(changed > 0)
}

/// Returns all subtopic IDs currently belonging to `item_id`.
pub fn list_subtopic_ids_for_item(conn: &Connection, item_id: i64) -> Result<Vec<i64>, CoreError> {
    let mut stmt = conn.prepare("SELECT id FROM subtopics WHERE item_id = ?1")?;
    let ids = stmt
        .query_map([item_id], |row| row.get(0))?
        .collect::<Result<Vec<i64>, _>>()?;
    Ok(ids)
}

/// Updates a subtopic's `sort_order`.
pub fn update_subtopic_sort_order(
    conn: &Connection,
    subtopic_id: i64,
    sort_order: i64,
) -> Result<(), CoreError> {
    conn.execute(
        "UPDATE subtopics SET sort_order = ?2 WHERE id = ?1",
        (subtopic_id, sort_order),
    )?;
    Ok(())
}

/// Deletes a subtopic by `subtopic_id`.
pub fn delete_subtopic(conn: &Connection, subtopic_id: i64) -> Result<bool, CoreError> {
    let changed = conn.execute("DELETE FROM subtopics WHERE id = ?1", [subtopic_id])?;
    Ok(changed > 0)
}
