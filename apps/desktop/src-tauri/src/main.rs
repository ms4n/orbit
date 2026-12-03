#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let window = app.get_webview_window("main").expect("main window");

            // Native macOS pre-Liquid Glass sidebar vibrancy
            #[cfg(target_os = "macos")]
            {
                use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
                let _ = apply_vibrancy(&window, NSVisualEffectMaterial::Sidebar, None, None);
            }

            // Global Option+Space shortcut to focus Orbit for instant Quick Capture
            let shortcut = Shortcut::new(Some(Modifiers::ALT), Code::Space);
            let win_handle = window.clone();
            let _ = app.global_shortcut().on_shortcut(shortcut, move |_app, _sc, _ev| {
                if win_handle.is_visible().unwrap_or(false) {
                    let _ = win_handle.set_focus();
                } else {
                    let _ = win_handle.show();
                    let _ = win_handle.set_focus();
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Orbit desktop app");
}
