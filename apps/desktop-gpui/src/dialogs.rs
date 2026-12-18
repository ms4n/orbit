use super::*;
pub(crate) mod quick;
mod search;
mod smart;
#[derive(Default, PartialEq, Clone)]
pub enum Panel {
    #[default]
    None,
    Search,
    Completed,
    Conflict,
    Capture,
    Type,
    Settings,
    Help,
    Profile,
    Project(Option<String>),
    Smart,
    Schedule(Vec<String>),
    RemoveView(String),
    /// A new bug report or feature request, by type.
    NewReport(String),
}
#[derive(Default)]
pub struct Dialog {
    pub panel: Panel,
    pub input: Option<Entity<InputState>>,
    pub tab: usize,
    pub content: Value,
    pub secret: Option<String>,
    pub confirm: bool,
    pub shade: usize,
    pub project: Option<String>,
    pub date: Option<String>,
    pub picker: bool,
    pub dismissed: HashSet<String>,
    pub choice: usize,
    pub results: Vec<Value>,
    pub scroll: ScrollHandle,
    pub rules: Vec<smart::Rule>,
    pub any: bool,
    pub opened: Option<Instant>,
    pub anchor: Option<Point<Pixels>>,
    /// A new report's details.
    pub details: Option<Entity<gpui_component::input::TextareaState>>,
    pub saving: bool,
    pub error: Option<String>,
    /// Settings > Reports and Passkeys fields.
    pub feedback: Option<crate::settings::FeedbackFields>,
}
impl Orbit {
    pub fn input_state(
        &self,
        hint: &'static str,
        initial: String,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<InputState> {
        let input = cx.new(|cx| {
            InputState::new(w, cx)
                .placeholder(hint)
                .default_value(initial)
        });
        cx.subscribe_in(&input, w, |a, _, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Change) {
                a.dialog.choice = 0;
                if a.dialog.panel == Panel::Search {
                    a.search_remote(cx)
                }
                cx.notify();
            }
        })
        .detach();
        input
    }
    pub fn open(&mut self, panel: Panel, w: &mut Window, cx: &mut Context<Self>) {
        let mut d = Dialog {
            opened: Some(Instant::now()),
            panel,
            ..Default::default()
        };
        let mut initial = String::new();
        let hint = match &d.panel {
            Panel::Capture => "New task…  #project, @label, p1–p4, tom, due:fri, 15m, !waiting",
            Panel::Search => "Search tasks, projects, and commands…",
            Panel::Type => "tell orbit what to do",
            Panel::Settings => "Token name (e.g. Claude Code / Cursor)",
            Panel::Project(id) => {
                d.anchor = Some(w.mouse_position() + point(px(8.), px(6.)));
                let projects = items(&self.data, "projects");
                let existing = projects.iter().find(|t| Some(s(t, "id")) == *id);
                if let Some(t) = existing {
                    initial = s(t, "name");
                }
                d.shade = if let Some(t) = existing {
                    COLORS
                        .iter()
                        .position(|c| c.eq_ignore_ascii_case(&s(t, "color")))
                        .unwrap_or(9)
                } else {
                    (0..9)
                        .find(|i| !projects.iter().any(|t| t["color"] == COLORS[*i]))
                        .unwrap_or(projects.len() % 9)
                };
                "Project name…"
            }
            Panel::Smart => {
                d.rules.push(smart::Rule::new(self, w, cx, true));
                "e.g. High-Priority Follow-ups"
            }
            Panel::Schedule(_) => "YYYY-MM-DD or next Mon",
            Panel::NewReport(kind) if kind == "feature" => "What should Orbit do?",
            Panel::NewReport(kind) if kind == "task" => "What needs to get done?",
            Panel::NewReport(_) => "What went wrong?",
            _ => "",
        };
        if !hint.is_empty() {
            let input = self.input_state(hint, initial, w, cx);
            input.update(cx, |i, cx| i.focus(w, cx));
            d.input = Some(input);
            if matches!(d.panel, Panel::NewReport(_)) {
                self.reports.writing.reset();
                self.probe_report_writing(cx);
                d.details = Some(self.report_details(w, cx))
            }
        } else {
            self.focus.focus(w, cx)
        }
        self.dialog = d;
        if self.dialog.panel == Panel::Settings {
            self.tab(0, cx)
        }
        cx.notify();
    }
    pub fn close(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        self.reports.writing.reset();
        self.dialog = Dialog::default();
        self.focus.focus(w, cx);
        cx.notify()
    }
    pub fn project_menu(&mut self, id: &str, w: &mut Window, cx: &mut Context<Self>) {
        self.open(Panel::Project(Some(id.into())), w, cx)
    }
    pub fn reschedule(&mut self, ids: Vec<String>, w: &mut Window, cx: &mut Context<Self>) {
        self.open(Panel::Schedule(ids), w, cx)
    }
    fn schedule(&mut self, date: Option<String>, w: &mut Window, cx: &mut Context<Self>) {
        if let Panel::Schedule(ids) = self.dialog.panel.clone() {
            if ids.len() == 1 {
                self.patch(&ids[0], json!({"scheduledDate":date}), cx)
            } else {
                self.mutate(
                    "POST",
                    "/api/v1/tasks/bulk",
                    json!({"taskIds":ids,"patch":{"scheduledDate":date}}),
                    cx,
                );
                self.multi.clear()
            }
        }
        self.close(w, cx)
    }
    pub fn value(&self, cx: &App) -> String {
        self.dialog
            .input
            .as_ref()
            .map(|i| i.read(cx).value().to_string())
            .unwrap_or_default()
    }
    pub fn field(&self) -> Input {
        Input::new(self.dialog.input.as_ref().unwrap()).w_full()
    }
    pub fn dialog_key(&mut self, e: &KeyDownEvent, w: &mut Window, cx: &mut Context<Self>) {
        let key = e.keystroke.key.as_str();
        match key {
            "escape" if self.dialog.panel == Panel::Completed => self.back_to_search(w, cx),
            "escape" => self.close(w, cx),
            // Return in a new report's details is a new line; Cmd+Return saves.
            "enter"
                if !(e.keystroke.modifiers.platform || e.keystroke.modifiers.control)
                    && self
                        .dialog
                        .details
                        .as_ref()
                        .is_some_and(|d| d.focus_handle(cx).is_focused(w)) =>
            {
                return;
            }
            "enter" => self.submit(
                e.keystroke.modifiers.platform || e.keystroke.modifiers.control,
                w,
                cx,
            ),
            "tab" if self.dialog.panel == Panel::Capture => {
                if let Some((_, text)) = self.suggestions(cx).into_iter().next() {
                    self.insert_suggestion(text, w, cx)
                } else {
                    return;
                }
            }
            "up" | "down" if self.dialog.panel == Panel::Search => {
                let n = self.commands(cx).len().max(1);
                let i = (self.dialog.choice + if key == "up" { n - 1 } else { 1 }) % n;
                self.dialog.choice = i;
                self.dialog.scroll.scroll_to_item(i);
                cx.notify()
            }
            _ => return,
        }
        w.prevent_default();
        cx.stop_propagation()
    }
    pub(crate) fn submit(&mut self, keep: bool, w: &mut Window, cx: &mut Context<Self>) {
        let value = self.value(cx).trim().to_owned();
        match self.dialog.panel.clone() {
            Panel::Search => self.run_choice(self.dialog.choice, w, cx),
            Panel::Capture => self.create_task(keep, w, cx),
            Panel::Project(id) if !value.is_empty() => {
                if value.encode_utf16().count() > 80 {
                    self.toast("Project names can have up to 80 characters", cx);
                    return;
                }
                if let Some(id) = id {
                    if items(&self.data, "projects")
                        .iter()
                        .any(|t| t["id"] == id && t["name"] != value)
                    {
                        self.mutate(
                            "PATCH",
                            &format!("/api/v1/projects/{id}"),
                            json!({"name":value}),
                            cx,
                        )
                    }
                } else {
                    let body = json!({"name":value,"color":COLORS[self.dialog.shade]});
                    self.mutate("POST", "/api/v1/projects", body, cx)
                }
                self.close(w, cx);
            }
            Panel::Schedule(_) => {
                if let Some(day) = capture::resolve(&value, chrono::Local::now().date_naive()) {
                    self.schedule(Some(day.to_string()), w, cx)
                } else {
                    self.toast("Enter a valid date", cx)
                }
            }
            Panel::Settings if self.dialog.tab == 0 && !value.is_empty() => {
                self.generate(value, w, cx)
            }
            Panel::Smart if !value.is_empty() => {
                let ast = self.ast(cx);
                self.mutate("POST","/api/v1/views",json!({"name":value,"color":COLORS[self.dialog.shade],"pinned":true,"filterAst":ast}),cx);
                self.close(w, cx)
            }
            Panel::NewReport(kind) => self.create_report(&kind, w, cx),
            Panel::Type if !value.is_empty() => {
                self.close(w, cx);
                self.command(value, cx)
            }
            _ => {}
        }
    }
    pub fn colors(&self, p: Palette, cx: &Context<Self>) -> Div {
        let project = matches!(self.dialog.panel, Panel::Project(_));
        row()
            .gap(px(7.))
            .flex_wrap()
            .children(COLORS.iter().enumerate().map(|(i, t)| {
                row()
                    .id(("swatch", i))
                    .justify_center()
                    .size(px(if project { 33. } else { 24. }))
                    .role(Role::RadioButton)
                    .aria_label(SharedString::from(format!("Color {t}")))
                    .aria_toggled(if self.dialog.shade == i {
                        Toggled::True
                    } else {
                        Toggled::False
                    })
                    .rounded_full()
                    .cursor_pointer()
                    .bg(p.tint(t))
                    .when(self.dialog.shade == i, |d| {
                        d.child(icon("Check", 15., white()))
                    })
                    .on_click(cx.listener(move |a, _, _, cx| {
                        if let Panel::Project(Some(id)) = &a.dialog.panel {
                            a.mutate(
                                "PATCH",
                                &format!("/api/v1/projects/{id}"),
                                json!({"color":COLORS[i]}),
                                cx,
                            );
                        }
                        a.dialog.shade = i;
                        cx.notify()
                    }))
            }))
    }
    fn project_panel(&self, id: Option<String>, p: Palette, cx: &Context<Self>) -> Div {
        let mut d = col()
            .gap_3()
            .p_4()
            .child(self.field())
            .child(meta("Color", p))
            .child(self.colors(p, cx));
        if let Some(pid) = id {
            d = d.child(div().h(px(1.)).bg(p.border));
            if self.dialog.confirm {
                return d
                    .child(meta("Delete project? Its tasks will move to Inbox.", p))
                    .child(
                        row()
                            .gap_2()
                            .child(
                                button("cancel-delete", p)
                                    .flex_1()
                                    .child("Cancel")
                                    .on_click(cx.listener(|a, _, _, cx| {
                                        a.dialog.confirm = false;
                                        cx.notify()
                                    })),
                            )
                            .child(
                                button("confirm-delete", p)
                                    .flex_1()
                                    .bg(p.red)
                                    .text_color(white())
                                    .child("Delete")
                                    .on_click(cx.listener(move |a, _, w, cx| {
                                        a.mutate(
                                            "DELETE",
                                            &format!("/api/v1/projects/{pid}"),
                                            Value::Null,
                                            cx,
                                        );
                                        if a.route == format!("project:{pid}") {
                                            a.navigate("inbox".into(), cx)
                                        }
                                        a.close(w, cx);
                                    })),
                            ),
                    );
            }
            return d.child(
                button("delete-project", p)
                    .justify_start()
                    .text_color(p.red)
                    .child(icon("Trash2", 14., p.red))
                    .child("Delete project")
                    .on_click(cx.listener(|a, _, _, cx| {
                        a.dialog.confirm = true;
                        cx.notify()
                    })),
            );
        }
        d.child(
            primary("save-project", p)
                .child("Save project")
                .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
        )
    }
    fn profile(&self, p: Palette, cx: &Context<Self>) -> Div {
        let mut panel = col().p_2().gap_1().child(meta("Accounts", p).px_2().py_1());
        for user in items(&self.data, "accounts") {
            let email = s(user, "email");
            let selected = self.data["user"]["email"] == email;
            panel = panel.child(
                button(SharedString::from(email.clone()), p)
                    .justify_start()
                    .h(px(45.))
                    .child(self.avatar(user, 28.))
                    .child(
                        col()
                            .flex_1()
                            .min_w_0()
                            .child(div().truncate().child(s(user, "name")))
                            .child(meta(email.clone(), p).truncate()),
                    )
                    .when(selected, |d| d.child(icon("Check", 14., p.green)))
                    .on_click(cx.listener(move |a, _, w, cx| {
                        if !selected {
                            a.mutate("POST", "/auth/switch", json!({"email":email}), cx)
                        }
                        a.close(w, cx)
                    })),
            )
        }
        for (i, (label, glyph)) in [
            ("Add another account", "UserPlus"),
            ("Settings", "Settings"),
            ("Keyboard Shortcuts", "HelpCircle"),
            ("Sign out", "LogOut"),
            ("Sign out of all accounts", "LogOut"),
        ]
        .into_iter()
        .enumerate()
        {
            if i == 4 && items(&self.data, "accounts").len() < 2 {
                continue;
            }
            panel = panel.child(
                button(label, p)
                    .justify_start()
                    .gap_2()
                    .child(icon(glyph, 14., p.secondary))
                    .child(label)
                    .on_click(cx.listener(move |a, _, w, cx| {
                        a.close(w, cx);
                        match i {
                            0 => a.login(cx),
                            1 => a.open(Panel::Settings, w, cx),
                            2 => a.open(Panel::Help, w, cx),
                            _ => a.mutate("POST", "/auth/logout", json!({"all":i==4}), cx),
                        }
                    })),
            )
        }
        panel
    }
    fn compare_notes(&self, p: Palette, cx: &Context<Self>) -> Div {
        let issue = &self.data["_conflict"];
        let mut body = col().p_4().gap_3()
            .child(div().font_weight(FontWeight::SEMIBOLD).text_size(px(16.)).child(s(&issue["remote"], "title")))
            .child(meta("The note changed on another device. Copy either version before choosing which to keep.", p));
        for (key, label) in [("remote", "Server copy"), ("body", "My edit")] {
            let text = s(&issue[key], "description");
            body = body
                .child(row().justify_between().child(label).child(
                    button(key, p).child("Copy Markdown").on_click(cx.listener(
                        move |a, _, _, cx| {
                            cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
                            a.toast("Copied note", cx);
                        },
                    )),
                ))
                .child(
                    div()
                        .id(("compare", if key == "remote" { 0usize } else { 1usize }))
                        .flex_none()
                        .overflow_y_scroll()
                        .max_h(px(140.))
                        .p_3()
                        .rounded(px(8.))
                        .bg(p.hover)
                        .child(
                            issue[key]["description"]
                                .as_str()
                                .unwrap_or("Empty note")
                                .to_owned(),
                        ),
                );
        }
        body.child(
            row()
                .justify_end()
                .gap_2()
                .child(
                    button("later", p)
                        .child("Decide later")
                        .on_click(cx.listener(|a, _, w, cx| a.close(w, cx))),
                )
                .child(
                    button("choose-server", p)
                        .bg(p.hover)
                        .child("Use server copy")
                        .on_click(cx.listener(|a, _, w, cx| {
                            a.close(w, cx);
                            a.enqueue(Job::Resolve(false), cx)
                        })),
                )
                .child(
                    primary("choose-mine", p)
                        .child("Keep my edit")
                        .on_click(cx.listener(|a, _, w, cx| {
                            a.close(w, cx);
                            a.enqueue(Job::Resolve(true), cx)
                        })),
                ),
        )
    }

    pub fn overlay(&self, w: &mut Window, cx: &Context<Self>) -> AnyElement {
        let p = self.palette(cx);
        let (width, inner) = match self.dialog.panel.clone() {
            Panel::None => return div().into_any_element(),
            Panel::Settings => (760., self.settings(p, cx)),
            Panel::Help => (510., self.help(p, cx)),
            Panel::Profile => (260., self.profile(p, cx)),
            Panel::Smart => (610., self.smart(p, cx)),
            Panel::Search => (560., self.search_panel(p, cx)),
            Panel::Completed => (560., self.completed_preview(p, cx)),
            Panel::Conflict => (620., self.compare_notes(p, cx)),
            Panel::Capture => (560., self.quick_panel(p, cx)),
            Panel::Project(id) => (228., self.project_panel(id, p, cx)),
            Panel::NewReport(kind) => (560., self.new_report_panel(&kind, p, cx)),
            Panel::RemoveView(id) => (
                260.,
                col().gap_2().p_3().child("Delete this Smart View?").child(
                    button("delete-view", p)
                        .text_color(p.red)
                        .child("Delete view")
                        .on_click(cx.listener(move |a, _, w, cx| {
                            a.mutate("DELETE", &format!("/api/v1/views/{id}"), Value::Null, cx);
                            a.navigate("today".into(), cx);
                            a.close(w, cx)
                        })),
                ),
            ),
            Panel::Type => (
                438.,
                row()
                    .gap_2()
                    .p_2()
                    .child(div().flex_1().child(self.field().appearance(false)))
                    .child(
                        primary("send", p)
                            .rounded_full()
                            .child(icon("ArrowUp", 15., p.surface))
                            .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
                    ),
            ),
            Panel::Schedule(_) => {
                let mut d = col()
                    .gap_1()
                    .p_2()
                    .child(meta("Reschedule Task", p).px_2().py_1());
                for (title, delta) in [
                    ("Today", 0),
                    ("Tomorrow", 1),
                    ("Next Week", 7),
                    ("No Date", -1),
                ] {
                    let date = (delta >= 0).then(|| {
                        (chrono::Local::now().date_naive() + chrono::Duration::days(delta))
                            .to_string()
                    });
                    d = d.child(
                        button(title, p)
                            .justify_between()
                            .child(title)
                            .child(meta(date.clone().unwrap_or_default(), p))
                            .on_click(
                                cx.listener(move |a, _, w, cx| a.schedule(date.clone(), w, cx)),
                            ),
                    )
                }
                (280., d.child(self.field()))
            }
        };
        let height = f32::from(w.viewport_size().height);
        let profile = self.dialog.panel == Panel::Profile;
        let typing = self.dialog.panel == Panel::Type;
        let appear = if cx.reduce_motion() {
            1.
        } else {
            (self.dialog.opened.unwrap().elapsed().as_secs_f32() / 0.14).min(1.)
        };
        if appear < 1. {
            w.request_animation_frame()
        }
        let offset = if matches!(
            self.dialog.panel,
            Panel::Settings | Panel::Help | Panel::Smart
        ) {
            height * 0.10
        } else {
            height * 0.22
        };
        let anchor = self.dialog.anchor;
        let sheet = col()
            .id("dialog-sheet")
            .w(px(width))
            .max_h(px(height - offset - 18.))
            .overflow_y_scroll()
            .bg(p.menu)
            .rounded(px(16.))
            .border_1()
            .border_color(p.strong)
            .shadow_xl()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(inner);
        let sheet = if let Some(pos) = anchor {
            anchored()
                .position(pos)
                .snap_to_window_with_margin(px(10.))
                .child(sheet)
                .into_any_element()
        } else {
            sheet.into_any_element()
        };
        deferred(
            col()
                .absolute()
                .inset_0()
                .occlude()
                .opacity(appear)
                .items_center()
                .when(!profile && !typing && anchor.is_none(), |d| {
                    d.bg(p.scrim).pt(px(offset + 7. * (1. - appear)))
                })
                .when(profile, |d| {
                    d.items_start().justify_end().pl(px(18.)).pb(px(62.))
                })
                .when(typing, |d| d.justify_end().pb(px(76.)))
                .on_mouse_down(
                    MouseButton::Left,
                    cx.listener(move |a, e: &MouseDownEvent, w, cx| {
                        if matches!(a.dialog.panel, Panel::Project(Some(_)))
                            && !a.value(cx).trim().is_empty()
                        {
                            a.submit(false, w, cx);
                            return;
                        }
                        a.close(w, cx);
                        let orb = point(
                            w.viewport_size().width / 2.,
                            w.viewport_size().height - px(40.),
                        );
                        if typing
                            && e.click_count == 2
                            && (e.position.x - orb.x).abs() <= px(20.)
                            && (e.position.y - orb.y).abs() <= px(20.)
                        {
                            a.listen(cx)
                        }
                        if profile
                            && e.click_count == 2
                            && e.position.x < px(204.)
                            && e.position.y > w.viewport_size().height - px(60.)
                        {
                            a.switch_next(cx)
                        }
                    }),
                )
                .child(sheet),
        )
        .with_priority(5)
        .into_any_element()
    }
}
