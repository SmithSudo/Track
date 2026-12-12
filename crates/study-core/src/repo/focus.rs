use chrono::NaiveDate;
use rusqlite::{Connection, OptionalExtension};

use crate::domain::{FocusBucket, UtcTimestamp};
use crate::error::CoreError;
use crate::repo::{format_naive_date, parse_naive_date};

/// Persisted row from `focus_queue`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FocusQueueRow {
    pub id: i64,
    pub selected_date: NaiveDate,
    pub item_id: i64,
    pub subtopic_id: Option<i64>,
    pub bucket: FocusBucket,
    pub sort_order: i64,
    pub added_at: UtcTimestamp,
}

struct RawFocusRow {
    id: i64,
    selected_date: String,
    item_id: i64,
    subtopic_id: Option<i64>,
    bucket: String,
    sort_order: i64,
    added_at: String,
}

impl RawFocusRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            selected_date: row.get(1)?,
            item_id: row.get(2)?,
            subtopic_id: row.get(3)?,
            bucket: row.get(4)?,
            sort_order: row.get(5)?,
            added_at: row.get(6)?,
        })
    }

    fn into_domain(self) -> Result<FocusQueueRow, CoreError> {
        Ok(FocusQueueRow {
            id: self.id,
            selected_date: parse_naive_date("selected_date", &self.selected_date)?,
            item_id: self.item_id,
            subtopic_id: self.subtopic_id,
            bucket: FocusBucket::parse(&self.bucket)?,
            sort_order: self.sort_order,
            added_at: UtcTimestamp::parse_rfc3339_fixed(&self.added_at)?,
        })
    }
}

/// Lists all `focus_queue` rows for `selected_date`, ordered by `sort_order ASC, added_at ASC`.
pub fn list_focus_rows_for_date(
    conn: &Connection,
    selected_date: NaiveDate,
) -> Result<Vec<FocusQueueRow>, CoreError> {
    let date_str = format_naive_date(selected_date);
    let mut stmt = conn.prepare(
        "SELECT id, selected_date, item_id, subtopic_id, bucket, sort_order, added_at
         FROM focus_queue
         WHERE selected_date = ?1
         ORDER BY sort_order ASC, added_at ASC, id ASC",
    )?;
    let raw_rows = stmt
        .query_map([date_str], RawFocusRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;
    raw_rows
        .into_iter()
        .map(RawFocusRow::into_domain)
        .collect()
}

/// Deletes any `focus_queue` rows whose `selected_date != today` and returns the deleted count.
pub fn prune_stale_dates(conn: &Connection, today: NaiveDate) -> Result<usize, CoreError> {
    let today_str = format_naive_date(today);
    let deleted = conn.execute(
        "DELETE FROM focus_queue WHERE selected_date != ?1",
        [today_str],
    )?;
    Ok(deleted)
}

/// Deletes all rows in `focus_queue`.
pub fn delete_all(conn: &Connection) -> Result<usize, CoreError> {
    let deleted = conn.execute("DELETE FROM focus_queue", [])?;
    Ok(deleted)
}

/// Returns `true` if `item_id` (either whole-item or any subtopic) is currently staged in `focus_queue`.
pub fn is_item_staged(conn: &Connection, item_id: i64) -> Result<bool, CoreError> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM focus_queue WHERE item_id = ?1)",
        [item_id],
        |row| row.get(0),
    )?;
    Ok(exists)
}

/// Removes all `focus_queue` entries referencing `item_id`.
pub fn delete_by_item_id(conn: &Connection, item_id: i64) -> Result<usize, CoreError> {
    let deleted = conn.execute("DELETE FROM focus_queue WHERE item_id = ?1", [item_id])?;
    Ok(deleted)
}

/// Removes individually staged subtopics for `item_id` (mutual exclusion when staging whole item).
pub fn delete_subtopics_for_item(conn: &Connection, item_id: i64) -> Result<usize, CoreError> {
    let deleted = conn.execute(
        "DELETE FROM focus_queue WHERE item_id = ?1 AND subtopic_id IS NOT NULL",
        [item_id],
    )?;
    Ok(deleted)
}

/// Removes whole-item staging for `item_id` (mutual exclusion when staging a specific subtopic).
pub fn delete_whole_item_for_item(conn: &Connection, item_id: i64) -> Result<usize, CoreError> {
    let deleted = conn.execute(
        "DELETE FROM focus_queue WHERE item_id = ?1 AND subtopic_id IS NULL",
        [item_id],
    )?;
    Ok(deleted)
}

