//! Quick add from anywhere: a floating glass card over whatever app is in
//! front. Enter hands the text to the assistant, which decides whether it is
//! a task, a bug report, a feature request or a note on a report. Cmd+Enter
//! adds a plain task through the local parser, instantly and offline too.
//! It is a non-activating panel, so Orbit's main window stays where it is.
use super::*;
use dialogs::quick::{check, parse};
use gpui_component::input::{Textarea, TextareaState};

// The window is exactly the card and follows its height.
const WIDTH: f32 = 560.;
const HEIGHT: f32 = 84.;
const RADIUS: f32 = 14.;
const CLOSE_AFTER: Duration = Duration::from_millis(2500);

enum Stage {
    Idle,
    Working,
    /// The assistant answered without changing anything: show its words.
    Reply(String),
    Done(Outcome),
}

struct Outcome {
    line: String,
    open: Option<Target>,
    undo: Option<Target>,
}

#[derive(Clone)]
enum Target {
    Task(String),
    Report(String),
}

pub struct QuickAdd {
    orbit: WeakEntity<Orbit>,
    main: AnyWindowHandle,
    input: Entity<TextareaState>,
    stage: Stage,
    error: Option<String>,
    hovered: bool,
    was_active: bool,
}

/// "Today", "Tomorrow" or "Thu 18 Dec" for a scheduled date.
pub(crate) fn day_label(date: &str, today: chrono::NaiveDate) -> Option<String> {
    let day = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").ok()?;
    Some(match (day - today).num_days() {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        _ => day.format("%a %-d %b").to_string(),
    })
}

/// One confirmation line for what the assistant did, with what Open and
/// Undo act on. None when it changed nothing.
fn outcome(reply: &Value, today: chrono::NaiveDate) -> Option<Outcome> {
    let actions = items(reply, "actions");
    let first = actions.first()?;
    let title = s(first, "title");
    let kind = s(first, "type");
    let task = first["taskId"].as_str().map(|id| Target::Task(id.into()));
    let report = first["reportId"].as_str().map(|id| Target::Report(id.into()));
    let mut line = match kind.as_str() {
        "created" => format!("Task added: {title}"),
        "updated" => format!("Task updated: {title}"),
        "completed" => format!("Completed: {title}"),
        "deleted" => format!("Deleted: {title}"),
        "project_created" => format!("Project added: {title}"),
        "report_created" => format!("Report filed (private): {title}"),
        "report_updated" => format!("Report updated: {title}"),
        "report_page_added" | "report_page_updated" => format!("Report notes saved: {title}"),
        _ => title.clone(),
    };
    if kind == "report_created"
        && let Some(n) = first["number"].as_i64()
    {
        line = format!("Report #{n} filed (private): {title}");
    }
    if let Some(day) = first["scheduledDate"]
        .as_str()
        .and_then(|d| day_label(d, today))
    {
        line.push_str(&format!(" · {day}"));
    }
    if actions.len() > 1 {
        line.push_str(&format!(" (+{} more)", actions.len() - 1));
    }
    let undo = match kind.as_str() {
        "created" => task.clone(),
        "report_created" => report.clone(),
        _ => None,
    };
    let open = if kind == "deleted" { None } else { task.or(report) };
    Some(Outcome { line, open, undo })
}

