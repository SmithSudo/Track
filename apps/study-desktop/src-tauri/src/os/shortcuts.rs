use tauri::AppHandle;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::windows;

/// Registers global shortcuts (`CmdOrCtrl+Shift+F` to toggle the Focus Window).
/// Logs a warning rather than failing startup if the shortcut is already claimed by another app.
pub fn register_shortcuts(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let modifiers = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let modifiers = Modifiers::CONTROL | Modifiers::SHIFT;

    let focus_shortcut = Shortcut::new(Some(modifiers), Code::KeyF);

    if let Err(err) = app.global_shortcut().on_shortcut(focus_shortcut, |app, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            let _ = windows::toggle_window(app, windows::WINDOW_FOCUS);
        }
    }) {
        tracing::warn!(
            error = %err,
            "failed to register global shortcut CmdOrCtrl+Shift+F; continuing without shortcut"
        );
    }
}
