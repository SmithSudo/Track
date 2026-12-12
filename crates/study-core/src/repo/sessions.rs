use rusqlite::{params_from_iter, types::Value, Connection, OptionalExtension};

use crate::domain::{ItemCategory, UtcTimestamp};
use crate::dto::{ActiveSessionDto, HistoryFilter, StudySessionDto};
use crate::error::CoreError;
use crate::repo::parse_opt_utc;

/// Sargable `UNION ALL` query selecting all sessions overlapping `[day_start_utc, day_end_utc)`.
pub const OVERLAPPING_SESSIONS_SQL: &str = "
SELECT id, item_id, item_title, item_category, subtopic_id, subtopic_title, started_at, ended_at, notes
FROM study_sessions
WHERE ended_at IS NOT NULL AND ended_at > ?1 AND started_at < ?2
UNION ALL
SELECT id, item_id, item_title, item_category, subtopic_id, subtopic_title, started_at, ended_at, notes
FROM study_sessions
WHERE ended_at IS NULL AND started_at < ?2";

/// Parsed row from `study_sessions`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionRow {
    pub id: i64,
    pub item_id: Option<i64>,
    pub item_title: String,
    pub item_category: ItemCategory,
    pub subtopic_id: Option<i64>,
    pub subtopic_title: Option<String>,
    pub started_at: UtcTimestamp,
    pub ended_at: Option<UtcTimestamp>,
    pub notes: Option<String>,
}

impl SessionRow {
    /// Converts into [`StudySessionDto`], deriving `duration_secs` from `now` when active.
    pub fn into_dto(self, now: UtcTimestamp) -> StudySessionDto {
        let effective_end = self.ended_at.unwrap_or(now);
        let duration_secs = effective_end
            .as_datetime()
            .signed_duration_since(self.started_at.as_datetime())
            .num_seconds()
            .max(0);
        StudySessionDto {
            id: self.id,
            item_id: self.item_id,
            item_title: self.item_title,
            item_category: self.item_category,
            subtopic_id: self.subtopic_id,
            subtopic_title: self.subtopic_title,
            started_at: self.started_at,
            ended_at: self.ended_at,
            duration_secs,
            notes: self.notes,
        }
    }
}

struct RawSessionRow {
    id: i64,
    item_id: Option<i64>,
    item_title: String,
    item_category: String,
    subtopic_id: Option<i64>,
    subtopic_title: Option<String>,
    started_at: String,
    ended_at: Option<String>,
    notes: Option<String>,
}

impl RawSessionRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            item_id: row.get(1)?,
            item_title: row.get(2)?,
            item_category: row.get(3)?,
            subtopic_id: row.get(4)?,
            subtopic_title: row.get(5)?,
            started_at: row.get(6)?,
            ended_at: row.get(7)?,
            notes: row.get(8)?,
        })
    }

    fn into_domain(self) -> Result<SessionRow, CoreError> {
        Ok(SessionRow {
            id: self.id,
            item_id: self.item_id,
            item_title: self.item_title,
            item_category: ItemCategory::parse(&self.item_category)?,
            subtopic_id: self.subtopic_id,
            subtopic_title: self.subtopic_title,
            started_at: UtcTimestamp::parse_rfc3339_fixed(&self.started_at)?,
            ended_at: parse_opt_utc(self.ended_at)?,
            notes: self.notes,
        })
    }
}

struct RawActiveSessionRow {
    id: i64,
    item_id: i64,
    item_title: String,
    item_category: String,
    subtopic_id: Option<i64>,
    subtopic_title: Option<String>,
    started_at: String,
}

impl RawActiveSessionRow {
    fn from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: row.get(0)?,
            item_id: row.get(1)?,
            item_title: row.get(2)?,
            item_category: row.get(3)?,
            subtopic_id: row.get(4)?,
            subtopic_title: row.get(5)?,
            started_at: row.get(6)?,
        })
    }

    fn into_dto(self) -> Result<ActiveSessionDto, CoreError> {
        Ok(ActiveSessionDto {
            id: self.id,
            item_id: self.item_id,
            item_title: self.item_title,
            item_category: ItemCategory::parse(&self.item_category)?,
            subtopic_id: self.subtopic_id,
            subtopic_title: self.subtopic_title,
            started_at: UtcTimestamp::parse_rfc3339_fixed(&self.started_at)?,
        })
    }
}

