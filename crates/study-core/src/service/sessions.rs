use rusqlite::Connection;
use tracing::warn;

use crate::clock::Clock;
use crate::domain::UtcTimestamp;
use crate::dto::{
    ActiveSessionDto, HistoryFilter, MutationEffects, ServiceOutcome, StopSessionResult,
    StudyHistoryView, StudySessionDto,
};
use crate::error::CoreError;
use crate::repo;
use crate::service::{require_item, require_subtopic};

/// Returns the single currently active study session (`ended_at IS NULL`), if any. Strictly read-only.
pub fn get_active_session(conn: &Connection) -> Result<Option<ActiveSessionDto>, CoreError> {
    repo::sessions::get_active_session(conn)
}

/// Computes total seconds logged on `clock.local_today()` across all sessions overlapping today.
pub fn compute_today_logged_secs(conn: &Connection, clock: &dyn Clock) -> Result<i64, CoreError> {
    let today = clock.local_today();
    let now_utc = clock.now_utc();
    let (day_start, day_end) = clock.local_day_utc_bounds(today);
    let overlapping = repo::sessions::list_overlapping_sessions(conn, day_start, day_end)?;
    let mut total_ms: i64 = 0;

    for session in overlapping {
        let effective_start = session.started_at.max(day_start);
        let effective_end = session.ended_at.unwrap_or(now_utc).min(day_end);
        let delta_ms = effective_end
            .as_datetime()
            .signed_duration_since(effective_start.as_datetime())
            .num_milliseconds()
            .max(0);
        total_ms = total_ms.saturating_add(delta_ms);
    }

    Ok(total_ms / 1000)
}

/// Lists study sessions for the History Window, newest-first, with summary totals. Strictly read-only.
pub fn list_session_history(
    conn: &Connection,
    clock: &dyn Clock,
    filter: &HistoryFilter,
) -> Result<StudyHistoryView, CoreError> {
    let sessions = repo::sessions::list_session_history(conn, filter, clock.now_utc())?;
    let total_sessions = i64::try_from(sessions.len()).unwrap_or(i64::MAX);
    let total_logged_secs = sessions
        .iter()
        .fold(0i64, |acc, s| acc.saturating_add(s.duration_secs));
    let today_logged_secs = compute_today_logged_secs(conn, clock)?;

    Ok(StudyHistoryView {
        sessions,
        total_sessions,
        total_logged_secs,
        today_logged_secs,
    })
}

/// Starts a new active study timer for `(item_id, subtopic_id)` if no timer is running and the item is not archived.
pub fn start_session(
    conn: &mut Connection,
    clock: &dyn Clock,
    item_id: i64,
    subtopic_id: Option<i64>,
) -> Result<ServiceOutcome<ActiveSessionDto>, CoreError> {
    let now = clock.now_utc();
    let today = clock.local_today();

    let tx = conn.transaction()?;
    let item = require_item(&tx, item_id, today)?;
    if item.is_archived {
        return Err(CoreError::Conflict(
            "cannot start a study session for an archived item".to_string(),
        ));
    }

    let subtopic_title = if let Some(sid) = subtopic_id {
        let subtopic = require_subtopic(&tx, sid)?;
        if subtopic.item_id != item_id {
            return Err(CoreError::Validation {
                field: "subtopic_id",
                message: format!("subtopic {sid} does not belong to study_item {item_id}"),
            });
        }
        Some(subtopic.title)
    } else {
        None
    };

    if repo::sessions::get_active_session(&tx)?.is_some() {
        return Err(CoreError::Conflict(
            "an active study session is already running".to_string(),
        ));
    }

    let _session_id = repo::sessions::insert_active_session(
        &tx,
        item_id,
        &item.title,
        item.category,
        subtopic_id,
        subtopic_title.as_deref(),
        now,
    )?;
    let active = repo::sessions::get_active_session(&tx)?.ok_or_else(|| {
        CoreError::Conflict("newly started study session could not be loaded".to_string())
    })?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: active,
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: true,
        },
    })
}

