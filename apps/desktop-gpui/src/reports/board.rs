//! A kanban board of bug reports or feature requests: New, In progress,
//! Done. Drag a card to change its stage or order; click it to open it.
use super::*;

#[derive(Clone)]
pub(crate) struct DraggedReport {
    id: String,
    title: String,
    palette: Palette,
}
impl Render for DraggedReport {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let p = self.palette;
        div()
            .w(px(260.))
            .rounded(px(10.))
            .p(px(12.))
            .bg(p.menu)
            .border_1()
            .border_color(p.strong)
            .shadow_lg()
            .text_size(px(14.))
            .text_color(p.text)
            .child(self.title.clone())
    }
}

/// A rounded filter chip, as on the web board.
fn chip(id: impl Into<ElementId>, _: Palette) -> Stateful<Div> {
    row()
        .id(id)
        .flex_none()
        .h(px(28.))
        .px(px(10.))
        .gap(px(6.))
        .rounded_full()
        .text_size(px(12.5))
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
}
fn chip_off(chip: Stateful<Div>, p: Palette) -> Stateful<Div> {
    chip.bg(p.hover)
        .text_color(p.secondary)
        .hover(move |d| d.text_color(p.text))
}
pub(crate) fn amber(p: Palette) -> Hsla {
    p.orange
}
/// The warm "Needs info" tint: noticeable, never loud.
pub(crate) fn needs_info_style(d: Div, p: Palette) -> Div {
    d.text_color(amber(p).blend(p.text.opacity(0.18)))
        .bg(amber(p).opacity(0.12))
}
fn count(n: usize) -> Div {
    div().opacity(0.6).child(n.to_string())
}

/// Needs info, target and the stale cue, or nothing.
pub(crate) fn signals(report: &Value, stale: bool, p: Palette) -> Option<Div> {
    let now = chrono::Utc::now();
    let target = s(report, "target").trim().to_string();
    let days = stale.then(|| stale_days(report, now)).flatten();
    if report["needsInfo"] != true && target.is_empty() && days.is_none() {
        return None;
    }
    let pill = || {
        row()
            .flex_none()
            .h(px(18.))
            .gap(px(4.))
            .rounded_full()
            .text_size(px(11.))
            .font_weight(FontWeight::MEDIUM)
    };
    let mut out = row().flex_wrap().gap(px(6.)).min_w_0();
    if report["needsInfo"] == true {
        out = out.child(needs_info_style(
            pill()
                .px(px(6.))
                .child(icon("HelpCircle", 12., amber(p)))
                .child("Needs info"),
            p,
        ))
    }
    if !target.is_empty() {
        out = out.child(
            pill()
                .px(px(6.))
                .max_w(px(200.))
                .border_1()
                .border_color(p.border)
                .text_color(p.secondary)
                .child(icon("CalendarDays", 12., p.tertiary))
                .child(div().truncate().child(target)),
        )
    }
    if let Some(days) = days {
        out = out.child(
            pill()
                .px(px(2.))
                .text_color(amber(p).opacity(0.45).blend(p.tertiary.opacity(0.55)))
                .child(icon("Hourglass", 12., amber(p).opacity(0.7)))
                .child(format!("{days}d")),
        )
    }
    Some(out)
}

/// Owner initials, overlapping.
pub(crate) fn owner_stack(owners: &[Value], users: &[Value], size: f32, p: Palette) -> Div {
    let mut out = row();
    for (i, email) in owners.iter().take(3).enumerate() {
        let email = email.as_str().unwrap_or_default();
        let name = users
            .iter()
            .find(|u| u["email"] == email)
            .map(|u| s(u, "name"))
            .unwrap_or_default();
        out = out.child(
            div()
                .size(px(size))
                .when(i > 0, |d| d.ml(px(-6.)))
                .flex()
                .items_center()
                .justify_center()
                .rounded_full()
                .border_2()
                .border_color(p.surface)
                .bg(p.surface.blend(p.text.opacity(0.08)))
                .text_color(p.text)
                .text_size(px(size * 0.42))
                .font_weight(FontWeight::SEMIBOLD)
                .child(initials(&name, email)),
        )
    }
    if owners.len() > 3 {
        out = out.child(
            div()
                .ml(px(4.))
                .text_color(p.tertiary)
                .child(format!("+{}", owners.len() - 3)),
        )
    }
    out
}

