//! The inspector owns a single editing session. Inputs and their subscriptions
//! survive task refreshes and are discarded as a unit when selection changes.
pub(crate) mod attachments;
mod details;
mod notes;
mod pages;

use crate::*;
use gpui_component::{
    Sizable as _,
    calendar::Date,
    date_picker::{DatePicker, DatePickerEvent, DatePickerState},
    input::{Input, InputEvent, InputState},
    time_field::TimePrecision,
    tooltip::Tooltip,
};
use markdown_editor::{BlockEditorEvent, BlockEditorState, ClipboardPolicy};
use std::time::Duration;

#[derive(Default)]
pub(crate) struct InspectorState {
    fields: Option<Fields>,
    menu: Option<&'static str>,
    details: bool,
    pages: pages::PagesState,
}

struct Fields {
    id: String,
    account: String,
    title: Entity<InputState>,
    url: Entity<InputState>,
    estimate: Entity<InputState>,
    label: Entity<InputState>,
    subtask: Entity<InputState>,
    link: Entity<InputState>,
    scheduled: Entity<DatePickerState>,
    deadline: Entity<DatePickerState>,
    reminder: Entity<DatePickerState>,
    editor: Entity<BlockEditorState>,
    scroll: ScrollHandle,
    uploading: usize,
    edited: std::collections::HashSet<&'static str>,
    dirty: bool,
    recovery: Option<String>,
    save: Option<Task<()>>,
    // The latest server values seen, distinct from text being edited.
    previous: Value,
}

fn row() -> Div {
    div().flex().items_center()
}
fn column() -> Div {
    div().flex().flex_col().min_w_0()
}
fn dot(tint: Hsla) -> Div {
    div().size(px(8.)).rounded_full().flex_shrink_0().bg(tint)
}
fn text_field(input: &Entity<InputState>, title: &'static str) -> Input {
    Input::new(input)
        .aria_label(title)
        .small()
        .appearance(false)
        .bordered(false)
        .focus_bordered(false)
        .px_0()
        .text_size(px(13.))
        .w_full()
}
fn tool(id: &'static str, label: &'static str, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .h(px(28.))
        .min_w(px(28.))
        .px(px(6.))
        .justify_center()
        .cursor_pointer()
        .rounded(px(7.))
        .text_color(p.secondary)
        .text_size(px(13.))
        .hover(move |v| v.bg(p.hover).text_color(p.text))
        .tooltip(move |w, c| Tooltip::new(label).build(w, c))
}
fn option_row(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .w_full()
        .min_w_0()
        .h(px(28.))
        .px(px(8.))
        .gap(px(8.))
        .flex_shrink_0()
        .cursor_pointer()
        .rounded(px(6.))
        .text_size(px(12.5))
        .text_color(p.text)
        .hover(move |v| v.bg(p.hover))
}
fn menu_box(p: Palette, width: f32, cx: &Context<Orbit>) -> Div {
    column()
        .w(px(width))
        .bg(p.menu)
        .border_1()
        .border_color(p.strong)
        .rounded(px(12.))
        .p(px(6.))
        .shadow_lg()
        .occlude()
        .on_mouse_down_out(cx.listener(|this, _, _, cx| this.close_picker(cx)))
}
// Keep the popover above the scrolling pane, anchored to the control even when
// the inspector is resized. Prevent bubble-through to the trigger.
fn popover(content: impl IntoElement, right: bool) -> Div {
    div()
        .absolute()
        .top_full()
        .mt(px(4.))
        .when(right, |d| d.right_0())
        .when(!right, |d| d.left_0())
        .child(
            deferred(
                anchored()
                    .anchor(if right {
                        Anchor::TopRight
                    } else {
                        Anchor::TopLeft
                    })
                    .snap_to_window_with_margin(px(8.))
                    .child(content),
            )
            .with_priority(2),
        )
}

impl Orbit {
    fn close_picker(&mut self, cx: &mut Context<Self>) {
        self.inspector_state.menu = None;
        cx.notify();
    }

