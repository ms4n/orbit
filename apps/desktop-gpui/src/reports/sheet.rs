//! The wide report sheet that slides over a board from the right, as in the
//! web app's ReportSheet: read-only for the Roadmap, editable for the team's
//! own boards.
use super::*;
use inspector::attachments::resolve_image;
use markdown_editor::{BlockEditor, BlockEditorState};

/// "15 Dec 2026, 7:42 PM IST"
pub fn ist(iso: &str) -> String {
    let Some(at) = parse_time(iso) else {
        return String::new();
    };
    let india = chrono::FixedOffset::east_opt(5 * 3600 + 1800).unwrap();
    format!(
        "{} IST",
        at.with_timezone(&india).format("%-d %b %Y, %-I:%M %p")
    )
}

/// Stages and when they happened; the stored timeline, else what is known.
pub fn timeline_events(report: &Value) -> Vec<(String, String)> {
    let events: Vec<(String, String)> = items(report, "timeline")
        .iter()
        .map(|e| (s(e, "status"), s(e, "at")))
        .collect();
    if !events.is_empty() {
        return events;
    }
    let mut out = vec![("new".to_string(), s(report, "createdAt"))];
    if report["status"] != "new" && report["statusChangedAt"].is_string() {
        out.push((s(report, "status"), s(report, "statusChangedAt")))
    }
    out
}

fn timeline_label(index: usize, status: &str, previous: Option<&str>, kind: &str) -> &'static str {
    if index == 0 {
        return if kind == "bug" { "Reported" } else { "Requested" };
    }
    match status {
        "new" => "Moved back to New",
        "in_progress" if previous == Some("done") => "Reopened",
        "in_progress" => "Moved to In progress",
        _ => "Done",
    }
}

pub(crate) fn timeline(report: &Value, p: Palette) -> Div {
    let kind = s(report, "type");
    let events = timeline_events(report);
    let mut out = col().gap(px(8.));
    for (i, (status, at)) in events.iter().enumerate() {
        let dot = match status.as_str() {
            "in_progress" => p.text,
            "done" => p.green,
            _ => p.tertiary,
        };
        let previous = i.checked_sub(1).map(|j| events[j].0.as_str());
        out = out.child(
            row()
                .items_start()
                .gap(px(10.))
                .pl(px(2.))
                .child(div().mt(px(5.)).size(px(9.)).flex_none().rounded_full().bg(dot))
                .child(
                    row()
                        .flex_wrap()
                        .gap(px(8.))
                        .text_size(px(12.5))
                        .child(
                            div()
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(p.text)
                                .child(timeline_label(i, status, previous, &kind)),
                        )
                        .child(div().text_color(p.tertiary).child(ist(at))),
                ),
        )
    }
    out
}

