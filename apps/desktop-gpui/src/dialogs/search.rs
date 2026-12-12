use super::*;
pub(super) enum Action {
    Open(Panel),
    Go(String),
    Theme,
    Task(Value),
}
pub(super) struct Choice(&'static str, String, &'static str, Action);
impl Orbit {
    pub(super) fn search_remote(&mut self, cx: &mut Context<Self>) {
        self.dialog.results.clear();
        self.dialog.scroll.set_offset(point(px(0.), px(0.)));
        let q = self.value(cx);
        if q.trim().chars().count() < 2 {
            return;
        }
        let api = self.account_api();
        let opened = self.dialog.opened;
        cx.spawn(async move |this, cx| {
            Timer::after(Duration::from_millis(220)).await;
            if !this
                .read_with(cx, |a, cx| a.dialog.opened == opened && a.value(cx) == q)
                .unwrap_or(false)
            {
                return;
            }
            let mut url = reqwest::Url::parse(api.origin()).unwrap();
            url.query_pairs_mut().append_pair("q", q.trim());
            let path = format!("/api/v1/search?{}", url.query().unwrap_or(""));
            if let Ok(v) = cx
                .background_executor()
                .spawn(async move { api.request("GET", &path, Value::Null) })
                .await
            {
                let _ = this.update(cx, |a, cx| {
                    if a.dialog.opened == opened && a.value(cx) == q {
                        a.dialog.results = items(&v, "tasks")
                            .iter()
                            .filter(|t| a.task(&s(t, "id")).is_none())
                            .cloned()
                            .collect();
                        cx.notify();
                    }
                });
            }
        })
        .detach()
    }
    pub(super) fn commands(&self, cx: &App) -> Vec<Choice> {
        let q = self.value(cx).trim().to_lowercase();
        let mut list = vec![
            Choice(
                "Plus",
                "New Task".into(),
                "Actions",
                Action::Open(Panel::Capture),
            ),
            Choice(
                "Filter",
                "Create Custom Smart View".into(),
                "Actions",
                Action::Open(Panel::Smart),
            ),
            Choice("Sun", "Toggle Theme".into(), "Actions", Action::Theme),
            Choice(
                "Settings",
                "Settings".into(),
                "Actions",
                Action::Open(Panel::Settings),
            ),
        ];
        for (route, label, glyph, _) in sidebar::NAV {
            list.push(Choice(
                glyph,
                label.into(),
                "Navigation",
                Action::Go(route.into()),
            ))
        }
        list.push(Choice(
            "Trash2",
            "Trash".into(),
            "Navigation",
            Action::Go("trash".into()),
        ));
        for (key, kind, section, glyph) in [
            ("projects", "project", "Projects", "Folder"),
            ("savedViews", "saved-view", "Smart Views", "Filter"),
        ] {
            for t in items(&self.data, key) {
                list.push(Choice(
                    glyph,
                    s(t, "name"),
                    section,
                    Action::Go(format!("{kind}:{}", s(t, "id"))),
                ))
            }
        }
        list.retain(|c| format!("{} {}", c.2, c.1).to_lowercase().contains(&q));
        for t in items(&self.data, "tasks")
            .iter()
            .chain(&self.dialog.results)
        {
            if list.len() >= 150 {
                break;
            }
            let title = s(t, "title");
            if q.is_empty()
                || title.to_lowercase().contains(&q)
                || s(t, "description").to_lowercase().contains(&q)
            {
                let done = t["status"] == "completed";
                list.push(Choice(
                    if done { "CheckCircle2" } else { "Circle" },
                    title,
                    if done { "Completed" } else { "Tasks" },
                    Action::Task(t.clone()),
                ))
            }
        }
        list
    }
    pub(super) fn run_choice(&mut self, i: usize, w: &mut Window, cx: &mut Context<Self>) {
        let Some(Choice(_, _, _, action)) = self.commands(cx).into_iter().nth(i) else {
            return;
        };
        if let Action::Task(t) = &action
            && t["status"] == "completed"
        {
            self.dialog.panel = Panel::Completed;
            self.dialog.content = t.clone();
            self.focus.focus(w, cx);
            cx.notify();
            return;
        }
        self.close(w, cx);
        match action {
            Action::Go(route) => self.navigate(route, cx),
            Action::Open(Panel::Capture) => self.capture(None, w, cx),
            Action::Open(panel) => self.open(panel, w, cx),
            Action::Theme => self.cycle_theme(w, cx),
            Action::Task(t) => {
                let id = s(&t, "id");
                if self.task(&id).is_none()
                    && let Some(tasks) = self.data["tasks"].as_array_mut()
                {
                    tasks.push(t)
                }
                self.select(Some(id), cx)
            }
        }
    }
    pub(super) fn back_to_search(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.dialog.panel = Panel::Search;
        if let Some(input) = &self.dialog.input {
            input.update(cx, |i, cx| i.focus(w, cx));
        }
        cx.notify()
    }

