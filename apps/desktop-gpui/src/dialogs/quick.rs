use super::*;
use chrono::Local;

/// Project and label completions for the last word typed (#project, @label).
pub(crate) fn suggestions(data: &Value, raw: &str) -> Vec<(String, String)> {
    let tail = raw.rsplit(char::is_whitespace).next().unwrap_or_default();
    let (key, prefix) = if tail.starts_with('#') {
        ("projects", "#")
    } else if tail.starts_with('@') {
        ("labels", "@")
    } else {
        return vec![];
    };
    let q = tail[1..].to_lowercase();
    items(data, key)
        .iter()
        .map(|t| s(t, "name"))
        .filter(|n| n.to_lowercase().replace(' ', "-").contains(&q))
        .take(4)
        .map(|name| {
            let insert = format!("{prefix}{} ", name.replace(' ', "-"));
            (name, insert)
        })
        .collect()
}

/// The task a capture line describes, with the chosen project and date as fallbacks.
pub(crate) fn parse(
    data: &Value,
    text: &str,
    dismissed: &HashSet<String>,
    project: Option<String>,
    date: Option<String>,
) -> capture::Parsed {
    let mut result = capture::parse(text, Local::now().date_naive(), dismissed);
    let norm = |s: &str| s.to_lowercase().replace([' ', '_'], "-");
    let projects = items(data, "projects");
    let matched = result.project.as_ref().and_then(|name| {
        let q = norm(name);
        projects
            .iter()
            .find(|t| norm(&s(t, "name")) == q)
            .or_else(|| {
                projects
                    .iter()
                    .find(|t| norm(&s(t, "name")).starts_with(&q))
            })
    });
    result.body["projectId"] = matched
        .map(|p| p["id"].clone())
        .unwrap_or(json!(project));
    if result.body["scheduledDate"].is_null() {
        result.body["scheduledDate"] = json!(date)
    }
    result
}

/// Why a parsed capture can't be saved yet, as the message to show.
pub(crate) fn check(parsed: &capture::Parsed) -> Result<(), &'static str> {
    let title = s(&parsed.body, "title");
    if title.is_empty() {
        Err("Give the task a title")
    } else if title.encode_utf16().count() > 500 {
        Err("Task titles can have up to 500 characters")
    } else if items(&parsed.body, "labelNames").len() > 20 {
        Err("Choose up to 20 labels")
    } else {
        Ok(())
    }
}

impl Orbit {
    pub fn capture(&mut self, date: Option<String>, w: &mut Window, cx: &mut Context<Self>) {
        self.open(Panel::Capture, w, cx);
        self.dialog.project = self.route.strip_prefix("project:").map(String::from);
        self.dialog.date = date.or_else(|| (self.route == "today").then(today));
    }
    pub(super) fn suggestions(&self, cx: &App) -> Vec<(String, String)> {
        suggestions(&self.data, &self.value(cx))
    }
    pub(super) fn insert_suggestion(
        &mut self,
        insert: String,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let raw = self.value(cx);
        let start = raw.len()
            - raw
                .rsplit(char::is_whitespace)
                .next()
                .unwrap_or_default()
                .len();
        self.dialog.input.as_ref().unwrap().update(cx, |i, cx| {
            i.set_value(format!("{}{insert}", &raw[..start]), w, cx);
            i.focus(w, cx)
        });
        cx.notify()
    }
    fn parsed(&self, cx: &App) -> capture::Parsed {
        parse(
            &self.data,
            &self.value(cx),
            &self.dialog.dismissed,
            self.dialog.project.clone(),
            self.dialog.date.clone(),
        )
    }
    pub(super) fn create_task(&mut self, keep: bool, w: &mut Window, cx: &mut Context<Self>) {
        let parsed = self.parsed(cx);
        if let Err(message) = check(&parsed) {
            self.toast(message, cx);
            return;
        }
        self.mutate("POST", "/api/v1/tasks", parsed.body, cx);
        if keep {
            self.dialog.input.as_ref().unwrap().update(cx, |i, cx| {
                i.set_value("", w, cx);
                i.focus(w, cx)
            });
            self.dialog.dismissed.clear();
            self.toast("Task added", cx);
        } else {
            self.close(w, cx)
        }
    }
    pub(super) fn quick_panel(&self, p: Palette, cx: &Context<Self>) -> Div {
        let result = self.parsed(cx);
        let projects = items(&self.data, "projects");
        let selected = projects
            .iter()
            .find(|t| t["id"] == result.body["projectId"]);
        let mut d = col()
            .gap_2()
            .p_4()
            .child(self.field().appearance(false).text_size(px(15.)).px_0());
        let suggestions = self.suggestions(cx);
        if !suggestions.is_empty() {
            d = d.child(
                row()
                    .flex_wrap()
                    .gap_1()
                    .children(
                        suggestions
                            .into_iter()
                            .enumerate()
                            .map(|(i, (label, text))| {
                                button(("suggest", i), p)
                                    .bg(p.hover)
                                    .child(label)
                                    .when(i == 0, |b| b.child(meta("Tab", p)))
                                    .on_click(cx.listener(move |a, _, w, cx| {
                                        a.insert_suggestion(text.clone(), w, cx)
                                    }))
                            }),
                    ),
            )
        }
        if !result.chips.is_empty() {
            d = d.child(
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
                                        a.dialog.dismissed.insert(id.clone());
                                        cx.notify()
                                    }))
                            }),
                    ),
            )
        }
        if self.dialog.picker {
            let mut projects_menu = col()
                .id("capture-projects")
                .max_h(px(180.))
                .overflow_y_scroll();
            for project in std::iter::once(&Value::Null).chain(projects.iter()) {
                let id = project["id"].as_str().map(String::from);
                projects_menu = projects_menu.child(
                    button(
                        SharedString::from(format!("choose-{}", s(project, "id"))),
                        p,
                    )
                    .justify_start()
                    .flex_none()
                    .child(project["name"].as_str().unwrap_or("Inbox").to_owned())
                    .on_click(cx.listener(move |a, _, w, cx| {
                        a.dialog.project = id.clone();
                        a.dialog.picker = false;
                        let mut text = a.value(cx);
                        if let Some(index) = a.parsed(cx).project_index {
                            text = capture::remove_project(&text, index, &mut a.dialog.dismissed);
                        }
                        a.dialog.input.as_ref().unwrap().update(cx, |i, cx| {
                            i.set_value(text, w, cx);
                            i.focus(w, cx)
                        });
                        cx.notify()
                    })),
                );
            }
            d = d.child(projects_menu)
        }
        d.child(
            row()
                .gap_2()
                .border_t_1()
                .border_color(p.border)
                .pt_3()
                .child(
                    button("project-picker", p)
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
                            a.dialog.picker = !a.dialog.picker;
                            cx.notify()
                        })),
                )
                .child(meta(s(&result.body, "scheduledDate"), p))
                .child(div().flex_1())
                .child(meta(
                    if cfg!(target_os = "macos") {
                        "⌘↵  Add another"
                    } else {
                        "Ctrl ↵  Add another"
                    },
                    p,
                ))
                .child(
                    primary("create-task", p)
                        .child("Add task")
                        .on_click(cx.listener(|a, _, w, cx| a.create_task(false, w, cx))),
                ),
        )
    }
}
