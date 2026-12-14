use chrono::NaiveDate;
use rusqlite::types::Value;
use rusqlite::{params_from_iter, Connection, OptionalExtension};

use crate::domain::{ItemCategory, Patch, UtcTimestamp};
use crate::dto::{ItemFilter, ItemSort, StudyItemSummary};
use crate::error::CoreError;
use crate::repo::{format_naive_date, parse_naive_date, parse_opt_utc};

/// Partial field updates for an existing `study_items` row.
pub struct ItemUpdateFields<'a> {
    pub title: Option<&'a str>,
    pub category: Option<ItemCategory>,
    pub priority: Option<u8>,
    pub deadline: &'a Patch<NaiveDate>,
    pub notes: &'a Patch<String>,
    pub updated_at: UtcTimestamp,
}

struct RawStudyItemRow {
    id: i64,
    title: String,
    category: String,
    priority: i64,
    deadline: Option<String>,
    notes: Option<String>,
    is_archived: bool,
    created_at: String,
    updated_at: String,
    total_subtopics: i64,
    completed_subtopics: i64,
    effective_completed: bool,
    effective_completed_at: Option<String>,
}

impl RawStudyItemRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            title: row.get(1)?,
            category: row.get(2)?,
            priority: row.get(3)?,
            deadline: row.get(4)?,
            notes: row.get(5)?,
            is_archived: row.get(6)?,
            created_at: row.get(7)?,
            updated_at: row.get(8)?,
            total_subtopics: row.get(9)?,
            completed_subtopics: row.get(10)?,
            effective_completed: row.get(11)?,
            effective_completed_at: row.get(12)?,
        })
    }

    fn into_summary(self, local_today: NaiveDate) -> Result<StudyItemSummary, CoreError> {
        let category = ItemCategory::parse(&self.category)?;
        let priority = u8::try_from(self.priority).map_err(|_| CoreError::Validation {
            field: "priority",
            message: format!("priority {} out of range", self.priority),
        })?;
        let deadline = self
            .deadline
            .as_deref()
            .map(|d| parse_naive_date("deadline", d))
            .transpose()?;
        let created_at = UtcTimestamp::parse_rfc3339_fixed(&self.created_at)?;
        let updated_at = UtcTimestamp::parse_rfc3339_fixed(&self.updated_at)?;
        let effective_completed_at = parse_opt_utc(self.effective_completed_at)?;
        let is_overdue = !self.effective_completed && deadline.is_some_and(|d| d < local_today);

        Ok(StudyItemSummary {
            id: self.id,
            title: self.title,
            category,
            priority,
            deadline,
            notes: self.notes,
            is_archived: self.is_archived,
            created_at,
            updated_at,
            total_subtopics: self.total_subtopics,
            completed_subtopics: self.completed_subtopics,
            effective_completed: self.effective_completed,
            effective_completed_at,
            is_overdue,
        })
    }
}

/// Builds the exact SQL query and bound parameters used by [`list_items`].
pub fn build_list_items_query(filter: &ItemFilter, sort: ItemSort) -> (String, Vec<Value>) {
    let mut sql = String::from(
        "SELECT id, title, category, priority, deadline, notes, is_archived, created_at, updated_at,
                total_subtopics, completed_subtopics, effective_completed, effective_completed_at
         FROM v_study_items_effective
         WHERE is_archived = ?1",
    );
    let mut params = vec![Value::Integer(i64::from(filter.archived))];
    let mut next_idx = 2usize;

    if let Some(category) = filter.category {
        sql.push_str(&format!(" AND category = ?{next_idx}"));
        params.push(Value::Text(category.as_str().to_string()));
        next_idx += 1;
    }

    if let Some(completed) = filter.completed {
        sql.push_str(&format!(" AND effective_completed = ?{next_idx}"));
        params.push(Value::Integer(i64::from(completed)));
    }

    let order_clause = match sort {
        ItemSort::PriorityDeadline => {
            " ORDER BY priority DESC, (deadline IS NULL) ASC, deadline ASC, created_at DESC"
        }
        ItemSort::CreatedDesc => " ORDER BY created_at DESC, id DESC",
        ItemSort::UpdatedDesc => " ORDER BY updated_at DESC, id DESC",
    };
    sql.push_str(order_clause);

    (sql, params)
}

/// Lists study items from `v_study_items_effective` using index-preserving ordering.
pub fn list_items(
    conn: &Connection,
    filter: &ItemFilter,
    sort: ItemSort,
    local_today: NaiveDate,
) -> Result<Vec<StudyItemSummary>, CoreError> {
    let (sql, params) = build_list_items_query(filter, sort);
    let mut stmt = conn.prepare(&sql)?;
    let raw_rows = stmt
        .query_map(params_from_iter(params.iter()), RawStudyItemRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;

    raw_rows
        .into_iter()
        .map(|row| row.into_summary(local_today))
        .collect()
}

/// Fetches a single `StudyItemSummary` by `item_id` from `v_study_items_effective`.
pub fn get_item_summary(
    conn: &Connection,
    item_id: i64,
    local_today: NaiveDate,
) -> Result<Option<StudyItemSummary>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT id, title, category, priority, deadline, notes, is_archived, created_at, updated_at,
                    total_subtopics, completed_subtopics, effective_completed, effective_completed_at
             FROM v_study_items_effective
             WHERE id = ?1",
            [item_id],
            RawStudyItemRow::from_row,
        )
        .optional()?;

    raw.map(|r| r.into_summary(local_today)).transpose()
}

