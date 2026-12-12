use std::time::Duration;

use study_core::dto::ActiveSessionDto;
use study_core::service::sessions;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager};

use crate::state::AppState;
use crate::windows;

const ID_STATUS: &str = "tray_status";
const ID_STOP: &str = "tray_stop";
const ID_OPEN_FOCUS: &str = "tray_open_focus";
const ID_OPEN_HISTORY: &str = "tray_open_history";
const ID_OPEN_MAIN: &str = "tray_open_main";
const ID_QUIT: &str = "tray_quit";

/// Formats elapsed seconds as `MM:SS`, or `H:MM:SS` once >= 1 hour.
pub fn format_elapsed_secs(elapsed_secs: i64) -> String {
    let clamped = elapsed_secs.max(0);
    let hours = clamped / 3600;
    let mins = (clamped % 3600) / 60;
    let secs = clamped % 60;

    if hours > 0 {
        format!("{hours}:{mins:02}:{secs:02}")
    } else {
        format!("{mins:02}:{secs:02}")
    }
}

fn build_template_tray_icon() -> Image<'static> {
    // 16x16 monochrome ring icon with alpha for macOS menu bar template rendering.
    let size = 16usize;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 - 7.5;
            let dy = y as f32 - 7.5;
            let dist = (dx * dx + dy * dy).sqrt();
            if (4.2..=6.5).contains(&dist) || dist <= 1.8 {
                let idx = (y * size + x) * 4;
                rgba[idx] = 0;
                rgba[idx + 1] = 0;
                rgba[idx + 2] = 0;
                rgba[idx + 3] = 255;
            }
        }
    }
    Image::new_owned(rgba, size as u32, size as u32)
}

fn format_status_line(active: &ActiveSessionDto) -> String {
    match &active.subtopic_title {
        Some(sub) => format!(
            "[{}] {} — {}",
            active.item_category.as_str(),
            active.item_title,
            sub
        ),
        None => format!("[{}] {}", active.item_category.as_str(), active.item_title),
    }
}

/// Sets up the notch-safe menu bar tray and spawns its watch-driven ticker task.
pub fn setup_tray(app: &AppHandle) -> Result<(), tauri::Error> {
    let status_item = MenuItem::with_id(app, ID_STATUS, "No active timer", false, None::<&str>)?;
    let stop_item = MenuItem::with_id(app, ID_STOP, "Stop / Pause Timer", false, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let focus_item = MenuItem::with_id(app, ID_OPEN_FOCUS, "Open Focus Window", true, None::<&str>)?;
    let history_item =
        MenuItem::with_id(app, ID_OPEN_HISTORY, "Open History Window", true, None::<&str>)?;
    let main_item = MenuItem::with_id(app, ID_OPEN_MAIN, "Open Main Window", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, ID_QUIT, "Quit", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &status_item,
            &stop_item,
            &sep1,
            &focus_item,
            &history_item,
            &main_item,
            &sep2,
            &quit_item,
        ],
    )?;

    let tray = TrayIconBuilder::with_id("main-tray")
        .icon_templated(build_template_tray_icon())
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            ID_STOP => {
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let state = app_handle.state::<AppState>();
                    let active_id = state
                        .active_session_tx
                        .borrow()
                        .as_ref()
                        .map(|s| s.id);
                    if let Some(session_id) = active_id {
                        if let Err(err) = state
                            .write_db(&app_handle, move |conn, clock| {
                                sessions::stop_session(conn, clock, session_id, None)
                            })
                            .await
                        {
                            tracing::warn!(error = %err.message, "tray stop_session failed");
                        }
                    }
                });
            }
            ID_OPEN_FOCUS => windows::show_and_focus(app, windows::WINDOW_FOCUS),
            ID_OPEN_HISTORY => windows::show_and_focus(app, windows::WINDOW_HISTORY),
            ID_OPEN_MAIN => windows::show_and_focus(app, windows::WINDOW_MAIN),
            ID_QUIT => app.exit(0),
            _ => {}
        })
        .build(app)?;

    let app_handle = app.clone();
    let mut rx = app.state::<AppState>().active_session_tx.subscribe();

    tauri::async_runtime::spawn(async move {
        loop {
            let current = rx.borrow_and_update().clone();
            match current {
                None => {
                    let _ = tray.set_title(Some(""));
                    let _ = status_item.set_text("No active timer");
                    let _ = stop_item.set_enabled(false);

                    if rx.changed().await.is_err() {
                        break;
                    }
                }
                Some(active) => {
                    let _ = status_item.set_text(format_status_line(&active));
                    let _ = stop_item.set_enabled(true);

                    let mut interval = tokio::time::interval(Duration::from_secs(1));
                    loop {
                        tokio::select! {
                            _ = interval.tick() => {
                                let state = app_handle.state::<AppState>();
                                let now = state.clock.now_utc();
                                let elapsed_secs = now
                                    .as_datetime()
                                    .signed_duration_since(active.started_at.as_datetime())
                                    .num_seconds();
                                let _ = tray.set_title(Some(&format_elapsed_secs(elapsed_secs)));
                            }
                            changed = rx.changed() => {
                                if changed.is_err() {
                                    return;
                                }
                                break;
                            }
                        }
                    }
                }
            }
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::format_elapsed_secs;

    #[test]
    fn test_tray_elapsed_formatter() {
        assert_eq!(format_elapsed_secs(0), "00:00");
        assert_eq!(format_elapsed_secs(1455), "24:15");
        assert_eq!(format_elapsed_secs(3665), "1:01:05");
        assert_eq!(format_elapsed_secs(-10), "00:00");
    }
}
