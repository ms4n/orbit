#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Orbit for macOS.
//!
//! The main window shows the live Orbit site (the same React app as the web
//! and the PWA, so every deploy reaches it), under a transparent title bar.
//! Closing the window keeps Orbit running in the menu bar.
//!
//! Shortcuts, from any app:
//! - ⌥O opens the main window.
//! - ⌥P shows a floating quick-add card (the site's /quick page) over
//!   whatever you are doing, full-screen apps included. Enter saves the task;
//!   Escape or clicking away dismisses it.
//!
//! On macOS the quick-add window is a non-activating panel (like Spotlight):
//! it takes the keyboard without making Orbit the active app, so it can sit
//! on a full-screen app's space and the app you were in keeps focus.

use tauri::{
    menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem},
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
    if quick_panel::is_visible(app) {
        hide_quick(app);
        return;
    }
    place_quick(app, &window);
    quick_panel::show(app);
}

fn hide_quick(app: &AppHandle) {
    quick_panel::hide(app);
}

#[tauri::command]
fn hide_quick_add(app: AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || hide_quick(&handle));
}

/// A window saved a task: the other windows refresh. The windows may not
/// share a BroadcastChannel, so the page asks the app to pass it on.
#[tauri::command]
fn tasks_changed(app: AppHandle, webview: tauri::Webview) {
    for (label, window) in app.webview_windows() {
        if label != webview.label() {
            let _ = window.eval("window.dispatchEvent(new Event('orbit:tasks-changed'))");
        }
    }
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
mod quick_panel {
    use tauri::{AppHandle, Manager};
    use tauri_nspanel::{
        tauri_panel, CollectionBehavior, ManagerExt, PanelLevel, StyleMask, WebviewWindowExt,
    };

    tauri_panel! {
        panel!(QuickPanel {
            config: {
                can_become_key_window: true,
                is_floating_panel: true
            }
        })

        panel_event!(QuickPanelEvents {
            window_did_resign_key(notification: &NSNotification) -> ()
        })
    }

    /// Turns the quick-add window into a panel. Call once, on the main thread.
    pub fn setup(app: &AppHandle) -> Result<(), String> {
        let window = app.get_webview_window("quick").ok_or("no quick-add window")?;
        let panel = window
            .to_panel::<QuickPanel>()
            .map_err(|e| format!("could not make the quick-add panel: {e:?}"))?;
        panel.set_level(PanelLevel::Floating.value());
        // Takes the keyboard without activating Orbit, which would pull the
        // user off a full-screen app's space onto Orbit's.
        let _ = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into());
        panel.set_collection_behavior(
            CollectionBehavior::new()
                .full_screen_auxiliary()
                .can_join_all_spaces()
                .into(),
        );
        // Clicking anywhere else dismisses the card.
        let handler = QuickPanelEvents::new();
        let handle = app.clone();
        handler.window_did_resign_key(move |_| hide(&handle));
        panel.set_event_handler(Some(handler.as_ref()));
        Ok(())
    }

    pub fn is_visible(app: &AppHandle) -> bool {
        app.get_webview_panel("quick").map(|p| p.is_visible()).unwrap_or(false)
    }

    pub fn show(app: &AppHandle) {
        if let Ok(panel) = app.get_webview_panel("quick") {
            panel.show_and_make_key();
        }
    }

    pub fn hide(app: &AppHandle) {
        if let Ok(panel) = app.get_webview_panel("quick") {
            panel.hide();
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod quick_panel {
    use tauri::{AppHandle, Manager};

    pub fn setup(_app: &AppHandle) -> Result<(), String> {
        Ok(())
    }
    pub fn is_visible(app: &AppHandle) -> bool {
        app.get_webview_window("quick").and_then(|w| w.is_visible().ok()).unwrap_or(false)
    }
    pub fn show(app: &AppHandle) {
        if let Some(w) = app.get_webview_window("quick") {
            let _ = w.show();
            let _ = w.set_focus();
        }
    }
    pub fn hide(app: &AppHandle) {
        if let Some(w) = app.get_webview_window("quick") {
            let _ = w.hide();
        }
    }
}

fn main() {
    let open_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyO);
    let quick_shortcut = Shortcut::new(Some(Modifiers::ALT), Code::KeyP);

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    let app = builder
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
        .invoke_handler(tauri::generate_handler![hide_quick_add, quick_add_ready, open_external, tasks_changed])
        .setup(move |app| {
            let handle = app.handle();
            build_main(handle)?;
            build_quick(handle)?;
            quick_panel::setup(handle)?;

            for (shortcut, name) in [(open_shortcut, "⌥O"), (quick_shortcut, "⌥P")] {
                if let Err(e) = app.global_shortcut().register(shortcut) {
                    eprintln!("orbit: {name} is taken by another app: {e}");
                }
            }

            // App menu: macOS's standard menus, plus View > Reload (⌘R), which
            // loads the newest version of Orbit and fresh data.
            let app_menu = Menu::default(handle)?;
            let reload = MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?;
            let view = app_menu.items()?.into_iter().find_map(|item| match item {
                MenuItemKind::Submenu(sub) if sub.text().map(|t| t == "View").unwrap_or(false) => Some(sub),
                _ => None,
            });
            match view {
                Some(view) => view.prepend(&reload)?,
                None => app_menu.append(&reload)?,
            }
            app.set_menu(app_menu)?;
            app.on_menu_event(|app, event| {
                if event.id.as_ref() == "reload" {
                    if let Some(w) = app.get_webview_window("main") {
                        let _ = w.reload();
                    }
                }
            });

            // Menu bar icon.
            let open = MenuItem::with_id(app, "open", "Open Orbit", true, Some("Alt+O"))?;
            let quick = MenuItem::with_id(app, "quick", "Quick Add", true, Some("Alt+P"))?;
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
            // Closing keeps Orbit running in the menu bar, ready for ⌥P.
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                if window.label() == "quick" {
                    hide_quick(window.app_handle());
                } else {
                    let _ = window.hide();
                }
            }
            // Off macOS, clicking anywhere else dismisses the quick-add card
            // (the macOS panel handles this itself).
            #[cfg(not(target_os = "macos"))]
            WindowEvent::Focused(false) if window.label() == "quick" => {
                hide_quick(window.app_handle());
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