/// Lists all sessions overlapping `[day_start_utc, day_end_utc)` using the sargable `UNION ALL` query.
pub fn list_overlapping_sessions(
    conn: &Connection,
    day_start_utc: UtcTimestamp,
    day_end_utc: UtcTimestamp,
) -> Result<Vec<SessionRow>, CoreError> {
    let start_str = day_start_utc.to_fixed_string();
    let end_str = day_end_utc.to_fixed_string();
    let mut stmt = conn.prepare(OVERLAPPING_SESSIONS_SQL)?;
    let raw_rows = stmt
        .query_map([&start_str, &end_str], RawSessionRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;
    raw_rows
        .into_iter()
        .map(RawSessionRow::into_domain)
        .collect()
}

/// Lists recent sessions for `item_id` ordered newest-first.
pub fn list_recent_sessions_for_item(
    conn: &Connection,
    item_id: i64,
    limit: usize,
    now: UtcTimestamp,
) -> Result<Vec<StudySessionDto>, CoreError> {
    let limit_i64 = i64::try_from(limit).unwrap_or(i64::MAX);
    let mut stmt = conn.prepare(
        "SELECT s.id,
                s.item_id,
                COALESCE(i.title, s.item_title) AS item_title,
                COALESCE(i.category, s.item_category) AS item_category,
                s.subtopic_id,
                COALESCE(st.title, s.subtopic_title) AS subtopic_title,
                s.started_at,
                s.ended_at,
                s.notes
         FROM study_sessions s
         LEFT JOIN study_items i ON i.id = s.item_id
         LEFT JOIN subtopics st ON st.id = s.subtopic_id
         WHERE s.item_id = ?1
         ORDER BY s.started_at DESC, s.id DESC
         LIMIT ?2",
    )?;
    let raw_rows = stmt
        .query_map((item_id, limit_i64), RawSessionRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;

    raw_rows
        .into_iter()
        .map(|raw| Ok(raw.into_domain()?.into_dto(now)))
        .collect()
}

/// Lists study sessions for the History Window ordered newest-first, matching `filter`.
pub fn list_session_history(
    conn: &Connection,
    filter: &HistoryFilter,
    now: UtcTimestamp,
) -> Result<Vec<StudySessionDto>, CoreError> {
    let mut sql = String::from(
        "SELECT s.id,
                s.item_id,
                COALESCE(i.title, s.item_title) AS resolved_item_title,
                COALESCE(i.category, s.item_category) AS resolved_item_category,
                s.subtopic_id,
                COALESCE(st.title, s.subtopic_title) AS resolved_subtopic_title,
                s.started_at,
                s.ended_at,
                s.notes
         FROM study_sessions s
         LEFT JOIN study_items i ON i.id = s.item_id
         LEFT JOIN subtopics st ON st.id = s.subtopic_id
         WHERE 1 = 1",
    );
    let mut params: Vec<Value> = Vec::new();

    if let Some(category) = filter.category {
        sql.push_str(" AND COALESCE(i.category, s.item_category) = ?");
        params.push(Value::Text(category.as_str().to_string()));
    }

    if let Some(raw_search) = filter.search.as_deref() {
        let trimmed = raw_search.trim();
        if !trimmed.is_empty() {
            let escaped = trimmed
                .to_lowercase()
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            let pattern = format!("%{escaped}%");
            sql.push_str(
                " AND (
                    lower(COALESCE(i.title, s.item_title)) LIKE ? ESCAPE '\\'
                    OR lower(COALESCE(st.title, s.subtopic_title, '')) LIKE ? ESCAPE '\\'
                    OR lower(COALESCE(s.notes, '')) LIKE ? ESCAPE '\\'
                )",
            );
            params.push(Value::Text(pattern.clone()));
            params.push(Value::Text(pattern.clone()));
            params.push(Value::Text(pattern));
        }
    }

    sql.push_str(" ORDER BY s.started_at DESC, s.id DESC");

    let mut stmt = conn.prepare(&sql)?;
    let raw_rows = stmt
        .query_map(params_from_iter(params.iter()), RawSessionRow::from_row)?
        .collect::<Result<Vec<_>, _>>()?;

    raw_rows
        .into_iter()
        .map(|raw| Ok(raw.into_domain()?.into_dto(now)))
        .collect()
}

/// Returns the single active study session (`ended_at IS NULL`) hydrated with parent and subtopic titles.
pub fn get_active_session(conn: &Connection) -> Result<Option<ActiveSessionDto>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT s.id,
                    COALESCE(s.item_id, 0),
                    COALESCE(i.title, s.item_title),
                    COALESCE(i.category, s.item_category),
                    s.subtopic_id,
                    st.title,
                    s.started_at
             FROM study_sessions s
             LEFT JOIN study_items i ON i.id = s.item_id
             LEFT JOIN subtopics st ON st.id = s.subtopic_id
             WHERE s.ended_at IS NULL
             LIMIT 1",
            [],
            RawActiveSessionRow::from_row,
        )
        .optional()?;
    raw.map(RawActiveSessionRow::into_dto).transpose()
}