/// Stops an open study session, clamping `ended_at >= started_at` if backward clock skew is detected.
pub fn stop_session(
    conn: &mut Connection,
    clock: &dyn Clock,
    session_id: i64,
    notes: Option<String>,
) -> Result<ServiceOutcome<StopSessionResult>, CoreError> {
    let now = clock.now_utc();

    let tx = conn.transaction()?;
    let existing =
        repo::sessions::get_session_by_id(&tx, session_id)?.ok_or(CoreError::NotFound {
            entity: "study_session",
            id: session_id,
        })?;

    if existing.ended_at.is_some() {
        return Err(CoreError::Conflict(format!(
            "study session {session_id} is already closed"
        )));
    }

    let (ended_at, clock_skew_detected) = if now < existing.started_at {
        warn!(
            session_id,
            started_at = %existing.started_at,
            observed_now = %now,
            "backward clock skew detected while stopping session; clamping ended_at to started_at"
        );
        (existing.started_at, true)
    } else {
        (now, false)
    };

    let changes =
        repo::sessions::close_active_session(&tx, session_id, ended_at, notes.as_deref())?;
    if changes != 1 {
        return Err(CoreError::Conflict(format!(
            "study session {session_id} is already closed"
        )));
    }

    let updated =
        repo::sessions::get_session_by_id(&tx, session_id)?.ok_or(CoreError::NotFound {
            entity: "study_session",
            id: session_id,
        })?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: StopSessionResult {
            session: updated.into_dto(now),
            clock_skew_detected,
        },
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: true,
        },
    })
}

/// Closes an open study session at an explicit `ended_at` in `[started_at, clock.now_utc()]`.
pub fn trim_active_session(
    conn: &mut Connection,
    clock: &dyn Clock,
    session_id: i64,
    ended_at: UtcTimestamp,
    notes: Option<String>,
) -> Result<ServiceOutcome<StudySessionDto>, CoreError> {
    let now = clock.now_utc();

    let tx = conn.transaction()?;
    let existing =
        repo::sessions::get_session_by_id(&tx, session_id)?.ok_or(CoreError::NotFound {
            entity: "study_session",
            id: session_id,
        })?;

    if existing.ended_at.is_some() {
        return Err(CoreError::Conflict(format!(
            "study session {session_id} is already closed"
        )));
    }

    if ended_at < existing.started_at {
        return Err(CoreError::Validation {
            field: "ended_at",
            message: "ended_at must not be earlier than started_at".to_string(),
        });
    }

    if ended_at > now {
        return Err(CoreError::Validation {
            field: "ended_at",
            message: "ended_at must not be in the future".to_string(),
        });
    }

    let changes =
        repo::sessions::close_active_session(&tx, session_id, ended_at, notes.as_deref())?;
    if changes != 1 {
        return Err(CoreError::Conflict(format!(
            "study session {session_id} is already closed"
        )));
    }

    let updated =
        repo::sessions::get_session_by_id(&tx, session_id)?.ok_or(CoreError::NotFound {
            entity: "study_session",
            id: session_id,
        })?;
    tx.commit()?;

    Ok(ServiceOutcome {
        data: updated.into_dto(now),
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: true,
        },
    })
}

/// Discards an active (`ended_at IS NULL`) study session, returning `Conflict` if already closed.
pub fn discard_active_session(
    conn: &mut Connection,
    session_id: i64,
) -> Result<ServiceOutcome<()>, CoreError> {
    let tx = conn.transaction()?;
    let changes = repo::sessions::delete_active_session(&tx, session_id)?;
    if changes == 0 {
        if repo::sessions::get_session_by_id(&tx, session_id)?.is_some() {
            return Err(CoreError::Conflict(format!(
                "study session {session_id} is already closed"
            )));
        }
        return Err(CoreError::NotFound {
            entity: "study_session",
            id: session_id,
        });
    }
    tx.commit()?;

    Ok(ServiceOutcome {
        data: (),
        effects: MutationEffects {
            backlog_item_id: None,
            backlog_changed: false,
            focus_changed: true,
            session_changed: true,
        },
    })
}
