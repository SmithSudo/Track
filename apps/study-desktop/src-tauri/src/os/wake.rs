use std::sync::Arc;

use tokio::sync::Notify;

/// Registers an `NSWorkspaceDidWakeNotification` observer on macOS so system sleep/wake
/// immediately triggers a midnight rollover check without idle polling.
#[cfg(target_os = "macos")]
pub fn register_wake_observer(midnight_wake_tx: Arc<Notify>) {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2_app_kit::{NSWorkspace, NSWorkspaceDidWakeNotification};
    use objc2_foundation::NSNotification;

    let workspace = NSWorkspace::sharedWorkspace();
    let center = workspace.notificationCenter();

    let block = RcBlock::new(move |_notif: NonNull<NSNotification>| {
        midnight_wake_tx.notify_one();
    });

    // Safety: `NSWorkspaceDidWakeNotification` is a valid static NSNotificationName and
    // `block` is retained by the notification center via the returned observer token.
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceDidWakeNotification),
            None,
            None,
            &block,
        )
    };
    // Intentionally leak the observer token so it remains active for the lifetime of the app.
    std::mem::forget(observer);
}

/// Non-macOS no-op wake observer stub.
#[cfg(not(target_os = "macos"))]
pub fn register_wake_observer(_midnight_wake_tx: Arc<Notify>) {}