/// Returns `true` if `item_id` currently has an open (`ended_at IS NULL`) session.
pub fn has_active_session_for_item(conn: &Connection, item_id: i64) -> Result<bool, CoreError> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_sessions WHERE item_id = ?1 AND ended_at IS NULL)",
        [item_id],
        |row| row.get(0),
    )?;
    Ok(exists)
}

/// Returns `true` if `subtopic_id` currently has an open (`ended_at IS NULL`) session.
pub fn has_active_session_for_subtopic(
    conn: &Connection,
    subtopic_id: i64,
) -> Result<bool, CoreError> {
    let exists: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM study_sessions WHERE subtopic_id = ?1 AND ended_at IS NULL)",
        [subtopic_id],
        |row| row.get(0),
    )?;
    Ok(exists)
}

/// Snapshots current item & subtopic titles onto `study_sessions` before deleting `item_id`.
pub fn snapshot_item_metadata(conn: &Connection, item_id: i64) -> Result<(), CoreError> {
    conn.execute(
        "UPDATE study_sessions
         SET item_title = COALESCE(
                 (SELECT title FROM study_items WHERE id = ?1),
                 item_title
             ),
             item_category = COALESCE(
                 (SELECT category FROM study_items WHERE id = ?1),
                 item_category
             ),
             subtopic_title = COALESCE(
                 (SELECT title FROM subtopics WHERE id = study_sessions.subtopic_id),
                 subtopic_title
             )
         WHERE item_id = ?1",
        [item_id],
    )?;
    Ok(())
}

/// Snapshots `subtopic_title` onto closed `study_sessions` (and clears it on any active session)
/// before deleting `subtopic_id`.
pub fn snapshot_subtopic_title(
    conn: &Connection,
    subtopic_id: i64,
    title: &str,
) -> Result<(), CoreError> {
    conn.execute(
        "UPDATE study_sessions
         SET subtopic_title = CASE
             WHEN ended_at IS NOT NULL THEN ?2
             ELSE NULL
         END
         WHERE subtopic_id = ?1",
        (subtopic_id, title),
    )?;
    Ok(())
}

/// Inserts a new active session (`ended_at = NULL`) with item/subtopic snapshots and returns its `id`.
pub fn insert_active_session(
    conn: &Connection,
    item_id: i64,
    item_title: &str,
    item_category: ItemCategory,
    subtopic_id: Option<i64>,
    subtopic_title: Option<&str>,
    started_at: UtcTimestamp,
) -> Result<i64, CoreError> {
    conn.execute(
        "INSERT INTO study_sessions (
             item_id,
             item_title,
             item_category,
             subtopic_id,
             subtopic_title,
             started_at,
             ended_at
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL)",
        (
            item_id,
            item_title,
            item_category.as_str(),
            subtopic_id,
            subtopic_title,
            started_at.to_fixed_string(),
        ),
    )?;
    Ok(conn.last_insert_rowid())
}

/// Fetches a single session row by `session_id`.
pub fn get_session_by_id(
    conn: &Connection,
    session_id: i64,
) -> Result<Option<SessionRow>, CoreError> {
    let raw = conn
        .query_row(
            "SELECT s.id,
                    s.item_id,
                    COALESCE(i.title, s.item_title),
                    COALESCE(i.category, s.item_category),
                    s.subtopic_id,
                    COALESCE(st.title, s.subtopic_title),
                    s.started_at,
                    s.ended_at,
                    s.notes
             FROM study_sessions s
             LEFT JOIN study_items i ON i.id = s.item_id
             LEFT JOIN subtopics st ON st.id = s.subtopic_id
             WHERE s.id = ?1",
            [session_id],
            RawSessionRow::from_row,
        )
        .optional()?;
    raw.map(RawSessionRow::into_domain).transpose()
}

/// Closes an open session (`WHERE id = ?1 AND ended_at IS NULL`) and returns updated row count.
pub fn close_active_session(
    conn: &Connection,
    session_id: i64,
    ended_at: UtcTimestamp,
    notes: Option<&str>,
) -> Result<usize, CoreError> {
    let changes = conn.execute(
        "UPDATE study_sessions
         SET ended_at = ?2, notes = COALESCE(?3, notes)
         WHERE id = ?1 AND ended_at IS NULL",
        (session_id, ended_at.to_fixed_string(), notes),
    )?;
    Ok(changes)
}

/// Deletes an open session (`WHERE id = ?1 AND ended_at IS NULL`) and returns deleted row count.
pub fn delete_active_session(conn: &Connection, session_id: i64) -> Result<usize, CoreError> {
    let changes = conn.execute(
        "DELETE FROM study_sessions WHERE id = ?1 AND ended_at IS NULL",
        [session_id],
    )?;
    Ok(changes)
}
