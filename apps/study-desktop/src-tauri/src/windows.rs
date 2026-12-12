use std::time::Duration;

use tauri::{AppHandle, Manager, Window, WindowEvent};

use crate::state::AppState;

pub const WINDOW_MAIN: &str = "main";
pub const WINDOW_FOCUS: &str = "focus";
pub const WINDOW_HISTORY: &str = "history";

/// Shows, unminimizes, and focuses the target window if present.
pub fn show_and_focus(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Toggles visibility of `label`, returning `true` if the window is now visible.
pub fn toggle_window(app: &AppHandle, label: &str) -> bool {
    if let Some(window) = app.get_webview_window(label) {
        let currently_visible = window.is_visible().unwrap_or(false);
        if currently_visible {
            let _ = window.hide();
            false
        } else {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            true
        }
    } else {
        false
    }
}

/// Handles hide-on-close and focus-triggered external CLI sync / midnight checks.
pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = window.hide();
        }
        WindowEvent::Focused(true) => {
            let app = window.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                if let Err(err) = state.sync_external_writes(&app).await {
                    tracing::warn!(error = %err.message, "external sync on window focus failed");
                }
                state.midnight_wake_tx.notify_one();
            });
        }
        _ => {}
    }
}

/// Spawns the zero-polling midnight rollover loop woken by either timer or wake/focus signals.
pub fn spawn_midnight_task(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        loop {
            let sleep_duration = state
                .clock
                .duration_until_next_local_midnight()
                .max(Duration::from_millis(50));

            tokio::select! {
                _ = tokio::time::sleep(sleep_duration) => {}
                _ = state.midnight_wake_tx.notified() => {}
            }

            if let Err(err) = state.check_midnight_rollover(&app).await {
                tracing::warn!(error = %err.message, "midnight rollover check failed");
            }
        }
    });
}