/// Inserts a new `study_items` row and returns its assigned `id`.
pub fn insert_item(
    conn: &Connection,
    title: &str,
    category: ItemCategory,
    priority: u8,
    deadline: Option<NaiveDate>,
    notes: Option<&str>,
    now: UtcTimestamp,
) -> Result<i64, CoreError> {
    let deadline_str = deadline.map(format_naive_date);
    let now_str = now.to_fixed_string();
    conn.execute(
        "INSERT INTO study_items (title, category, priority, deadline, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        (
            title,
            category.as_str(),
            i64::from(priority),
            deadline_str,
            notes,
            &now_str,
            &now_str,
        ),
    )?;
    Ok(conn.last_insert_rowid())
}

/// Applies partial updates to a `study_items` row, returning `true` if a row was matched.
pub fn update_item_fields(
    conn: &Connection,
    item_id: i64,
    fields: &ItemUpdateFields<'_>,
) -> Result<bool, CoreError> {
    let mut set_clauses = vec!["updated_at = ?1".to_string()];
    let mut params = vec![Value::Text(fields.updated_at.to_fixed_string())];

    let mut push_set = |col: &str, val: Value| {
        let idx = params.len() + 1;
        set_clauses.push(format!("{col} = ?{idx}"));
        params.push(val);
    };

    if let Some(title) = fields.title {
        push_set("title", Value::Text(title.to_string()));
    }
    if let Some(category) = fields.category {
        push_set("category", Value::Text(category.as_str().to_string()));
    }
    if let Some(priority) = fields.priority {
        push_set("priority", Value::Integer(i64::from(priority)));
    }
    match fields.deadline {
        Patch::Unchanged => {}
        Patch::Set(None) => push_set("deadline", Value::Null),
        Patch::Set(Some(d)) => push_set("deadline", Value::Text(format_naive_date(*d))),
    }
    match fields.notes {
        Patch::Unchanged => {}
        Patch::Set(None) => push_set("notes", Value::Null),
        Patch::Set(Some(n)) => push_set("notes", Value::Text(n.clone())),
    }

    let id_idx = params.len() + 1;
    params.push(Value::Integer(item_id));
    let sql = format!(
        "UPDATE study_items SET {} WHERE id = ?{id_idx}",
        set_clauses.join(", ")
    );

    let changed = conn.execute(&sql, params_from_iter(params.iter()))?;
    Ok(changed > 0)
}

/// Sets `manual_completed` and `manual_completed_at` consistently and bumps `updated_at`.
pub fn set_manual_completed(
    conn: &Connection,
    item_id: i64,
    completed: bool,
    now: UtcTimestamp,
) -> Result<bool, CoreError> {
    let now_str = now.to_fixed_string();
    let completed_at = if completed {
        Some(now_str.clone())
    } else {
        None
    };
    let changed = conn.execute(
        "UPDATE study_items
         SET manual_completed = ?2, manual_completed_at = ?3, updated_at = ?4
         WHERE id = ?1",
        (item_id, i64::from(completed), completed_at, now_str),
    )?;
    Ok(changed > 0)
}

/// Unconditionally resets `manual_completed = 0, manual_completed_at = NULL` and bumps `updated_at`.
pub fn clear_manual_completed(
    conn: &Connection,
    item_id: i64,
    now: UtcTimestamp,
) -> Result<bool, CoreError> {
    let changed = conn.execute(
        "UPDATE study_items
         SET manual_completed = 0, manual_completed_at = NULL, updated_at = ?2
         WHERE id = ?1",
        (item_id, now.to_fixed_string()),
    )?;
    Ok(changed > 0)
}

/// Bumps `study_items.updated_at` on parent or child subtopic mutations.
pub fn bump_updated_at(
    conn: &Connection,
    item_id: i64,
    now: UtcTimestamp,
) -> Result<bool, CoreError> {
    let changed = conn.execute(
        "UPDATE study_items SET updated_at = ?2 WHERE id = ?1",
        (item_id, now.to_fixed_string()),
    )?;
    Ok(changed > 0)
}

/// Updates `is_archived` and bumps `updated_at`.
pub fn set_archived(
    conn: &Connection,
    item_id: i64,
    archived: bool,
    now: UtcTimestamp,
) -> Result<bool, CoreError> {
    let changed = conn.execute(
        "UPDATE study_items SET is_archived = ?2, updated_at = ?3 WHERE id = ?1",
        (item_id, i64::from(archived), now.to_fixed_string()),
    )?;
    Ok(changed > 0)
}

/// Lists IDs of all non-archived items that are effectively completed.
pub fn list_completed_unarchived_ids(conn: &Connection) -> Result<Vec<i64>, CoreError> {
    let mut stmt = conn.prepare(
        "SELECT id
         FROM v_study_items_effective
         WHERE is_archived = 0 AND effective_completed = 1
         ORDER BY id ASC",
    )?;
    let ids = stmt
        .query_map([], |row| row.get(0))?
        .collect::<Result<Vec<i64>, _>>()?;
    Ok(ids)
}

/// Hard-deletes a `study_items` row; `study_sessions` preserve history via `ON DELETE SET NULL`.
pub fn delete_item(conn: &Connection, item_id: i64) -> Result<bool, CoreError> {
    let changed = conn.execute("DELETE FROM study_items WHERE id = ?1", [item_id])?;
    Ok(changed > 0)
}
