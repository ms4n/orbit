#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod avatar;
mod background;
mod capture;
mod data;
mod dialogs;
mod inspector;
mod keyboard;
mod menus;
use menus::{CloseWindow, OpenOrbit, QuickAddAnywhere, Quit};
mod quick_add;
mod reports;
mod settings;
mod shell;
mod sidebar;
mod sync;
mod theme;
mod views;
mod voice;
use async_io::Timer;
use dialogs::{Dialog, Panel};
use gpui::{prelude::*, *};
use gpui_component::{
    Root,
    input::{Input, InputEvent, InputState},
};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    path::PathBuf,
    time::{Duration, Instant},
};
use sync::{Job, Queue};
use theme::*;

fn s(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().to_owned()
}
fn items<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map(Vec::as_slice).unwrap_or_default()
}
fn today() -> String {
    chrono::Local::now().date_naive().to_string()
}

struct Orbit {
    api: data::Api,
    queue: Queue,
    photos: avatar::Avatars,
    ready: bool,
    auth_pending: bool,
    logging_in: bool,
    closing: bool,
    retrying: bool,
    data: Value,
    route: String,
    selected: Option<String>,
    focused: Option<String>,
    multi: HashSet<String>,
    prefs: Value,
    prefs_file: PathBuf,
    sidebar_collapsed: bool,
    inspector_width: f32,
    resizing: Option<(f32, f32)>,
    inspector_opened: Instant,
    sidebar_start: Option<Instant>,
    focus: FocusHandle,
    resize_focus: FocusHandle,
    prefix: Option<Instant>,
    notice: Option<String>,
    notice_id: u64,
    undo: Option<String>,
    inspector_state: inspector::InspectorState,
    views_state: views::ViewsState,
    reports: reports::ReportsState,
    dialog: Dialog,
    voice: voice::Voice,
    reminded: HashSet<String>,
    quick: Option<AnyWindowHandle>,
    _global_key: Option<global_hotkey::GlobalHotKeyManager>,
    #[cfg(target_os = "macos")]
    _tray: Option<tray_icon::TrayIcon>,
}
impl Orbit {
    fn new(api: data::Api, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let prefs_file = directories::ProjectDirs::from("app", "Orbit", "Orbit")
            .unwrap()
            .config_dir()
            .join("preferences.json");
        let prefs: Value = std::fs::read(&prefs_file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .filter(Value::is_object)
            .unwrap_or(json!({}));
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        // Shortcuts and the menu bar icon reach Orbit through one channel.
        let (commands, received) = async_channel::bounded(8);
        let mut app = Self {
            api,
            queue: Queue::new(cx),
            photos: Default::default(),
            ready: false,
            auth_pending: false,
            logging_in: false,
            closing: false,
            retrying: false,
            data: Value::Null,
            route: "today".into(),
            selected: None,
            focused: None,
            multi: HashSet::new(),
            sidebar_collapsed: prefs["collapsed"] == true,
            inspector_width: prefs["width"].as_f64().unwrap_or(356.) as f32,
            prefs,
            prefs_file,
            resizing: None,
            inspector_opened: Instant::now(),
            sidebar_start: None,
            focus,
            resize_focus: cx.focus_handle().tab_stop(true),
            prefix: None,
            notice: None,
            notice_id: 0,
            undo: None,
            inspector_state: Default::default(),
            views_state: Default::default(),
            reports: Default::default(),
            dialog: Default::default(),
            voice: Default::default(),
            reminded: HashSet::new(),
            quick: None,
            _global_key: Self::hotkey(commands.clone()),
            #[cfg(target_os = "macos")]
            _tray: background::tray(commands),
        };
        cx.spawn_in(window, async move |this, cx| {
            while let Ok(command) = received.recv().await {
                if this
                    .update_in(cx, |app, window, cx| app.run_command(command, window, cx))
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        app.open_at_login_once();
        app.apply_theme(window, cx);
        cx.observe_window_appearance(window, |app, window, cx| {
            app.apply_theme(window, cx);
            cx.notify()
        })
        .detach();
        cx.on_app_quit(|app, cx| {
            app.api.cancel_login();
            app.flush_inspector(cx);
            app.queue.drain()
        })
        .detach();
        let weak = cx.weak_entity();
        // On macOS closing hides Orbit, which stays in the menu bar for
        // Option+O and Option+P. Elsewhere there is no menu bar icon: quit.
        window.on_window_should_close(cx, move |window, cx| {
            if cfg!(target_os = "macos") {
                let _ = weak.update(cx, |app, cx| app.hide_main(window, cx));
                false
            } else {
                weak.update(cx, Self::close_requested).unwrap_or(true)
            }
        });
        // Cmd+W hides the main window like its close button and closes the
        // quick add card.
        let weak = cx.weak_entity();
        let main = window.window_handle();
        App::on_action(cx, move |_: &CloseWindow, cx| {
            let weak = weak.clone();
            cx.defer(move |cx| {
                let Some(active) = cx.active_window() else {
                    return;
                };
                if active != main {
                    let _ = active.update(cx, |_, window, _| window.remove_window());
                } else if cfg!(target_os = "macos") {
                    let _ = main.update(cx, |_, window, cx| {
                        let _ = weak.update(cx, |app, cx| app.hide_main(window, cx));
                    });
                } else if weak.update(cx, Self::close_requested).unwrap_or(true) {
                    cx.quit()
                }
            })
        });
        for open in [false, true] {
            let weak = cx.weak_entity();
            let handle = window.window_handle();
            let run = move |cx: &mut App| {
                let _ = handle.update(cx, |_, window, cx| {
                    let _ = weak.update(cx, |app, cx| {
                        if open {
                            app.show_main(window, cx)
                        } else {
                            app.toggle_quick_add(window, cx)
                        }
                    });
                });
            };
            if open {
                App::on_action(cx, move |_: &OpenOrbit, cx| run(cx));
            } else {
                App::on_action(cx, move |_: &QuickAddAnywhere, cx| run(cx));
            }
        }
        let weak = cx.weak_entity();
        App::on_action(cx, move |_: &Quit, cx| {
            if weak.update(cx, Self::close_requested).unwrap_or(true) {
                cx.quit()
            }
        });
        cx.spawn(async move |this, cx| {
            loop {
                Timer::after(Duration::from_secs(30)).await;
                if this
                    .update(cx, |app, cx| {
                        app.remind(cx);
                        if !app.data.is_null() && !app.auth_pending {
                            app.refresh(cx)
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        app.refresh(cx);
        app
    }
    fn close_requested(&mut self, cx: &mut Context<Self>) -> bool {
        if self.closing {
            return false;
        }
        self.api.cancel_login();
        self.flush_inspector(cx);
        if self.queue.pending == 0 {
            return true;
        }
        self.closing = true;
        self.toast("Finishing sync before closing…", cx);
        false
    }
    fn save_prefs(&self) {
        let path = &self.prefs_file;
        if let Some(dir) = path.parent()
            && std::fs::create_dir_all(dir).is_ok()
        {
            let tmp = path.with_extension("tmp");
            if std::fs::write(&tmp, self.prefs.to_string()).is_ok() {
                let _ = std::fs::rename(tmp, path);
            }
        }
    }
    // Option+P toggles quick add over any app, Option+O brings Orbit forward,
    // as in the Tauri app. Option+Space stays as an alias for Option+P.
    fn hotkey(
        commands: async_channel::Sender<background::Command>,
    ) -> Option<global_hotkey::GlobalHotKeyManager> {
        use global_hotkey::{
            GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
            hotkey::{Code, HotKey, Modifiers},
        };
        #[cfg(target_os = "linux")]
        std::env::var_os("DISPLAY")?;
        let manager = GlobalHotKeyManager::new()
            .inspect_err(|e| hotkey_log(&format!("manager: {e}")))
            .ok()?;
        let open = HotKey::new(Some(Modifiers::ALT), Code::KeyO);
        let quick = [Code::KeyP, Code::Space].map(|code| HotKey::new(Some(Modifiers::ALT), code));
        // Another utility may own one of them: keep whichever registers.
        for key in std::iter::once(open).chain(quick) {
            if let Err(e) = manager.register(key) {
                hotkey_log(&format!("register {key:?}: {e}"));
            }
        }
        let open = open.id();
        GlobalHotKeyEvent::set_event_handler(Some(move |ev: GlobalHotKeyEvent| {
            if ev.state == HotKeyState::Pressed {
                let _ = commands.try_send(if ev.id == open {
                    background::Command::Open
                } else {
                    background::Command::QuickAdd
                });
            }
        }));
        Some(manager)
    }
}
/// Shortcut registration failures, in ~/Library/Logs/Orbit/hotkeys.log.
fn hotkey_log(line: &str) {
    use std::io::Write;
    let Some(home) = std::env::var_os("HOME") else {
        return;
    };
    let dir = PathBuf::from(home).join("Library/Logs/Orbit");
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("hotkeys.log"))
    {
        let _ = writeln!(f, "{line}");
    }
}
fn main() -> anyhow::Result<()> {
    let api = data::Api::new()?;
    // Default: Orbit quits only when asked on macOS, where it stays in the
    // menu bar, and when its last window closes elsewhere.
    let app = gpui_platform::application()
        .with_assets(Assets)
        .with_quit_mode(QuitMode::Default);
    // Clicking the Dock icon while the window is hidden shows it again.
    app.on_reopen(|cx| cx.dispatch_action(&OpenOrbit));
    app.run(move |cx| {
        gpui_component::init(cx);
        markdown_editor::init(cx);

        menus::install(cx);
        let bounds = Bounds::centered(None, size(px(1160.), px(760.)), cx);
        cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                window_min_size: Some(size(px(720.), px(520.))),
                titlebar: Some(TitlebarOptions {
                    title: Some("Orbit".into()),
                    appears_transparent: true,
                    traffic_light_position: Some(point(px(15.), px(12.))),
                }),
                window_background: if cfg!(target_os = "macos") {
                    WindowBackgroundAppearance::Blurred
                } else {
                    WindowBackgroundAppearance::Opaque
                },
                app_id: Some("app.orbit.native".into()),
                ..Default::default()
            },
            move |window, cx| {
                let app = cx.new(|cx| Orbit::new(api, window, cx));
                cx.activate(true);
                cx.new(|cx| Root::new(app, window, cx))
            },
        )
        .detach_and_log_err(cx);
    });
    Ok(())
}