pub(crate) fn priority_badge(priority: &str, p: Palette) -> Option<Div> {
    let tint = match priority {
        "urgent" => p.red,
        "high" => p.orange,
        _ => return None,
    };
    let mut label = priority.to_string();
    label[..1].make_ascii_uppercase();
    Some(
        div()
            .flex_none()
            .mt(px(2.))
            .px(px(6.))
            .py(px(2.))
            .rounded_full()
            .text_size(px(11.))
            .line_height(px(14.))
            .font_weight(FontWeight::MEDIUM)
            .text_color(tint)
            .bg(tint.opacity(if priority == "urgent" { 0.10 } else { 0.12 }))
            .child(label),
    )
}

/// The body of a card, shared with the public board.
pub(crate) fn card_body(
    report: &Value,
    project: Option<&Value>,
    users: &[Value],
    stale: bool,
    p: Palette,
) -> Div {
    let body = s(report, "body");
    let mut meta_row = row()
        .gap(px(8.))
        .min_w_0()
        .text_size(px(12.))
        .text_color(p.tertiary)
        .child(div().flex_none().child(match report["number"].as_i64() {
            Some(n) => format!("#{n}"),
            None => "#…".into(),
        }));
    if let Some(project) = project {
        meta_row = meta_row.child(
            row()
                .min_w_0()
                .gap(px(4.))
                .child(
                    div()
                        .size(px(6.))
                        .flex_none()
                        .rounded_full()
                        .bg(p.tint(&s(project, "color"))),
                )
                .child(div().truncate().child(s(project, "name"))),
        );
        if project["isPublic"] == true && report["hiddenFromPublic"] == true {
            meta_row = meta_row.child(icon("Lock", 12., p.tertiary))
        }
    }
    if let Some((done, total)) = checklist(&body) {
        meta_row = meta_row.child(
            row()
                .flex_none()
                .gap(px(2.))
                .child(icon("ListChecks", 12., p.tertiary))
                .child(format!("{done}/{total}")),
        )
    }
    let images = shots(&body);
    if images > 0 {
        meta_row = meta_row.child(
            row()
                .flex_none()
                .gap(px(2.))
                .child(icon("Paperclip", 12., p.tertiary))
                .child(images.to_string()),
        )
    }
    meta_row = meta_row
        .child(div().flex_1())
        .child(div().flex_none().child(ago(
            &s(report, "createdAt"),
            chrono::Utc::now(),
        )))
        .child(owner_stack(items(report, "owners"), users, 18., p));
    col()
        .gap(px(8.))
        .child(
            row()
                .items_start()
                .gap(px(8.))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .text_size(px(14.))
                        .line_height(px(20.))
                        .text_color(p.text)
                        .line_clamp(3)
                        .child(s(report, "title")),
                )
                .children(priority_badge(&s(report, "priority"), p)),
        )
        .children(signals(report, stale, p))
        .child(meta_row)
}

/// The board's three columns for one lane, each sorted by sortOrder.
pub(crate) fn columns<'a>(reports: &[&'a Value]) -> [Vec<&'a Value>; 3] {
    let mut sorted: Vec<&Value> = reports.to_vec();
    sorted.sort_by_key(|r| s(r, "sortOrder"));
    let mut out: [Vec<&Value>; 3] = Default::default();
    for r in sorted {
        if let Some(i) = STATUSES.iter().position(|(st, _)| r["status"] == *st) {
            out[i].push(r)
        }
    }
    out
}

