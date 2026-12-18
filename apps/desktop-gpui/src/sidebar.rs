use super::*;
pub const NAV: [(&str, &str, &str, &str); 5] = [
    ("inbox", "Inbox", "Inbox", "#007AFF"),
    ("today", "Today", "SunMedium", "#FF9500"),
    ("upcoming", "Upcoming", "Calendar", "#FF3B30"),
    ("waiting", "Waiting", "Clock", "#AF52DE"),
    ("all", "All", "Layers", "#5856D6"),
];
impl Orbit {
    fn nav_row(
        &self,
        route: String,
        label: String,
        glyph: AnyElement,
        count: usize,
        p: Palette,
        cx: &Context<Self>,
    ) -> Stateful<Div> {
        let active = self.route == route;
        button(SharedString::from(format!("route-{route}")), p)
            .w_full()
            .flex_none()
            .h(px(30.))
            .justify_start()
            .gap(px(10.))
            .px(px(10.))
            .text_size(px(13.5))
            .font_weight(FontWeight(450.))
            .rounded(px(8.))
            .when(active, |d| d.bg(p.active))
            .child(glyph)
            .child(div().min_w_0().flex_1().truncate().child(label))
            .when(count > 0, |d| {
                d.child(meta(count.to_string(), p).text_color(p.tertiary))
            })
            .on_click(cx.listener(move |a, _, w, cx| {
                a.focus.focus(w, cx);
                a.navigate(route.clone(), cx)
            }))
    }
    fn group_heading(
        &self,
        title: &'static str,
        panel: Panel,
        p: Palette,
        cx: &Context<Self>,
    ) -> Div {
        row()
            .justify_between()
            .pl(px(10.))
            .pr(px(11.))
            .h(px(30.))
            .flex_none()
            .child(
                meta(title, p)
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(p.secondary),
            )
            .child(
                button(title, p)
                    .px(px(6.))
                    .child(icon("Plus", 14., p.secondary))
                    .on_click(cx.listener(move |a, _, w, cx| a.open(panel.clone(), w, cx))),
            )
    }
    pub fn sidebar(&self, p: Palette, cx: &Context<Self>) -> Div {
        let mut nav = col()
            .id("sidebar-scroll")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .gap(px(2.))
            .child(
                row()
                    .flex_none()
                    .pl(px(8.))
                    .h(px(32.))
                    .gap(px(8.))
                    .mb(px(14.))
                    .child(img("orbit/logo.png").size(px(20.)))
                    .child(
                        div()
                            .flex_1()
                            .font_weight(FontWeight::SEMIBOLD)
                            .child("Orbit"),
                    )
                    .child(
                        button("capture", p)
                            .bg(p.surface)
                            .border_1()
                            .border_color(p.border)
                            .px(px(6.))
                            .gap(px(4.))
                            .child(icon("Plus", 14., p.secondary))
                            .child(meta("N", p).text_size(px(11.)))
                            .on_click(cx.listener(|a, _, w, cx| a.capture(None, w, cx))),
                    )
                    .child(
                        button("collapse-side", p)
                            .px(px(5.))
                            .child(icon("PanelLeft", 16., p.secondary))
                            .on_click(cx.listener(|a, _, _, cx| a.toggle_sidebar(cx))),
                    ),
            )
            .child(
                button("search", p)
                    .flex_none()
                    .w_full()
                    .mb(px(14.))
                    .h(px(32.))
                    .px(px(10.))
                    .text_color(p.tertiary)
                    .border_1()
                    .border_color(p.border)
                    .bg(p.surface)
                    .child(icon("Search", 14., p.tertiary))
                    .child(div().flex_1().child("Search…"))
                    .child(
                        meta(
                            if cfg!(target_os = "macos") {
                                "⌘K"
                            } else {
                                "Ctrl K"
                            },
                            p,
                        )
                        .text_size(px(11.))
                        .rounded(px(4.))
                        .px_1()
                        .bg(p.hover),
                    )
                    .on_click(cx.listener(|a, _, w, cx| a.open(Panel::Search, w, cx))),
            );
        for (route, label, name, hex) in NAV {
            nav = nav.child(self.nav_row(
                route.into(),
                label.into(),
                icon(name, 16., p.tint(hex)).into_any_element(),
                views::route_count(&self.data, route),
                p,
                cx,
            ));
        }
        nav = nav.child(
            self.group_heading("Smart Views", Panel::Smart, p, cx)
                .mt(px(13.)),
        );
        for v in items(&self.data, "savedViews")
            .iter()
            .filter(|v| v["pinned"] == true)
        {
            let id = s(v, "id");
            nav = nav.child(
                self.nav_row(
                    format!("saved-view:{id}"),
                    s(v, "name"),
                    icon("Filter", 14., p.tint(&s(v, "color"))).into_any_element(),
                    0,
                    p,
                    cx,
                )
                .on_mouse_down(
                    MouseButton::Right,
                    cx.listener(move |a, _, w, cx| a.open(Panel::RemoveView(id.clone()), w, cx)),
                ),
            );
        }
        let teams = self.report_teams();
        let is_super_admin = self.viewer_is_super_admin();
        let viewer_email = s(&self.data["user"], "email").to_lowercase();
        let my_team_ids = crate::reports::my_teams(teams, &viewer_email);
        let (primary_teams, public_others): (Vec<&serde_json::Value>, Vec<&serde_json::Value>) =
            if is_super_admin {
                (teams.iter().collect(), Vec::new())
            } else {
                let mut mine = Vec::new();
                let mut pub_others = Vec::new();
                for t in teams {
                    let tid = s(t, "id");
                    if my_team_ids.iter().any(|id| id == &tid) {
                        mine.push(t);
                    } else if t["isPublic"] == true {
                        pub_others.push(t);
                    }
                }
                (mine, pub_others)
            };
        let show_teams_heading = if is_super_admin {
            teams.len() > 1
        } else {
            primary_teams.len() >= 2 || (primary_teams.len() == 1 && !public_others.is_empty())
        };
        let teams_heading = if !is_super_admin && !public_others.is_empty() {
            "Your teams"
        } else {
            "Teams"
        };

        nav = nav.child(
            self.nav_row(
                "my-work".into(),
                "My Work".into(),
                icon("UserCheck", 16., p.blue).into_any_element(),
                self.my_work_count(),
                p,
                cx,
            )
            .mt(px(13.)),
        );
        if show_teams_heading {
            nav = nav.child(
                row()
                    .pl(px(10.))
                    .h(px(30.))
                    .mt(px(8.))
                    .flex_none()
                    .child(
                        meta(teams_heading, p)
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.secondary),
                    ),
            );
        }
        for team in primary_teams {
            let tid = s(team, "id");
            let slug = s(team, "slug");
            let key = if slug.is_empty() { tid.clone() } else { slug };
            let name = s(team, "name");
            let tint = p.tint(&s(team, "color"));
            let dot = div().size(px(10.)).rounded_full().bg(tint);
            let count = self.active_team_count(&tid);
            nav = nav.child(self.nav_row(
                format!("team:{key}"),
                name,
                dot.into_any_element(),
                count,
                p,
                cx,
            ));
        }
        if !public_others.is_empty() {
            nav = nav.child(
                row()
                    .pl(px(10.))
                    .h(px(30.))
                    .mt(px(8.))
                    .flex_none()
                    .child(
                        meta("Public teams", p)
                            .font_weight(FontWeight::SEMIBOLD)
                            .text_color(p.secondary),
                    ),
            );
            for team in public_others {
                let tid = s(team, "id");
                let slug = s(team, "slug");
                let key = if slug.is_empty() { tid.clone() } else { slug };
                let name = s(team, "name");
                let tint = p.tint(&s(team, "color"));
                let count = self.active_team_count(&tid);
                nav = nav.child(self.nav_row(
                    format!("team:{key}"),
                    name,
                    icon("Globe", 14., tint).into_any_element(),
                    count,
                    p,
                    cx,
                ));
            }
        }
        nav = nav.child(
            row()
                .pl(px(10.))
                .h(px(30.))
                .mt(px(13.))
                .flex_none()
                .child(
                    meta("Boards", p)
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(p.secondary),
                ),
        );
        for (route, label, name, tint, count) in [
            ("reports:bug", "Bug Reports", "Bug", p.red, self.new_reports("bug")),
            (
                "reports:feature",
                "Feature Requests",
                "Lightbulb",
                p.tint("#FFCC00"),
                self.new_reports("feature"),
            ),
            ("reports:task", "Work", "Briefcase", p.green, self.new_reports("task")),
            ("roadmap", "Public Board", "Globe", p.blue, 0),
        ] {
            nav = nav.child(self.nav_row(
                route.into(),
                label.into(),
                icon(name, 16., tint).into_any_element(),
                count,
                p,
                cx,
            ));
        }
        nav = nav.child(
            self.group_heading("Projects", Panel::Project(None), p, cx)
                .mt(px(13.)),
        );
        let mut counts = std::collections::HashMap::new();
        for task in items(&self.data, "tasks") {
            if task["parentTaskId"].is_null()
                && task["completedAt"].is_null()
                && task["deletedAt"].is_null()
                && let Some(id) = task["projectId"].as_str()
            {
                *counts.entry(id).or_insert(0usize) += 1;
            }
        }
        for project in items(&self.data, "projects") {
            let id = s(project, "id");
            let menu = id.clone();
            let route = format!("project:{id}");
            let count = counts.get(id.as_str()).copied().unwrap_or_default();
            let dot = div()
                .size(px(10.))
                .rounded_full()
                .bg(p.tint(&s(project, "color")));
            nav = nav.child(
                row()
                    .group("project")
                    .relative()
                    .flex_none()
                    .child(
                        self.nav_row(
                            route,
                            s(project, "name"),
                            dot.into_any_element(),
                            count,
                            p,
                            cx,
                        )
                        .on_mouse_down(
                            MouseButton::Right,
                            cx.listener(move |a, _, w, cx| a.project_menu(&id, w, cx)),
                        ),
                    )
                    .child(
                        button(SharedString::from(format!("menu-{menu}")), p)
                            .absolute()
                            .right(px(5.))
                            .w(px(24.))
                            .h(px(23.))
                            .px_0()
                            .invisible()
                            .group_hover("project", move |d| d.visible().bg(p.canvas))
                            .child(icon("MoreHorizontal", 14., p.secondary))
                            .on_click(cx.listener(move |a, _, w, cx| a.project_menu(&menu, w, cx))),
                    ),
            );
        }
        let user = &self.data["user"];
        let label = user["name"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| user["email"].as_str().unwrap_or("Orbit"))
            .to_owned();
        let my_team_names: Vec<String> = teams
            .iter()
            .filter(|t| my_team_ids.iter().any(|id| id == &s(t, "id")))
            .map(|t| s(t, "name"))
            .collect();
        let profile_subtitle = if is_super_admin {
            if my_team_names.is_empty() {
                "Super admin".to_owned()
            } else if my_team_names.len() <= 2 {
                format!("Super admin · {}", my_team_names.join(", "))
            } else {
                format!("Super admin · {} +{}", my_team_names[0], my_team_names.len() - 1)
            }
        } else if !my_team_names.is_empty() {
            if my_team_names.len() <= 2 {
                my_team_names.join(", ")
            } else {
                format!("{} +{}", my_team_names[0], my_team_names.len() - 1)
            }
        } else {
            s(user, "email")
        };
        let theme = match self.prefs["theme"].as_str() {
            Some("light") => "Sun",
            Some("dark") => "Moon",
            _ => "Monitor",
        };
        col()
            .w(px(240.))
            .h_full()
            .py(px(12.))
            .px(px(10.))
            .bg(p.sidebar)
            .rounded(px(12.))
            .child(nav)
            .child(
                col()
                    .pt(px(8.))
                    .border_t_1()
                    .border_color(p.border)
                    .child(
                        self.nav_row(
                            "trash".into(),
                            "Trash".into(),
                            icon("Trash2", 14., p.secondary).into_any_element(),
                            0,
                            p,
                            cx,
                        )
                        .text_size(px(12.))
                        .text_color(p.secondary),
                    )
                    .child(
                        row()
                            .gap_1()
                            .pt_1()
                            .child(
                                button("profile", p)
                                    .flex_1()
                                    .min_w_0()
                                    .h(px(36.))
                                    .justify_start()
                                    .gap_2()
                                    .child(self.avatar(user, 24.))
                                    .child(
                                        col()
                                            .min_w_0()
                                            .flex_1()
                                            .child(
                                                div().truncate().line_height(px(15.)).child(label),
                                            )
                                            .child(
                                                meta(profile_subtitle, p)
                                                    .truncate()
                                                    .text_size(px(11.))
                                                    .line_height(px(14.))
                                                    .text_color(p.tertiary),
                                            ),
                                    )
                                    .on_click(
                                        cx.listener(|a, _, w, cx| a.open(Panel::Profile, w, cx)),
                                    ),
                            )
                            .child(
                                button("theme", p)
                                    .child(icon(theme, 14., p.secondary))
                                    .on_click(cx.listener(|a, _, w, cx| a.cycle_theme(w, cx))),
                            ),
                    ),
            )
    }
}