    fn make_fields(&self, t: &Value, window: &mut Window, cx: &mut Context<Self>) -> Fields {
        let account = s(&self.data["user"], "email");
        let id = s(t, "id");
        let mut input = |key: &'static str, value: String, placeholder: &'static str| {
            let field = cx.new(|cx| {
                InputState::new(window, cx)
                    .default_value(value)
                    .placeholder(placeholder)
            });
            let task_id = id.clone();
            cx.subscribe_in(
                &field,
                window,
                move |this, field, event: &InputEvent, window, cx| {
                    if this.selected.as_deref() != Some(task_id.as_str()) {
                        return;
                    }
                    let enter = matches!(event, InputEvent::PressEnter { .. });
                    if matches!(event, InputEvent::Change) {
                        if key == "label" {
                            cx.notify()
                        }
                        if matches!(key, "externalUrl" | "estimatedMinutes" | "title")
                            && let Some(f) = this.inspector_state.fields.as_mut()
                        {
                            f.edited.insert(key);
                        }
                    }
                    if !enter && !matches!(event, InputEvent::Blur) {
                        return;
                    }
                    let text = field.read(cx).value().trim().to_string();
                    match key {
                        "subtask" if enter && !text.is_empty() => {
                            let Some(task) = this.task(&task_id) else {
                                return;
                            };
                            this.mutate(
                                "POST",
                                "/api/v1/tasks",
                                json!({
                                    "title":text,"status":"open","priority":3,
                                    "projectId":task["projectId"],"parentTaskId":task_id
                                }),
                                cx,
                            );
                            field.update(cx, |i, cx| i.set_value("", window, cx));
                        }
                        "label" if enter => this.add_label(window, cx),
                        "link" if enter => this.set_link(window, cx),
                        "title" | "externalUrl" | "estimatedMinutes" => {
                            this.commit_text(key, window, cx);
                            if enter {
                                this.focus.focus(window, cx)
                            }
                        }
                        _ => {}
                    }
                },
            )
            .detach();
            field
        };
        let title = input("title", s(t, "title"), "Task title");
        let url = input(
            "externalUrl",
            s(t, "externalUrl"),
            "https://linear.app/team/issue/ENG-142",
        );
        let estimate = input(
            "estimatedMinutes",
            t["estimatedMinutes"]
                .as_u64()
                .map(|v| v.to_string())
                .unwrap_or_default(),
            "15",
        );
        let subtask = input("subtask", String::new(), "Add subtask");
        let label = input("label", String::new(), "Find or create a label…");
        let link = input("link", String::new(), "https://…");
        let mut date = |key: &'static str| {
            let field = cx.new(|cx| {
                let mut field = DatePickerState::new(window, cx).date_format("%b %d, %Y");
                if let Ok(day) = s(t, key).parse() {
                    field.set_date(Date::Single(Some(day)), window, cx);
                }
                field
            });
            let task_id = id.clone();
            cx.subscribe(&field, move |this, _, event: &DatePickerEvent, cx| {
                let DatePickerEvent::Change(date) = event;
                if this.selected.as_deref() == Some(task_id.as_str()) {
                    this.patch(
                        &task_id,
                        json!({(key):date.start().map(|d| d.date().to_string())}),
                        cx,
                    );
                }
            })
            .detach();
            field
        };
        let scheduled = date("scheduledDate");
        let deadline = date("deadline");
        let reminder = cx.new(|cx| {
            DatePickerState::new(window, cx)
                .time_precision(TimePrecision::Minute)
                .date_format("%b %d, %Y %H:%M")
        });
        let scroll = ScrollHandle::new();
        let editor = cx.new(|cx| {
            let mut editor = BlockEditorState::new(window, cx)
                .with_clipboard_policy(ClipboardPolicy::Host)
                .with_source(&s(t, "description"));
            editor.set_scroll_handle(scroll.clone());
            editor
        });
        cx.subscribe_in(
            &editor,
            window,
            |this, editor, event: &BlockEditorEvent, window, cx| {
                if this
                    .inspector_state
                    .fields
                    .as_ref()
                    .is_some_and(|f| &f.editor == editor)
                {
                    this.note_event(editor, event, window, cx);
                }
            },
        )
        .detach();
        Fields {
            id,
            account,
            title,
            url,
            estimate,
            subtask,
            label,
            link,
            scheduled,
            deadline,
            reminder,
            editor,
            scroll,
            uploading: 0,
            edited: Default::default(),
            dirty: false,
            recovery: None,
            save: None,
            previous: t.clone(),
        }
    }

    fn commit_text(&mut self, key: &str, window: &mut Window, cx: &mut Context<Self>) {
        if !self
            .inspector_state
            .fields
            .as_mut()
            .is_some_and(|f| f.edited.remove(key))
        {
            return;
        }
        let f = self.inspector_state.fields.as_ref().unwrap();
        let Some(t) = self.task(&f.id) else { return };
        let input = match key {
            "title" => &f.title,
            "externalUrl" => &f.url,
            _ => &f.estimate,
        };
        let text = input.read(cx).value().trim().to_string();
        let next = if key == "title" && text.is_empty() {
            input.update(cx, |i, cx| i.set_value(s(t, "title"), window, cx));
            return;
        } else if text.is_empty() {
            Value::Null
        } else if key == "estimatedMinutes" {
            match text.parse::<u32>() {
                Ok(v @ 1..=1440) => json!(v),
                _ => {
                    let old = t[key].as_u64().map(|n| n.to_string()).unwrap_or_default();
                    input.update(cx, |i, cx| i.set_value(old, window, cx));
                    self.toast("Enter an estimate from 1 to 1440 minutes.", cx);
                    return;
                }
            }
        } else {
            json!(text)
        };
        if next != t[key] {
            self.patch(&f.id.clone(), json!({(key):next}), cx)
        }
    }

    pub(crate) fn note_focused(&self, window: &Window, cx: &App) -> bool {
        self.inspector_state
            .fields
            .as_ref()
            .is_some_and(|f| f.editor.focus_handle(cx).is_focused(window))
    }

    pub(crate) fn dismiss_inspector_menu(
        &mut self,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> bool {
        let Some(menu) = self.inspector_state.menu else {
            return false;
        };
        self.close_picker(cx);
        if matches!(menu, "table" | "format" | "link")
            && let Some(f) = &self.inspector_state.fields
        {
            f.editor.focus_handle(cx).focus(w, cx)
        } else {
            self.focus.focus(w, cx)
        }
        true
    }

    pub(crate) fn inspector_editing(&self, window: &Window, cx: &App) -> bool {
        self.page_editing(window, cx)
            || self.inspector_state.fields.as_ref().is_some_and(|f| {
            f.editor.focus_handle(cx).is_focused(window)
                || [&f.title, &f.url, &f.estimate, &f.label, &f.link, &f.subtask]
                    .into_iter()
                    .any(|i| i.focus_handle(cx).is_focused(window))
                || [&f.deadline, &f.scheduled, &f.reminder]
                    .into_iter()
                    .any(|i| i.focus_handle(cx).contains_focused(window, cx))
        })
    }

    pub(crate) fn flush_inspector(&mut self, cx: &mut Context<Self>) {
        self.save_notes(cx);
        self.flush_page(cx);
        if let Some(f) = self.inspector_state.fields.as_ref()
            && let Some(t) = self.task(&f.id)
        {
            let mut patch = json!({});
            let title = f.title.read(cx).value().trim().to_string();
            if f.edited.contains("title") && !title.is_empty() && title != s(t, "title") {
                patch["title"] = json!(title)
            }
            let url = f.url.read(cx).value().trim().to_string();
            if f.edited.contains("externalUrl") && url != s(t, "externalUrl") {
                patch["externalUrl"] = json!((!url.is_empty()).then_some(url))
            }
            if f.edited.contains("estimatedMinutes") {
                let text = f.estimate.read(cx).value();
                if let Ok(n @ 1..=1440) = text.trim().parse::<u32>() {
                    if t["estimatedMinutes"] != n {
                        patch["estimatedMinutes"] = json!(n)
                    }
                } else if text.trim().is_empty() && !t["estimatedMinutes"].is_null() {
                    patch["estimatedMinutes"] = Value::Null
                }
            }
            if patch != json!({}) && f.account == s(&self.data["user"], "email") {
                self.patch(&f.id.clone(), patch, cx);
            }
        }
        self.inspector_state = InspectorState::default();
    }

    fn sync_fields(&mut self, t: &Value, window: &mut Window, cx: &mut Context<Self>) {
        let account = s(&self.data["user"], "email");
        if !self
            .inspector_state
            .fields
            .as_ref()
            .is_some_and(|f| t["id"] == f.id && f.account == account)
        {
            self.inspector_state = InspectorState {
                fields: Some(self.make_fields(t, window, cx)),
                ..Default::default()
            };
            self.restore_draft(cx);
            return;
        }
        let f = self.inspector_state.fields.as_mut().unwrap();
        if f.previous == *t {
            return;
        }
        for (key, input) in [
            ("title", &f.title),
            ("externalUrl", &f.url),
            ("estimatedMinutes", &f.estimate),
        ] {
            if t[key] != f.previous[key] && !f.edited.contains(key) {
                let value = t[key]
                    .as_u64()
                    .map(|n| n.to_string())
                    .unwrap_or_else(|| s(t, key));
                if input.read(cx).value().as_ref() != value {
                    input.update(cx, |v, cx| v.set_value(value, window, cx));
                }
            }
        }
        for (key, field) in [("scheduledDate", &f.scheduled), ("deadline", &f.deadline)] {
            if t[key] != f.previous[key] {
                let value = Date::Single(s(t, key).parse().ok());
                if field.read(cx).date() != value {
                    field.update(cx, |d, cx| d.set_date(value, window, cx))
                }
            }
        }
        let md = s(t, "description");
        if f.dirty && t["description"] != f.previous["description"] {
            // A refresh must not make an in-progress edit look as though it
            // started from the new remote text. Preserve the original base.
            let mut next = t.clone();
            next["description"] = f.previous["description"].take();
            next["version"] = f.previous["version"].take();
            f.previous = next;
            return;
        }
        if t["description"] != f.previous["description"]
            && f.editor.read(cx).source().trim() != md.trim()
        {
            f.editor.update(cx, |v, cx| {
                let _ = v.set_source(&md, cx);
            });
        }
        f.previous = t.clone();
    }

    fn header(&self, t: &Value, project: Option<&Value>, p: Palette, cx: &Context<Self>) -> Div {
        let mut crumb = row()
            .min_w_0()
            .flex_1()
            .gap(px(6.))
            .text_size(px(12.))
            .text_color(p.tertiary);
        if let Some(project) = project {
            crumb = crumb
                .child(dot(p.tint(&s(project, "color"))))
                .child(div().truncate().child(s(project, "name")));
        } else {
            crumb = crumb.child("Inbox")
        }
        if let Some(parent) = self.task(&s(t, "parentTaskId")) {
            let id = s(parent, "id");
            crumb = crumb.child(icon("ChevronRight", 12., p.tertiary)).child(
                div()
                    .id("open-parent")
                    .min_w_0()
                    .truncate()
                    .cursor_pointer()
                    .hover(move |v| v.text_color(p.text))
                    .child(s(parent, "title"))
                    .on_click(cx.listener(move |this, _, _, cx| this.select(Some(id.clone()), cx))),
            );
        }
        let id = s(t, "id");
        row()
            .px(px(16.))
            .py(px(12.))
            .gap(px(4.))
            .flex_shrink_0()
            .child(crumb)
            .child(
                tool("inspector-trash", "Delete task", p)
                    .group("inspector-delete")
                    .child(
                        icon("Trash2", 16., p.tertiary)
                            .group_hover("inspector-delete", move |v| v.text_color(p.red)),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.select(None, cx);
                        this.delete_task(&id, cx)
                    })),
            )
            .child(
                tool("inspector-close", "Close details", p)
                    .child(icon("X", 16., p.secondary))
                    .on_click(cx.listener(|this, _, _, cx| this.select(None, cx))),
            )
    }

    fn subtasks(&self, t: &Value, f: &Fields, p: Palette, cx: &Context<Self>) -> Div {
        let tasks: Vec<_> = items(&self.data, "tasks")
            .iter()
            .filter(|v| v["parentTaskId"] == t["id"] && v["status"] != "completed")
            .collect();
        let mut panel = column().gap(px(4.)).flex_shrink_0().child(
            row()
                .gap(px(6.))
                .text_size(px(12.))
                .line_height(px(16.))
                .text_color(p.secondary)
                .font_weight(FontWeight::SEMIBOLD)
                .child(icon("GitBranch", 12., p.secondary))
                .child("Subtasks")
                .when(!tasks.is_empty(), |el| el.child(tasks.len().to_string())),
        );
        for st in tasks {
            let id = s(st, "id");
            let open = id.clone();
            let border = match st["priority"].as_u64() {
                Some(1) => p.red,
                Some(2) => p.orange,
                Some(4) => p.strong,
                _ => color(if p.dark { "#5E5E62" } else { "#C7C7CC" }),
            };
            panel = panel.child(
                row()
                    .id(format!("subtask-{id}"))
                    .mx(px(-8.))
                    .px(px(8.))
                    .gap(px(10.))
                    .h(px(32.))
                    .rounded(px(8.))
                    .cursor_pointer()
                    .hover(move |v| v.bg(p.hover))
                    .on_click(
                        cx.listener(move |this, _, _, cx| this.select(Some(open.clone()), cx)),
                    )
                    .child(
                        div()
                            .id("subtask-check")
                            .size(px(18.))
                            .rounded(px(5.))
                            .border(px(1.5))
                            .border_color(border)
                            .flex_shrink_0()
                            .on_click(cx.listener(move |this, _, _, cx| {
                                cx.stop_propagation();
                                this.complete(&id, cx)
                            })),
                    )
                    .child(
                        div()
                            .truncate()
                            .text_size(px(13.))
                            .text_color(p.secondary)
                            .child(s(st, "title")),
                    ),
            );
        }
        panel.child(
            row()
                .h(px(32.))
                .gap(px(10.))
                .child(icon("Plus", 14., p.tertiary).w(px(18.)))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .child(text_field(&f.subtask, "Add subtask")),
                ),
        )
    }

    pub(crate) fn inspector(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let Some(t) = self.selected.as_ref().and_then(|id| self.task(id)).cloned() else {
            return div().into_any_element();
        };
        self.sync_fields(&t, window, cx);
        let p = self.palette(cx);
        notes::install_typography(p, cx);
        // Right under the title, like the report sheet: Notes, then any extra
        // tabs, and the open tab's text; the rest of the task below it.
        let tabs = self
            .has_pages(&t)
            .then(|| self.page_tabs(&t, p, window, cx));
        let f = self.inspector_state.fields.as_ref().unwrap();
        let project = items(&self.data, "projects")
            .iter()
            .find(|v| v["id"] == t["projectId"]);
        let (tab_row, page_view) = match tabs {
            Some((row, view)) => (Some(row), view),
            None => (None, None),
        };
        let form = column()
            .id(format!("inspector-form-{}", f.id))
            .flex_1()
            .overflow_y_scroll()
            .gap(px(16.))
            .px(px(16.))
            .pb(px(24.))
            .child(
                column()
                    .gap(px(8.))
                    .flex_shrink_0()
                    .child(
                        text_field(&f.title, "Task title")
                            .h(px(24.))
                            .text_size(px(16.))
                            .font_weight(FontWeight::SEMIBOLD),
                    )
                    .children(tab_row),
            )
            .child(match page_view {
                Some(view) => view,
                None => self.notes(f, p, window, cx).into_any_element(),
            })
            .child(self.labels_projects(&t, project, f, p, cx))
            .when(t["parentTaskId"].is_null(), |v| {
                v.child(self.subtasks(&t, f, p, cx))
            })
            .child(self.details(&t, f, p, cx));
        column()
            .id("task-inspector")
            .size_full()
            .bg(p.panel)
            .border_1()
            .border_color(p.border)
            .rounded(px(12.))
            .overflow_hidden()
            .text_color(p.text)
            .on_key_down(cx.listener(|this, e: &KeyDownEvent, w, cx| {
                if e.keystroke.key == "escape"
                    && (this.inspector_state.menu.is_some() || this.inspector_editing(w, cx))
                {
                    this.close_picker(cx);
                    this.focus.focus(w, cx);
                    cx.stop_propagation()
                }
            }))
            .child(self.header(&t, project, p, cx))
            .child(form)
            .into_any_element()
    }
}
