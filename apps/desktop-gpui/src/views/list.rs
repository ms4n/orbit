use super::*;
use rows::{DraggedTask, checkbox};
use std::time::{Duration, Instant};

#[derive(Clone, PartialEq)]
enum Draft {
    Task(String),
    Section,
    Rename(String),
}

pub(super) struct InlineEdit {
    draft: Draft,
    state: Entity<InputState>,
    _events: Subscription,
}

fn empty_copy(route: &str) -> &'static str {
    match route.split(':').next().unwrap_or_default() {
        "inbox" => "Inbox zero.",
        "today" => "All clear for today.",
        "upcoming" => "Nothing scheduled ahead.",
        "waiting" => "Nothing waiting on others.",
        "all" => "No open tasks anywhere.",
        "project" => "No open tasks in this project.",
        "saved-view" => "No tasks match this filter.",
        _ => "All clear.",
    }
}

impl Orbit {
    pub(crate) fn views_editing(&self, window: &Window, cx: &App) -> bool {
        self.views_state
            .edit
            .as_ref()
            .is_some_and(|e| e.state.focus_handle(cx).is_focused(window))
    }

    fn start_inline(&mut self, draft: Draft, window: &mut Window, cx: &mut Context<Self>) {
        let (value, placeholder) = match &draft {
            Draft::Task(_) => (String::new(), "Task title… (Enter to add)"),
            Draft::Section => (String::new(), "Section name… (Enter to add)"),
            Draft::Rename(id) => (
                items(&self.data, "sections")
                    .iter()
                    .find(|v| v["id"] == *id)
                    .map(|v| s(v, "name"))
                    .unwrap_or_default(),
                "Section name",
            ),
        };
        let state = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder(placeholder)
                .default_value(value.clone())
        });
        let kind = draft.clone();
        let events = cx.subscribe_in(
            &state,
            window,
            move |app, state, event: &InputEvent, window, cx| {
                if !matches!(event, InputEvent::Blur | InputEvent::PressEnter { .. })
                    || app
                        .views_state
                        .edit
                        .as_ref()
                        .is_none_or(|e| &e.state != state)
                {
                    return;
                }
                let name = state.read(cx).value().trim().to_string();
                let blur = matches!(event, InputEvent::Blur);
                if blur && !matches!(kind, Draft::Rename(_)) && !name.is_empty() {
                    return;
                }
                if !name.is_empty() {
                    match &kind {
                        Draft::Task(key) => {
                            let section = if key.is_empty() || key == "unsectioned" {
                                None
                            } else {
                                Some(key)
                            };
                            app.mutate(
                                "POST",
                                "/api/v1/tasks",
                                json!({
                                    "title":name,
                                    "status":if app.route=="waiting"{"waiting"}else{"open"},
                                    "priority":3,
                                    "projectId":app.route.strip_prefix("project:"),
                                    "sectionId":section,
                                    "scheduledDate":(app.route=="today").then(today)
                                }),
                                cx,
                            );
                            state.update(cx, |input, cx| input.set_value("", window, cx));
                            return;
                        }
                        Draft::Section => {
                            if let Some(id) = app.route.strip_prefix("project:") {
                                app.mutate(
                                    "POST",
                                    "/api/v1/sections",
                                    json!({"projectId":id,"name":name}),
                                    cx,
                                );
                            }
                        }
                        Draft::Rename(id) => {
                            if name != value {
                                app.mutate(
                                    "PATCH",
                                    &format!("/api/v1/sections/{id}"),
                                    json!({"name":name}),
                                    cx,
                                )
                            }
                        }
                    }
                } else if !blur && !matches!(kind, Draft::Rename(_)) {
                    return;
                }
                app.views_state.edit = None;
                if !blur {
                    app.focus.focus(window, cx)
                }
                cx.notify();
            },
        );
        state.update(cx, |input, cx| input.focus(window, cx));
        self.views_state.edit = Some(InlineEdit {
            draft,
            state,
            _events: events,
        });
        cx.notify();
    }

    fn inline_input(&self, kind: &Draft, cx: &Context<Self>) -> Option<Stateful<Div>> {
        let editor = self
            .views_state
            .edit
            .as_ref()
            .filter(|e| &e.draft == kind)?;
        Some(
            div()
                .id("task-inline-input")
                .flex_1()
                .min_w_0()
                .capture_key_down(cx.listener(|app, e: &KeyDownEvent, window, cx| {
                    if e.keystroke.key == "escape" {
                        app.views_state.edit = None;
                        app.focus.focus(window, cx);
                        cx.stop_propagation();
                        cx.notify()
                    }
                }))
                .child(
                    Input::new(&editor.state)
                        .appearance(false)
                        .focus_bordered(false)
                        .h(px(28.))
                        .text_size(px(14.)),
                ),
        )
    }

    fn inline_add(&self, kind: Draft, p: Palette, cx: &Context<Self>) -> AnyElement {
        let task = matches!(&kind, Draft::Task(_));
        let key = if let Draft::Task(id) = &kind {
            id.clone()
        } else {
            "new-section".to_string()
        };
        let mut row = line()
            .id(format!("add-{key}"))
            .gap(px(8.))
            .h(px(32.))
            .px(px(10.))
            .rounded(px(8.));
        if task && !key.is_empty() {
            row = row
                .drag_over::<DraggedTask>(move |d, _, _, _| d.bg(p.active))
                .on_drop(cx.listener(move |app, drag: &DraggedTask, _, cx| {
                    app.drop_task(drag, Target::End(&key), cx)
                }));
        }
        if let Some(input) = self.inline_input(&kind, cx) {
            row = row
                .when(task, |d| {
                    d.child(
                        div()
                            .size(px(18.))
                            .rounded(px(5.))
                            .border_1()
                            .border_dashed()
                            .border_color(p.strong),
                    )
                })
                .when(!task, |d| d.child(icon("Plus", 14., p.tertiary)))
                .child(input);
        } else {
            row = row.child(
                line()
                    .id("add-inline")
                    .role(Role::Button)
                    .cursor_pointer()
                    .gap(px(8.))
                    .h_full()
                    .text_size(px(13.))
                    .text_color(p.tertiary)
                    .hover(move |d| d.text_color(p.secondary))
                    .child(icon("Plus", 14., p.tertiary))
                    .child(if task { "Add task" } else { "Add section" })
                    .on_click(cx.listener(move |app, _, window, cx| {
                        app.start_inline(kind.clone(), window, cx)
                    })),
            );
        }
        row.into_any_element()
    }

    fn confirm_delete_section(&mut self, id: &str, cx: &mut Context<Self>) {
        let now = Instant::now();
        let timeout = Duration::from_secs(3);
        if let Some((key, t)) = &self.views_state.confirming
            && key == id
            && now.duration_since(*t) < timeout
        {
            self.views_state.confirming = None;
            self.mutate("DELETE", &format!("/api/v1/sections/{id}"), Value::Null, cx);
        } else {
            self.views_state.confirming = Some((id.into(), now));
            cx.spawn(async move |this, cx| {
                Timer::after(timeout).await;
                let _ = this.update(cx, |app, cx| {
                    if app
                        .views_state
                        .confirming
                        .as_ref()
                        .is_some_and(|(_, t)| *t == now)
                    {
                        app.views_state.confirming = None;
                        cx.notify();
                    }
                });
            })
            .detach();
            cx.notify();
        }
    }

    fn section_header(
        &self,
        g: &Section,
        folded: bool,
        p: Palette,
        cx: &Context<Self>,
    ) -> AnyElement {
        let count = meta(p).child(g.tasks.len().to_string());
        let mut header = caption(p)
            .gap(px(6.))
            .border_b_1()
            .border_color(p.border)
            .pr(px(12.))
            .mb(px(4.));
        if !g.project_group {
            if let Some(hex) = g.color {
                header = header.child(dot(p, hex, 8.))
            }
            return header
                .pl(px(12.))
                .pb(px(6.))
                .child(div().flex_1().truncate().child(g.label.to_string()))
                .child(count)
                .into_any_element();
        }
        let key = g.id.to_string();
        let fold = key.clone();
        let rename = key.clone();
        let delete = key.clone();
        let editable = g.id != "unsectioned";
        header = header
            .pl(px(4.))
            .h(px(32.))
            .group("section-header")
            .rounded(px(8.))
            .child(
                button("fold", p)
                    .w(px(24.))
                    .aria_label(if folded {
                        "Expand section"
                    } else {
                        "Collapse section"
                    })
                    .child(icon(
                        if folded {
                            "ChevronRight"
                        } else {
                            "ChevronDown"
                        },
                        14.,
                        p.tertiary,
                    ))
                    .on_click(cx.listener(move |app, _, _, cx| {
                        app.views_state.toggle_fold(fold.clone());
                        cx.notify()
                    })),
            );
        let label = key.clone();
        if let Some(input) = self.inline_input(&Draft::Rename(key.clone()), cx) {
            header = header.child(input);
        } else {
            header = header.child(
                div()
                    .id("section-name")
                    .flex_1()
                    .truncate()
                    .cursor_pointer()
                    .child(g.label.to_string())
                    .on_click(cx.listener(move |app, e: &ClickEvent, window, cx| {
                        if e.click_count() == 2 && editable {
                            app.start_inline(Draft::Rename(label.clone()), window, cx);
                        } else {
                            app.views_state.toggle_fold(label.clone());
                            cx.notify()
                        }
                    })),
            );
            if editable {
                let confirm = self
                    .views_state
                    .confirming
                    .as_ref()
                    .is_some_and(|(id, _)| id == &key);
                header = header.child(
                    line()
                        .gap(px(2.))
                        .when(!confirm, |d| {
                            d.opacity(0.)
                                .group_hover("section-header", |d| d.opacity(1.))
                                .child(
                                    button("rename", p)
                                        .aria_label("Rename section")
                                        .child(icon("Pencil", 12., p.tertiary))
                                        .on_click(cx.listener(move |app, _, window, cx| {
                                            app.start_inline(
                                                Draft::Rename(rename.clone()),
                                                window,
                                                cx,
                                            )
                                        })),
                                )
                        })
                        .child(
                            button("delete-section", p)
                                .aria_label("Delete section")
                                .when(confirm, |d| {
                                    d.bg(p.red)
                                        .text_color(white())
                                        .hover(move |d| d.bg(p.red.opacity(0.9)))
                                        .child("Delete section")
                                })
                                .when(!confirm, |d| d.child(icon("Trash2", 12., p.tertiary)))
                                .on_click(cx.listener(move |app, _, _, cx| {
                                    app.confirm_delete_section(&delete, cx)
                                })),
                        ),
                );
            }
        }
        header
            .id(format!("group-{key}"))
            .child(count)
            .drag_over::<DraggedTask>(move |d, _, _, _| d.bg(p.active))
            .on_drop(cx.listener(move |app, drag: &DraggedTask, _, cx| {
                app.drop_task(drag, Target::Head(&key), cx)
            }))
            .into_any_element()
    }

    pub(super) fn list_rows(
        &self,
        groups: &[Section],
        now: NaiveDate,
        p: Palette,
        cx: &Context<Self>,
        reveal: &mut Option<usize>,
    ) -> Vec<AnyElement> {
        let mut result = Vec::new();
        let state = &self.views_state;
        let grouped = groups.iter().any(|g| g.project_group);
        let projects = items(&self.data, "projects")
            .iter()
            .map(|v| (field(v, "id"), v))
            .collect::<HashMap<_, _>>();
        let mut subtasks = HashMap::<&str, Vec<&Value>>::new();
        for task in items(&self.data, "tasks") {
            if let Some(parent) = task["parentTaskId"].as_str() {
                subtasks.entry(parent).or_default().push(task)
            }
        }
        for subs in subtasks.values_mut() {
            subs.sort_by_key(|t| field(t, "sortOrder"))
        }
        if groups.len() <= 1 && groups.iter().all(|g| g.tasks.is_empty()) {
            let key = |name: &'static str| {
                meta(p)
                    .justify_center()
                    .rounded(px(4.))
                    .border_1()
                    .border_color(p.strong)
                    .bg(p.hover)
                    .px(px(4.))
                    .child(name)
            };
            result.push(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .py(px(56.))
                    .gap(px(6.))
                    .child(
                        title()
                            .text_color(p.secondary)
                            .child(empty_copy(&self.route)),
                    )
                    .child(
                        meta(p)
                            .gap(px(4.))
                            .child("Press")
                            .child(key("N"))
                            .child("to capture or")
                            .child(key("?"))
                            .child("for shortcuts."),
                    )
                    .into_any_element(),
            );
        } else {
            for (i, g) in groups.iter().enumerate() {
                if i != 0 {
                    result.push(spacer())
                }
                let folded = g.project_group && state.folded.contains(g.id);
                if !g.label.is_empty() {
                    result.push(self.section_header(g, folded, p, cx))
                }
                if folded {
                    continue;
                }
                let implied = match g.id {
                    "today" => Some(now),
                    "tomorrow" => Some(now + Days::new(1)),
                    _ => None,
                };
                for task in &g.tasks {
                    let id = field(task, "id");
                    if self.focused.as_deref() == Some(id) {
                        *reveal = Some(result.len());
                    }
                    let project = if self.route.starts_with("project:") || self.route == "all" {
                        None
                    } else {
                        projects.get(field(task, "projectId")).copied()
                    };
                    let children = subtasks.get(id).map(Vec::as_slice).unwrap_or_default();
                    result.push(self.task_row(task, children, project, implied, p, cx));
                }
                if grouped {
                    result.push(self.inline_add(Draft::Task(g.id.to_string()), p, cx))
                }
            }
        }
        if !grouped {
            result.push(spacer());
            result.push(self.inline_add(Draft::Task(String::new()), p, cx))
        }
        if self.route.starts_with("project:") {
            result.push(spacer());
            result.push(self.inline_add(Draft::Section, p, cx))
        }
        result.push(spacer());
        result.push(
            div()
                .border_t_1()
                .border_color(p.border)
                .pt(px(8.))
                .px(px(10.))
                .child(
                    meta(p)
                        .id("show-completed")
                        .role(Role::Button)
                        .aria_expanded(state.show_completed)
                        .cursor_pointer()
                        .h(px(20.))
                        .gap(px(6.))
                        .hover(move |d| d.text_color(p.secondary))
                        .child(icon(
                            if state.show_completed {
                                "ChevronDown"
                            } else {
                                "ChevronRight"
                            },
                            14.,
                            p.tertiary,
                        ))
                        .child(if state.show_completed {
                            "Hide completed"
                        } else {
                            "Show completed"
                        })
                        .on_click(cx.listener(|app, _, _, cx| {
                            app.views_state.show_completed = !app.views_state.show_completed;
                            cx.notify()
                        })),
                )
                .into_any_element(),
        );
        if state.show_completed {
            if let Some(message) = self.history_message(p, cx) {
                result.push(message)
            } else {
                for task in &state.history {
                    result.push(
                        line()
                            .h(px(36.))
                            .gap(px(10.))
                            .px(px(18.))
                            .text_color(p.tertiary)
                            .child(checkbox(task, true, p, cx))
                            .child(title().line_through().truncate().child(s(task, "title")))
                            .into_any_element(),
                    )
                }
            }
        }
        result
    }
}
fn spacer() -> AnyElement {
    div().h(px(24.)).into_any_element()
}
