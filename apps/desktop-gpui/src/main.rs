#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod avatar;
mod capture;
mod data;
mod dialogs;
mod inspector;
mod keyboard;
mod menus;
use menus::{OpenOrbit, QuickAddAnywhere, Quit};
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
            _global_key: Self::hotkey(window, cx),
        };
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
        window.on_window_should_close(cx, move |_, cx| {
            weak.update(cx, Self::close_requested).unwrap_or(true)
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
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<global_hotkey::GlobalHotKeyManager> {
        use global_hotkey::{
            GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
            hotkey::{Code, HotKey, Modifiers},
        };
        #[cfg(target_os = "linux")]
        std::env::var_os("DISPLAY")?;
        let manager = GlobalHotKeyManager::new().ok()?;
        let open = HotKey::new(Some(Modifiers::ALT), Code::KeyO);
        let quick = [Code::KeyP, Code::Space].map(|code| HotKey::new(Some(Modifiers::ALT), code));
        // Another utility may own one of them: keep whichever registers.
        let _ = manager.register(open);
        for key in quick {
            let _ = manager.register(key);
        }
        let open = open.id();
        let (tx, rx) = async_channel::bounded(4);
        GlobalHotKeyEvent::set_event_handler(Some(move |ev: GlobalHotKeyEvent| {
            if ev.state == HotKeyState::Pressed {
                let _ = tx.try_send(ev.id == open);
            }
        }));
        cx.spawn_in(window, async move |this, cx| {
            while let Ok(show) = rx.recv().await {
                if this
                    .update_in(cx, |app, window, cx| {
                        if show {
                            app.show_main(window, cx)
                        } else if !app.closing {
                            app.toggle_quick_add(window, cx)
                        }
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        Some(manager)
    }
}
fn main() -> anyhow::Result<()> {
    let api = data::Api::new()?;
    gpui_platform::application()
        .with_assets(Assets)
        .with_quit_mode(QuitMode::LastWindowClosed)
        .run(move |cx| {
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
