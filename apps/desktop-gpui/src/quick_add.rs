//! Quick add from anywhere: a floating card over whatever app is in front,
//! like the Tauri app's panel. It is a non-activating panel, so Orbit's main
//! window stays where it is. It parses the line like Quick Capture and saves
//! through the main window's task queue, offline included.
use super::*;
use dialogs::quick::{check, parse, suggestions};

const WIDTH: f32 = 600.;
const HEIGHT: f32 = 360.;
const CARD: f32 = 560.;

pub struct QuickAdd {
    orbit: WeakEntity<Orbit>,
    input: Entity<InputState>,
    dismissed: HashSet<String>,
    project: Option<String>,
    picker: bool,
    error: Option<String>,
    was_active: bool,
}

impl QuickAdd {
    fn new(orbit: WeakEntity<Orbit>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("New task…  #project, @label, p1–p4, tom, due:fri, 15m, !waiting")
        });
        cx.subscribe_in(
            &input,
            window,
            |this, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { .. } => this.save(window, cx),
                InputEvent::Change => {
                    this.error = None;
                    cx.notify()
                }
                _ => {}
            },
        )
        .detach();
        input.update(cx, |i, cx| i.focus(window, cx));
        // Clicking another app or window takes the keyboard away: close, like Spotlight.
        // Only after it held the keyboard once: it can open before it is key.
        cx.observe_window_activation(window, |this, window, _| {
            if window.is_window_active() {
                this.was_active = true
            } else if this.was_active {
                window.remove_window()
            }
        })
        .detach();
        Self {
            orbit,
            input,
            dismissed: HashSet::new(),
            project: None,
            picker: false,
            error: None,
            was_active: window.is_window_active(),
        }
    }

    /// The projects and labels the parser matches against.
    fn catalog(&self, cx: &App) -> Value {
        self.orbit
            .upgrade()
            .map(|o| {
                let data = &o.read(cx).data;
                json!({"projects":items(data,"projects"),"labels":items(data,"labels")})
            })
            .unwrap_or(Value::Null)
    }

    fn parsed(&self, catalog: &Value, cx: &App) -> capture::Parsed {
        let text = self.input.read(cx).value().to_string();
        parse(catalog, &text, &self.dismissed, self.project.clone(), None)
    }

    fn insert(&mut self, insert: String, window: &mut Window, cx: &mut Context<Self>) {
        let raw = self.input.read(cx).value().to_string();
        let tail = raw.rsplit(char::is_whitespace).next().unwrap_or_default();
        let start = raw.len() - tail.len();
        self.input.update(cx, |i, cx| {
            i.set_value(format!("{}{insert}", &raw[..start]), window, cx);
            i.focus(window, cx)
        });
        cx.notify()
    }

    fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(orbit) = self.orbit.upgrade() else {
            return window.remove_window();
        };
        if orbit.read(cx).data.is_null() {
            self.error = Some("Sign in to Orbit first.".into());
            return cx.notify();
        }
        let parsed = self.parsed(&self.catalog(cx), cx);
        if let Err(message) = check(&parsed) {
            self.error = Some(message.into());
            return cx.notify();
        }
        orbit.update(cx, |app, cx| {
            app.mutate("POST", "/api/v1/tasks", parsed.body, cx);
            app.toast("Task added", cx)
        });
        window.remove_window()
    }
}