/// Finds an existing `focus_queue` entry matching `(item_id, subtopic_id)`.
pub fn find_target(
    conn: &Connection,
    item_id: i64,
    subtopic_id: Option<i64>,
) -> Result<Option<FocusQueueRow>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT id, selected_date, item_id, subtopic_id, bucket, sort_order, added_at
             FROM focus_queue
             WHERE item_id = ?1 AND COALESCE(subtopic_id, -1) = COALESCE(?2, -1)",
            (item_id, subtopic_id),
            RawFocusRow::from_row,
        )
        .optional()?;
    raw.map(RawFocusRow::into_domain).transpose()
}

/// Computes `COALESCE(MAX(sort_order), -1) + 1` in `bucket` for `selected_date`.
pub fn next_sort_order(
    conn: &Connection,
    selected_date: NaiveDate,
    bucket: FocusBucket,
) -> Result<i64, CoreError> {
    let next: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1
         FROM focus_queue
         WHERE selected_date = ?1 AND bucket = ?2",
        (format_naive_date(selected_date), bucket.as_str()),
        |row| row.get(0),
    )?;
    Ok(next)
}

/// Inserts a new row into `focus_queue` and returns its generated `id`.
pub fn insert_focus_row(
    conn: &Connection,
    selected_date: NaiveDate,
    item_id: i64,
    subtopic_id: Option<i64>,
    bucket: FocusBucket,
    sort_order: i64,
    added_at: UtcTimestamp,
) -> Result<i64, CoreError> {
    conn.execute(
        "INSERT INTO focus_queue (selected_date, item_id, subtopic_id, bucket, sort_order, added_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        (
            format_naive_date(selected_date),
            item_id,
            subtopic_id,
            bucket.as_str(),
            sort_order,
            added_at.to_fixed_string(),
        ),
    )?;
    Ok(conn.last_insert_rowid())
}

/// Updates an existing staged row's `selected_date` (and optionally `bucket` / `sort_order`).
pub fn refresh_staged_row(
    conn: &Connection,
    focus_id: i64,
    selected_date: NaiveDate,
    bucket: FocusBucket,
    sort_order: i64,
) -> Result<(), CoreError> {
    conn.execute(
        "UPDATE focus_queue
         SET selected_date = ?2, bucket = ?3, sort_order = ?4
         WHERE id = ?1",
        (
            focus_id,
            format_naive_date(selected_date),
            bucket.as_str(),
            sort_order,
        ),
    )?;
    Ok(())
}

/// Fetches a single `focus_queue` row by `focus_id`.
pub fn get_focus_row(conn: &Connection, focus_id: i64) -> Result<Option<FocusQueueRow>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT id, selected_date, item_id, subtopic_id, bucket, sort_order, added_at
             FROM focus_queue
             WHERE id = ?1",
            [focus_id],
            RawFocusRow::from_row,
        )
        .optional()?;
    raw.map(RawFocusRow::into_domain).transpose()
}

/// Moves a `focus_queue` row to `bucket` at `sort_order`.
pub fn move_focus_bucket(
    conn: &Connection,
    focus_id: i64,
    bucket: FocusBucket,
    sort_order: i64,
) -> Result<bool, CoreError> {
    let changed = conn.execute(
        "UPDATE focus_queue SET bucket = ?2, sort_order = ?3 WHERE id = ?1",
        (focus_id, bucket.as_str(), sort_order),
    )?;
    Ok(changed > 0)
}

/// Lists all `focus_queue.id` values currently in `bucket` for `selected_date`.
pub fn list_ids_in_bucket(
    conn: &Connection,
    selected_date: NaiveDate,
    bucket: FocusBucket,
) -> Result<Vec<i64>, CoreError> {
    let mut stmt = conn.prepare(
        "SELECT id FROM focus_queue WHERE selected_date = ?1 AND bucket = ?2",
    )?;
    let ids = stmt
        .query_map(
            (format_naive_date(selected_date), bucket.as_str()),
            |row| row.get(0),
        )?
        .collect::<Result<Vec<i64>, _>>()?;
    Ok(ids)
}

/// Updates `sort_order` for a `focus_queue` row.
pub fn update_focus_sort_order(
    conn: &Connection,
    focus_id: i64,
    sort_order: i64,
) -> Result<(), CoreError> {
    conn.execute(
        "UPDATE focus_queue SET sort_order = ?2 WHERE id = ?1",
        (focus_id, sort_order),
    )?;
    Ok(())
}

/// Deletes a single `focus_queue` row by `focus_id`.
pub fn delete_focus_row(conn: &Connection, focus_id: i64) -> Result<bool, CoreError> {
    let changed = conn.execute("DELETE FROM focus_queue WHERE id = ?1", [focus_id])?;
    Ok(changed > 0)
}