impl QuickAdd {
    fn new(
        orbit: WeakEntity<Orbit>,
        main: AnyWindowHandle,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 4)
                .submit_on_enter(true)
                .placeholder("Add anything… a task, a bug, an idea")
        });
        cx.subscribe_in(
            &input,
            window,
            |this, _, event: &InputEvent, window, cx| match event {
                InputEvent::PressEnter { secondary, shift } if !shift => {
                    if *secondary {
                        this.plain(None, window, cx)
                    } else {
                        this.smart(window, cx)
                    }
                }
                InputEvent::Change => {
                    if this.error.take().is_some() || matches!(this.stage, Stage::Reply(_)) {
                        if matches!(this.stage, Stage::Reply(_)) {
                            this.stage = Stage::Idle
                        }
                        cx.notify()
                    }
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
            main,
            input,
            stage: Stage::Idle,
            error: None,
            hovered: false,
            was_active: window.is_window_active(),
        }
    }

    fn text(&self, cx: &App) -> String {
        self.input.read(cx).value().trim().to_string()
    }

    fn signed_in(&mut self, cx: &mut Context<Self>) -> Option<Entity<Orbit>> {
        let orbit = self.orbit.upgrade()?;
        if orbit.read(cx).data.is_null() {
            self.error = Some("Sign in to Orbit first: press ⌥O to open it.".into());
            cx.notify();
            return None;
        }
        Some(orbit)
    }

    /// Enter: the assistant decides what the text is.
    fn smart(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let text = self.text(cx);
        if text.is_empty() || matches!(self.stage, Stage::Working) {
            return;
        }
        let Some(orbit) = self.signed_in(cx) else {
            return;
        };
        let api = orbit.read(cx).account_api();
        self.stage = Stage::Working;
        self.error = None;
        self.input.update(cx, |i, cx| i.set_disabled(true, cx));
        cx.notify();
        let task = cx
            .background_executor()
            .spawn(async move { audio::command(api, text) });
        cx.spawn_in(window, async move |this, cx| {
            let result = task.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.input.update(cx, |i, cx| i.set_disabled(false, cx));
                match result {
                    Ok(reply) => {
                        if let Some(orbit) = this.orbit.upgrade() {
                            orbit.update(cx, |app, cx| app.refresh(cx))
                        }
                        match outcome(&reply, chrono::Local::now().date_naive()) {
                            Some(done) => this.finish(done, window, cx),
                            None => {
                                let words = s(&reply, "reply");
                                this.stage = Stage::Reply(if words.is_empty() {
                                    "Nothing to add from that.".into()
                                } else {
                                    words
                                });
                                this.input.update(cx, |i, cx| i.focus(window, cx));
                                cx.notify()
                            }
                        }
                    }
                    // Not configured (503), offline or failed: never lose the text.
                    Err(_) => this.plain(Some("Added as a task (AI unavailable)"), window, cx),
                }
            });
        })
        .detach()
    }

    /// Cmd+Enter, or the fallback: the local parser, through the task queue.
    fn plain(&mut self, note: Option<&str>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(orbit) = self.signed_in(cx) else {
            self.stage = Stage::Idle;
            return;
        };
        let text = self.input.read(cx).value().to_string();
        let data = orbit.read(cx).data.clone();
        let catalog = json!({"projects":items(&data,"projects"),"labels":items(&data,"labels")});
        let parsed = parse(&catalog, &text, &HashSet::new(), None, None);
        if let Err(message) = check(&parsed) {
            self.stage = Stage::Idle;
            self.error = Some(message.into());
            return cx.notify();
        }
        let title = s(&parsed.body, "title");
        let day = parsed.body["scheduledDate"]
            .as_str()
            .and_then(|d| day_label(d, chrono::Local::now().date_naive()));
        orbit.update(cx, |app, cx| {
            app.mutate("POST", "/api/v1/tasks", parsed.body, cx)
        });
        let line = match (note, day) {
            (Some(note), _) => note.to_string(),
            (None, Some(day)) => format!("Task added: {title} · {day}"),
            (None, None) => format!("Task added: {title}"),
        };
        self.finish(
            Outcome {
                line,
                open: None,
                undo: None,
            },
            window,
            cx,
        )
    }

    /// Shows the result, then closes unless the pointer rests on the card.
    fn finish(&mut self, done: Outcome, window: &mut Window, cx: &mut Context<Self>) {
        self.stage = Stage::Done(done);
        cx.notify();
        cx.spawn_in(window, async move |this, cx| {
            Timer::after(CLOSE_AFTER).await;
            loop {
                let Ok(hovered) = this.update(cx, |this, _| this.hovered) else {
                    return;
                };
                if !hovered {
                    break;
                }
                Timer::after(Duration::from_millis(400)).await;
            }
            let _ = this.update_in(cx, |_, window, _| window.remove_window());
        })
        .detach()
    }

    /// Brings Orbit forward on the task, or on the report's board with it open.
    fn open(&mut self, target: Target, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(orbit) = self.orbit.upgrade() {
            orbit.update(cx, |app, cx| match target {
                Target::Task(id) => {
                    app.navigate("all".into(), cx);
                    app.select(Some(id), cx)
                }
                Target::Report(id) => {
                    // The assistant files bugs unless it says otherwise; the
                    // board is right once the reports reload.
                    let kind = app.report(&id).map_or("bug".into(), |r| s(r, "type"));
                    app.navigate(format!("reports:{kind}"), cx);
                    app.reports.open = Some(id);
                    app.load_reports(true, cx)
                }
            });
        }
        cx.activate(true);
        let _ = self.main.update(cx, |_, w, _| w.activate_window());
        window.remove_window()
    }

    /// Takes back what the assistant created: the task goes to the trash,
    /// the report is deleted.
    fn undo(&mut self, target: Target, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(orbit) = self.orbit.upgrade() {
            orbit.update(cx, |app, cx| match target {
                Target::Task(id) => {
                    app.mutate("DELETE", &format!("/api/v1/tasks/{id}"), Value::Null, cx);
                    app.toast("Quick add undone", cx)
                }
                Target::Report(id) => {
                    let api = app.account_api();
                    cx.background_executor()
                        .spawn(async move {
                            let _ = api.request("DELETE", &format!("/api/v1/reports/{id}"), Value::Null);
                        })
                        .detach();
                    app.toast("Quick add undone", cx)
                }
            });
        }
        window.remove_window()
    }
}