impl Orbit {
    fn board_header(&self, kind: &str, count: usize, p: Palette, cx: &Context<Self>) -> Div {
        let (_, many) = type_label(kind);
        let origin = self.api.origin().to_string();
        let kind_new = kind.to_string();
        row()
            .justify_between()
            .gap(px(12.))
            .child(
                row()
                    .min_w_0()
                    .gap(px(10.))
                    .items_baseline()
                    .child(
                        div()
                            .truncate()
                            .text_size(px(26.))
                            .line_height(px(32.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(many),
                    )
                    .when(count > 0, |d| {
                        d.child(
                            div()
                                .text_size(px(15.))
                                .font_weight(FontWeight::MEDIUM)
                                .text_color(p.tertiary)
                                .child(count.to_string()),
                        )
                    }),
            )
            .child(
                row()
                    .flex_none()
                    .gap(px(6.))
                    .child(
                        div()
                            .id("public-board")
                            .size(px(32.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .cursor_pointer()
                            .hover(move |d| d.bg(p.hover))
                            .tooltip(|w, cx| {
                                gpui_component::tooltip::Tooltip::new(
                                    "Open In the Works, the public board",
                                )
                                .build(w, cx)
                            })
                            .child(icon("Globe", 16., p.tertiary))
                            .on_click(move |_, _, cx| cx.open_url(&format!("{origin}/board"))),
                    )
                    .child(
                        primary("new-report", p)
                            .child(icon("Plus", 14., p.surface))
                            .child("New")
                            .on_click(cx.listener(move |a, _, w, cx| {
                                a.open(Panel::NewReport(kind_new.clone()), w, cx)
                            })),
                    ),
            )
    }

    fn board_filters(
        &self,
        kind: &str,
        of_type: &[&Value],
        filter: &Value,
        p: Palette,
        cx: &Context<Self>,
    ) -> Div {
        let picked: Vec<String> = items(filter, "projects")
            .iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
        let mine = filter["mine"] == true;
        let grouped = filter["grouped"] == true;
        let needs_count = of_type.iter().filter(|r| r["needsInfo"] == true).count();
        let needs_on = filter["needsInfo"] == true && needs_count > 0;
        let filtering = mine || needs_on || !picked.is_empty();
        let mut counts = std::collections::HashMap::<String, usize>::new();
        for r in of_type {
            let key = self
                .report_project(&r["projectId"])
                .map(|p| s(p, "id"))
                .unwrap_or_else(|| NO_PROJECT.into());
            *counts.entry(key).or_default() += 1;
        }
        let set = {
            let kind = kind.to_string();
            let filter = filter.clone();
            move |key: &'static str, value: Value| {
                let kind = kind.clone();
                let mut filter = filter.clone();
                filter[key] = value;
                move |a: &mut Orbit, _: &ClickEvent, _: &mut Window, cx: &mut Context<Orbit>| {
                    a.save_report_filter(&kind, filter.clone(), cx)
                }
            }
        };
        let toggle_project = |key: String| {
            let mut next = picked.clone();
            if let Some(i) = next.iter().position(|k| *k == key) {
                next.remove(i);
            } else {
                next.push(key)
            }
            set("projects", json!(next))
        };
        let on_style = |c: Stateful<Div>| c.bg(p.text.opacity(0.06)).text_color(p.text);
        let mut out = row()
            .id("report-filters")
            .gap(px(6.))
            .mt(px(10.))
            .py(px(2.))
            .overflow_x_scroll()
            .child({
                let c = chip("all", p);
                if filtering {
                    chip_off(c, p)
                } else {
                    c.bg(p.text).text_color(p.surface)
                }
                .child("All")
                .child(count(of_type.len()))
                .on_click(cx.listener({
                    let kind = kind.to_string();
                    let filter = filter.clone();
                    move |a, _, _, cx| {
                        let mut f = filter.clone();
                        f["projects"] = json!([]);
                        f["mine"] = json!(false);
                        f["needsInfo"] = json!(false);
                        a.save_report_filter(&kind, f.clone(), cx)
                    }
                }))
            })
            .child({
                let c = chip("mine", p);
                if mine { on_style(c) } else { chip_off(c, p) }
                    .child("Assigned to me")
                    .on_click(cx.listener(set("mine", json!(!mine))))
            });
        if needs_count > 0 {
            let c = chip("needs-info", p);
            let c = if needs_on {
                c.text_color(amber(p).blend(p.text.opacity(0.18)))
                    .bg(amber(p).opacity(0.12))
            } else {
                chip_off(c, p)
            };
            out = out.child(
                c.child(icon("HelpCircle", 14., if needs_on { amber(p) } else { p.secondary }))
                    .child("Needs info")
                    .child(count(needs_count))
                    .on_click(cx.listener(set("needsInfo", json!(!needs_on)))),
            )
        }
        out = out
            .child({
                let c = chip("grouped", p);
                if grouped { on_style(c) } else { chip_off(c, p) }
                    .child(icon("Layers", 14., if grouped { p.text } else { p.secondary }))
                    .child("Group by project")
                    .on_click(cx.listener(set("grouped", json!(!grouped))))
            })
            .child(div().flex_none().w(px(1.)).h(px(16.)).mx(px(2.)).bg(p.border));
        for project in self.report_projects() {
            let id = s(project, "id");
            let on = picked.contains(&id);
            let n = counts.get(&id).copied().unwrap_or(0);
            if !on && n == 0 {
                continue;
            }
            let tint = p.tint(&s(project, "color"));
            let c = chip(SharedString::from(format!("project-{id}")), p);
            out = out.child(
                if on {
                    c.text_color(tint).bg(tint.opacity(0.16))
                } else {
                    chip_off(c, p)
                }
                .child(div().size(px(8.)).rounded_full().bg(tint))
                .child(s(project, "name"))
                .when(project["isPublic"] == true, |d| {
                    d.child(icon("Globe", 12., p.secondary).opacity(0.6))
                })
                .child(count(n))
                .on_click(cx.listener(toggle_project(id))),
            )
        }
        let none = counts.get(NO_PROJECT).copied().unwrap_or(0);
        if none > 0 {
            let on = picked.iter().any(|k| k == NO_PROJECT);
            let c = chip("no-project", p);
            out = out.child(
                if on {
                    c.bg(p.active).text_color(p.text).border_1().border_color(p.strong)
                } else {
                    chip_off(c, p)
                }
                .child("No project")
                .child(count(none))
                .on_click(cx.listener(toggle_project(NO_PROJECT.into()))),
            )
        }
        div().child(out)
    }

    /// Moves a dragged card into a column, before `before` or at the end.
    fn drop_report(
        &mut self,
        drag: &DraggedReport,
        lane: Option<Option<String>>,
        status: &str,
        before: Option<String>,
        column: Vec<(String, String)>,
        cx: &mut Context<Self>,
    ) {
        // A report still on its way to the server can't move yet.
        if before.as_deref() == Some(drag.id.as_str()) || drag.id.starts_with("local-") {
            return;
        }
        let Some(report) = self.report(&drag.id).cloned() else {
            return;
        };
        let ids: Vec<&(String, String)> = column.iter().filter(|(id, _)| *id != drag.id).collect();
        let at = before
            .and_then(|b| ids.iter().position(|(id, _)| *id == b))
            .unwrap_or(ids.len());
        let previous = at.checked_sub(1).map(|i| ids[i].1.as_str()).unwrap_or("");
        let next = ids.get(at).map(|(_, o)| o.as_str()).unwrap_or("");
        let mut patch = json!({"sortOrder": views::midpoint(previous, next)});
        if report["status"] != status {
            patch["status"] = json!(status)
        }
        if let Some(project) = lane {
            let current = self.report_project(&report["projectId"]).map(|p| s(p, "id"));
            if current != project {
                patch["project"] = json!(project)
            }
        }
        if patch.get("status").is_none()
            && patch.get("project").is_none()
            && column.iter().position(|(id, _)| *id == drag.id) == Some(at)
        {
            return;
        }
        self.update_report(&drag.id, patch, cx)
    }

    pub(crate) fn report_board(&mut self, kind: &str, cx: &mut Context<Self>) -> AnyElement {
        self.load_reports(false, cx);
        let p = self.palette(cx);
        let me = s(&self.data["user"], "email");
        let filter = self.report_filter(kind);
        let picked: Vec<String> = items(&filter, "projects")
            .iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
        let grouped = filter["grouped"] == true;
        let of_type: Vec<&Value> = self.reports().iter().filter(|r| r["type"] == kind).collect();
        let needs_on =
            filter["needsInfo"] == true && of_type.iter().any(|r| r["needsInfo"] == true);
        let filtering = filter["mine"] == true || needs_on || !picked.is_empty();
        let lane_of = |r: &Value| {
            self.report_project(&r["projectId"])
                .map(|p| s(p, "id"))
                .unwrap_or_else(|| NO_PROJECT.into())
        };
        let shown: Vec<&Value> = of_type
            .iter()
            .copied()
            .filter(|r| {
                (filter["mine"] != true || items(r, "owners").iter().any(|o| *o == me.as_str()))
                    && (!needs_on || r["needsInfo"] == true)
                    && (picked.is_empty() || picked.contains(&lane_of(r)))
            })
            .collect();
        let users = items(&self.reports.data, "users");
        // Lanes: one per project when grouped (in project order), else one.
        let mut lanes: Vec<(Option<Value>, String)> = vec![];
        if grouped {
            for project in self.report_projects() {
                let id = s(project, "id");
                if picked.is_empty() || picked.contains(&id) {
                    lanes.push((Some(project.clone()), id))
                }
            }
            if (picked.is_empty() || picked.iter().any(|k| k == NO_PROJECT))
                && (shown.iter().any(|r| lane_of(r) == NO_PROJECT) || lanes.is_empty())
            {
                lanes.push((None, NO_PROJECT.into()))
            }
        } else {
            lanes.push((None, String::new()))
        }
        let (one, _) = type_label(kind);
        let mut body = col().w_full().max_w(px(1180.)).gap(px(if grouped { 24. } else { 0. }));
        if let Some(error) = &self.reports.error
            && of_type.is_empty()
        {
            body = body.child(
                div()
                    .py(px(56.))
                    .text_center()
                    .text_color(p.secondary)
                    .child(error.clone()),
            )
        } else if self.reports.loaded.is_none() {
            body = body.child(
                div()
                    .py(px(56.))
                    .text_center()
                    .child(meta("Loading…", p).text_color(p.tertiary)),
            )
        } else {
            for (project, key) in &lanes {
                let in_lane: Vec<&Value> = shown
                    .iter()
                    .copied()
                    .filter(|r| !grouped || lane_of(r) == *key)
                    .collect();
                let cols = columns(&in_lane);
                let mut lane = col();
                if grouped {
                    let total: usize = cols.iter().map(Vec::len).sum();
                    lane = lane.child(
                        row()
                            .gap(px(8.))
                            .mb(px(10.))
                            .px(px(4.))
                            .when_some(project.as_ref(), |d, pr| {
                                d.child(div().size(px(8.)).rounded_full().bg(p.tint(&s(pr, "color"))))
                            })
                            .child(
                                div()
                                    .text_size(px(13.))
                                    .font_weight(FontWeight::SEMIBOLD)
                                    .child(
                                        project
                                            .as_ref()
                                            .map(|pr| s(pr, "name"))
                                            .unwrap_or_else(|| "No project".into()),
                                    ),
                            )
                            .child(meta(total.to_string(), p).text_color(p.tertiary)),
                    )
                }
                let target_lane: Option<Option<String>> = grouped.then(|| {
                    (key != NO_PROJECT).then(|| key.clone())
                });
                let mut grid = row().items_start().gap(px(12.)).w_full();
                for (i, (status, label)) in STATUSES.iter().enumerate() {
                    let order: Vec<(String, String)> = cols[i]
                        .iter()
                        .map(|r| (s(r, "id"), s(r, "sortOrder")))
                        .collect();
                    let mut column = col()
                        .id(SharedString::from(format!("col-{key}-{status}")))
                        .flex_1()
                        .min_w(px(232.))
                        .min_h(px(if grouped { 88. } else { 160. }))
                        .p(px(6.))
                        .rounded(px(16.))
                        .bg(if p.pane.a < 1. { p.hover } else { p.canvas })
                        .border_1()
                        .border_color(transparent_black())
                        .drag_over::<DraggedReport>(move |d, _, _, _| d.border_color(p.text.opacity(0.6)))
                        .on_drop(cx.listener({
                            let lane = target_lane.clone();
                            let order = order.clone();
                            move |a, drag: &DraggedReport, _, cx| {
                                a.drop_report(drag, lane.clone(), status, None, order.clone(), cx)
                            }
                        }))
                        .child(
                            row()
                                .justify_between()
                                .px(px(8.))
                                .pt(px(2.))
                                .pb(px(8.))
                                .child(
                                    div()
                                        .text_size(px(12.))
                                        .font_weight(FontWeight::SEMIBOLD)
                                        .text_color(p.secondary)
                                        .child(*label),
                                )
                                .child(meta(cols[i].len().to_string(), p).text_color(p.tertiary)),
                        );
                    let mut cards = col().gap(px(8.));
                    for report in &cols[i] {
                        let id = s(report, "id");
                        let selected = self.reports.open.as_deref() == Some(id.as_str());
                        let project = (!grouped)
                            .then(|| self.report_project(&report["projectId"]))
                            .flatten();
                        let drag = DraggedReport {
                            id: id.clone(),
                            title: s(report, "title"),
                            palette: p,
                        };
                        cards = cards.child(
                            div()
                                .id(SharedString::from(format!("report-{id}")))
                                .rounded(px(10.))
                                .p(px(12.))
                                .bg(p.surface)
                                .border_1()
                                .cursor_pointer()
                                .border_color(if selected { p.text.opacity(0.22) } else { p.border })
                                .when(!selected, |d| d.hover(move |d| d.border_color(p.strong)))
                                .child(card_body(report, project, users, true, p))
                                .on_drag(drag, |drag, _, _, cx| cx.new(|_| drag.clone()))
                                .drag_over::<DraggedReport>(move |d, _, _, _| d.border_color(p.text.opacity(0.6)))
                                .on_drop(cx.listener({
                                    let lane = target_lane.clone();
                                    let order = order.clone();
                                    let before = id.clone();
                                    move |a, drag: &DraggedReport, _, cx| {
                                        cx.stop_propagation();
                                        a.drop_report(
                                            drag,
                                            lane.clone(),
                                            status,
                                            Some(before.clone()),
                                            order.clone(),
                                            cx,
                                        )
                                    }
                                }))
                                .on_click(cx.listener(move |a, _, _, cx| {
                                    a.reports.open = Some(id.clone());
                                    cx.notify()
                                })),
                        )
                    }
                    if cols[i].is_empty() {
                        let text = if grouped || *status != "new" {
                            "Drag cards here.".to_string()
                        } else if filtering {
                            "Nothing new here.".to_string()
                        } else {
                            format!("New {}s land here.", one.to_lowercase())
                        };
                        cards = cards.child(
                            div()
                                .px(px(8.))
                                .py(px(if grouped { 12. } else { 24. }))
                                .text_center()
                                .child(meta(text, p).text_color(p.tertiary)),
                        )
                    }
                    column = column.child(cards);
                    grid = grid.child(column)
                }
                lane = lane.child(grid);
                body = body.child(lane)
            }
            if grouped && self.report_projects().is_empty() {
                body = body.child(
                    div().text_center().child(
                        meta(
                            "No projects yet. Add one from a report’s project pill, or in Settings, Reports.",
                            p,
                        )
                        .text_color(p.tertiary),
                    ),
                )
            }
        }
        let header = col()
            .w_full()
            .max_w(px(1180.))
            .child(self.board_header(kind, of_type.len(), p, cx))
            .when(
                !self.report_projects().is_empty() || !of_type.is_empty(),
                |d| d.child(self.board_filters(kind, &of_type, &filter, p, cx)),
            );
        col()
            .size_full()
            .overflow_hidden()
            .bg(p.pane)
            .text_color(p.text)
            .rounded(px(12.))
            .border_1()
            .border_color(p.border)
            .shadow_xs()
            .child(
                col()
                    .flex_none()
                    .items_center()
                    .px(px(24.))
                    .pt(px(22.))
                    .pb(px(14.))
                    .child(header),
            )
            .child(
                col()
                    .id("report-board")
                    .flex_1()
                    .min_h_0()
                    .items_center()
                    .overflow_y_scroll()
                    .px(px(24.))
                    .pb(px(64.))
                    .child(body),
            )
            .into_any_element()
    }
}
