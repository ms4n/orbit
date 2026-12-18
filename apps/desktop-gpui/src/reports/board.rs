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
    projects: &[&Value],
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
    if let Some(project) = projects.first() {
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
                .child(div().truncate().child(s(project, "name")))
                .when(projects.len() > 1, |d| {
                    d.child(div().flex_none().child(format!("+{}", projects.len() - 1)))
                }),
        );
        if projects.iter().any(|pr| pr["isPublic"] == true) && report["hiddenFromPublic"] == true {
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
        let list = |key: &str| -> Vec<String> {
            items(filter, key)
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        };
        let picked = list("projects");
        let teams = self.report_teams();
        let picked_teams = if teams.is_empty() { vec![] } else { list("teams") };
        let mine = filter["mine"] == true;
        let me = s(&self.data["user"], "email");
        let in_teams = !my_teams(teams, &me).is_empty();
        let my_teams_on = filter["myTeams"] == true && in_teams;
        let grouped = filter["grouped"] == true;
        let needs_count = of_type.iter().filter(|r| r["needsInfo"] == true).count();
        let needs_on = filter["needsInfo"] == true && needs_count > 0;
        let filtering =
            mine || my_teams_on || needs_on || !picked.is_empty() || !picked_teams.is_empty();
        let known: Vec<String> = self.report_projects().iter().map(|p| s(p, "id")).collect();
        let known_teams: Vec<String> = teams.iter().map(|t| s(t, "id")).collect();
        let mut counts = std::collections::HashMap::<String, usize>::new();
        let mut team_counts = std::collections::HashMap::<String, usize>::new();
        for r in of_type {
            for key in project_keys(r, &known) {
                *counts.entry(key).or_default() += 1;
            }
            for key in team_keys(r, &known_teams) {
                *team_counts.entry(key).or_default() += 1;
            }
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
        let toggle = |field: &'static str, from: &[String], key: String| {
            let mut next = from.to_vec();
            if let Some(i) = next.iter().position(|k| *k == key) {
                next.remove(i);
            } else {
                next.push(key)
            }
            set(field, json!(next))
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
                        f["teams"] = json!([]);
                        f["mine"] = json!(false);
                        f["myTeams"] = json!(false);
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
        if in_teams {
            let c = chip("my-teams", p);
            out = out.child(
                if my_teams_on { on_style(c) } else { chip_off(c, p) }
                    .child("My teams")
                    .on_click(cx.listener(set("myTeams", json!(!my_teams_on)))),
            )
        }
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
        let divider = || div().flex_none().w(px(1.)).h(px(16.)).mx(px(2.)).bg(p.border);
        out = out
            .child({
                let c = chip("grouped", p);
                if grouped { on_style(c) } else { chip_off(c, p) }
                    .child(icon("Layers", 14., if grouped { p.text } else { p.secondary }))
                    .child("Group by project")
                    .on_click(cx.listener(set("grouped", json!(!grouped))))
            })
            .child(divider());
        // Projects, then teams: the same chips, one per value plus None.
        type Group<'a, 'b> = (
            &'static str,
            &'a [Value],
            &'b [String],
            &'b std::collections::HashMap<String, usize>,
            &'static str,
        );
        let groups: [Group<'_, '_>; 2] = [
            ("projects", self.report_projects(), &picked, &counts, "No project"),
            ("teams", teams, &picked_teams, &team_counts, "No team"),
        ];
        for (field, values, chosen, counts, none_label) in groups {
            if field == "teams" {
                if teams.is_empty() {
                    break;
                }
                out = out.child(divider())
            }
            for value in values {
                let id = s(value, "id");
                let on = chosen.contains(&id);
                let n = counts.get(&id).copied().unwrap_or(0);
                if !on && n == 0 {
                    continue;
                }
                let tint = p.tint(&s(value, "color"));
                let c = chip(SharedString::from(format!("{field}-{id}")), p);
                out = out.child(
                    if on {
                        c.text_color(tint).bg(tint.opacity(0.16))
                    } else {
                        chip_off(c, p)
                    }
                    .child(div().size(px(8.)).rounded_full().bg(tint))
                    .child(s(value, "name"))
                    .when(value["isPublic"] == true, |d| {
                        d.child(icon("Globe", 12., p.secondary).opacity(0.6))
                    })
                    .child(count(n))
                    .on_click(cx.listener(toggle(field, chosen, id))),
                )
            }
            let none = counts.get(NO_PROJECT).copied().unwrap_or(0);
            if none > 0 {
                let on = chosen.iter().any(|k| k == NO_PROJECT);
                let c = chip(SharedString::from(format!("no-{field}")), p);
                out = out.child(
                    if on {
                        c.bg(p.active).text_color(p.text).border_1().border_color(p.strong)
                    } else {
                        chip_off(c, p)
                    }
                    .child(none_label)
                    .child(count(none))
                    .on_click(cx.listener(toggle(field, chosen, NO_PROJECT.into()))),
                )
            }
        }
        div().child(out)
    }

    /// Moves a dragged card into a column, before `before` or at the end. Only
    /// the stage and order change: a report shows in every lane of its projects.
    fn drop_report(
        &mut self,
        drag: &DraggedReport,
        lane: Option<&str>,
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
        if !self.can_edit_report(&report) {
            return;
        }
        // A lane of a project the report isn't tagged with takes no drop.
        let known: Vec<String> = self.report_projects().iter().map(|p| s(p, "id")).collect();
        if !drop_allowed(&report, lane, &known) {
            return;
        }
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
        if patch.get("status").is_none()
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
        let list = |key: &str| -> Vec<String> {
            items(&filter, key)
                .iter()
                .filter_map(|v| v.as_str().map(str::to_owned))
                .collect()
        };
        let picked = list("projects");
        let teams = self.report_teams();
        let picked_teams = if teams.is_empty() { vec![] } else { list("teams") };
        let mine_teams = my_teams(teams, &me);
        let grouped = filter["grouped"] == true;
        let of_type: Vec<&Value> = self.reports().iter().filter(|r| r["type"] == kind).collect();
        let needs_on =
            filter["needsInfo"] == true && of_type.iter().any(|r| r["needsInfo"] == true);
        let my_teams_on = filter["myTeams"] == true && !mine_teams.is_empty();
        let known: Vec<String> = self.report_projects().iter().map(|p| s(p, "id")).collect();
        let known_teams: Vec<String> = teams.iter().map(|t| s(t, "id")).collect();
        let board_filter = BoardFilter {
            me: &me,
            mine: filter["mine"] == true,
            my_teams: my_teams_on.then_some(mine_teams.as_slice()),
            needs_info: needs_on,
            projects: &picked,
            teams: &picked_teams,
            known_projects: &known,
            known_teams: &known_teams,
        };
        let filtering = board_filter.mine
            || my_teams_on
            || needs_on
            || !picked.is_empty()
            || !picked_teams.is_empty();
        let shown: Vec<&Value> = of_type.iter().copied().filter(|r| board_filter.shows(r)).collect();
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
                && (shown.iter().any(|r| project_keys(r, &known).iter().any(|k| k == NO_PROJECT))
                    || lanes.is_empty())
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
                    .filter(|r| !grouped || project_keys(r, &known).contains(key))
                    .collect();
                let cols = columns(&in_lane);
                // Neighbours for sortOrder come from this lane's own columns.
                let lane_key: Option<String> = grouped.then(|| key.clone());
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
                            let order = order.clone();
                            let lane = lane_key.clone();
                            move |a, drag: &DraggedReport, _, cx| {
                                a.drop_report(drag, lane.as_deref(), status, None, order.clone(), cx)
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
                        let projects = if grouped { vec![] } else { self.projects_of(report) };
                        let drag = DraggedReport {
                            id: id.clone(),
                            title: s(report, "title"),
                            palette: p,
                        };
                        let editable = self.can_edit_report(report);
                        let card = div()
                            .id(SharedString::from(format!("report-{key}-{id}")))
                            .rounded(px(10.))
                            .p(px(12.))
                            .bg(p.surface)
                            .border_1()
                            .cursor_pointer()
                            .border_color(if selected { p.text.opacity(0.22) } else { p.border })
                            .when(!selected, |d| d.hover(move |d| d.border_color(p.strong)))
                            .child(card_body(report, &projects, users, true, p))
                            .when(editable, |d| {
                                d.on_drag(drag, |drag, _, _, cx| cx.new(|_| drag.clone()))
                            })
                            .drag_over::<DraggedReport>(move |d, _, _, _| d.border_color(p.text.opacity(0.6)))
                            .on_drop(cx.listener({
                                let order = order.clone();
                                let before = id.clone();
                                let lane = lane_key.clone();
                                move |a, drag: &DraggedReport, _, cx| {
                                    cx.stop_propagation();
                                    a.drop_report(
                                        drag,
                                        lane.as_deref(),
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
                            }));
                        cards = cards.child(card)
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

    /// Multi-team workspace Kanban board (`team:<slug>`): adapts to the team's
    /// `boardMode` (`engineering`, `general`, `all`) and respects cross-team
    /// public read-only permissions.
    pub(crate) fn team_board(&mut self, slug: &str, cx: &mut Context<Self>) -> AnyElement {
        self.load_reports(false, cx);
        let p = self.palette(cx);
        let Some(team) = self.team_by_ref(slug).cloned() else {
            return col()
                .size_full()
                .items_center()
                .justify_center()
                .bg(p.pane)
                .rounded(px(12.))
                .border_1()
                .border_color(p.border)
                .child(meta(
                    if self.reports.loaded.is_none() {
                        "Loading team..."
                    } else {
                        "Team not found or not visible."
                    },
                    p,
                ))
                .into_any_element();
        };

        let tid = s(&team, "id");
        let team_slug = s(&team, "slug");
        let team_name = s(&team, "name");
        let team_color = p.tint(&s(&team, "color"));
        let board_mode = s(&team, "boardMode");
        let is_public = team["isPublic"] == true;
        let me = s(&self.data["user"], "email");
        let is_member = self.viewer_is_super_admin() || my_teams(self.report_teams(), &me).contains(&tid);

        let filter_key = format!("team:{tid}");
        let filter = self.report_filter(&filter_key);
        let picked_type = filter["type"].as_str().unwrap_or("all").to_string();
        let picked_project = filter["project"].as_str().map(str::to_owned);
        let mine = filter["mine"] == true;
        let needs_on = filter["needsInfo"] == true;

        let all_projects = self.report_projects().to_vec();
        let team_projects: Vec<&Value> = all_projects
            .iter()
            .filter(|pr| pr["teamId"].is_null() || pr["teamId"] == tid.as_str())
            .collect();

        let in_team: Vec<&Value> = self
            .reports()
            .iter()
            .filter(|r| effective_team_ids(r, &all_projects).iter().any(|t| t == &tid))
            .collect();

        let allowed_types: Vec<(&str, &str)> = match board_mode.as_str() {
            "general" => vec![],
            "engineering" => vec![("all", "All"), ("bug", "Bugs"), ("feature", "Features")],
            _ => vec![("all", "All"), ("bug", "Bugs"), ("feature", "Features"), ("task", "Work")],
        };
        let active_type = if board_mode == "general" {
            "all".to_string()
        } else if allowed_types.iter().any(|(k, _)| *k == picked_type.as_str()) {
            picked_type
        } else {
            "all".to_string()
        };

        let shown: Vec<&Value> = in_team
            .iter()
            .copied()
            .filter(|r| active_type == "all" || r["type"] == active_type.as_str())
            .filter(|r| !mine || items(r, "owners").iter().any(|o| o.as_str().is_some_and(|e| e.eq_ignore_ascii_case(&me))))
            .filter(|r| !needs_on || r["needsInfo"] == true)
            .filter(|r| {
                picked_project
                    .as_ref()
                    .is_none_or(|pid| project_ids(r).iter().any(|id| id == pid))
            })
            .collect();

        let new_kind = match board_mode.as_str() {
            "engineering" => "bug",
            _ => "task",
        };
        let origin = self.api.origin().to_string();
        let pub_url = format!("{origin}/board?team={team_slug}");
        let copy_url = pub_url.clone();

        let top_row = row()
            .justify_between()
            .gap(px(12.))
            .child(
                row()
                    .min_w_0()
                    .gap(px(10.))
                    .items_center()
                    .child(div().size(px(12.)).rounded_full().bg(team_color))
                    .child(
                        div()
                            .truncate()
                            .text_size(px(24.))
                            .line_height(px(30.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(team_name),
                    )
                    .child(
                        div()
                            .text_size(px(15.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(p.tertiary)
                            .child(shown.len().to_string()),
                    )
                    .when(is_public && !is_member, |d| {
                        d.child(
                            row()
                                .gap(px(4.))
                                .px(px(8.))
                                .h(px(22.))
                                .rounded_full()
                                .bg(p.hover)
                                .text_size(px(11.5))
                                .text_color(p.secondary)
                                .child(icon("Globe", 12., p.secondary))
                                .child("Public · Read-only"),
                        )
                    }),
            )
            .child(
                row()
                    .flex_none()
                    .gap(px(6.))
                    .when(is_public, |d| {
                        d.child(
                            button("team-copy-public", p)
                                .bg(p.surface)
                                .border_1()
                                .border_color(p.border)
                                .text_size(px(12.5))
                                .child(icon("Link", 14., p.secondary))
                                .child("Copy board link")
                                .on_click(cx.listener(move |a, _, _, cx| {
                                    cx.write_to_clipboard(ClipboardItem::new_string(copy_url.clone()));
                                    a.toast("Public team board link copied", cx)
                                })),
                        )
                        .child(
                            div()
                                .id("team-open-public")
                                .size(px(32.))
                                .flex()
                                .items_center()
                                .justify_center()
                                .rounded_full()
                                .cursor_pointer()
                                .hover(move |d| d.bg(p.hover))
                                .child(icon("Globe", 16., p.tertiary))
                                .on_click(move |_, _, cx| cx.open_url(&pub_url)),
                        )
                    })
                    .when(is_member, |d| {
                        let k = new_kind.to_string();
                        d.child(
                            primary("team-new-item", p)
                                .child(icon("Plus", 14., p.surface))
                                .child("New")
                                .on_click(cx.listener(move |a, _, w, cx| {
                                    a.open(Panel::NewReport(k.clone()), w, cx)
                                })),
                        )
                    }),
            );

        // Compact single filter strip tailored to this team's boardMode
        let mut strip = row().gap(px(6.)).mt(px(10.)).py(px(2.)).flex_wrap();
        for (t_val, t_lbl) in &allowed_types {
            let on = active_type == *t_val;
            let fk = filter_key.clone();
            let mut next = filter.clone();
            next["type"] = json!(t_val);
            let c = chip(SharedString::from(format!("ttype-{t_val}")), p);
            strip = strip.child(
                if on {
                    c.bg(p.text).text_color(p.surface)
                } else {
                    chip_off(c, p)
                }
                .child(*t_lbl)
                .on_click(cx.listener(move |a, _, _, cx| a.save_report_filter(&fk, next.clone(), cx))),
            );
        }
        {
            let fk = filter_key.clone();
            let mut next = filter.clone();
            next["mine"] = json!(!mine);
            let c = chip("tmine", p);
            strip = strip.child(
                if mine {
                    c.bg(p.text.opacity(0.08)).text_color(p.text)
                } else {
                    chip_off(c, p)
                }
                .child("Assigned to me")
                .on_click(cx.listener(move |a, _, _, cx| a.save_report_filter(&fk, next.clone(), cx))),
            );
        }
        let needs_count = in_team.iter().filter(|r| r["needsInfo"] == true).count();
        if needs_count > 0 {
            let fk = filter_key.clone();
            let mut next = filter.clone();
            next["needsInfo"] = json!(!needs_on);
            let c = chip("tneeds", p);
            strip = strip.child(
                if needs_on {
                    c.text_color(amber(p)).bg(amber(p).opacity(0.12))
                } else {
                    chip_off(c, p)
                }
                .child("Needs info")
                .child(count(needs_count))
                .on_click(cx.listener(move |a, _, _, cx| a.save_report_filter(&fk, next.clone(), cx))),
            );
        }
        if !team_projects.is_empty() {
            strip = strip.child(div().flex_none().w(px(1.)).h(px(16.)).mx(px(2.)).bg(p.border));
            for pr in &team_projects {
                let pid = s(pr, "id");
                let on = picked_project.as_deref() == Some(pid.as_str());
                let tint = p.tint(&s(pr, "color"));
                let fk = filter_key.clone();
                let mut next = filter.clone();
                next["project"] = if on { Value::Null } else { json!(pid.clone()) };
                let c = chip(SharedString::from(format!("tproj-{pid}")), p);
                strip = strip.child(
                    if on {
                        c.text_color(tint).bg(tint.opacity(0.16))
                    } else {
                        chip_off(c, p)
                    }
                    .child(div().size(px(8.)).rounded_full().bg(tint))
                    .child(s(pr, "name"))
                    .on_click(cx.listener(move |a, _, _, cx| a.save_report_filter(&fk, next.clone(), cx))),
                );
            }
        }

        self.render_simple_kanban("team-board", col().w_full().max_w(px(1180.)).child(top_row).child(strip), &shown, p, cx)
    }

    /// Unified `My Work` Kanban board: items assigned to the current user across all visible teams.
    pub(crate) fn my_work_board(&mut self, cx: &mut Context<Self>) -> AnyElement {
        self.load_reports(false, cx);
        let p = self.palette(cx);
        let me = s(&self.data["user"], "email");
        let mine: Vec<&Value> = self
            .reports()
            .iter()
            .filter(|r| {
                items(r, "owners")
                    .iter()
                    .any(|o| o.as_str().is_some_and(|e| e.eq_ignore_ascii_case(&me)))
            })
            .collect();
        let header = row()
            .w_full()
            .max_w(px(1180.))
            .justify_between()
            .child(
                row()
                    .gap(px(10.))
                    .items_baseline()
                    .child(
                        div()
                            .text_size(px(24.))
                            .line_height(px(30.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("My Work"),
                    )
                    .child(
                        div()
                            .text_size(px(15.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(p.tertiary)
                            .child(mine.len().to_string()),
                    ),
            );
        self.render_simple_kanban("my-work-board", header, &mine, p, cx)
    }

    /// Shared 3-column Kanban renderer for `team_board` and `my_work_board`.
    fn render_simple_kanban(
        &self,
        scroll_id: &'static str,
        header: Div,
        shown: &[&Value],
        p: Palette,
        cx: &Context<Self>,
    ) -> AnyElement {
        let users = items(&self.reports.data, "users");
        let cols = columns(shown);
        let mut grid = row().items_start().gap(px(12.)).w_full().max_w(px(1180.));
        for (i, (status, label)) in STATUSES.iter().enumerate() {
            let order: Vec<(String, String)> = cols[i].iter().map(|r| (s(r, "id"), s(r, "sortOrder"))).collect();
            let mut column = col()
                .id(SharedString::from(format!("{scroll_id}-col-{status}")))
                .flex_1()
                .min_w(px(232.))
                .min_h(px(160.))
                .p(px(6.))
                .rounded(px(16.))
                .bg(if p.pane.a < 1. { p.hover } else { p.canvas })
                .border_1()
                .border_color(transparent_black())
                .drag_over::<DraggedReport>(move |d, _, _, _| d.border_color(p.text.opacity(0.6)))
                .on_drop(cx.listener({
                    let order = order.clone();
                    move |a, drag: &DraggedReport, _, cx| {
                        a.drop_report(drag, None, status, None, order.clone(), cx)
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
                let editable = self.can_edit_report(report);
                let projects = self.projects_of(report);
                let drag = DraggedReport {
                    id: id.clone(),
                    title: s(report, "title"),
                    palette: p,
                };
                cards = cards.child(
                    div()
                        .id(SharedString::from(format!("{scroll_id}-card-{id}")))
                        .rounded(px(10.))
                        .p(px(12.))
                        .bg(p.surface)
                        .border_1()
                        .cursor_pointer()
                        .border_color(if selected { p.text.opacity(0.22) } else { p.border })
                        .when(!selected, |d| d.hover(move |d| d.border_color(p.strong)))
                        .child(card_body(report, &projects, users, true, p))
                        .when(editable, |d| {
                            d.on_drag(drag, |drag, _, _, cx| cx.new(|_| drag.clone()))
                        })
                        .drag_over::<DraggedReport>(move |d, _, _, _| d.border_color(p.text.opacity(0.6)))
                        .on_drop(cx.listener({
                            let order = order.clone();
                            let before = id.clone();
                            move |a, drag: &DraggedReport, _, cx| {
                                cx.stop_propagation();
                                a.drop_report(drag, None, status, Some(before.clone()), order.clone(), cx)
                            }
                        }))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.reports.open = Some(id.clone());
                            cx.notify()
                        })),
                );
            }
            if cols[i].is_empty() {
                cards = cards.child(
                    div()
                        .px(px(8.))
                        .py(px(24.))
                        .text_center()
                        .child(meta("Nothing here.", p).text_color(p.tertiary)),
                );
            }
            column = column.child(cards);
            grid = grid.child(column);
        }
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
                    .id(scroll_id)
                    .flex_1()
                    .min_h_0()
                    .items_center()
                    .overflow_y_scroll()
                    .px(px(24.))
                    .pb(px(64.))
                    .child(grid),
            )
            .into_any_element()
    }
}