    pub(super) fn completed_preview(&self, p: Palette, cx: &Context<Self>) -> Div {
        let t = &self.dialog.content;
        let id = s(t, "id");
        let description = s(t, "description");
        col()
            .gap_3()
            .p_4()
            .child(
                row()
                    .justify_between()
                    .child(
                        button("back-to-search", p)
                            .child("‹  Search")
                            .on_click(cx.listener(|a, _, w, cx| a.back_to_search(w, cx))),
                    )
                    .child(
                        row()
                            .gap_1()
                            .child(icon("CheckCircle2", 15., p.green))
                            .child(meta("Completed", p)),
                    )
                    .child(
                        button("reopen-result", p)
                            .child("Reopen")
                            .on_click(cx.listener(move |a, _, w, cx| {
                                a.close(w, cx);
                                a.mutate(
                                    "POST",
                                    &format!("/api/v1/tasks/{id}/reopen"),
                                    Value::Null,
                                    cx,
                                );
                            })),
                    ),
            )
            .child(
                div()
                    .text_size(px(19.))
                    .line_height(px(24.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(s(t, "title")),
            )
            .when(!description.is_empty(), |d| {
                d.child(gpui_component::text::TextView::markdown(
                    "completed-description",
                    description,
                ))
            })
    }

    pub(super) fn search_panel(&self, p: Palette, cx: &Context<Self>) -> Div {
        let mut body = col()
            .id("results")
            .max_h(px(400.))
            .overflow_y_scroll()
            .track_scroll(&self.dialog.scroll)
            .p_2();
        let mut prev = "";
        let choices = self.commands(cx);
        if choices.is_empty() {
            body = body.child(
                meta("No matching tasks or commands.", p)
                    .text_center()
                    .py_6(),
            )
        }
        for (i, Choice(glyph, label, section, _)) in choices.into_iter().enumerate() {
            body = body.child(
                col()
                    .flex_none()
                    .when(prev != section, |d| {
                        d.child(
                            meta(section, p)
                                .px_2()
                                .py_1()
                                .font_weight(FontWeight::SEMIBOLD),
                        )
                    })
                    .child(
                        button(("result", i), p)
                            .justify_start()
                            .h(px(33.))
                            .gap_3()
                            .text_size(px(13.5))
                            .when(i == self.dialog.choice, |d| d.bg(p.active))
                            .child(icon(glyph, 15., p.secondary))
                            .child(div().flex_1().truncate().child(label))
                            .when(section == "Completed", |d| d.child(meta("Preview", p)))
                            .on_click(cx.listener(move |a, _, w, cx| a.run_choice(i, w, cx))),
                    ),
            );
            prev = section
        }
        col()
            .child(
                row()
                    .px_4()
                    .py_3()
                    .border_b_1()
                    .border_color(p.border)
                    .child(icon("Search", 16., p.secondary))
                    .child(
                        div()
                            .flex_1()
                            .child(self.field().appearance(false).text_size(px(14.5))),
                    )
                    .child(meta("Esc", p)),
            )
            .child(body)
    }
}
