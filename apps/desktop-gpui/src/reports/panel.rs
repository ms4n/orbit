//! The team's report in the sheet, editable, as in the web app's
//! ReportPanel: title, stage, project, priority, owners, target, needs info,
//! Public, the timeline, and tabs of Markdown notes.
use super::*;
use markdown_editor::{BlockEditor, BlockEditorEvent, BlockEditorState, ClipboardPolicy};
use sheet::{sheet_button, timeline};

const OVERVIEW: &str = "overview";
const SAVE_AFTER: Duration = Duration::from_millis(700);
const PAGE_SUGGESTIONS: [&str; 3] = ["Fix notes", "Proof", "Test results"];
const PRIORITIES: [&str; 4] = ["urgent", "high", "medium", "low"];
const TARGETS: [&str; 4] = ["This week", "Next week", "This month", "Later"];

pub(crate) struct ReportEditor {
    pub(super) id: String,
    tab: String,
    title: Entity<InputState>,
    body: Entity<BlockEditorState>,
    target: Entity<InputState>,
    tab_name: Entity<InputState>,
    rename: Entity<InputState>,
    save: Option<Task<()>>,
    title_save: Option<Task<()>>,
    dirty: bool,
    menu: Option<&'static str>,
    adding: bool,
    confirm_delete: bool,
    confirm_tab_delete: bool,
    made_task: bool,
}

/// Tabs in order: the pinned page first, then Overview, then the rest.
fn tabs(report: &Value) -> Vec<(String, String, bool)> {
    let pinned = s(report, "pinnedPageId");
    let mut pages: Vec<&Value> = items(report, "pages").iter().collect();
    pages.sort_by_key(|g| s(g, "sortOrder"));
    let mut out = vec![];
    if let Some(page) = pages.iter().find(|g| g["id"] == pinned.as_str()) {
        out.push((s(page, "id"), s(page, "title"), page["isPublic"] == true))
    }
    out.push((OVERVIEW.into(), "Overview".into(), false));
    for page in pages.iter().filter(|g| g["id"] != pinned.as_str()) {
        out.push((s(page, "id"), s(page, "title"), page["isPublic"] == true))
    }
    out
}

fn tab_body(report: &Value, tab: &str) -> String {
    if tab == OVERVIEW {
        return s(report, "body");
    }
    items(report, "pages")
        .iter()
        .find(|g| g["id"] == tab)
        .map(|g| s(g, "body"))
        .unwrap_or_default()
}

