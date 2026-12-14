use chrono::NaiveDate;
use serde::Serialize;
use study_core::dto::ActiveSessionDto;
use study_core::MutationEffects;
use tauri::{AppHandle, Emitter};

pub const EVENT_BACKLOG_CHANGED: &str = "study:backlog_changed";
pub const EVENT_FOCUS_CHANGED: &str = "study:focus_changed";
pub const EVENT_SESSION_CHANGED: &str = "study:session_changed";

/// Monotonically revisioned IPC response wrapper.
#[derive(Debug, Clone, Serialize)]
pub struct Revisioned<T> {
    pub revision: u64,
    pub data: T,
}

#[derive(Debug, Clone, Serialize)]
pub struct BacklogChangedPayload {
    pub revision: u64,
    pub item_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FocusChangedPayload {
    pub revision: u64,
    pub selected_date: NaiveDate,
}

#[derive(Debug, Clone, Serialize)]
pub struct SessionChangedPayload {
    pub revision: u64,
    pub active_session: Option<ActiveSessionDto>,
}

/// Emits typed Tauri events for every domain touched by `effects`.
pub fn dispatch_effects(
    app: &AppHandle,
    revision: u64,
    today: NaiveDate,
    effects: &MutationEffects,
    active_session: Option<ActiveSessionDto>,
) {
    if effects.backlog_item_id.is_some() || effects.backlog_changed {
        if let Err(err) = app.emit(
            EVENT_BACKLOG_CHANGED,
            BacklogChangedPayload {
                revision,
                item_id: effects.backlog_item_id,
            },
        ) {
            tracing::warn!(error = %err, "failed to emit study:backlog_changed");
        }
    }

    if effects.focus_changed {
        if let Err(err) = app.emit(
            EVENT_FOCUS_CHANGED,
            FocusChangedPayload {
                revision,
                selected_date: today,
            },
        ) {
            tracing::warn!(error = %err, "failed to emit study:focus_changed");
        }
    }

    if effects.session_changed {
        if let Err(err) = app.emit(
            EVENT_SESSION_CHANGED,
            SessionChangedPayload {
                revision,
                active_session,
            },
        ) {
            tracing::warn!(error = %err, "failed to emit study:session_changed");
        }
    }
}

/// Emits a `study:focus_changed` event (used after midnight rollover).
pub fn emit_focus_changed(app: &AppHandle, revision: u64, selected_date: NaiveDate) {
    if let Err(err) = app.emit(
        EVENT_FOCUS_CHANGED,
        FocusChangedPayload {
            revision,
            selected_date,
        },
    ) {
        tracing::warn!(error = %err, "failed to emit study:focus_changed");
    }
}

/// Emits all three domain events after detecting an external `study-cli` write.
pub fn emit_all_external_sync(
    app: &AppHandle,
    revision: u64,
    selected_date: NaiveDate,
    active_session: Option<ActiveSessionDto>,
) {
    if let Err(err) = app.emit(
        EVENT_BACKLOG_CHANGED,
        BacklogChangedPayload {
            revision,
            item_id: None,
        },
    ) {
        tracing::warn!(error = %err, "failed to emit study:backlog_changed");
    }

    emit_focus_changed(app, revision, selected_date);

    if let Err(err) = app.emit(
        EVENT_SESSION_CHANGED,
        SessionChangedPayload {
            revision,
            active_session,
        },
    ) {
        tracing::warn!(error = %err, "failed to emit study:session_changed");
    }
}
