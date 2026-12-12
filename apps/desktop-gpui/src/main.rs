#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod capture;
mod data;
mod dialogs;
mod inspector;
mod keyboard;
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
    ready: bool,
    auth_pending: bool,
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
    dialog: Dialog,
    voice: voice::Voice,
    reminded: HashSet<String>,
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
            ready: false,
            auth_pending: false,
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
            dialog: Default::default(),
            voice: Default::default(),
            reminded: HashSet::new(),
            _global_key: Self::hotkey(window, cx),
        };
        app.apply_theme(window, cx);
        cx.observe_window_appearance(window, |app, window, cx| {
            app.apply_theme(window, cx);
            cx.notify()
        })
        .detach();
        cx.on_app_quit(|app, cx| {
            app.flush_inspector(cx);
            app.queue.drain()
        })
        .detach();
        let weak = cx.weak_entity();
        window.on_window_should_close(cx, move |_, cx| {
            weak.update(cx, |app, cx| {
                app.flush_inspector(cx);
                if app.queue.pending == 0 {
                    return true;
                }
                app.toast("Finishing sync before closing…", cx);
                cx.spawn(async move |this, cx| {
                    loop {
                        Timer::after(Duration::from_millis(60)).await;
                        if this
                            .update(cx, |app, cx| {
                                if app.queue.pending == 0 {
                                    cx.quit();
                                    true
                                } else {
                                    false
                                }
                            })
                            .unwrap_or(true)
                        {
                            break;
                        }
                    }
                })
                .detach();
                false
            })
            .unwrap_or(true)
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
    fn hotkey(
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<global_hotkey::GlobalHotKeyManager> {
        use global_hotkey::{
            GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
            hotkey::{Code, HotKey, Modifiers},
        };
        #[cfg(target_os = "linux")]
        if std::env::var_os("DISPLAY").is_none() {
            return None;
        }
        let manager = GlobalHotKeyManager::new().ok()?;
        let key = HotKey::new(Some(Modifiers::ALT), Code::Space);
        manager.register(key).ok()?;
        let (tx, rx) = async_channel::bounded(1);
        GlobalHotKeyEvent::set_event_handler(Some(move |ev: GlobalHotKeyEvent| {
            if ev.state == HotKeyState::Pressed {
                let _ = tx.try_send(());
            }
        }));
        cx.spawn_in(window, async move |this, cx| {
            while rx.recv().await.is_ok() {
                if this
                    .update_in(cx, |app, window, cx| {
                        cx.activate(true);
                        window.activate_window();
                        if !app.data.is_null() {
                            app.capture(None, window, cx)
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
actions!(orbit, [Quit]);
fn main() -> anyhow::Result<()> {
    let api = data::Api::new()?;
    gpui_platform::application()
        .with_assets(Assets)
        .with_quit_mode(QuitMode::LastWindowClosed)
        .run(move |cx| {
            gpui_component::init(cx);
            markdown_editor::init(cx);
            cx.on_action(|_: &Quit, cx| cx.quit());
            cx.bind_keys([KeyBinding::new(
                if cfg!(target_os = "macos") {
                    "cmd-q"
                } else {
                    "ctrl-q"
                },
                Quit,
                None,
            )]);
            cx.set_menus([Menu::new("Orbit").items([MenuItem::action("Quit Orbit", Quit)])]);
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
