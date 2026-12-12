use super::*;
use chrono::{DateTime, Local, NaiveDateTime, TimeZone};
use std::sync::LazyLock;

fn linear_key(url: &str) -> Option<String> {
    static LINEAR: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(?i)^https://linear\.app/[^/]+/issue/([a-z0-9]+-\d+)").unwrap()
    });
    Some(LINEAR.captures(url)?[1].to_ascii_uppercase())
}

fn frequency(t: &Value) -> String {
    let Ok(rule) = serde_json::from_str::<Value>(&s(t, "recurrenceRule")) else {
        return String::new();
    };
    let freq = s(&rule, "freq");
    let interval = rule["interval"].as_u64().unwrap_or(1);
    if interval > 1 {
        let unit = match freq.as_str() {
            "daily" => "days",
            "weekly" => "weeks",
            "monthly" => "months",
            _ => "weekdays",
        };
        return format!("Every {interval} {unit}");
    }
    match freq.as_str() {
        "daily" => "Daily",
        "weekdays" => "Weekdays",
        "weekly" => "Weekly",
        "monthly" => "Monthly",
        _ => "",
    }
    .into()
}

fn summary(t: &Value, n: usize) -> String {
    let mut labels = Vec::new();
    for (field, prefix) in [("scheduledDate", ""), ("deadline", "Due ")] {
        if let Ok(day) = s(t, field).parse() {
            labels.push(format!(
                "{prefix}{}",
                crate::views::friendly(day, Local::now().date_naive())
            ));
        }
    }
    if t["status"] == "waiting" {
        labels.push("Waiting".into())
    }
    if let Some(p @ 1..=2) = t["priority"].as_u64() {
        labels.push(format!("P{p}"))
    }
    let freq = frequency(t);
    if !freq.is_empty() {
        labels.push(freq)
    }
    if n > 0 {
        labels.push(format!("{n} reminder{}", if n == 1 { "" } else { "s" }))
    }
    labels.join(" · ")
}

fn selected_labels(t: &Value) -> Vec<String> {
    if let Some(ids) = t["labelIds"].as_array() {
        ids.iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    } else {
        items(t, "labels").iter().map(|l| s(l, "id")).collect()
    }
}

fn label_text(f: &Fields, cx: &App) -> String {
    f.label
        .read(cx)
        .value()
        .trim()
        .trim_start_matches('@')
        .trim()
        .to_owned()
}
fn pill(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .gap(px(5.))
        .h(px(24.))
        .px(px(8.))
        .rounded_full()
        .border_1()
        .border_color(p.border)
        .bg(p.surface)
        .cursor_pointer()
        .font_weight(FontWeight::MEDIUM)
        .text_size(px(12.))
        .text_color(p.secondary)
        .hover(move |v| v.text_color(p.text).border_color(p.strong))
}
fn control(p: Palette) -> Div {
    row()
        .min_w_0()
        .w_full()
        .h(px(32.))
        .px(px(10.))
        .gap(px(4.))
        .bg(p.surface)
        .rounded(px(7.))
        .text_size(px(13.))
        .border_1()
        .border_color(p.border)
        .hover(move |v| v.border_color(p.strong))
}
fn field(label: &'static str, p: Palette, control: impl IntoElement) -> Div {
    column()
        .gap(px(4.))
        .child(
            div()
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .text_color(p.tertiary)
                .child(label),
        )
        .child(control)
}

impl Orbit {
    fn toggle_label(&mut self, id: &str, label: &str, cx: &mut Context<Self>) {
        let Some(t) = self.task(id) else { return };
        let mut list = selected_labels(t);
        if let Some(i) = list.iter().position(|v| v == label) {
            list.remove(i);
        } else {
            list.push(label.to_owned())
        }
        self.patch(id, json!({"labelIds":list}), cx);
    }