impl Render for QuickAdd {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(orbit) = self.orbit.upgrade() else {
            return div().into_any_element();
        };
        let p = orbit.read(cx).palette(cx);
        let small = |id: &'static str| {
            button(id, p)
                .h(px(24.))
                .text_size(px(12.))
                .bg(p.hover)
        };
        let mut card = col().gap(px(10.)).px_4().pt(px(14.)).pb(px(10.));
        card = match &self.stage {
            Stage::Done(done) => card.child(
                row()
                    .gap_2()
                    .min_h(px(28.))
                    .child(icon("CheckCircle2", 16., p.green))
                    .child(div().flex_1().min_w_0().truncate().child(done.line.clone()))
                    .when_some(done.open.clone(), |r, target| {
                        r.child(small("quick-open").child("Open").on_click(cx.listener(
                            move |a, _, w, cx| a.open(target.clone(), w, cx),
                        )))
                    })
                    .when_some(done.undo.clone(), |r, target| {
                        r.child(small("quick-undo").child("Undo").on_click(cx.listener(
                            move |a, _, w, cx| a.undo(target.clone(), w, cx),
                        )))
                    }),
            ),
            stage => {
                let working = matches!(stage, Stage::Working);
                let mut card = card.child(
                    div().when(working, |d| d.opacity(0.5)).child(
                        Textarea::new(&self.input)
                            .appearance(false)
                            .text_size(px(15.))
                            .px_0(),
                    ),
                );
                if let Stage::Reply(words) = stage {
                    card = card.child(div().text_size(px(13.)).text_color(p.secondary).child(words.clone()))
                }
                if let Some(error) = &self.error {
                    card = card.child(meta(error.clone(), p).text_color(p.red))
                }
                card.child(if working {
                    row()
                        .gap_2()
                        .child(
                            icon("Loader2", 13., p.secondary).with_animation(
                                "quick-spin",
                                Animation::new(Duration::from_millis(900)).repeat(),
                                |svg, t| svg.with_transformation(Transformation::rotate(percentage(t))),
                            ),
                        )
                        .child(meta("Working…", p))
                        .child(div().flex_1())
                        .child(meta("esc  Cancel", p).text_color(p.tertiary))
                        .into_any_element()
                } else {
                    meta("↵  Smart add      ⌘↵  Plain task      esc", p)
                        .text_color(p.tertiary)
                        .into_any_element()
                })
            }
        };
        // Glass: the window blurs what is behind it and the card tints it,
        // like surface-z4 over the macOS backdrop.
        let (fill, edge) = if p.dark {
            (rgba(0x1c1c1e9e), white().opacity(0.10))
        } else {
            (rgba(0xffffffa8), black().opacity(0.08))
        };
        col()
            .on_children_prepainted(|children, window, cx| {
                // Grow or shrink the window with the card, top edge fixed.
                let Some(card) = children.first() else { return };
                let height = card.size.height + px(2.);
                if (window.viewport_size().height - height).abs() > px(0.5) {
                    fit(window, cx, height);
                }
            })
            .id("quick-add")
            .w_full()
            .rounded(px(RADIUS))
            .border_1()
            .border_color(edge)
            .bg(fill)
            .text_color(p.text)
            .text_size(px(14.))
            .when(cfg!(target_os = "linux"), |d| d.font_family("Inter"))
            .on_hover(cx.listener(|a, hovered: &bool, _, _| a.hovered = *hovered))
            .capture_key_down(cx.listener(|_, e: &KeyDownEvent, w, cx| {
                if e.keystroke.key == "escape" {
                    // While working this drops the answer; Orbit still
                    // refreshes, so whatever the server did shows up there.
                    w.remove_window();
                    cx.stop_propagation()
                }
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
        let main = window.window_handle();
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
                window_background: WindowBackgroundAppearance::Blurred,
                app_id: Some("app.orbit.native".into()),
                ..Default::default()
            },
            move |window, cx| {
                fit(window, cx, px(HEIGHT));
                cx.new(|cx| QuickAdd::new(orbit, main, window, cx))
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

/// Sizes the panel to the card, top edge fixed, and rounds the window itself
/// so neither the blur nor the shadow shows square corners. The frame changes
/// on the next turn of the main loop, as GPUI's own resize does: during a
/// draw GPUI would miss the resize and keep painting at the old size.
#[cfg(target_os = "macos")]
fn fit(window: &Window, cx: &App, height: Pixels) {
    use objc2::{encode::Encode, msg_send, rc::Retained, runtime::AnyObject};
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        x: f64,
        y: f64,
        w: f64,
        h: f64,
    }
    unsafe impl Encode for Rect {
        const ENCODING: objc2::encode::Encoding = objc2::encode::Encoding::Struct(
            "CGRect",
            &[
                objc2::encode::Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]),
                objc2::encode::Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]),
            ],
        );
    }
    let Ok(handle) = HasWindowHandle::window_handle(window) else {
        return;
    };
    let RawWindowHandle::AppKit(appkit) = handle.as_raw() else {
        return;
    };
    // SAFETY: AppKit objects of this live window, kept alive by the retain
    // and used only on the main thread.
    let view = appkit.ns_view.as_ptr().cast::<AnyObject>();
    let Some(ns_window) = (unsafe { Retained::retain(msg_send![view, window]) }) else {
        return;
    };
    window
        .spawn(cx, async move |_| unsafe {
            let ns_window: &AnyObject = &ns_window;
            let frame: Rect = msg_send![ns_window, frame];
            let height = f64::from(f32::from(height));
            if (frame.h - height).abs() > 0.5 {
                let next = Rect {
                    y: frame.y + frame.h - height,
                    h: height,
                    ..frame
                };
                let _: () = msg_send![ns_window, setFrame: next, display: true];
            }
            let content: *mut AnyObject = msg_send![ns_window, contentView];
            let _: () = msg_send![content, setWantsLayer: true];
            let layer: *mut AnyObject = msg_send![content, layer];
            if !layer.is_null() {
                let _: () = msg_send![layer, setCornerRadius: f64::from(RADIUS)];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
            // Closing on resign key is ours to do (see QuickAdd::new).
            let _: () = msg_send![ns_window, setHidesOnDeactivate: false];
            let _: () = msg_send![ns_window, setHasShadow: true];
            let _: () = msg_send![ns_window, invalidateShadow];
        })
        .detach();
}