impl Render for QuickAdd {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(orbit) = self.orbit.upgrade() else {
            return div().into_any_element();
        };
        let p = orbit.read(cx).palette(cx);
        let catalog = self.catalog(cx);
        let result = self.parsed(&catalog, cx);
        let projects = items(&catalog, "projects");
        let selected = projects
            .iter()
            .find(|t| t["id"] == result.body["projectId"]);
        let mut card = col()
            .w(px(CARD))
            .gap_2()
            .p_4()
            .bg(p.elevated)
            .text_color(p.text)
            .text_size(px(14.))
            .rounded(px(16.))
            .border_1()
            .border_color(p.strong)
            .shadow_xl()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(
                Input::new(&self.input)
                    .appearance(false)
                    .text_size(px(15.))
                    .px_0(),
            );
        let hints = suggestions(&catalog, &self.input.read(cx).value());
        if !hints.is_empty() {
            card = card.child(row().flex_wrap().gap_1().children(
                hints.into_iter().enumerate().map(|(i, (label, text))| {
                    button(("suggest", i), p)
                        .bg(p.hover)
                        .child(label)
                        .when(i == 0, |b| b.child(meta("Tab", p)))
                        .on_click(cx.listener(move |a, _, w, cx| a.insert(text.clone(), w, cx)))
                }),
            ))
        }
        if !result.chips.is_empty() {
            card = card.child(
                row()
                    .flex_wrap()
                    .gap_1()
                    .children(
                        result
                            .chips
                            .into_iter()
                            .enumerate()
                            .map(|(i, (id, label))| {
                                button(("chip", i), p)
                                    .h(px(23.))
                                    .bg(p.active)
                                    .child(label)
                                    .child(icon("X", 11., p.secondary))
                                    .on_click(cx.listener(move |a, _, _, cx| {
                                        a.dismissed.insert(id.clone());
                                        cx.notify()
                                    }))
                            }),
                    ),
            )
        }
        if self.picker {
            let mut menu = col()
                .id("quick-projects")
                .max_h(px(150.))
                .overflow_y_scroll();
            for project in std::iter::once(&Value::Null).chain(projects.iter()) {
                let id = project["id"].as_str().map(String::from);
                menu = menu.child(
                    button(SharedString::from(format!("quick-{}", s(project, "id"))), p)
                        .justify_start()
                        .flex_none()
                        .child(project["name"].as_str().unwrap_or("Inbox").to_owned())
                        .on_click(cx.listener(move |a, _, w, cx| {
                            a.project = id.clone();
                            a.picker = false;
                            let catalog = a.catalog(cx);
                            let mut text = a.input.read(cx).value().to_string();
                            if let Some(index) = a.parsed(&catalog, cx).project_index {
                                text = capture::remove_project(&text, index, &mut a.dismissed);
                            }
                            a.input.update(cx, |i, cx| {
                                i.set_value(text, w, cx);
                                i.focus(w, cx)
                            });
                            cx.notify()
                        })),
                );
            }
            card = card.child(menu)
        }
        if let Some(error) = &self.error {
            card = card.child(meta(error.clone(), p).text_color(p.red))
        }
        card = card.child(
            row()
                .gap_2()
                .border_t_1()
                .border_color(p.border)
                .pt_3()
                .child(
                    button("quick-project", p)
                        .bg(p.hover)
                        .child(if let Some(t) = selected {
                            div()
                                .size(px(9.))
                                .rounded_full()
                                .bg(p.tint(&s(t, "color")))
                                .into_any_element()
                        } else {
                            icon("Inbox", 14., p.blue).into_any_element()
                        })
                        .child(
                            selected
                                .map(|t| s(t, "name"))
                                .unwrap_or_else(|| "Inbox".into()),
                        )
                        .child(icon("ChevronDown", 12., p.secondary))
                        .on_click(cx.listener(|a, _, _, cx| {
                            a.picker = !a.picker;
                            cx.notify()
                        })),
                )
                .child(meta(s(&result.body, "scheduledDate"), p))
                .child(div().flex_1())
                .child(meta("↵  Save   esc  Close", p))
                .child(
                    primary("quick-save", p)
                        .child("Add task")
                        .on_click(cx.listener(|a, _, w, cx| a.save(w, cx))),
                ),
        );
        col()
            .id("quick-add")
            .size_full()
            .items_center()
            .pt(px(8.))
            .when(cfg!(target_os = "linux"), |d| d.font_family("Inter"))
            .on_mouse_down(MouseButton::Left, |_, window, _| window.remove_window())
            .capture_key_down(cx.listener(|a, e: &KeyDownEvent, w, cx| {
                match e.keystroke.key.as_str() {
                    "escape" if a.picker => {
                        a.picker = false;
                        cx.notify()
                    }
                    "escape" => w.remove_window(),
                    "tab" => {
                        let raw = a.input.read(cx).value().to_string();
                        match suggestions(&a.catalog(cx), &raw).into_iter().next() {
                            Some((_, text)) => a.insert(text, w, cx),
                            None => return,
                        }
                    }
                    _ => return,
                }
                cx.stop_propagation()
            }))
            .child(card)
            .into_any_element()
    }
}

impl Orbit {
    /// Option+P: show the card on the screen with the pointer, or close it.
    pub fn toggle_quick_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // A panel hides itself when another app takes over: then the
        // shortcut opens a fresh card rather than closing the hidden one.
        if let Some(handle) = self.quick.take()
            && handle
                .update(cx, |_, w, _| {
                    let shown = w.is_window_active();
                    w.remove_window();
                    shown
                })
                .unwrap_or(false)
        {
            return;
        }
        let pointer = window.bounds().origin + window.mouse_position();
        let display = cx
            .displays()
            .into_iter()
            .find(|d| d.bounds().contains(&pointer))
            .or_else(|| cx.primary_display());
        let screen = display
            .as_ref()
            .map(|d| d.bounds().size)
            .unwrap_or(size(px(1440.), px(900.)));
        let bounds = Bounds::new(
            point(
                (screen.width - px(WIDTH)) / 2.,
                screen.height * 0.18 - px(8.),
            ),
            size(px(WIDTH), px(HEIGHT)),
        );
        let orbit = cx.weak_entity();
        let opened = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: None,
                kind: WindowKind::PopUp,
                focus: true,
                show: true,
                is_movable: false,
                is_resizable: false,
                is_minimizable: false,
                display_id: display.map(|d| d.id()),
                window_background: WindowBackgroundAppearance::Transparent,
                app_id: Some("app.orbit.native".into()),
                ..Default::default()
            },
            move |window, cx| {
                let view = cx.new(|cx| QuickAdd::new(orbit, window, cx));
                cx.new(|cx| Root::new(view, window, cx))
            },
        );
        cx.spawn(async move |this, cx| {
            let opened = opened.await;
            let _ = this.update(cx, |app, cx| match opened {
                Ok(handle) => app.quick = Some(handle.into()),
                Err(e) => app.toast(format!("Couldn’t open quick add · {e}"), cx),
            });
        })
        .detach();
    }

    /// Option+O: bring the main window forward.
    pub fn show_main(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        cx.activate(true);
        window.activate_window();
    }
}
