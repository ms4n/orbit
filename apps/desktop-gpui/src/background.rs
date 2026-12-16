//! Orbit keeps running after its window closes, as the Tauri app did, so
//! Option+O and Option+P work at any time. Closing hides the main window, a
//! menu bar icon offers the same commands, and Orbit can open at login.
use super::*;

/// What the global shortcuts and the menu bar icon ask for.
#[derive(Clone, Copy)]
pub enum Command {
    Open,
    QuickAdd,
    Quit,
}

impl Orbit {
    /// Red button and Cmd+W: save what is open and hide, never quit.
    pub fn hide_main(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.flush_inspector(cx);
        hide_window(window, cx);
    }

    /// Open at login starts on: the first time Orbit runs from /Applications
    /// it registers itself once, and from then on the switch decides.
    pub fn open_at_login_once(&mut self) {
        #[cfg(target_os = "macos")]
        if login::installed() && self.prefs["loginItemSet"] != true {
            login::set(true);
            self.prefs["loginItemSet"] = json!(true);
            self.save_prefs();
        }
    }

    pub fn run_command(&mut self, command: Command, window: &mut Window, cx: &mut Context<Self>) {
        match command {
            Command::Open => self.show_main(window, cx),
            Command::QuickAdd if !self.closing => self.toggle_quick_add(window, cx),
            Command::QuickAdd => {}
            Command::Quit => {
                if self.close_requested(cx) {
                    cx.quit()
                }
            }
        }
    }
}

/// The native window of a GPUI window, retained for use on the main thread.
#[cfg(target_os = "macos")]
pub fn ns_window(window: &Window) -> Option<objc2::rc::Retained<objc2::runtime::AnyObject>> {
    use objc2::{msg_send, rc::Retained, runtime::AnyObject};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let handle = HasWindowHandle::window_handle(window).ok()?;
    let RawWindowHandle::AppKit(appkit) = handle.as_raw() else {
        return None;
    };
    // SAFETY: the view belongs to this live window; we are on the main thread.
    let view = appkit.ns_view.as_ptr().cast::<AnyObject>();
    unsafe { Retained::retain(msg_send![view, window]) }
}

/// Orders the window out on the next turn of the main loop, so AppKit's
/// key-window callbacks never run inside a GPUI update.
#[cfg(target_os = "macos")]
fn hide_window(window: &Window, cx: &App) {
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    window
        .spawn(cx, async move |_| unsafe {
            let _: () = objc2::msg_send![&*ns_window, orderOut: std::ptr::null_mut::<objc2::runtime::AnyObject>()];
        })
        .detach();
}

/// From a global shortcut Orbit is not the active app, and macOS 14+ ignores
/// activateIgnoringOtherApps, so a hidden window stayed hidden. On the next
/// turn of the main loop: move the window to the current desktop, show it
/// even while inactive, then ask to become active the current way.
#[cfg(target_os = "macos")]
pub fn bring_forward(window: &Window, cx: &App) {
    use objc2::{
        class, msg_send,
        runtime::{AnyObject, Bool, Sel},
        sel,
    };
    let Some(ns_window) = ns_window(window) else {
        return;
    };
    window
        .spawn(cx, async move |_| unsafe {
            let w: &AnyObject = &ns_window;
            // NSWindowCollectionBehaviorMoveToActiveSpace
            let behavior: usize = msg_send![w, collectionBehavior];
            let _: () = msg_send![w, setCollectionBehavior: behavior | (1 << 1)];
            let _: () = msg_send![w, orderFrontRegardless];
            let _: () = msg_send![w, makeKeyWindow];
            let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let modern: Sel = sel!(activate);
            let responds: Bool = msg_send![app, respondsToSelector: modern];
            if responds.as_bool() {
                let _: () = msg_send![app, activate];
            } else {
                let _: () = msg_send![app, activateIgnoringOtherApps: true];
            }
        })
        .detach();
}

#[cfg(not(target_os = "macos"))]
fn hide_window(window: &Window, _: &App) {
    window.minimize_window();
}

/// Window > Bring All to Front: AppKit's own, which leaves hidden windows hidden.
pub fn bring_all_to_front(cx: &mut App) {
    cx.activate(true);
    #[cfg(target_os = "macos")]
    unsafe {
        use objc2::{class, msg_send, runtime::AnyObject};
        let app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, arrangeInFront: std::ptr::null_mut::<AnyObject>()];
    }
}

/// The menu bar icon: a template image, so macOS tints it like its own.
/// Its menu sends the same commands as the shortcuts.
#[cfg(target_os = "macos")]
pub fn tray(tx: async_channel::Sender<Command>) -> Option<tray_icon::TrayIcon> {
    use tray_icon::{
        Icon, TrayIconBuilder,
        menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, accelerator::Accelerator},
    };
    const PNG: &[u8] = include_bytes!("../macos/tray-template.png");
    let decoder = png::Decoder::new(std::io::Cursor::new(PNG));
    let mut reader = decoder.read_info().ok()?;
    let mut rgba = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut rgba).ok()?;
    rgba.truncate(info.buffer_size());
    // 44 pixels drawn at 22 points, as the Tauri app did.
    let icon = Icon::from_rgba_with_scale(rgba, info.width, info.height, 2.).ok()?;
    let item = |id: &str, title: &str, key: &str| {
        MenuItem::with_id(id, title, true, key.parse::<Accelerator>().ok())
    };
    let menu = Menu::new();
    menu.append_items(&[
        &item("open", "Open Orbit", "Alt+O"),
        &item("quick", "Quick Add", "Alt+P"),
        &PredefinedMenuItem::separator(),
        &item("quit", "Quit Orbit", "Cmd+Q"),
    ])
    .ok()?;
    MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event: MenuEvent| {
        let command = match event.id.as_ref() {
            "open" => Command::Open,
            "quick" => Command::QuickAdd,
            "quit" => Command::Quit,
            _ => return,
        };
        let _ = tx.try_send(command);
    })));
    TrayIconBuilder::new()
        .with_icon_templated(icon)
        .with_tooltip("Orbit")
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(true)
        .build()
        .ok()
}

/// Open at login through SMAppService (macOS 13 and later). It only takes
/// effect for the copy in /Applications; anywhere else it fails quietly.
#[cfg(target_os = "macos")]
pub mod login {
    use objc2::{
        ffi::NSInteger,
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject, Bool},
    };

    #[link(name = "ServiceManagement", kind = "framework")]
    unsafe extern "C" {}

    fn service() -> Option<Retained<AnyObject>> {
        let class = AnyClass::get(c"SMAppService")?;
        // SAFETY: a class method returning the shared service object.
        unsafe { msg_send![class, mainAppService] }
    }

    pub fn installed() -> bool {
        std::env::current_exe().is_ok_and(|exe| exe.starts_with("/Applications"))
    }

    pub fn enabled() -> bool {
        service().is_some_and(|service| {
            // SAFETY: status is a plain NSInteger property; 1 is Enabled.
            let status: NSInteger = unsafe { msg_send![&*service, status] };
            status == 1
        })
    }

    pub fn set(on: bool) {
        if !installed() {
            return;
        }
        let Some(service) = service() else { return };
        let mut error: *mut AnyObject = std::ptr::null_mut();
        let error_out: *mut *mut AnyObject = &mut error;
        // SAFETY: both methods take an NSError out parameter and return BOOL.
        let _: Bool = unsafe {
            if on {
                msg_send![&*service, registerAndReturnError: error_out]
            } else {
                msg_send![&*service, unregisterAndReturnError: error_out]
            }
        };
    }
}