/// A pill beside the pickers, as on the web.
fn pill(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .flex_none()
        .h(px(24.))
        .pl(px(8.))
        .pr(px(6.))
        .gap(px(6.))
        .rounded_full()
        .border_1()
        .border_color(p.border)
        .bg(p.surface)
        .text_size(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(p.secondary)
        .cursor_pointer()
        .hover(move |d| d.text_color(p.text).border_color(p.strong))
}

fn option(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .w_full()
        .gap(px(8.))
        .px(px(10.))
        .py(px(6.))
        .rounded(px(8.))
        .text_size(px(13.))
        .text_color(p.text)
        .cursor_pointer()
        .hover(move |d| d.bg(p.hover))
}

fn priority_color(priority: &str, p: Palette) -> Hsla {
    match priority {
        "urgent" => p.red,
        "high" => p.orange,
        "medium" => p.blue,
        "low" => p.secondary,
        _ => p.tertiary,
    }
}

fn capital(text: &str) -> String {
    let mut out = text.to_string();
    if let Some(first) = out.get_mut(..1) {
        first.make_ascii_uppercase()
    }
    out
}

impl Orbit {
    fn editor_input(
        &self,
        value: String,
        hint: &'static str,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<InputState> {
        cx.new(|cx| InputState::new(w, cx).placeholder(hint).default_value(value))
    }

    /// Keeps the sheet's editors on the open report and tab.
    fn ensure_editor(&mut self, report: &Value, w: &mut Window, cx: &mut Context<Self>) {
        let id = s(report, "id");
        let all = tabs(report);
        if let Some(e) = &self.reports.editor
            && e.id == id
            && all.iter().any(|(t, _, _)| *t == e.tab)
        {
            return;
        }
        self.flush_report(cx);
        // "Saved as written" is said once: it goes when another report opens.
        self.reports
            .writing
            .notes
            .retain(|key, note| *key == id || !matches!(note, new::TidyNote::Raw));
        let tab = all[0].0.clone();
        let title = self.editor_input(s(report, "title"), "Title", w, cx);
        let rid = id.clone();
        cx.subscribe_in(&title, w, move |a, _, ev: &InputEvent, w, cx| match ev {
            InputEvent::Change => {
                let rid = rid.clone();
                if let Some(e) = &mut a.reports.editor {
                    e.title_save = Some(cx.spawn(async move |this, cx| {
                        Timer::after(SAVE_AFTER).await;
                        let _ = this.update(cx, |a, cx| a.save_report_title(&rid, cx));
                    }))
                }
            }
            InputEvent::PressEnter { .. } => {
                a.save_report_title(&rid, cx);
                a.focus.focus(w, cx)
            }
            InputEvent::Blur => a.save_report_title(&rid, cx),
            _ => {}
        })
        .detach();
        let body = self.body_editor(&tab_body(report, &tab), w, cx);
        let target = self.editor_input(String::new(), "Custom, e.g. Before launch", w, cx);
        let rid = id.clone();
        cx.subscribe_in(&target, w, move |a, input, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                let text = input.read(cx).value().trim().chars().take(60).collect::<String>();
                if !text.is_empty() {
                    a.update_report(&rid, json!({"target":text}), cx);
                    a.close_report_menu(cx)
                }
            }
        })
        .detach();
        let tab_name = self.editor_input(String::new(), "Tab name", w, cx);
        let rid = id.clone();
        cx.subscribe_in(&tab_name, w, move |a, input, ev: &InputEvent, _, cx| match ev {
            InputEvent::PressEnter { .. } => {
                let text = input.read(cx).value().trim().to_string();
                a.add_report_tab(&rid, text, cx)
            }
            InputEvent::Blur if input.read(cx).value().trim().is_empty() => {
                if let Some(e) = &mut a.reports.editor {
                    e.adding = false;
                    cx.notify()
                }
            }
            _ => {}
        })
        .detach();
        let rename = self.editor_input(String::new(), "Tab name", w, cx);
        let rid = id.clone();
        cx.subscribe_in(&rename, w, move |a, _, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::PressEnter { .. }) {
                a.rename_report_tab(&rid, cx);
                a.close_report_menu(cx)
            }
        })
        .detach();
        self.reports.editor = Some(ReportEditor {
            id,
            tab,
            title,
            body,
            target,
            tab_name,
            rename,
            save: None,
            title_save: None,
            dirty: false,
            menu: None,
            adding: false,
            confirm_delete: false,
            confirm_tab_delete: false,
            made_task: false,
        });
    }

    fn body_editor(
        &self,
        source: &str,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<BlockEditorState> {
        let body = cx.new(|cx| {
            BlockEditorState::new(w, cx)
                .with_clipboard_policy(ClipboardPolicy::Host)
                .with_source(source)
        });
        cx.subscribe_in(&body, w, |a, _, ev: &BlockEditorEvent, _, cx| match ev {
            BlockEditorEvent::Changed { .. } => {
                if let Some(e) = &mut a.reports.editor {
                    e.dirty = true;
                    e.save = Some(cx.spawn(async |this, cx| {
                        Timer::after(SAVE_AFTER).await;
                        let _ = this.update(cx, |a, cx| a.flush_report(cx));
                    }))
                }
            }
            BlockEditorEvent::Blur => a.flush_report(cx),
            BlockEditorEvent::LinkClicked { url } => cx.open_url(url),
            _ => {}
        })
        .detach();
        body
    }

    pub(super) fn save_report_title(&mut self, id: &str, cx: &mut Context<Self>) {
        let Some(e) = &mut self.reports.editor else {
            return;
        };
        e.title_save = None;
        let text = e.title.read(cx).value().trim().to_string();
        if !text.is_empty() && self.report(id).is_some_and(|r| r["title"] != text.as_str()) {
            self.update_report(id, json!({"title":text}), cx)
        }
    }

    /// Saves the open tab's notes if they changed.
    pub(crate) fn flush_report(&mut self, cx: &mut Context<Self>) {
        let Some(e) = self.reports.editor.as_mut().filter(|e| e.dirty) else {
            return;
        };
        e.dirty = false;
        e.save = None;
        let (id, tab) = (e.id.clone(), e.tab.clone());
        let text = e.body.read(cx).source().trim_end().to_string();
        let Some(report) = self.report(&id) else {
            return;
        };
        if tab_body(report, &tab).trim_end() == text {
            return;
        }
        if tab == OVERVIEW {
            self.update_report(&id, json!({"body":text}), cx)
        } else {
            self.set_page(&id, &tab, json!({"body":text}), cx)
        }
    }

    /// Changes a tab here and on the server.
    fn set_page(&mut self, id: &str, page: &str, patch: Value, cx: &mut Context<Self>) {
        if let Some(slot) = self.reports.data["reports"]
            .as_array_mut()
            .and_then(|rs| rs.iter_mut().find(|r| r["id"] == id))
            .and_then(|r| r["pages"].as_array_mut())
            .and_then(|ps| ps.iter_mut().find(|g| g["id"] == page))
            && let Some(map) = patch.as_object()
        {
            for (k, v) in map {
                slot[k] = v.clone()
            }
        }
        cx.notify();
        self.report_request(
            "PATCH",
            format!("/api/v1/reports/{id}/pages/{page}"),
            patch,
            cx,
        )
    }

    fn close_report_menu(&mut self, cx: &mut Context<Self>) {
        if let Some(e) = &mut self.reports.editor {
            e.menu = None;
            e.confirm_tab_delete = false;
        }
        cx.notify()
    }

    fn open_report_menu(&mut self, menu: &'static str, cx: &mut Context<Self>) {
        if let Some(e) = &mut self.reports.editor {
            e.menu = if e.menu == Some(menu) { None } else { Some(menu) };
            e.confirm_tab_delete = false;
        }
        cx.notify()
    }

    fn switch_report_tab(&mut self, tab: String, w: &mut Window, cx: &mut Context<Self>) {
        self.flush_report(cx);
        let Some(report) = self.reports.editor.as_ref().and_then(|e| self.report(&e.id)) else {
            return;
        };
        let body = self.body_editor(&tab_body(report, &tab), w, cx);
        if let Some(e) = &mut self.reports.editor {
            e.tab = tab;
            e.body = body;
            e.menu = None;
        }
        cx.notify()
    }

    fn add_report_tab(&mut self, id: &str, title: String, cx: &mut Context<Self>) {
        let title: String = title.trim().chars().take(60).collect();
        if title.is_empty() {
            return;
        }
        let api = self.account_api();
        let path = format!("/api/v1/reports/{id}/pages");
        let id = id.to_string();
        let task = cx.background_executor().spawn(async move {
            api.request("POST", &path, json!({"title":title}))
        });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |a, cx| match result {
                Ok(value) if value["page"].is_object() => {
                    let page = value["page"].clone();
                    if let Some(r) = a.reports.data["reports"]
                        .as_array_mut()
                        .and_then(|rs| rs.iter_mut().find(|r| r["id"] == id.as_str()))
                    {
                        if !r["pages"].is_array() {
                            r["pages"] = json!([]);
                        }
                        r["pages"].as_array_mut().unwrap().push(page.clone())
                    }
                    if let Some(e) = &mut a.reports.editor {
                        e.adding = false;
                        // The next render opens it, once the window is at hand.
                        e.tab = format!("pending:{}", s(&page, "id"));
                    }
                    cx.notify()
                }
                Ok(_) => {}
                Err(e) => a.toast(format!("Couldn’t add the tab · {e:#}"), cx),
            });
        })
        .detach()
    }

    fn rename_report_tab(&mut self, id: &str, cx: &mut Context<Self>) {
        let Some(e) = &self.reports.editor else {
            return;
        };
        let tab = e.tab.clone();
        let text: String = e.rename.read(cx).value().trim().chars().take(60).collect();
        let current = self
            .report(id)
            .and_then(|r| items(r, "pages").iter().find(|g| g["id"] == tab.as_str()))
            .map(|g| s(g, "title"));
        if tab != OVERVIEW && !text.is_empty() && current.is_some_and(|c| c != text) {
            self.set_page(id, &tab, json!({"title":text}), cx)
        }
    }

    fn delete_report_tab(&mut self, id: &str, page: &str, w: &mut Window, cx: &mut Context<Self>) {
        let pinned = self.report(id).map(|r| s(r, "pinnedPageId")).unwrap_or_default();
        if let Some(r) = self.reports.data["reports"]
            .as_array_mut()
            .and_then(|rs| rs.iter_mut().find(|r| r["id"] == id))
        {
            if let Some(ps) = r["pages"].as_array_mut() {
                ps.retain(|g| g["id"] != page)
            }
            if pinned == page {
                r["pinnedPageId"] = Value::Null
            }
        }
        if let Some(e) = &mut self.reports.editor {
            e.dirty = false;
        }
        let next = if !pinned.is_empty() && pinned != page { pinned } else { OVERVIEW.into() };
        self.switch_report_tab(next, w, cx);
        self.report_request(
            "DELETE",
            format!("/api/v1/reports/{id}/pages/{page}"),
            Value::Null,
            cx,
        )
    }

    /// Puts the text as written back, unless it changed since the AI wrote it.
    fn undo_tidy(&mut self, id: &str, w: &mut Window, cx: &mut Context<Self>) {
        let Some(new::TidyNote::Tidied { raw, tidied }) = self.reports.writing.notes.remove(id) else {
            return;
        };
        let Some(report) = self.report(id) else {
            return;
        };
        if !(new::same_text(&s(report, "title"), &tidied.0)
            && new::same_text(&s(report, "body"), &tidied.1))
        {
            return;
        }
        let body = self.body_editor(&raw.1, w, cx);
        if let Some(e) = &mut self.reports.editor
            && e.id == id
        {
            e.title.update(cx, |i, cx| i.set_value(raw.0.clone(), w, cx));
            e.title_save = None;
            if e.tab == OVERVIEW {
                e.body = body;
                e.dirty = false;
            }
        }
        self.update_report(id, json!({"title":raw.0,"body":raw.1}), cx)
    }

    fn delete_report(&mut self, id: &str, cx: &mut Context<Self>) {
        if let Some(rs) = self.reports.data["reports"].as_array_mut() {
            rs.retain(|r| r["id"] != id)
        }
        self.reports.open = None;
        self.reports.editor = None;
        self.toast("Report deleted", cx);
        self.report_request("DELETE", format!("/api/v1/reports/{id}"), Value::Null, cx)
    }

    fn report_task(&mut self, report: &Value, cx: &mut Context<Self>) {
        let link = format!("{}/?report={}", self.api.origin(), s(report, "id"));
        let head = format!(
            "{} #{}: {link}\n\n",
            type_label(&s(report, "type")).0,
            report["number"]
        );
        let title: String = format!("#{} {}", report["number"], s(report, "title"))
            .chars()
            .take(500)
            .collect();
        let description: String = (head + &s(report, "body")).chars().take(10_000).collect();
        let priority = match report["priority"].as_str() {
            Some("urgent") => 1,
            Some("high") => 2,
            _ => 3,
        };
        self.mutate(
            "POST",
            "/api/v1/tasks",
            json!({"title":title,"description":description,"externalUrl":link,"status":"open","priority":priority}),
            cx,
        );
        if let Some(e) = &mut self.reports.editor {
            e.made_task = true
        }
        cx.notify()
    }

    /// A popover under a pill; a click elsewhere closes it.
    fn report_popover(&self, width: f32, content: Div, p: Palette, cx: &Context<Self>) -> Div {
        div().absolute().top_full().mt(px(4.)).left_0().child(
            deferred(
                anchored().snap_to_window_with_margin(px(12.)).child(
                    col()
                        .id("report-popover")
                        .w(px(width))
                        .max_h(px(320.))
                        .overflow_y_scroll()
                        .p(px(6.))
                        .bg(Hsla { a: 0.98, ..p.menu })
                        .border_1()
                        .border_color(p.strong)
                        .rounded(px(12.))
                        .shadow_lg()
                        .occlude()
                        .on_mouse_down_out(cx.listener(|a, _, _, cx| a.close_report_menu(cx)))
                        .child(content),
                ),
            )
            .with_priority(4),
        )
    }

    pub(crate) fn report_panel(
        &mut self,
        report: &Value,
        p: Palette,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        // A tab just added: open it now that the window is here.
        if let Some(pending) = self
            .reports
            .editor
            .as_ref()
            .and_then(|e| e.tab.strip_prefix("pending:").map(str::to_owned))
        {
            if let Some(e) = &mut self.reports.editor {
                e.tab = OVERVIEW.into()
            }
            self.switch_report_tab(pending, w, cx)
        }
        self.ensure_editor(report, w, cx);
        // The AI's note goes as soon as the text is no longer what it wrote.
        let id = s(report, "id");
        if let Some(new::TidyNote::Tidied { tidied, .. }) = self.reports.writing.notes.get(&id)
            && !(new::same_text(&tidied.0, &s(report, "title"))
                && new::same_text(&tidied.1, &s(report, "body")))
        {
            self.reports.writing.notes.remove(&id);
        }
        let tidy_note = self.reports.writing.notes.get(&id).cloned();
        let e = self.reports.editor.as_ref().unwrap();
        let projects: Vec<Value> = self.projects_of(report).into_iter().cloned().collect();
        let project = projects.first().cloned();
        let public_project = projects.iter().any(|p| p["isPublic"] == true);
        let on_works = public_project && report["hiddenFromPublic"] != true;
        let users = items(&self.reports.data, "users").to_vec();
        let owners: Vec<String> = items(report, "owners")
            .iter()
            .filter_map(|o| o.as_str().map(str::to_owned))
            .collect();
        let menu = e.menu;

        // Header actions.
        let copy_text = {
            let current = e.tab.clone();
            let page = items(report, "pages").iter().find(|g| g["id"] == current.as_str());
            match page {
                Some(g) => format!("# {}: {}\n\n{}", s(report, "title"), s(g, "title"), s(g, "body")),
                None => format!("# {}\n\n{}", s(report, "title"), s(report, "body")),
            }
        };
        let number = report["number"].as_i64().unwrap_or_default();
        let origin = self.api.origin().to_string();
        let link_tip = if on_works {
            "Copy public link"
        } else if public_project {
            "Hidden from In the Works, so there’s no public link"
        } else {
            "The project isn’t public, so there’s no public link"
        };
        let tip = |text: &'static str| {
            move |w: &mut Window, cx: &mut App| {
                gpui_component::tooltip::Tooltip::new(text).build(w, cx)
            }
        };
        let rid = id.clone();
        let report_copy = report.clone();
        let mut actions = row()
            .gap(px(4.))
            .child(
                sheet_button("copy-report", p)
                    .child(icon("Copy", 16., p.secondary))
                    .tooltip(tip("Copy as markdown"))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        cx.write_to_clipboard(ClipboardItem::new_string(copy_text.clone()));
                        a.toast("Copied as Markdown", cx)
                    })),
            )
            .child(
                sheet_button("copy-report-link", p)
                    .when(!on_works, |d| d.opacity(0.35).cursor_default())
                    .child(icon("Globe", 16., p.secondary))
                    .tooltip(tip(link_tip))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        if on_works {
                            cx.write_to_clipboard(ClipboardItem::new_string(format!(
                                "{origin}/r/{number}"
                            )));
                            a.toast("Public link copied", cx)
                        }
                    })),
            )
            .child(
                sheet_button("report-task", p)
                    .child(if e.made_task {
                        icon("CheckCircle2", 16., p.green)
                    } else {
                        icon("Plus", 16., p.secondary)
                    })
                    .tooltip(tip(if e.made_task {
                        "Added to your Inbox"
                    } else {
                        "Make a task in my Inbox"
                    }))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        if !a.reports.editor.as_ref().is_some_and(|e| e.made_task) {
                            a.report_task(&report_copy, cx)
                        }
                    })),
            );
        actions = if e.confirm_delete {
            actions.child(
                button("delete-report-confirm", p)
                    .bg(p.red)
                    .text_color(white())
                    .text_size(px(12.5))
                    .child("Delete for everyone")
                    .on_click(cx.listener(move |a, _, _, cx| a.delete_report(&rid, cx))),
            )
        } else {
            actions.child(
                sheet_button("delete-report", p)
                    .child(icon("Trash2", 16., p.red))
                    .tooltip(tip("Delete"))
                    .on_click(cx.listener(|a, _, _, cx| {
                        if let Some(e) = &mut a.reports.editor {
                            e.confirm_delete = true
                        }
                        cx.notify()
                    })),
            )
        };

        // Stage.
        let mut stages = row().flex_wrap().gap(px(6.));
        for (status, label) in STATUSES {
            let on = report["status"] == status;
            let rid = id.clone();
            stages = stages.child(
                row()
                    .id(SharedString::from(format!("stage-{status}")))
                    .h(px(28.))
                    .px(px(10.))
                    .rounded_full()
                    .text_size(px(12.5))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .map(|d| {
                        if on {
                            d.bg(p.text).text_color(p.surface)
                        } else {
                            d.bg(p.hover)
                                .text_color(p.secondary)
                                .hover(move |d| d.text_color(p.text))
                        }
                    })
                    .child(label)
                    .on_click(cx.listener(move |a, _, _, cx| {
                        if !on {
                            a.update_report(&rid, json!({"status":status}), cx)
                        }
                    })),
            )
        }

        // Project.
        let mut project_pill = col().relative().child(
            pill("report-project", p)
                .child(
                    div()
                        .size(px(8.))
                        .rounded_full()
                        .bg(project.as_ref().map(|pr| p.tint(&s(pr, "color"))).unwrap_or(p.strong)),
                )
                .child(
                    div().max_w(px(140.)).truncate().child(
                        project.as_ref().map(|pr| s(pr, "name")).unwrap_or_else(|| "No project".into()),
                    ),
                )
                .when(projects.len() > 1, |d| {
                    d.child(div().text_color(p.tertiary).child(format!("+{}", projects.len() - 1)))
                })
                .when(public_project, |d| d.child(icon("Globe", 12., p.secondary)))
                .child(icon("ChevronDown", 12., p.tertiary))
                .on_click(cx.listener(|a, _, _, cx| a.open_report_menu("project", cx))),
        );
        // Several projects on a server with teams; one on an older server.
        let multi = self.reports.teams.is_some();
        let chosen_ids: Vec<String> = projects.iter().map(|pr| s(pr, "id")).collect();
        if menu == Some("project") {
            let mut list = col();
            let none = json!({"id":null,"name":"No project","color":""});
            for pr in std::iter::once(&none).chain(self.report_projects()) {
                let pid = pr["id"].as_str().map(str::to_owned);
                let chosen = match &pid {
                    Some(pid) => chosen_ids.contains(pid),
                    None => chosen_ids.is_empty(),
                };
                let next: Vec<String> = match &pid {
                    None => vec![],
                    Some(pid) if chosen => chosen_ids.iter().filter(|k| *k != pid).cloned().collect(),
                    Some(pid) => chosen_ids.iter().cloned().chain([pid.clone()]).collect(),
                };
                let color = s(pr, "color");
                let rid = id.clone();
                list = list.child(
                    option(SharedString::from(format!("rp-{}", pid.clone().unwrap_or_default())), p)
                        .child(
                            div()
                                .size(px(8.))
                                .rounded_full()
                                .bg(if color.is_empty() { p.strong } else { p.tint(&color) }),
                        )
                        .child(div().flex_1().truncate().child(s(pr, "name")))
                        .when(pr["isPublic"] == true, |d| d.child(icon("Globe", 12., p.tertiary)))
                        .when(chosen, |d| d.child(icon("Check", 14., p.text)))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            if !multi {
                                a.close_report_menu(cx);
                                if !chosen {
                                    a.update_report(&rid, json!({"project":pid.clone()}), cx)
                                }
                            } else if pid.is_none() {
                                a.close_report_menu(cx);
                                if !chosen {
                                    a.update_report(&rid, json!({"projects":[]}), cx)
                                }
                            } else {
                                a.update_report(&rid, json!({"projects":next.clone()}), cx)
                            }
                        })),
                )
            }
            project_pill = project_pill.child(self.report_popover(220., list, p, cx))
        }

        // Teams, once any exist.
        let all_teams = self.report_teams();
        let report_teams: Vec<&Value> = team_ids(report)
            .iter()
            .filter_map(|t| all_teams.iter().find(|x| x["id"] == t.as_str()))
            .collect();
        let team_ids_now: Vec<String> = report_teams.iter().map(|t| s(t, "id")).collect();
        let team_pill = (!all_teams.is_empty()).then(|| {
            let first = report_teams.first();
            let mut team_pill = col().relative().child(
                pill("report-teams", p)
                    .child(
                        div()
                            .size(px(8.))
                            .rounded_full()
                            .bg(first.map(|t| p.tint(&s(t, "color"))).unwrap_or(p.strong)),
                    )
                    .child(
                        div()
                            .max_w(px(140.))
                            .truncate()
                            .child(first.map(|t| s(t, "name")).unwrap_or_else(|| "No team".into())),
                    )
                    .when(report_teams.len() > 1, |d| {
                        d.child(div().text_color(p.tertiary).child(format!("+{}", report_teams.len() - 1)))
                    })
                    .child(icon("ChevronDown", 12., p.tertiary))
                    .on_click(cx.listener(|a, _, _, cx| a.open_report_menu("teams", cx))),
            );
            if menu == Some("teams") {
                let mut list = col();
                for team in all_teams {
                    let tid = s(team, "id");
                    let on = team_ids_now.contains(&tid);
                    let next: Vec<String> = if on {
                        team_ids_now.iter().filter(|t| **t != tid).cloned().collect()
                    } else {
                        team_ids_now.iter().cloned().chain([tid.clone()]).collect()
                    };
                    let rid = id.clone();
                    list = list.child(
                        option(SharedString::from(format!("rt-{tid}")), p)
                            .child(div().size(px(8.)).rounded_full().bg(p.tint(&s(team, "color"))))
                            .child(div().flex_1().truncate().child(s(team, "name")))
                            .when(on, |d| d.child(icon("Check", 14., p.text)))
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.update_report(&rid, json!({"teams":next.clone()}), cx)
                            })),
                    )
                }
                team_pill = team_pill.child(self.report_popover(220., list, p, cx))
            }
            team_pill
        });

        // Priority.
        let priority = s(report, "priority");
        let mut priority_pill = col().relative().child(
            pill("report-priority", p)
                .child(icon("Flag", 12., priority_color(&priority, p)))
                .child(if priority.is_empty() { "No priority".into() } else { capital(&priority) })
                .child(icon("ChevronDown", 12., p.tertiary))
                .on_click(cx.listener(|a, _, _, cx| a.open_report_menu("priority", cx))),
        );
        if menu == Some("priority") {
            let mut list = col();
            for value in PRIORITIES.iter().map(|v| Some(*v)).chain([None]) {
                let chosen = value.unwrap_or("") == priority;
                let rid = id.clone();
                list = list.child(
                    option(SharedString::from(format!("pr-{}", value.unwrap_or("none"))), p)
                        .child(icon("Flag", 14., priority_color(value.unwrap_or(""), p)))
                        .child(div().flex_1().child(value.map(capital).unwrap_or_else(|| "No priority".into())))
                        .when(chosen, |d| d.child(icon("Check", 14., p.text)))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.close_report_menu(cx);
                            if !chosen {
                                a.update_report(&rid, json!({"priority":value}), cx)
                            }
                        })),
                )
            }
            priority_pill = priority_pill.child(self.report_popover(170., list, p, cx))
        }

        // Owners.
        let owner_values: Vec<Value> = owners.iter().map(|o| json!(o)).collect();
        let owner_label = match owners.len() {
            0 => String::new(),
            1 => users
                .iter()
                .find(|u| u["email"] == owners[0].as_str())
                .map(|u| s(u, "name"))
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| owners[0].split('@').next().unwrap_or_default().to_string()),
            n => format!("{n} owners"),
        };
        let mut owners_pill = col().relative().child(
            pill("report-owners", p)
                .map(|d| {
                    if owners.is_empty() {
                        d.child(icon("UserPlus", 14., p.secondary)).child("Assign")
                    } else {
                        d.child(board::owner_stack(&owner_values, &users, 18., p))
                            .child(div().max_w(px(140.)).truncate().child(owner_label))
                    }
                })
                .child(icon("ChevronDown", 12., p.tertiary))
                .on_click(cx.listener(|a, _, _, cx| a.open_report_menu("owners", cx))),
        );
        if menu == Some("owners") {
            let mut list = col();
            for user in &users {
                let email = s(user, "email");
                let on = owners.contains(&email);
                let name = s(user, "name");
                let next: Vec<String> = if on {
                    owners.iter().filter(|o| **o != email).cloned().collect()
                } else {
                    owners.iter().cloned().chain([email.clone()]).collect()
                };
                let rid = id.clone();
                list = list.child(
                    option(SharedString::from(format!("owner-{email}")), p)
                        .child(
                            div()
                                .size(px(24.))
                                .flex_none()
                                .flex()
                                .items_center()
                                .justify_center()
                                .rounded_full()
                                .bg(p.text.opacity(0.06))
                                .text_size(px(10.))
                                .font_weight(FontWeight::SEMIBOLD)
                                .child(initials(&name, &email)),
                        )
                        .child(
                            col()
                                .flex_1()
                                .min_w_0()
                                .child(div().truncate().child(if name.is_empty() {
                                    email.split('@').next().unwrap_or_default().to_string()
                                } else {
                                    name.clone()
                                }))
                                .child(meta(email.clone(), p).text_color(p.tertiary).truncate()),
                        )
                        .when(on, |d| d.child(icon("Check", 14., p.text)))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.update_report(&rid, json!({"owners":next.clone()}), cx)
                        })),
                )
            }
            owners_pill = owners_pill.child(self.report_popover(250., list, p, cx))
        }

        // Target.
        let target = s(report, "target");
        let mut target_pill = col().relative().child(
            pill("report-target", p)
                .child(icon("CalendarDays", 12., if target.is_empty() { p.tertiary } else { p.secondary }))
                .child(
                    div()
                        .max_w(px(140.))
                        .truncate()
                        .when(!target.is_empty(), |d| d.text_color(p.text))
                        .child(if target.is_empty() { "Target".to_string() } else { target.clone() }),
                )
                .child(icon("ChevronDown", 12., p.tertiary))
                .on_click(cx.listener(|a, _, _, cx| a.open_report_menu("target", cx))),
        );
        if menu == Some("target") {
            let mut list = col().child(
                meta("When engineering plans to pick it up", p)
                    .text_color(p.tertiary)
                    .px(px(10.))
                    .pt(px(4.))
                    .pb(px(6.)),
            );
            for preset in TARGETS {
                let rid = id.clone();
                let chosen = target == preset;
                list = list.child(
                    option(SharedString::from(format!("target-{preset}")), p)
                        .child(div().flex_1().child(preset))
                        .when(chosen, |d| d.child(icon("Check", 14., p.text)))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.close_report_menu(cx);
                            if !chosen {
                                a.update_report(&rid, json!({"target":preset}), cx)
                            }
                        })),
                )
            }
            list = list.child(
                row()
                    .gap(px(8.))
                    .px(px(10.))
                    .h(px(32.))
                    .mt(px(4.))
                    .border_t_1()
                    .border_color(p.border)
                    .child(icon("Pencil", 14., p.tertiary))
                    .child(
                        div()
                            .flex_1()
                            .child(Input::new(&e.target).appearance(false).px_0()),
                    ),
            );
            if !target.is_empty() {
                let rid = id.clone();
                list = list.child(
                    div().mt(px(4.)).pt(px(4.)).border_t_1().border_color(p.border).child(
                        option("target-clear", p)
                            .text_color(p.secondary)
                            .child(icon("X", 14., p.secondary))
                            .child(div().flex_1().child("Clear target"))
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.close_report_menu(cx);
                                a.update_report(&rid, json!({"target":null}), cx)
                            })),
                    ),
                )
            }
            target_pill = target_pill.child(self.report_popover(232., list, p, cx))
        }

        // Needs info and Public.
        let needs = report["needsInfo"] == true;
        let rid = id.clone();
        let needs_pill = pill("report-needs-info", p)
            .pr(px(8.))
            .when(needs, |d| {
                d.border_color(transparent_black())
                    .text_color(board::amber(p).blend(p.text.opacity(0.18)))
                    .bg(board::amber(p).opacity(0.12))
            })
            .child(icon("HelpCircle", 12., if needs { board::amber(p) } else { p.secondary }))
            .child("Needs info")
            .tooltip(tip(if needs {
                "Waiting on the reporter. Click when the details are in."
            } else {
                "Flag as waiting on more information from the reporter"
            }))
            .on_click(cx.listener(move |a, _, _, cx| {
                a.update_report(&rid, json!({"needsInfo":!needs}), cx)
            }));
        let rid = id.clone();
        let hidden = report["hiddenFromPublic"] == true;
        let pickers = row()
            .flex_wrap()
            .gap(px(6.))
            .child(project_pill)
            .children(team_pill)
            .child(priority_pill)
            .child(owners_pill)
            .child(target_pill)
            .child(needs_pill)
            .when(public_project, |d| {
                d.child(
                    new::public_chip(!hidden, p)
                        .tooltip(tip(if hidden {
                            "Hidden from In the Works. Owners and emails always stay private."
                        } else {
                            "Shown on In the Works. Owners and emails always stay private."
                        }))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.update_report(&rid, json!({"hiddenFromPublic":!hidden}), cx)
                        })),
                )
            });

        // Who filed it.
        let created_by = s(report, "createdBy");
        let by = Some(s(report, "reporter"))
            .filter(|r| !r.is_empty())
            .or_else(|| {
                (!created_by.starts_with("api:") && !created_by.is_empty())
                    .then(|| created_by.split('@').next().unwrap_or_default().to_string())
            });
        let source = s(report, "source");
        let by_line: Vec<String> = [
            by.map(|b| format!("by {b}")),
            (!source.is_empty() && source != "orbit").then(|| format!("via {source}")),
        ]
        .into_iter()
        .flatten()
        .collect();

        // Tabs.
        let all = tabs(report);
        let pinned = s(report, "pinnedPageId");
        let shown = public_project && !hidden;
        let active = e.tab.clone();
        let mut strip = row().flex_wrap().gap(px(6.));
        for (tab, title, public) in &all {
            let on = *tab == active;
            let is_page = tab != OVERVIEW;
            let has_menu = is_page || !pinned.is_empty();
            let pick = tab.clone();
            let mut cell = col().relative().child(
                row()
                    .id(SharedString::from(format!("rtab-{tab}")))
                    .h(px(28.))
                    .px(px(10.))
                    .gap(px(6.))
                    .max_w(px(180.))
                    .rounded(px(7.))
                    .text_size(px(13.))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .map(|d| {
                        if on {
                            d.bg(p.active).text_color(p.text)
                        } else {
                            d.text_color(p.secondary).hover(move |d| d.bg(p.hover).text_color(p.text))
                        }
                    })
                    .when(*tab == pinned, |d| d.child(icon("Pin", 12., p.tertiary)))
                    .child(div().truncate().child(title.clone()))
                    .when(shown && *public, |d| d.child(icon("Globe", 12., p.tertiary)))
                    .when(on && has_menu, |d| d.child(icon("ChevronDown", 12., p.tertiary)))
                    .on_click(cx.listener({
                        let title = title.clone();
                        move |a, _, w, cx| {
                            if on && has_menu {
                                if let Some(e) = &a.reports.editor {
                                    let rename = e.rename.clone();
                                    rename.update(cx, |i, cx| i.set_value(title.clone(), w, cx));
                                }
                                a.open_report_menu("tab", cx)
                            } else if !on {
                                a.switch_report_tab(pick.clone(), w, cx)
                            }
                        }
                    })),
            );
            if on && menu == Some("tab") {
                let mut list = col().gap(px(4.));
                if is_page {
                    list = list.child(
                        div()
                            .px(px(8.))
                            .rounded(px(7.))
                            .border_1()
                            .border_color(p.border)
                            .bg(p.surface)
                            .child(Input::new(&e.rename).appearance(false).px_0()),
                    )
                }
                let rid = id.clone();
                let is_pinned = if is_page { pinned == *tab } else { pinned.is_empty() };
                if !is_pinned {
                    let target = is_page.then(|| tab.clone());
                    list = list.child(
                        option("tab-pin", p)
                            .child(icon("Pin", 14., p.secondary))
                            .child("Pin as readme")
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.close_report_menu(cx);
                                a.update_report(&rid, json!({"pinnedPageId":target.clone()}), cx)
                            })),
                    )
                } else if is_page {
                    list = list.child(
                        option("tab-unpin", p)
                            .child(icon("PinOff", 14., p.secondary))
                            .child("Unpin")
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.close_report_menu(cx);
                                a.update_report(&rid, json!({"pinnedPageId":null}), cx)
                            })),
                    )
                }
                if is_page {
                    if public_project {
                        let rid = id.clone();
                        let page = tab.clone();
                        let public = *public;
                        list = list.child(
                            row()
                                .justify_between()
                                .px(px(8.))
                                .py(px(4.))
                                .child(div().text_size(px(13.)).text_color(p.secondary).child("In the Works"))
                                .child(new::public_chip(public, p).on_click(cx.listener(
                                    move |a, _, _, cx| a.set_page(&rid, &page, json!({"isPublic":!public}), cx),
                                ))),
                        );
                        if public && hidden {
                            list = list.child(
                                meta("Shows once the report is on In the Works.", p)
                                    .text_color(p.tertiary)
                                    .px(px(8.)),
                            )
                        }
                    } else {
                        list = list.child(
                            meta("The project isn’t public, so this tab stays private.", p)
                                .text_color(p.tertiary)
                                .px(px(8.))
                                .py(px(4.)),
                        )
                    }
                    let rid = id.clone();
                    let page = tab.clone();
                    list = list.child(div().pt(px(6.)).border_t_1().border_color(p.border).child(
                        if e.confirm_tab_delete {
                            col()
                                .gap(px(6.))
                                .child(
                                    meta(format!("Delete “{title}” and its notes?"), p).px(px(4.)),
                                )
                                .child(
                                    row()
                                        .gap(px(6.))
                                        .child(
                                            button("tab-delete-cancel", p)
                                                .flex_1()
                                                .bg(p.hover)
                                                .text_size(px(12.5))
                                                .child("Cancel")
                                                .on_click(cx.listener(|a, _, _, cx| {
                                                    if let Some(e) = &mut a.reports.editor {
                                                        e.confirm_tab_delete = false
                                                    }
                                                    cx.notify()
                                                })),
                                        )
                                        .child(
                                            button("tab-delete-yes", p)
                                                .flex_1()
                                                .bg(p.red)
                                                .text_color(white())
                                                .text_size(px(12.5))
                                                .child("Delete")
                                                .on_click(cx.listener(move |a, _, w, cx| {
                                                    a.close_report_menu(cx);
                                                    a.delete_report_tab(&rid, &page, w, cx)
                                                })),
                                        ),
                                )
                                .into_any_element()
                        } else {
                            option("tab-delete", p)
                                .text_color(p.red)
                                .child(icon("Trash2", 14., p.red))
                                .child("Delete tab")
                                .on_click(cx.listener(|a, _, _, cx| {
                                    if let Some(e) = &mut a.reports.editor {
                                        e.confirm_tab_delete = true
                                    }
                                    cx.notify()
                                }))
                                .into_any_element()
                        },
                    ))
                }
                let rid = id.clone();
                cell = cell.child(
                    div().absolute().top_full().mt(px(4.)).left_0().child(
                        deferred(
                            anchored().snap_to_window_with_margin(px(12.)).child(
                                col()
                                    .w(px(240.))
                                    .p(px(8.))
                                    .bg(Hsla { a: 0.98, ..p.menu })
                                    .border_1()
                                    .border_color(p.strong)
                                    .rounded(px(12.))
                                    .shadow_lg()
                                    .occlude()
                                    .on_mouse_down_out(cx.listener(move |a, _, _, cx| {
                                        a.rename_report_tab(&rid, cx);
                                        a.close_report_menu(cx)
                                    }))
                                    .child(list),
                            ),
                        )
                        .with_priority(4),
                    ),
                )
            }
            strip = strip.child(cell)
        }
        strip = if e.adding {
            strip.child(
                div()
                    .w(px(140.))
                    .h(px(28.))
                    .px(px(8.))
                    .flex()
                    .items_center()
                    .rounded(px(7.))
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface)
                    .child(Input::new(&e.tab_name).appearance(false).px_0()),
            )
        } else {
            strip.child(
                sheet_button("add-report-tab", p)
                    .child(icon("Plus", 14., p.secondary))
                    .tooltip(tip("Add a tab (fix notes, proof…)"))
                    .on_click(cx.listener(|a, _, w, cx| {
                        if let Some(e) = &mut a.reports.editor {
                            e.adding = true;
                            let input = e.tab_name.clone();
                            input.update(cx, |i, cx| {
                                i.set_value("", w, cx);
                                i.focus(w, cx)
                            })
                        }
                        cx.notify()
                    })),
            )
        };
        let mut lower = col().gap(px(8.)).pt(px(10.)).border_t_1().border_color(p.border).child(strip);
        if e.adding {
            let used: Vec<String> = items(report, "pages")
                .iter()
                .map(|g| s(g, "title").to_lowercase())
                .collect();
            let mut hints = row().flex_wrap().gap(px(6.));
            for hint in PAGE_SUGGESTIONS.iter().filter(|h| !used.contains(&h.to_lowercase())) {
                let rid = id.clone();
                hints = hints.child(
                    row()
                        .id(SharedString::from(format!("hint-{hint}")))
                        .px(px(8.))
                        .py(px(2.))
                        .rounded(px(6.))
                        .text_size(px(12.))
                        .bg(p.hover)
                        .hover(move |d| d.bg(p.active))
                        .cursor_pointer()
                        .child(*hint)
                        .on_click(cx.listener(move |a, _, _, cx| a.add_report_tab(&rid, hint.to_string(), cx))),
                )
            }
            lower = lower.child(hints)
        }
        let focused = e.body.focus_handle(cx).is_focused(w);
        let empty = e.body.read(cx).source().trim().is_empty();
        let placeholder = if active == OVERVIEW {
            "Describe it in markdown: steps, expected, actual, screenshots…"
        } else {
            "Write it down: what was fixed, how it was tested, screenshots as proof…"
        };
        let account = s(&self.data["user"], "email");
        lower = lower.child(
            div()
                .relative()
                .rounded(px(10.))
                .border_1()
                .border_color(if focused { p.strong } else { p.border })
                .bg(p.surface)
                .when(empty && !focused, |d| {
                    d.child(
                        div()
                            .absolute()
                            .top(px(10.))
                            .left(px(14.))
                            .text_size(px(13.5))
                            .text_color(p.tertiary)
                            .child(placeholder),
                    )
                })
                .child(
                    BlockEditor::new(&e.body)
                        .image_source(inspector::attachments::resolve_image(self.account_api(), account))
                        .min_h(px(200.))
                        .w_full()
                        .px(px(14.))
                        .pt(px(10.))
                        .pb(px(20.))
                        .text_size(px(13.5))
                        .line_height(px(20.25)),
                ),
        );
        if active == OVERVIEW
            && let Some(note) = tidy_note
        {
            let rid = id.clone();
            lower = lower.child(
                row()
                    .gap(px(6.))
                    .child(icon("Sparkles", 12., p.tertiary))
                    .map(|d| match note {
                        new::TidyNote::Tidied { .. } => d
                            .child(meta("Tidied by AI ·", p).text_color(p.tertiary))
                            .child(
                                div()
                                    .id("tidy-undo")
                                    .text_size(px(12.))
                                    .text_color(p.secondary)
                                    .cursor_pointer()
                                    .hover(move |d| d.text_color(p.text))
                                    .child("Undo")
                                    .on_click(cx.listener(move |a, _, w, cx| a.undo_tidy(&rid, w, cx))),
                            ),
                        new::TidyNote::Raw => d.child(
                            meta("Saved as written. AI tidy-up isn't available right now.", p)
                                .text_color(p.tertiary),
                        ),
                    }),
            )
        }

        let content = col()
            .id("report-panel-body")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .px(px(20.))
            .pb(px(88.))
            .gap(px(14.))
            .child(
                Input::new(&e.title)
                    .appearance(false)
                    .px_0()
                    .text_size(px(17.))
                    .font_weight(FontWeight::SEMIBOLD),
            )
            .child(stages)
            .child(pickers)
            .when(!by_line.is_empty(), |d| {
                d.child(meta(by_line.join(" · "), p).text_color(p.tertiary))
            })
            .child(timeline(report, p))
            .child(lower);
        col()
            .size_full()
            .child(self.sheet_header(report, actions, p, cx))
            .child(content)
            .into_any_element()
    }
}
