//! Filing a report by hand, laid out like Quick Capture (the web app's
//! NewReportDialog). Reports start private; in a public project the Public
//! chip shows it on In the Works.
use super::*;
use gpui_component::input::{Textarea, TextareaState};

impl Orbit {
    pub(crate) fn report_details(
        &self,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) -> Entity<TextareaState> {
        cx.new(|cx| {
            TextareaState::new(w, cx)
                .rows(4)
                .placeholder("Details in markdown (optional). You can add screenshots after saving.")
        })
    }

    pub(crate) fn create_report(&mut self, kind: &str, w: &mut Window, cx: &mut Context<Self>) {
        let title = self.value(cx).trim().to_string();
        if title.is_empty() || self.dialog.saving {
            return;
        }
        let body = self
            .dialog
            .details
            .as_ref()
            .map(|d| d.read(cx).value().trim().to_string())
            .unwrap_or_default();
        let project = self.dialog.project.clone();
        let public = project
            .as_ref()
            .and_then(|id| self.report_projects().iter().find(|p| p["id"] == *id))
            .is_some_and(|p| p["isPublic"] == true);
        let input = json!({
            "type": kind, "title": title, "body": body, "project": project,
            "hiddenFromPublic": !(public && self.dialog.confirm),
        });
        self.dialog.saving = true;
        self.dialog.error = None;
        cx.notify();
        let api = self.account_api();
        let session = self.dialog.opened;
        let task = cx
            .background_executor()
            .spawn(async move { api.request("POST", "/api/v1/reports", input) });
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await;
            let _ = this.update_in(cx, |app, w, cx| {
                let current = app.dialog.opened == session;
                match result {
                    Ok(value) => {
                        let report = value["report"].clone();
                        if report.is_object() {
                            if let Some(rs) = app.reports.data["reports"].as_array_mut() {
                                rs.push(report.clone())
                            } else {
                                app.reports.data["reports"] = json!([report.clone()])
                            }
                            app.reports.open = Some(s(&report, "id"));
                        }
                        if current {
                            app.close(w, cx)
                        }
                        app.load_reports(true, cx)
                    }
                    Err(e) if current => {
                        app.dialog.saving = false;
                        app.dialog.error = Some(format!("{e:#}"));
                    }
                    Err(e) => app.toast(format!("Couldn’t save the report · {e:#}"), cx),
                }
                cx.notify()
            });
        })
        .detach()
    }

    pub(crate) fn new_report_panel(&self, kind: &str, p: Palette, cx: &Context<Self>) -> Div {
        let (one, _) = type_label(kind);
        let project = self
            .dialog
            .project
            .as_ref()
            .and_then(|id| self.report_projects().iter().find(|p| p["id"] == *id));
        let public = project.is_some_and(|p| p["isPublic"] == true);
        let on = self.dialog.confirm;
        let can_save = !self.value(cx).trim().is_empty() && !self.dialog.saving;
        let mut top = col()
            .gap_2()
            .px_4()
            .pt_4()
            .pb_3()
            .child(
                self.field()
                    .appearance(false)
                    .text_size(px(15.))
                    .px_0(),
            );
        if let Some(details) = &self.dialog.details {
            top = top.child(
                Textarea::new(details)
                    .appearance(false)
                    .text_size(px(13.5))
                    .text_color(p.secondary)
                    .px_0(),
            )
        }
        if let Some(error) = &self.dialog.error {
            top = top.child(meta(error.clone(), p).text_color(p.red))
        }
        let mut picker = col().relative().child(
            button("report-project", p)
                .bg(p.hover)
                .hover(move |d| d.bg(p.active))
                .max_w(px(160.))
                .text_size(px(12.))
                .font_weight(FontWeight::MEDIUM)
                .when_some(project, |d, pr| {
                    d.child(div().size(px(8.)).rounded_full().bg(p.tint(&s(pr, "color"))))
                })
                .child(
                    div().truncate().child(
                        project
                            .map(|pr| s(pr, "name"))
                            .unwrap_or_else(|| "No project".into()),
                    ),
                )
                .child(icon("ChevronDown", 12., p.tertiary))
                .on_click(cx.listener(|a, _, _, cx| {
                    a.dialog.picker = !a.dialog.picker;
                    cx.notify()
                })),
        );
        if self.dialog.picker {
            let mut list = col()
                .id("report-project-list")
                .w(px(210.))
                .max_h(px(280.))
                .overflow_y_scroll()
                .p(px(4.))
                .bg(p.menu)
                .border_1()
                .border_color(p.strong)
                .rounded(px(10.))
                .shadow_lg()
                .occlude();
            let none = json!({"id":null,"name":"No project","color":""});
            for pr in std::iter::once(&none).chain(self.report_projects()) {
                let id = pr["id"].as_str().map(str::to_owned);
                let color = s(pr, "color");
                let chosen = self.dialog.project == id;
                list = list.child(
                    row()
                        .id(SharedString::from(format!(
                            "pick-{}",
                            id.clone().unwrap_or_else(|| "none".into())
                        )))
                        .gap_2()
                        .px_2()
                        .py(px(6.))
                        .rounded(px(7.))
                        .text_size(px(13.))
                        .cursor_pointer()
                        .hover(move |d| d.bg(p.hover))
                        .child(if color.is_empty() {
                            div().size(px(8.))
                        } else {
                            div().size(px(8.)).rounded_full().bg(p.tint(&color))
                        })
                        .child(div().flex_1().truncate().child(s(pr, "name")))
                        .when(chosen, |d| d.child(icon("Check", 14., p.secondary)))
                        .on_click(cx.listener(move |a, _, w, cx| {
                            a.dialog.project = id.clone();
                            a.dialog.picker = false;
                            if let Some(input) = &a.dialog.input {
                                input.update(cx, |i, cx| i.focus(w, cx))
                            }
                            cx.notify()
                        })),
                )
            }
            picker = picker.child(
                div().absolute().bottom_full().mb(px(4.)).left_0().child(
                    deferred(anchored().snap_to_window_with_margin(px(8.)).child(list))
                        .with_priority(6),
                ),
            )
        }
        let footer = row()
            .justify_between()
            .gap_3()
            .px_4()
            .py(px(10.))
            .border_t_1()
            .border_color(p.border)
            .child(
                row()
                    .flex_1()
                    .min_w_0()
                    .gap_3()
                    .child(picker)
                    .when(public, |d| d.child(public_chip(on, p).on_click(cx.listener(
                        move |a, _, _, cx| {
                            a.dialog.confirm = !on;
                            cx.notify()
                        },
                    ))))
                    .child(meta("↵ Save", p)),
            )
            .child(
                primary("add-report", p)
                    .when(!can_save, |d| d.opacity(0.4))
                    .child(format!("Add {one}"))
                    .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
            );
        col().child(top).child(footer)
    }
}

/// Public or Private, as a chip beside the pickers. Only a person flips it.
pub(crate) fn public_chip(on: bool, p: Palette) -> Stateful<Div> {
    row()
        .id("public-chip")
        .flex_none()
        .h(px(24.))
        .pl(px(8.))
        .pr(px(8.))
        .gap(px(6.))
        .rounded_full()
        .border_1()
        .text_size(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
        .map(|d| {
            if on {
                d.border_color(transparent_black())
                    .bg(p.text.opacity(0.06))
                    .text_color(p.text)
            } else {
                d.border_color(p.border)
                    .bg(p.surface)
                    .text_color(p.secondary)
                    .hover(move |d| d.text_color(p.text).border_color(p.strong))
            }
        })
        .child(icon("Globe", 12., if on { p.text } else { p.secondary }))
        .child(if on { "Public" } else { "Private" })
}