#[cfg(not(target_os = "macos"))]
fn fit(window: &mut Window, _: &App, height: Pixels) {
    window.resize(size(px(WIDTH), height));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn today() -> chrono::NaiveDate {
        chrono::NaiveDate::from_ymd_opt(2026, 12, 16).unwrap()
    }

    #[::core::prelude::v1::test]
    fn a_new_task_reads_back_with_its_day_and_undo() {
        let reply = json!({"actions":[{"type":"created","taskId":"t1","title":"Call Ravi","scheduledDate":"2026-12-17"}]});
        let done = outcome(&reply, today()).unwrap();
        assert_eq!(done.line, "Task added: Call Ravi · Tomorrow");
        assert!(matches!(done.undo, Some(Target::Task(ref id)) if id == "t1"));
    }

    #[::core::prelude::v1::test]
    fn a_report_reads_back_with_its_number_and_stays_private() {
        let reply = json!({"actions":[
            {"type":"report_created","reportId":"r1","number":12,"title":"Checkout fails"},
            {"type":"created","taskId":"t1","title":"Look into it"}]});
        let done = outcome(&reply, today()).unwrap();
        assert_eq!(done.line, "Report #12 filed (private): Checkout fails (+1 more)");
        assert!(matches!(done.open, Some(Target::Report(ref id)) if id == "r1"));
    }

    #[::core::prelude::v1::test]
    fn a_plain_answer_changes_nothing() {
        assert!(outcome(&json!({"reply":"You have 3 tasks today.","actions":[]}), today()).is_none());
        assert_eq!(day_label("2026-12-18", today()).unwrap(), "Fri 18 Dec");
    }
}
