use std::path::Path;
use std::sync::Arc;

use parking_lot::Mutex;
use study_core::clock::Clock;
use study_core::db::paths::AppPaths;
use study_core::db::{read_data_version, Connection};
use study_core::dto::ActiveSessionDto;
use study_core::error::CoreError;
use study_core::service::{focus, sessions};
use study_core::{MutationEffects, ServiceOutcome};
use tauri::AppHandle;
use tokio::sync::{watch, Notify};

use crate::error::ApiError;
use crate::events::{self, Revisioned};

/// Single-mutex SQLite connection + monotonic revision + external-write detector.
pub struct DbContext {
    pub conn: Connection,
    pub revision: u64,
    pub last_data_version: i64,
}

/// Shared Tauri application state injected into commands, window hooks, and tray ticker.
pub struct AppState {
    pub db: Arc<Mutex<DbContext>>,
    pub paths: AppPaths,
    pub clock: Arc<dyn Clock>,
    pub active_session_tx: watch::Sender<Option<ActiveSessionDto>>,
    pub midnight_wake_tx: Arc<Notify>,
}

pub(crate) fn read_db_sync<T, F>(
    db: &Mutex<DbContext>,
    clock: &dyn Clock,
    f: F,
) -> Result<Revisioned<T>, ApiError>
where
    F: FnOnce(&Connection, &dyn Clock) -> Result<T, CoreError>,
{
    let ctx = db.lock();
    let data = f(&ctx.conn, clock).map_err(ApiError::from)?;
    let revision = ctx.revision;
    Ok(Revisioned { revision, data })
}

type WriteSyncOutput<T> = (Revisioned<T>, MutationEffects, Option<Option<ActiveSessionDto>>);

pub(crate) fn write_db_sync<T, F>(
    db: &Mutex<DbContext>,
    clock: &dyn Clock,
    f: F,
) -> Result<WriteSyncOutput<T>, ApiError>
where
    F: FnOnce(&mut Connection, &dyn Clock) -> Result<ServiceOutcome<T>, CoreError>,
{
    let mut ctx = db.lock();
    let outcome = f(&mut ctx.conn, clock).map_err(ApiError::from)?;

    ctx.revision += 1;
    let revision = ctx.revision;
    ctx.last_data_version = read_data_version(&ctx.conn).map_err(ApiError::from)?;

    let updated_active = if outcome.effects.session_changed {
        Some(sessions::get_active_session(&ctx.conn).map_err(ApiError::from)?)
    } else {
        None
    };

    Ok((
        Revisioned {
            revision,
            data: outcome.data,
        },
        outcome.effects,
        updated_active,
    ))
}

/// Startup focus reconciliation:
/// - If `lock_file` already exists (prior unclean exit/crash), clears the focus queue.
/// - Otherwise preserves same-day CLI pre-staging and prunes only stale dates.
/// - Writes current PID to `lock_file`.
pub(crate) fn reconcile_startup_focus(
    conn: &mut Connection,
    lock_file: &Path,
    clock: &dyn Clock,
) -> Result<bool, CoreError> {
    if let Some(parent) = lock_file.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let crash_detected = lock_file.exists();
    if crash_detected {
        tracing::warn!(
            lock_file = %lock_file.display(),
            "detected stale desktop.lock from unclean exit; clearing ephemeral focus queue"
        );
        focus::clear_focus_queue(conn)?;
    } else {
        focus::prune_stale_focus_queue(conn, clock)?;
    }

    std::fs::write(lock_file, std::process::id().to_string())?;
    Ok(crash_detected)
}

impl AppState {
    /// Executes a read-only SQLite operation inside `spawn_blocking`, capturing `revision`
    /// under the exact same mutex acquisition as the query.
    pub async fn read_db<T, F>(&self, f: F) -> Result<Revisioned<T>, ApiError>
    where
        T: Send + 'static,
        F: FnOnce(&Connection, &dyn Clock) -> Result<T, CoreError> + Send + 'static,
    {
        let db = Arc::clone(&self.db);
        let clock = Arc::clone(&self.clock);
        tokio::task::spawn_blocking(move || read_db_sync(&db, clock.as_ref(), f))
            .await
            .map_err(|err| ApiError::internal(format!("blocking read task failed: {err}")))?
    }