    pub(super) fn add_label(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(f) = self.inspector_state.fields.as_ref() else {
            return;
        };
        let name = label_text(f, cx);
        if name.is_empty() {
            return;
        }
        let id = f.id.clone();
        let account = f.account.clone();
        f.label.update(cx, |v, cx| v.set_value("", w, cx));
        self.close_picker(cx);
        if let Some(label) = items(&self.data, "labels")
            .iter()
            .find(|l| s(l, "name").eq_ignore_ascii_case(&name))
        {
            let key = s(label, "id");
            if self
                .task(&id)
                .is_some_and(|t| !selected_labels(t).contains(&key))
            {
                self.toggle_label(&id, &key, cx)
            }
            return;
        }
        let api = self.account_api();
        cx.spawn(async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    let reply = api.request("POST", "/api/v1/labels", json!({"name":name}))?;
                    anyhow::ensure!(reply["label"]["id"].is_string(), "Label has not synced yet");
                    Ok::<_, anyhow::Error>(reply["label"].clone())
                })
                .await;
            let _ = this.update(cx, |this, cx| {
                if account != s(&this.data["user"], "email") {
                    return;
                }
                match result {
                    Ok(label) => {
                        let key = s(&label, "id");
                        if let Some(all) = this.data["labels"].as_array_mut()
                            && !all.iter().any(|l| l["id"] == key)
                        {
                            all.push(label)
                        }
                        if this
                            .task(&id)
                            .is_some_and(|t| !selected_labels(t).contains(&key))
                        {
                            this.toggle_label(&id, &key, cx);
                        }
                    }
                    Err(err) => this.toast(format!("Couldn’t add label · {err}"), cx),
                }
            });
        })
        .detach();
    }

    pub(super) fn labels_projects(
        &self,
        t: &Value,
        project: Option<&Value>,
        f: &Fields,
        p: Palette,
        cx: &Context<Self>,
    ) -> Div {
        let selected = selected_labels(t);
        let labels = items(&self.data, "labels");
        let mut chips = row().flex_1().min_w_0().flex_wrap().gap(px(6.));
        for key in &selected {
            let Some(label) = labels
                .iter()
                .chain(items(t, "labels"))
                .find(|l| l["id"] == *key)
            else {
                continue;
            };
            let hue = p.tint(&s(label, "color"));
            let id = f.id.clone();
            let key = key.clone();
            chips = chips.child(
                row()
                    .h(px(24.))
                    .pl(px(10.))
                    .pr(px(4.))
                    .gap(px(2.))
                    .rounded_full()
                    .bg(hue.opacity(0.13))
                    .text_color(hue)
                    .text_size(px(12.))
                    .font_weight(FontWeight::MEDIUM)
                    .child(div().truncate().max_w(px(120.)).child(s(label, "name")))
                    .child(
                        row()
                            .id(format!("remove-label-{key}"))
                            .size(px(16.))
                            .rounded_full()
                            .justify_center()
                            .cursor_pointer()
                            .hover(move |v| v.bg(hue.opacity(0.15)))
                            .child(icon("X", 10., hue))
                            .on_click(
                                cx.listener(move |this, _, _, cx| this.toggle_label(&id, &key, cx)),
                            ),
                    ),
            );
        }
        let active = self.inspector_state.menu;
        let add = pill("label", p)
            .border_dashed()
            .text_color(p.tertiary)
            .border_color(p.strong)
            .child(icon("Plus", 12., p.tertiary))
            .when(selected.is_empty(), |b| b.child("Label"))
            .when(!selected.is_empty(), |b| {
                b.w(px(24.)).px_0().justify_center()
            })
            .on_click(cx.listener(|this, _, w, cx| {
                this.inspector_state.menu = Some("label");
                if let Some(f) = &this.inspector_state.fields {
                    f.label.update(cx, |i, cx| {
                        i.set_value("", w, cx);
                        i.focus(w, cx)
                    })
                }
                cx.notify()
            }));
        chips = chips.child(
            div()
                .relative()
                .child(add)
                .when(active == Some("label"), |v| {
                    let query = label_text(f, cx);
                    let mut rows = column()
                        .id("labels-menu")
                        .max_h(px(220.))
                        .overflow_y_scroll();
                    for lbl in labels
                        .iter()
                        .filter(|l| s(l, "name").to_lowercase().contains(&query.to_lowercase()))
                    {
                        let key = s(lbl, "id");
                        let id = f.id.clone();
                        rows = rows.child(
                            option_row(format!("label-{key}"), p)
                                .child(dot(p.tint(&s(lbl, "color"))))
                                .child(div().flex_1().truncate().child(s(lbl, "name")))
                                .when(selected.contains(&key), |b| {
                                    b.child(icon("Check", 14., p.text))
                                })
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.toggle_label(&id, &key, cx)
                                })),
                        );
                    }
                    if !query.is_empty()
                        && !labels
                            .iter()
                            .any(|l| s(l, "name").eq_ignore_ascii_case(&query))
                    {
                        rows = rows.child(
                            option_row("create-label", p)
                                .text_color(p.secondary)
                                .child(icon("Plus", 12., p.secondary))
                                .child(div().truncate().child(format!("Create “{query}”")))
                                .on_click(cx.listener(|this, _, w, cx| this.add_label(w, cx))),
                        );
                    } else if labels.is_empty() {
                        rows = rows.child(
                            div()
                                .p(px(8.))
                                .text_size(px(12.))
                                .text_color(p.tertiary)
                                .child("Type a name to create a label."),
                        )
                    }
                    v.child(popover(
                        menu_box(p, 220., cx)
                            .child(
                                row()
                                    .bg(p.hover)
                                    .rounded(px(6.))
                                    .mb(px(4.))
                                    .px(px(8.))
                                    .child(text_field(&f.label, "Label name")),
                            )
                            .child(rows),
                        false,
                    ))
                }),
        );
        let project_icon = |project: Option<&Value>| match project {
            Some(v) => dot(p.tint(&s(v, "color"))).into_any_element(),
            None => icon("Inbox", 12., p.tertiary).into_any_element(),
        };
        let name = |v: Option<&Value>| v.map_or_else(|| "Inbox".to_owned(), |s0| s(s0, "name"));
        let trigger = pill("move-project", p)
            .max_w(px(150.))
            .child(project_icon(project))
            .child(div().min_w_0().truncate().child(name(project)))
            .child(icon("ChevronDown", 12., p.tertiary))
            .on_click(cx.listener(|this, _, _, cx| {
                this.inspector_state.menu = Some("project");
                cx.notify()
            }));
        row()
            .items_start()
            .gap(px(12.))
            .child(chips)
            .child(
                div()
                    .relative()
                    .child(trigger)
                    .when(active == Some("project"), |el| {
                        let mut rows = column()
                            .id("project-options")
                            .max_h(px(260.))
                            .overflow_y_scroll();
                        for project in std::iter::once(None)
                            .chain(items(&self.data, "projects").iter().map(Some))
                        {
                            let id = f.id.clone();
                            let key = project.map(|v| s(v, "id"));
                            let current = key.as_deref() == t["projectId"].as_str();
                            rows = rows.child(
                                option_row(
                                    format!("project-{}", key.as_deref().unwrap_or("inbox")),
                                    p,
                                )
                                .child(project_icon(project))
                                .child(div().flex_1().truncate().child(name(project)))
                                .when(current, |v| v.child(icon("Check", 14., p.text)))
                                .on_click(cx.listener(
                                    move |this, _, _, cx| {
                                        this.close_picker(cx);
                                        if !current {
                                            this.patch(
                                                &id,
                                                json!({"projectId":key,"sectionId":null}),
                                                cx,
                                            )
                                        }
                                    },
                                )),
                            );
                        }
                        el.child(popover(menu_box(p, 200., cx).child(rows), true))
                    }),
            )
    }

    fn select_field(
        &self,
        t: &Value,
        key: &'static str,
        label: &'static str,
        choices: Vec<(Value, String)>,
        p: Palette,
        cx: &Context<Self>,
    ) -> Div {
        let displayed = if key == "recurrenceRule" && !t[key].is_null() {
            frequency(t)
        } else {
            choices
                .iter()
                .find(|(k, _)| k == &t[key])
                .map(|(_, v)| v.clone())
                .unwrap_or_default()
        };
        let trigger = control(p)
            .id(key)
            .cursor_pointer()
            .child(div().flex_1().truncate().child(displayed.clone()))
            .child(icon("ChevronDown", 12., p.tertiary))
            .on_click(cx.listener(move |this, _, _, cx| {
                this.inspector_state.menu = Some(key);
                cx.notify()
            }));
        field(
            label,
            p,
            div()
                .relative()
                .child(trigger)
                .when(self.inspector_state.menu == Some(key), |v| {
                    let mut rows = column().id("choices").max_h(px(220.)).overflow_y_scroll();
                    for (i, (value, name)) in choices.into_iter().enumerate() {
                        let id = s(t, "id");
                        rows = rows.child(
                            option_row((key, i), p)
                                .when(displayed == name, |v| v.bg(p.active))
                                .child(div().truncate().child(name))
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.close_picker(cx);
                                    this.patch(&id, json!({(key):value}), cx);
                                })),
                        );
                    }
                    v.child(popover(menu_box(p, 182., cx).child(rows), false))
                }),
        )
    }

    fn set_reminder(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(f) = &self.inspector_state.fields else {
            return;
        };
        let Some(reminder) = f.reminder.read(cx).date_time().start() else {
            self.toast("Choose a reminder date and time.", cx);
            return;
        };
        let local = NaiveDateTime::parse_from_str(&reminder.strftime("%F %R").to_string(), "%F %R")
            .ok()
            .and_then(|v| Local.from_local_datetime(&v).earliest());
        let Some(time) = local else {
            self.toast(
                "That local time does not exist. Choose a different time.",
                cx,
            );
            return;
        };
        f.reminder
            .update(cx, |v, cx| v.set_date(Date::Single(None), window, cx));
        self.mutate("POST","/api/v1/reminders",json!({"taskId":f.id,"remindAt":time.to_utc().to_rfc3339_opts(chrono::SecondsFormat::Millis,true)}),cx);
    }

    pub(super) fn details(&self, t: &Value, f: &Fields, p: Palette, cx: &Context<Self>) -> Div {
        let reminders: Vec<_> = items(&self.data, "reminders")
            .iter()
            .filter(|r| r["taskId"] == t["id"])
            .collect();
        let open = self.inspector_state.details;
        let block = column()
            .flex_shrink_0()
            .border_t_1()
            .border_color(p.border)
            .pt(px(4.))
            .child(
                row()
                    .id("fold-details")
                    .gap(px(6.))
                    .h(px(32.))
                    .mx(px(-4.))
                    .px(px(4.))
                    .cursor_pointer()
                    .rounded(px(7.))
                    .hover(move |v| v.bg(p.hover))
                    .child(icon(
                        if open { "ChevronDown" } else { "ChevronRight" },
                        14.,
                        p.tertiary,
                    ))
                    .child(
                        div()
                            .text_color(p.secondary)
                            .text_size(px(12.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Details"),
                    )
                    .when(!open, |b| {
                        b.child(
                            div()
                                .flex_1()
                                .truncate()
                                .ml(px(4.))
                                .text_size(px(12.))
                                .text_color(p.tertiary)
                                .child(summary(t, reminders.len())),
                        )
                    })
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.inspector_state.details = !this.inspector_state.details;
                        this.close_picker(cx)
                    })),
            );
        if !open {
            return block;
        }
        let url = s(t, "externalUrl");
        let external = field(
            "External / Linear URL",
            p,
            row()
                .gap(px(6.))
                .child(
                    control(p)
                        .flex_1()
                        .child(text_field(&f.url, "External / Linear URL")),
                )
                .when_some(linear_key(&url), |v, name| {
                    v.child(
                        row()
                            .id("open-linear")
                            .cursor_pointer()
                            .h(px(24.))
                            .rounded(px(5.))
                            .bg(p.active)
                            .px(px(6.))
                            .gap(px(4.))
                            .text_size(px(12.))
                            .child(icon("ExternalLink", 12., p.text))
                            .child(name)
                            .on_click(move |_, _, cx| cx.open_url(&url)),
                    )
                }),
        );
        let date = |label: &'static str, input: &Entity<DatePickerState>| {
            field(
                label,
                p,
                DatePicker::new(input)
                    .small()
                    .cleanable(true)
                    .placeholder("Select date")
                    .w_full()
                    .h(px(32.))
                    .text_size(px(13.)),
            )
        };
        let mut grid=div().grid().grid_cols(2).gap(px(12.))
            .child(date("Scheduled",&f.scheduled)).child(date("Hard Deadline",&f.deadline))
            .child(self.select_field(t,"status","Status",vec![(json!("open"),"Open".into()),(json!("waiting"),"Waiting".into()),(json!("completed"),"Completed".into())],p,cx))
            .child(self.select_field(t,"priority","Priority",["P1 · Urgent","P2 · High","P3 · Normal","P4 · Low"].into_iter().enumerate()
                .map(|(i,v)|(json!(i+1),v.into())).collect(),p,cx))
            .child(self.select_field(t,"recurrenceRule","Recurrence",["Does not repeat","Daily","Weekdays","Weekly","Monthly"].into_iter()
                .map(|v|(if v=="Does not repeat"{Value::Null}else{json!(json!({"freq":v.to_lowercase(),"interval":1,"mode":"scheduled"}).to_string())},v.into()))
                .collect(),p,cx));
        let mut sections = vec![(Value::Null, "No Section".into())];
        sections.extend(
            items(&self.data, "sections")
                .iter()
                .filter(|v| v["projectId"] == t["projectId"])
                .map(|v| (v["id"].clone(), s(v, "name"))),
        );
        if sections.len() > 1 {
            grid = grid.child(self.select_field(t, "sectionId", "Section", sections, p, cx))
        }
        grid = grid.child(field(
            "Estimate (min)",
            p,
            control(p).child(text_field(&f.estimate, "Estimate in minutes")),
        ));
        let mut list = column()
            .gap(px(8.))
            .pt(px(8.))
            .border_t_1()
            .border_color(p.border)
            .child(
                row()
                    .gap(px(6.))
                    .text_size(px(12.))
                    .text_color(p.tertiary)
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(icon("Bell", 12., p.tertiary))
                    .child("Reminders"),
            );
        for reminder in reminders {
            let time = s(reminder, "remindAt");
            let display = DateTime::parse_from_rfc3339(&time)
                .map(|t| {
                    t.with_timezone(&Local)
                        .format("%b %-d, %Y, %-I:%M %p")
                        .to_string()
                })
                .unwrap_or(time);
            let id = s(reminder, "id");
            list = list.child(
                row()
                    .id(format!("reminder-{id}"))
                    .justify_between()
                    .px(px(8.))
                    .py(px(4.))
                    .bg(p.hover)
                    .rounded(px(6.))
                    .text_size(px(12.))
                    .child(display)
                    .child(
                        tool("remove-reminder", "Delete reminder", p)
                            .child(icon("X", 12., p.red))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.mutate(
                                    "DELETE",
                                    &format!("/api/v1/reminders/{id}"),
                                    Value::Null,
                                    cx,
                                );
                            })),
                    ),
            );
        }
        list = list.child(
            row()
                .gap(px(6.))
                .child(
                    div().min_w_0().flex_1().child(
                        DatePicker::new(&f.reminder)
                            .small()
                            .cleanable(true)
                            .placeholder("Date and time")
                            .w_full()
                            .h(px(32.)),
                    ),
                )
                .child(
                    tool("set-reminder", "Set reminder", p)
                        .px(px(10.))
                        .bg(p.active)
                        .child("Set")
                        .on_click(cx.listener(|this, _, w, cx| this.set_reminder(w, cx))),
                ),
        );
        block.child(
            column()
                .pt(px(8.))
                .gap(px(16.))
                .child(external)
                .child(grid)
                .child(list),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[::core::prelude::v1::test]
    fn labels_use_pending_edits_until_bootstrap() {
        let task = json!({"labels":[{"id":"1"}]});
        assert_eq!(selected_labels(&task), ["1"]);
        let task = json!({"labels":[{"id":"1"}],"labelIds":[]});
        assert!(selected_labels(&task).is_empty());
    }
    #[::core::prelude::v1::test]
    fn details_match_web_summaries() {
        let task = json!({"status":"waiting","priority":1,"recurrenceRule":r#"{"freq":"weekly","interval":2}"#});
        assert_eq!(
            summary(&task, 2),
            "Waiting · P1 · Every 2 weeks · 2 reminders"
        );
        assert_eq!(
            linear_key("https://linear.app/acme/issue/eng-10/thing").as_deref(),
            Some("ENG-10")
        );
        assert!(linear_key("https://example.com/acme/issue/ENG-1").is_none());
    }
}
