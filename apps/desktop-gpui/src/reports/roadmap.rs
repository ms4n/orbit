//! The Roadmap: In the Works, the public board, read-only from
//! GET /api/public/reports, so the team sees exactly what visitors see.
use super::*;

impl Orbit {
    fn load_public(&mut self, force: bool, cx: &mut Context<Self>) {
        if self.reports.public_loading
            || (!force
                && self
                    .reports
                    .public_loaded
                    .is_some_and(|t| t.elapsed() < Duration::from_secs(60)))
        {
            return;
        }
        self.reports.public_loading = true;
        let api = self.account_api();
        let task = cx
            .background_executor()
            .spawn(async move { api.request("GET", "/api/public/reports", Value::Null) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |app, cx| {
                app.reports.public_loading = false;
                app.reports.public_loaded = Some(Instant::now());
                match result {
                    Ok(data) => {
                        app.reports.public = data;
                        app.reports.public_error = false
                    }
                    Err(_) => app.reports.public_error = true,
                }
                cx.notify()
            });
        })
        .detach()
    }

    pub(crate) fn roadmap(&mut self, cx: &mut Context<Self>) -> AnyElement {
        self.load_public(false, cx);
        if self.reports.public_kind.is_empty() {
            self.reports.public_kind = "bug".into()
        }
        let p = self.palette(cx);
        let kind = self.reports.public_kind.clone();
        let reports = items(&self.reports.public, "reports");
        let projects = items(&self.reports.public, "projects");
        let chosen = self.reports.public_project.clone();
        let shown: Vec<&Value> = reports
            .iter()
            .filter(|r| r["type"] == kind.as_str())
            .filter(|r| {
                chosen.as_ref().is_none_or(|name| match r["projects"].as_array() {
                    Some(list) => list.iter().any(|pr| pr["name"] == name.as_str()),
                    None => r["project"]["name"] == name.as_str(),
                })
            })
            .collect();
        let origin = self.api.origin().to_string();
        let banner = row()
            .gap(px(10.))
            .px(px(12.))
            .py(px(8.))
            .mt(px(12.))
            .rounded(px(10.))
            .bg(p.hover)
            .border_1()
            .border_color(p.border)
            .child(icon("Globe", 14., p.secondary))
            .child(
                div()
                    .flex_1()
                    .text_size(px(13.))
                    .text_color(p.secondary)
                    .child("This is what visitors see on the public page."),
            )
            .child(
                button("open-public", p)
                    .bg(p.surface)
                    .border_1()
                    .border_color(p.border)
                    .text_size(px(12.5))
                    .child("Open public page")
                    .on_click(move |_, _, cx| cx.open_url(&format!("{origin}/board"))),
            );
        let mut chips = row().gap(px(6.)).mt(px(10.)).py(px(2.));
        for t in ["bug", "feature"] {
            let on = kind == t;
            let n = reports.iter().filter(|r| r["type"] == t).count();
            chips = chips.child(
                row()
                    .id(SharedString::from(format!("public-type-{t}")))
                    .flex_none()
                    .h(px(28.))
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
                            d.bg(p.hover)
                                .text_color(p.secondary)
                                .hover(move |d| d.text_color(p.text))
                        }
                    })
                    .child(type_label(t).1)
                    .child(div().opacity(0.6).child(n.to_string()))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        a.reports.public_kind = t.into();
                        a.reports.public_open = None;
                        cx.notify()
                    })),
            )
        }
        if projects.len() > 1 {
            chips = chips.child(div().flex_none().w(px(1.)).h(px(16.)).mx(px(2.)).bg(p.border));
            for project in projects {
                let name = s(project, "name");
                let on = chosen.as_deref() == Some(name.as_str());
                let tint = p.tint(&s(project, "color"));
                let pick = name.clone();
                chips = chips.child(
                    row()
                        .id(SharedString::from(format!("public-project-{name}")))
                        .flex_none()
                        .h(px(28.))
                        .px(px(10.))
                        .gap(px(6.))
                        .rounded_full()
                        .text_size(px(12.5))
                        .font_weight(FontWeight::MEDIUM)
                        .cursor_pointer()
                        .map(|d| {
                            if on {
                                d.text_color(tint).bg(tint.opacity(0.16))
                            } else {
                                d.bg(p.hover).text_color(p.secondary)
                            }
                        })
                        .child(div().size(px(8.)).rounded_full().bg(tint))
                        .child(name)
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.reports.public_project = (!on).then(|| pick.clone());
                            cx.notify()
                        })),
                )
            }
        }
        let header = col()
            .w_full()
            .max_w(px(1180.))
            .child(
                row()
                    .gap(px(10.))
                    .child(img("orbit/logo.png").size(px(22.)))
                    .child(
                        div()
                            .text_size(px(26.))
                            .line_height(px(32.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Roadmap"),
                    ),
            )
            .child(banner)
            .child(chips);
        let body: AnyElement = if self.reports.public_loaded.is_none() {
            div()
                .py(px(56.))
                .child(meta("Loading…", p).text_color(p.tertiary))
                .into_any_element()
        } else if self.reports.public_error {
            div()
                .py(px(56.))
                .text_color(p.secondary)
                .child("Couldn’t load the board. Try again in a moment.")
                .into_any_element()
        } else {
            let cols = board::columns(&shown);
            let mut grid = row().items_start().gap(px(12.)).w_full().max_w(px(1180.));
            for (i, (_, label)) in STATUSES.iter().enumerate() {
                let column = col()
                    .flex_1()
                    .min_w(px(232.))
                    .min_h(px(160.))
                    .p(px(6.))
                    .rounded(px(16.))
                    .bg(if p.pane.a < 1. { p.hover } else { p.canvas })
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
                    let number = report["number"].as_i64().unwrap_or_default();
                    let open = self.reports.public_open == Some(number);
                    let project = report["project"].is_object().then(|| &report["project"]);
                    // Public cards: no stale cue, owners or age.
                    let mut meta_row = row()
                        .gap(px(8.))
                        .min_w_0()
                        .text_size(px(12.))
                        .text_color(p.tertiary)
                        .child(div().flex_none().child(format!("#{number}")));
                    if let Some(project) = project {
                        meta_row = meta_row.child(
                            row()
                                .min_w_0()
                                .gap(px(4.))
                                .child(div().size(px(6.)).flex_none().rounded_full().bg(p.tint(&s(project, "color"))))
                                .child(div().truncate().child(s(project, "name"))),
                        )
                    }
                    cards = cards.child(
                        col()
                            .id(SharedString::from(format!("public-{number}")))
                            .gap(px(8.))
                            .rounded(px(10.))
                            .p(px(12.))
                            .bg(p.surface)
                            .border_1()
                            .cursor_pointer()
                            .border_color(if open { p.text.opacity(0.22) } else { p.border })
                            .when(!open, |d| d.hover(move |d| d.border_color(p.strong)))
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
                                            .line_clamp(3)
                                            .child(s(report, "title")),
                                    )
                                    .children(board::priority_badge(&s(report, "priority"), p)),
                            )
                            .children(board::signals(report, false, p))
                            .child(meta_row)
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.reports.public_open = (!open).then_some(number);
                                a.reports.public_tab = None;
                                cx.notify()
                            })),
                    )
                }
                if cols[i].is_empty() {
                    cards = cards.child(
                        div()
                            .px(px(8.))
                            .py(px(24.))
                            .text_center()
                            .child(meta("Nothing here.", p).text_color(p.tertiary)),
                    )
                }
                grid = grid.child(column.child(cards))
            }
            grid.into_any_element()
        };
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
                    .id("roadmap-board")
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