    /// Executes a mutating SQLite transaction inside `spawn_blocking`, bumping `revision`
    /// under lock and releasing the mutex before notifying subscribers or emitting events.
    pub async fn write_db<T, F>(&self, app: &AppHandle, f: F) -> Result<Revisioned<T>, ApiError>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection, &dyn Clock) -> Result<ServiceOutcome<T>, CoreError>
            + Send
            + 'static,
    {
        let db = Arc::clone(&self.db);
        let clock = Arc::clone(&self.clock);

        let (revisioned, effects, updated_active) =
            tokio::task::spawn_blocking(move || write_db_sync(&db, clock.as_ref(), f))
                .await
                .map_err(|err| ApiError::internal(format!("blocking write task failed: {err}")))??;

        let active_for_event = match updated_active {
            Some(next_active) => {
                self.active_session_tx.send_if_modified(|current| {
                    if *current != next_active {
                        *current = next_active.clone();
                        true
                    } else {
                        false
                    }
                });
                next_active
            }
            None => None,
        };

        let today = self.clock.local_today();
        events::dispatch_effects(
            app,
            revisioned.revision,
            today,
            &effects,
            active_for_event,
        );

        Ok(revisioned)
    }

    /// Compares `PRAGMA data_version` against `last_data_version`; if external `study-cli` writes
    /// occurred, bumps `revision`, refreshes `active_session_tx`, and emits all three events.
    pub async fn sync_external_writes(&self, app: &AppHandle) -> Result<bool, ApiError> {
        let db = Arc::clone(&self.db);
        let changed = tokio::task::spawn_blocking(move || -> Result<Option<(u64, Option<ActiveSessionDto>)>, CoreError> {
            let mut ctx = db.lock();
            let current_dv = read_data_version(&ctx.conn)?;
            if current_dv == ctx.last_data_version {
                return Ok(None);
            }

            ctx.last_data_version = current_dv;
            ctx.revision += 1;
            let revision = ctx.revision;
            let active = sessions::get_active_session(&ctx.conn)?;
            Ok(Some((revision, active)))
        })
        .await
        .map_err(|err| ApiError::internal(format!("external sync task failed: {err}")))?
        .map_err(ApiError::from)?;

        if let Some((revision, active)) = changed {
            self.active_session_tx.send_if_modified(|current| {
                if *current != active {
                    *current = active.clone();
                    true
                } else {
                    false
                }
            });

            events::emit_all_external_sync(app, revision, self.clock.local_today(), active);
            Ok(true)
        } else {
            Ok(false)
        }
    }

    /// Prunes stale-date rows from `focus_queue`; if any rows were removed, bumps `revision`
    /// and emits `study:focus_changed`.
    pub async fn check_midnight_rollover(&self, app: &AppHandle) -> Result<bool, ApiError> {
        let db = Arc::clone(&self.db);
        let clock = Arc::clone(&self.clock);

        let rolled = tokio::task::spawn_blocking(move || -> Result<Option<u64>, CoreError> {
            let mut ctx = db.lock();
            let deleted = focus::prune_stale_focus_queue(&mut ctx.conn, clock.as_ref())?;
            if deleted > 0 {
                ctx.revision += 1;
                ctx.last_data_version = read_data_version(&ctx.conn)?;
                Ok(Some(ctx.revision))
            } else {
                Ok(None)
            }
        })
        .await
        .map_err(|err| ApiError::internal(format!("midnight rollover task failed: {err}")))?
        .map_err(ApiError::from)?;

        if let Some(revision) = rolled {
            events::emit_focus_changed(app, revision, self.clock.local_today());
            Ok(true)
        } else {
            Ok(false)
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};

    use chrono::{FixedOffset, TimeZone, Utc};
    use study_core::clock::FixedClock;
    use study_core::db::open_in_memory;
    use study_core::domain::{FocusBucket, ItemCategory, Patch, UpdateItemPatch};
    use study_core::dto::CreateItemInput;
    use study_core::service::items;

    use super::*;

    fn test_clock() -> FixedClock {
        let now = Utc.with_ymd_and_hms(2026, 12, 10, 12, 0, 0).unwrap();
        FixedClock::new(now, FixedOffset::east_opt(0).unwrap())
    }

    #[test]
    fn test_lock_atomic_revision_no_stale_stamp() {
        let clock = Arc::new(test_clock());
        let mut conn = open_in_memory(clock.as_ref()).unwrap();
        let created = items::create_item(
            &mut conn,
            clock.as_ref(),
            CreateItemInput {
                title: "v0".to_string(),
                category: ItemCategory::Project,
                priority: 2,
                deadline: None,
                notes: None,
                initial_subtopics: Vec::new(),
            },
        )
        .unwrap()
        .data;
        let item_id = created.id;
        let last_dv = read_data_version(&conn).unwrap();

        let db = Arc::new(Mutex::new(DbContext {
            conn,
            revision: 0,
            last_data_version: last_dv,
        }));

        let done = Arc::new(AtomicBool::new(false));
        let mut readers = Vec::new();
        for _ in 0..4 {
            let db_r = Arc::clone(&db);
            let clock_r = Arc::clone(&clock);
            let done_r = Arc::clone(&done);
            readers.push(std::thread::spawn(move || {
                while !done_r.load(Ordering::Acquire) {
                    let res = read_db_sync(&db_r, clock_r.as_ref(), |conn, clock| {
                        let detail = items::get_item_detail(conn, clock, item_id)?;
                        Ok(detail.item.title)
                    })
                    .unwrap();
                    assert_eq!(res.data, format!("v{}", res.revision));
                }
            }));
        }

        for step in 1..=150u64 {
            let next_title = format!("v{step}");
            let (res, _, _) = write_db_sync(&db, clock.as_ref(), move |conn, clock| {
                items::update_item(
                    conn,
                    clock,
                    item_id,
                    UpdateItemPatch {
                        title: Some(next_title),
                        category: None,
                        priority: None,
                        deadline: Patch::Unchanged,
                        notes: Patch::Unchanged,
                    },
                )
            })
            .unwrap();
            assert_eq!(res.revision, step);
            assert_eq!(res.data.title, format!("v{step}"));
        }

        done.store(true, Ordering::Release);
        for handle in readers {
            handle.join().unwrap();
        }
    }

    #[test]
    fn test_crash_lock_clears_focus_while_clean_launch_preserves_cli_staging() {
        let temp_dir = tempfile::tempdir().unwrap();
        let lock_file = temp_dir.path().join("desktop.lock");
        let clock = test_clock();
        let mut conn = open_in_memory(&clock).unwrap();

        let item = items::create_item(
            &mut conn,
            &clock,
            CreateItemInput {
                title: "CLI Staged".to_string(),
                category: ItemCategory::Topic,
                priority: 3,
                deadline: None,
                notes: None,
                initial_subtopics: Vec::new(),
            },
        )
        .unwrap()
        .data;

        focus::stage_for_focus(&mut conn, &clock, item.id, None, FocusBucket::Today).unwrap();

        // Clean launch: no desktop.lock present -> preserves same-day CLI staging and writes lock file.
        let crash_on_clean = reconcile_startup_focus(&mut conn, &lock_file, &clock).unwrap();
        assert!(!crash_on_clean);
        assert!(lock_file.exists());
        let view_clean = focus::get_focus_queue(&conn, &clock).unwrap();
        assert_eq!(view_clean.today.len(), 1);
        assert_eq!(view_clean.today[0].item.id, item.id);

        // Unclean exit recovery: desktop.lock already exists -> clears ephemeral focus queue.
        let crash_on_dirty = reconcile_startup_focus(&mut conn, &lock_file, &clock).unwrap();
        assert!(crash_on_dirty);
        let view_after_crash = focus::get_focus_queue(&conn, &clock).unwrap();
        assert!(view_after_crash.now.is_empty());
        assert!(view_after_crash.today.is_empty());
    }
}