/// A small badge for a stage, as on the public report.
fn stage_badge(status: &str, p: Palette) -> Div {
    let (tint, bg) = match status {
        "done" => (p.green, p.green.opacity(0.12)),
        "in_progress" => (p.text, p.text.opacity(0.06)),
        _ => (p.secondary, p.hover),
    };
    let label = STATUSES
        .iter()
        .find(|(s, _)| *s == status)
        .map(|(_, l)| *l)
        .unwrap_or("New");
    div()
        .px(px(6.))
        .py(px(2.))
        .rounded_full()
        .text_size(px(11.))
        .line_height(px(14.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(tint)
        .bg(bg)
        .child(label)
}

pub(crate) fn sheet_button(id: impl Into<ElementId>, p: Palette) -> Stateful<Div> {
    div()
        .id(id)
        .size(px(28.))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(7.))
        .cursor_pointer()
        .hover(move |d| d.bg(p.hover))
}

impl Orbit {
    /// Closes the sheet, saving any edits first.
    pub(crate) fn close_report_sheet(&mut self, cx: &mut Context<Self>) {
        if let Some(id) = self.reports.editor.as_ref().map(|e| e.id.clone()) {
            self.flush_report(cx);
            self.save_report_title(&id, cx);
        }
        self.reports.editor = None;
        self.reports.open = None;
        self.reports.public_open = None;
        cx.notify()
    }

    /// A read-only Markdown view, kept while the same text shows.
    pub(crate) fn reader(
        &mut self,
        key: String,
        markdown: &str,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<BlockEditorState> {
        if let Some((k, md, view)) = &self.reports.reader
            && *k == key
            && md == markdown
        {
            return view.clone();
        }
        let view = cx.new(|cx| {
            let mut state = BlockEditorState::new(window, cx).with_source(markdown);
            state.set_readonly(true, cx);
            state
        });
        self.reports.reader = Some((key, markdown.to_string(), view.clone()));
        view
    }

    pub(crate) fn markdown_block(&self, view: &Entity<BlockEditorState>) -> BlockEditor {
        let account = s(&self.data["user"], "email");
        BlockEditor::new(view)
            .image_source(resolve_image(self.account_api(), account))
            .w_full()
            .text_size(px(13.5))
            .line_height(px(20.25))
    }

    /// The sheet over the board, when a report is open.
    pub(crate) fn report_overlay(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<AnyElement> {
        let p = self.palette(cx);
        let content = if self.route == "roadmap" {
            let number = self.reports.public_open?;
            let report = items(&self.reports.public, "reports")
                .iter()
                .find(|r| r["number"] == number)?
                .clone();
            self.public_report(&report, p, window, cx)
        } else {
            // A new report opens once the server has numbered it.
            let id = self.reports.open.clone().filter(|id| !id.starts_with("local-"))?;
            let report = self.report(&id)?.clone();
            if self.can_edit_report(&report) {
                self.report_panel(&report, p, window, cx)
            } else {
                self.public_report(&report, p, window, cx)
            }
        };
        let width = (f32::from(window.viewport_size().width) - 16.).min(900.);
        Some(
            deferred(
                div()
                    .absolute()
                    .inset_0()
                    .occlude()
                    .bg(p.scrim)
                    .on_mouse_down(
                        MouseButton::Left,
                        cx.listener(|a, _, _, cx| {
                            a.close_report_sheet(cx)
                        }),
                    )
                    .child(
                        col()
                            .id("report-sheet")
                            .absolute()
                            .right(px(8.))
                            .top(px(8.))
                            .bottom(px(8.))
                            .w(px(width))
                            .bg(Hsla { a: 0.97, ..p.panel })
                            .text_color(p.text)
                            .rounded(px(12.))
                            .border_1()
                            .border_color(p.border)
                            .shadow_xl()
                            .overflow_hidden()
                            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
                            .child(content),
                    ),
            )
            .with_priority(3)
            .into_any_element(),
        )
    }

    pub(crate) fn sheet_header(&self, report: &Value, actions: Div, p: Palette, cx: &Context<Self>) -> Div {
        row()
            .flex_none()
            .justify_between()
            .gap(px(8.))
            .pl(px(20.))
            .pr(px(10.))
            .pt(px(10.))
            .pb(px(4.))
            .child(
                row()
                    .min_w_0()
                    .gap(px(6.))
                    .text_size(px(13.))
                    .text_color(p.tertiary)
                    .child(format!("#{}", report["number"]))
                    .child("·")
                    .child(div().truncate().child(type_label(&s(report, "type")).0)),
            )
            .child(
                actions.child(
                    sheet_button("close-report", p)
                        .child(icon("X", 16., p.secondary))
                        .on_click(cx.listener(|a, _, _, cx| {
                            a.close_report_sheet(cx)
                        })),
                ),
            )
    }

    /// A report on In the Works: what visitors see, read-only.
    fn public_report(
        &mut self,
        report: &Value,
        p: Palette,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> AnyElement {
        let pages = items(report, "pages");
        let pinned = s(report, "pinnedPageId");
        // Public tabs: the pinned one first, Overview only when not pinned away.
        let mut tabs: Vec<(String, String, String)> = vec![];
        if let Some(page) = pages.iter().find(|g| g["id"] == pinned.as_str()) {
            tabs.push((s(page, "id"), s(page, "title"), s(page, "body")))
        }
        tabs.push(("overview".into(), "Overview".into(), s(report, "body")));
        for page in pages.iter().filter(|g| g["id"] != pinned.as_str()) {
            tabs.push((s(page, "id"), s(page, "title"), s(page, "body")))
        }
        let active = self
            .reports
            .public_tab
            .clone()
            .filter(|t| tabs.iter().any(|(id, _, _)| id == t))
            .unwrap_or_else(|| tabs[0].0.clone());
        let (_, _, body) = tabs.iter().find(|(id, _, _)| *id == active).cloned().unwrap();
        let mut signals = row()
            .flex_wrap()
            .gap(px(6.))
            .text_size(px(12.))
            .text_color(p.tertiary)
            .child(stage_badge(&s(report, "status"), p));
        if self.route != "roadmap" {
            signals = signals.child(
                row()
                    .gap(px(4.))
                    .px(px(7.))
                    .py(px(2.))
                    .rounded_full()
                    .bg(p.hover)
                    .text_size(px(11.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(p.secondary)
                    .child(icon("Globe", 11., p.secondary))
                    .child("Read-only · Public team"),
            );
        }
        let priority = s(report, "priority");
        if !priority.is_empty() {
            let mut label = priority.clone();
            label[..1].make_ascii_uppercase();
            let tint = match priority.as_str() {
                "urgent" => Some(p.red),
                "high" => Some(p.orange),
                _ => None,
            };
            signals = signals.child(
                div()
                    .px(px(6.))
                    .py(px(2.))
                    .rounded_full()
                    .text_size(px(11.))
                    .font_weight(FontWeight::MEDIUM)
                    .text_color(tint.unwrap_or(p.secondary))
                    .bg(tint.map(|t| t.opacity(0.12)).unwrap_or(p.hover))
                    .child(label),
            )
        }
        if let Some(more) = board::signals(report, false, p) {
            signals = signals.child(more)
        }
        if report["project"].is_object() {
            let project = &report["project"];
            signals = signals.child(
                row()
                    .gap(px(4.))
                    .child(div().size(px(6.)).rounded_full().bg(p.tint(&s(project, "color"))))
                    .child(s(project, "name")),
            )
        }
        let mut content = col()
            .id("public-report-body")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .px(px(20.))
            .pb(px(40.))
            .gap(px(12.))
            .child(
                div()
                    .text_size(px(17.))
                    .line_height(px(23.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(s(report, "title")),
            )
            .child(signals)
            .child(timeline(report, p));
        let mut lower = col().gap(px(8.)).pt(px(10.)).border_t_1().border_color(p.border);
        if tabs.len() > 1 {
            let mut strip = row().flex_wrap().gap(px(6.));
            for (id, title, _) in &tabs {
                let on = *id == active;
                let pick = id.clone();
                strip = strip.child(
                    row()
                        .id(SharedString::from(format!("public-tab-{id}")))
                        .h(px(26.))
                        .px(px(10.))
                        .gap(px(6.))
                        .rounded_full()
                        .text_size(px(12.5))
                        .font_weight(FontWeight::MEDIUM)
                        .cursor_pointer()
                        .map(|d| {
                            if on {
                                d.bg(p.text).text_color(p.surface)
                            } else {
                                d.bg(p.hover).text_color(p.secondary)
                            }
                        })
                        .when(*id == pinned, |d| d.child(icon("Pin", 12., if on { p.surface } else { p.tertiary })))
                        .child(title.clone())
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.reports.public_tab = Some(pick.clone());
                            cx.notify()
                        })),
                )
            }
            lower = lower.child(strip)
        }
        if body.trim().is_empty() {
            lower = lower.child(
                meta(if tabs.len() > 1 { "Nothing written yet." } else { "No details." }, p)
                    .text_color(p.tertiary)
                    .pt(px(4.)),
            )
        } else {
            let view = self.reader(format!("public:{}:{active}", report["number"]), &body, window, cx);
            lower = lower.child(self.markdown_block(&view))
        }
        content = content.child(lower);
        let number = report["number"].as_i64().unwrap_or_default();
        let origin = self.api.origin().to_string();
        let actions = row().gap(px(4.)).child(
            sheet_button("copy-public-link", p)
                .child(icon("Copy", 16., p.secondary))
                .tooltip(|w, cx| gpui_component::tooltip::Tooltip::new("Copy link").build(w, cx))
                .on_click(cx.listener(move |a, _, _, cx| {
                    cx.write_to_clipboard(ClipboardItem::new_string(format!("{origin}/r/{number}")));
                    a.toast("Link copied", cx)
                })),
        );
        col()
            .size_full()
            .child(self.sheet_header(report, actions, p, cx))
            .child(content)
            .into_any_element()
    }
}
