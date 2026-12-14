pub mod commands;
pub mod error;
pub mod events;
pub mod os;
pub mod state;
pub mod windows;

use std::sync::Arc;

use parking_lot::Mutex;
use study_core::clock::{Clock, SystemClock};
use study_core::db::paths::{resolve_paths, AppPaths};
use study_core::db::{open_and_migrate, read_data_version};
use study_core::service::{focus, sessions};
use tauri::{Manager, RunEvent};
use tokio::sync::{watch, Notify};
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::EnvFilter;

use crate::state::{reconcile_startup_focus, AppState, DbContext};

fn init_logging(paths: &AppPaths) -> Option<WorkerGuard> {
    if let Err(err) = std::fs::create_dir_all(&paths.logs_dir) {
        eprintln!("warning: could not create logs directory: {err}");
        return None;
    }

    let file_appender = tracing_appender::rolling::daily(&paths.logs_dir, "study-tracker.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,study_core=info,study_desktop=info"));

    let _ = tracing_subscriber::fmt()
        .with_env_filter(env_filter)
        .with_writer(non_blocking)
        .with_ansi(false)
        .try_init();

    Some(guard)
}

/// Entry point shared by the desktop binary and library target.
pub fn run() {
    let paths = match resolve_paths() {
        Ok(p) => p,
        Err(err) => {
            eprintln!("fatal: failed to resolve storage paths: {err}");
            return;
        }
    };

    let _log_guard = init_logging(&paths);

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .on_window_event(windows::handle_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::backlog::list_items,
            commands::backlog::get_item_detail,
            commands::backlog::create_item,
            commands::backlog::update_item,
            commands::backlog::toggle_item_manual,
            commands::backlog::archive_item,
            commands::backlog::archive_completed_tasks,
            commands::backlog::delete_item,
            commands::subtopics::add_subtopic,
            commands::subtopics::toggle_subtopic,
            commands::subtopics::reorder_subtopics,
            commands::subtopics::delete_subtopic,
            commands::focus::get_focus_queue,
            commands::focus::stage_for_focus,
            commands::focus::set_focus_bucket,
            commands::focus::reorder_focus_queue,
            commands::focus::remove_from_focus,
            commands::focus::clear_focus_queue,
            commands::focus::toggle_focus_window,
            commands::sessions::get_active_session,
            commands::sessions::start_session,
            commands::sessions::stop_session,
            commands::sessions::trim_active_session,
            commands::sessions::discard_active_session,
            commands::sessions::list_session_history,
            commands::sessions::toggle_history_window,
            commands::system::export_backup,
        ])
        .setup(move |app| {
            let clock: Arc<dyn Clock> = Arc::new(SystemClock);
            let mut conn = open_and_migrate(&paths, clock.as_ref())?;
            reconcile_startup_focus(&mut conn, &paths.lock_file, clock.as_ref())?;

            let initial_active = sessions::get_active_session(&conn)?;
            let last_data_version = read_data_version(&conn)?;

            let (active_session_tx, _) = watch::channel(initial_active);
            let midnight_wake_tx = Arc::new(Notify::new());

            let state = AppState {
                db: Arc::new(Mutex::new(DbContext {
                    conn,
                    revision: 0,
                    last_data_version,
                })),
                paths: paths.clone(),
                clock,
                active_session_tx,
                midnight_wake_tx: Arc::clone(&midnight_wake_tx),
            };

            app.manage(state);

            os::tray::setup_tray(app.handle())?;
            os::shortcuts::register_shortcuts(app.handle());
            os::wake::register_wake_observer(midnight_wake_tx);
            windows::spawn_midnight_task(app.handle().clone());

            Ok(())
        });

    let app = match builder.build(tauri::generate_context!()) {
        Ok(app) => app,
        Err(err) => {
            tracing::error!(error = %err, "failed to build Tauri application");
            eprintln!("fatal: failed to build Tauri application: {err}");
            return;
        }
    };

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => {
            windows::show_and_focus(app_handle, windows::WINDOW_MAIN);
            let app = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                if let Err(err) = state.sync_external_writes(&app).await {
                    tracing::warn!(error = %err.message, "external sync on dock reopen failed");
                }
                state.midnight_wake_tx.notify_one();
            });
        }
        RunEvent::Exit => {
            let state = app_handle.state::<AppState>();
            {
                let mut ctx = state.db.lock();
                if let Err(err) = focus::clear_focus_queue(&mut ctx.conn) {
                    tracing::warn!(error = %err, "failed to clear focus queue on exit");
                }
            }
            if let Err(err) = std::fs::remove_file(&state.paths.lock_file) {
                if err.kind() != std::io::ErrorKind::NotFound {
                    tracing::warn!(
                        error = %err,
                        lock_file = %state.paths.lock_file.display(),
                        "failed to remove desktop.lock on exit"
                    );
                }
            }
        }
        _ => {}
    });
}
