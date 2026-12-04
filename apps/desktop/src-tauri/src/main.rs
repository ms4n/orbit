#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Orbit for macOS.
//!
//! The main window shows the live Orbit site (the same React app as the web
//! and the PWA, so every deploy reaches it), under a transparent title bar.
//! Closing the window keeps Orbit running in the menu bar.
//!
//! Shortcuts, from any app:
//! - ⌥O opens the main window.
//! - ⌥⇧Space shows a floating quick-add card (the site's /quick page) over
//!   whatever you are doing. Enter saves the task and hands focus back to the
//!   app you were in; Escape or clicking away dismisses it.

use std::sync::Mutex;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    AppHandle, Manager, PhysicalPosition, RunEvent, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

const SITE: &str = "https://orbit.sjay.workers.dev";

/// Safari's user agent. Google refuses to sign in inside apps that announce
/// an embedded web view, and the app's web view is Safari's engine anyway.
const SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

/// Runs before the site's own scripts in both windows.
const INIT_SCRIPT: &str = r#"
window.__ORBIT_DESKTOP__ = true;
(function () {
  function openOutside(href) {
    window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke("open_external", { url: href });
  }
  function isOutside(u) {
    return (u.protocol === "http:" || u.protocol === "https:" || u.protocol === "mailto:") && u.origin !== location.origin;
  }
  // Links to other sites open in the default browser, not in Orbit's window.
  // Sign-in is a redirect, not a link, so it stays in the window.
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    try {
      var u = new URL(a.href, location.href);
      if (isOutside(u)) { e.preventDefault(); openOutside(u.href); }
    } catch (_) {}
  }, true);
  var nativeOpen = window.open;
  window.open = function (url) {
    try {
      var u = new URL(url, location.href);
      if (isOutside(u)) { openOutside(u.href); return null; }
    } catch (_) {}
    return nativeOpen.apply(window, arguments);
  };
})();
"#;

/// The app that was in front when the quick-add card appeared, so focus can
/// go back to it after a save.
struct PreviousApp(Mutex<Option<i32>>);

fn site_url(path: &str) -> WebviewUrl {
    WebviewUrl::External(format!("{SITE}{path}").parse().expect("valid site URL"))
}

fn build_main(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, "main", site_url("/"))
        .title("Orbit")
        .inner_size(1160.0, 760.0)
        .min_inner_size(720.0, 520.0)
        .user_agent(SAFARI_UA)
        .initialization_script(INIT_SCRIPT);
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    builder.build()
}

fn build_quick(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    // Wider than the card it shows: the site switches to its phone layout
    // under 768px. The page draws only the card; the rest is transparent.
    WebviewWindowBuilder::new(app, "quick", site_url("/quick"))
        .title("Orbit Quick Add")
        .inner_size(800.0, 400.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .user_agent(SAFARI_UA)
        .initialization_script(INIT_SCRIPT)
        .build()
}

fn show_main(app: &AppHandle) {
    let window = match app.get_webview_window("main") {
        Some(w) => w,
        None => match build_main(app) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("orbit: could not open the main window: {e}");
                return;
            }
        },
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Places the card near the top of the screen the pointer is on, like Spotlight.
fn place_quick(app: &AppHandle, window: &WebviewWindow) {
    let monitor = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    let (Some(monitor), Ok(size)) = (monitor, window.outer_size()) else { return };
    let area = monitor.work_area();
    let x = area.position.x + (area.size.width as i32 - size.width as i32) / 2;
    let y = area.position.y + (area.size.height as f64 * 0.18) as i32;
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

fn toggle_quick(app: &AppHandle) {
    let Some(window) = app.get_webview_window("quick") else { return };
    if window.is_visible().unwrap_or(false) {
        hide_quick(app, true);
        return;
    }
    *app.state::<PreviousApp>().0.lock().unwrap() = mac::frontmost_other_app();
    place_quick(app, &window);
    let _ = window.show();
    let _ = window.set_focus();
}

/// Hides the card. After a save or Escape, focus goes back to the app the
/// user was in; after clicking away it is already somewhere else.
fn hide_quick(app: &AppHandle, give_focus_back: bool) {
    // Taken first: hiding fires a focus-lost event that also lands here.
    let previous = app.state::<PreviousApp>().0.lock().unwrap().take();
    if let Some(window) = app.get_webview_window("quick") {
        let _ = window.hide();
    }
    if give_focus_back {
        if let Some(pid) = previous {
            mac::activate(pid);
        }
    }
}

#[tauri::command]
fn hide_quick_add(app: AppHandle) {
    hide_quick(&app, true);
}

#[tauri::command]
fn quick_add_ready() {
    #[cfg(debug_assertions)]
    eprintln!("orbit: quick-add page loaded and can reach the app");
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let allowed = ["https://", "http://", "mailto:"].iter().any(|p| url.starts_with(p));
    if !allowed {
        return Err("Only web and mail links open outside Orbit.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication, NSWorkspace};

    /// The process id of the app in front, unless that is Orbit itself.
    pub fn frontmost_other_app() -> Option<i32> {
        let workspace = NSWorkspace::sharedWorkspace();
        let app = workspace.frontmostApplication()?;
        let pid = app.processIdentifier();
        (pid != std::process::id() as i32).then_some(pid)
    }

    pub fn activate(pid: i32) {
        if let Some(app) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
            #[allow(deprecated)]
            app.activateWithOptions(NSApplicationActivationOptions::empty());
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    pub fn frontmost_other_app() -> Option<i32> {
        None
    }
    pub fn activate(_pid: i32) {}
}

fn main() {
    let open_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyO);
    let quick_shortcut = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::Space);

    let app = tauri::Builder::default()
        .manage(PreviousApp(Mutex::new(None)))
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&["quick"])
                .build(),
        )
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut == &open_shortcut {
                        show_main(app);
                    } else if shortcut == &quick_shortcut {
                        toggle_quick(app);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![hide_quick_add, quick_add_ready, open_external])
        .setup(move |app| {
            let handle = app.handle();
            build_main(handle)?;
            build_quick(handle)?;

            for (shortcut, name) in [(open_shortcut, "⌥O"), (quick_shortcut, "⌥⇧Space")] {
                if let Err(e) = app.global_shortcut().register(shortcut) {
                    eprintln!("orbit: {name} is taken by another app: {e}");
                }
            }

            // Menu bar icon.
            let open = MenuItem::with_id(app, "open", "Open Orbit", true, Some("Alt+O"))?;
            let quick = MenuItem::with_id(app, "quick", "Quick Add", true, Some("Alt+Shift+Space"))?;
            let quit = MenuItem::with_id(app, "quit", "Quit Orbit", true, Some("CmdOrCtrl+Q"))?;
            let separator = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &quick, &separator, &quit])?;
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
            tauri::tray::TrayIconBuilder::with_id("orbit")
                // A template: macOS draws it in the menu bar's own colour.
                .icon_templated(icon)
                .tooltip("Orbit")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "quick" => toggle_quick(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            // Closing keeps Orbit running in the menu bar, ready for ⌥⇧Space.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if window.label() == "quick" {
                    hide_quick(window.app_handle(), false);
                } else {
                    let _ = window.hide();
                }
            }
            // Clicking anywhere else dismisses the quick-add card.
            WindowEvent::Focused(false) if window.label() == "quick" => {
                hide_quick(window.app_handle(), false);
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building Orbit");

    app.run(|app, event| {
        // Clicking the Dock icon brings the main window back.
        if let RunEvent::Reopen { .. } = event {
            show_main(app);
        }
    });
}
