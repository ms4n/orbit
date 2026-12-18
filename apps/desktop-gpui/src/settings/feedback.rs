//! Settings > Reports and Settings > Passkeys, as in the web app's
//! ReportsSettings and PasskeySettings.
use super::*;
use gpui_component::input::{Input, InputEvent, InputState};

pub const REPORTS_TAB: usize = 5;
pub const PASSKEYS_TAB: usize = 6;

/// The fields these tabs type into.
pub(crate) struct Fields {
    project: Entity<InputState>,
    team: Entity<InputState>,
    team_name: Entity<InputState>,
    key: Entity<InputState>,
    webhook: Entity<InputState>,
    rename: Entity<InputState>,
}

/// "15 Dec 2026, 7:42 PM IST"
fn ist(iso: &str) -> String {
    crate::reports::ist(iso)
}

fn section(title: &'static str, note: Option<&'static str>, p: Palette) -> Div {
    col()
        .gap(px(2.))
        .child(
            div()
                .text_size(px(11.))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.tertiary)
                .child(title.to_uppercase()),
        )
        .when_some(note, |d, n| d.child(meta(n, p).text_color(p.tertiary)))
}

fn mono(text: String, p: Palette) -> Div {
    div()
        .font_family("Menlo")
        .text_size(px(11.5))
        .text_color(p.secondary)
        .child(text)
}

fn field(input: &Entity<InputState>, p: Palette) -> Div {
    div()
        .flex_1()
        .h(px(30.))
        .px(px(10.))
        .flex()
        .items_center()
        .rounded(px(8.))
        .border_1()
        .border_color(p.border)
        .bg(p.surface)
        .child(Input::new(input).appearance(false).px_0().text_size(px(13.)))
}

impl Orbit {
    pub(crate) fn feedback_fields(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let mut make = |hint: &'static str, on_enter: fn(&mut Orbit, &mut Window, &mut Context<Orbit>)| {
            let input = cx.new(|cx| InputState::new(w, cx).placeholder(hint));
            cx.subscribe_in(&input, w, move |a, _, ev: &InputEvent, w, cx| match ev {
                InputEvent::PressEnter { .. } => on_enter(a, w, cx),
                InputEvent::Change => cx.notify(),
                _ => {}
            })
            .detach();
            input
        };
        let project = make("New project (e.g. Storefront, Admin app)", |a, w, cx| a.add_report_project(w, cx));
        let team = make("New team (e.g. Design, Mobile)", |a, w, cx| a.add_report_team(w, cx));
        let team_name = make("Team name", |a, _, cx| a.rename_report_team(cx));
        let key = make("Key name (e.g. Team bot)", |a, w, cx| a.make_report_key(w, cx));
        let webhook = make("https://your-service.example.com/orbit", |a, _, cx| a.save_webhook(false, cx));
        let rename = make("Passkey name", |a, w, cx| a.rename_passkey(w, cx));
        self.dialog.feedback = Some(Fields { project, team, team_name, key, webhook, rename });
    }

    /// One call for these tabs; `then` sees the answer if the dialog is still open.
    fn feedback_call(
        &mut self,
        method: &'static str,
        path: String,
        body: Value,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Orbit, anyhow::Result<Value>, &mut Context<Orbit>) + 'static,
    ) {
        let api = self.account_api();
        let session = self.dialog.opened;
        let task = cx
            .background_executor()
            .spawn(async move { api.request(method, &path, body) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |a, cx| {
                if a.dialog.opened == session {
                    then(a, result, cx);
                    cx.notify()
                }
            });
        })
        .detach()
    }

    pub(crate) fn load_feedback_tab(&mut self, index: usize, w: &mut Window, cx: &mut Context<Self>) {
        if self.dialog.feedback.is_none() {
            self.feedback_fields(w, cx)
        }
        self.dialog.error = None;
        if index == REPORTS_TAB {
            self.load_reports(true, cx);
            // Only the owner may read these: anyone else gets no webhook section.
            let api = self.account_api();
            let session = self.dialog.opened;
            let task = cx.background_executor().spawn(async move {
                api.request("GET", "/api/v1/reports/settings", Value::Null)
            });
            cx.spawn_in(w, async move |this, cx| {
                let result = task.await;
                let _ = this.update_in(cx, |a, w, cx| {
                    if a.dialog.opened != session || a.dialog.tab != REPORTS_TAB {
                        return;
                    }
                    let mut content = json!({"owner": result.is_ok()});
                    if let Ok(settings) = result {
                        if let Some(f) = &a.dialog.feedback {
                            let url = s(&settings, "webhookUrl");
                            f.webhook.update(cx, |i, cx| i.set_value(url, w, cx));
                        }
                        content["settings"] = settings;
                    }
                    a.dialog.content = content;
                    cx.notify()
                });
            })
            .detach();
        } else if index == PASSKEYS_TAB {
            self.feedback_call("GET", "/auth/config".into(), Value::Null, cx, |a, r, cx| {
                let on = r.as_ref().is_ok_and(|c| c["passkeys"] == true);
                if a.dialog.tab != PASSKEYS_TAB {
                    return;
                }
                a.dialog.content = json!({"enabled": on, "loaded": !on});
                if on {
                    a.load_passkeys(cx)
                }
            });
        }
    }

    fn load_passkeys(&mut self, cx: &mut Context<Self>) {
        self.feedback_call("GET", "/api/v1/passkeys".into(), Value::Null, cx, |a, r, _| {
            if a.dialog.tab != PASSKEYS_TAB {
                return;
            }
            match r {
                Ok(v) => {
                    a.dialog.content["passkeys"] = v["passkeys"].clone();
                    a.dialog.content["loaded"] = json!(true);
                }
                Err(e) => a.dialog.error = Some(format!("{e:#}")),
            }
        })
    }

    fn add_report_project(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(f) = &self.dialog.feedback else { return };
        let input = f.project.clone();
        let name = input.read(cx).value().trim().to_string();
        if name.is_empty() {
            return;
        }
        let used: Vec<String> = self.report_projects().iter().map(|p| s(p, "color").to_uppercase()).collect();
        let color = COLORS[..9]
            .iter()
            .find(|c| !used.contains(&c.to_string()))
            .unwrap_or(&COLORS[used.len() % 9]);
        input.update(cx, |i, cx| i.set_value("", w, cx));
        self.dialog.error = None;
        self.feedback_call(
            "POST",
            "/api/v1/reports/projects".into(),
            json!({"name":name,"color":color}),
            cx,
            |a, r, cx| match r {
                Ok(_) => a.load_reports(true, cx),
                Err(e) => a.dialog.error = Some(format!("{e:#}")),
            },
        )
    }

    fn add_report_team(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(f) = &self.dialog.feedback else { return };
        let input = f.team.clone();
        let name = input.read(cx).value().trim().to_string();
        if name.is_empty() || self.dialog.content["owner"] != true {
            return;
        }
        let used: Vec<String> = self.report_teams().iter().map(|t| s(t, "color").to_uppercase()).collect();
        let color = COLORS[..9]
            .iter()
            .find(|c| !used.contains(&c.to_string()))
            .unwrap_or(&COLORS[used.len() % 9]);
        input.update(cx, |i, cx| i.set_value("", w, cx));
        self.dialog.error = None;
        self.feedback_call(
            "POST",
            "/api/v1/reports/teams".into(),
            json!({"name":name,"color":color,"members":[]}),
            cx,
            |a, r, cx| match r {
                Ok(_) => a.load_reports(true, cx),
                Err(e) => a.dialog.error = Some(format!("{e:#}")),
            },
        )
    }

    /// Changes a team here at once, then on the server.
    fn update_report_team(&mut self, id: &str, patch: Value, cx: &mut Context<Self>) {
        if let Some(team) = self.reports.teams.as_mut().and_then(|ts| ts.iter_mut().find(|t| t["id"] == id))
            && let Some(map) = patch.as_object()
        {
            for (key, value) in map {
                team[key] = value.clone()
            }
        }
        cx.notify();
        // One write at a time per team and field, so the last click wins.
        let field = patch.as_object().and_then(|m| m.keys().next().cloned()).unwrap_or_default();
        self.serial_patch(
            format!("team:{id}:{field}"),
            format!("/api/v1/reports/teams/{id}"),
            patch,
            |a, r, cx| {
                if let Err(e) = r {
                    a.dialog.error = Some(format!("{e:#}"))
                }
                a.load_reports(true, cx)
            },
            cx,
        )
    }

    /// Opens a team's editor, or closes it and keeps a changed name.
    fn toggle_report_team(&mut self, id: String, w: &mut Window, cx: &mut Context<Self>) {
        if self.dialog.content["team"] == id.as_str() {
            self.rename_report_team(cx);
            self.dialog.content["team"] = Value::Null;
        } else {
            self.rename_report_team(cx);
            let name = self.report_teams().iter().find(|t| t["id"] == id.as_str()).map(|t| s(t, "name"));
            if let (Some(f), Some(name)) = (&self.dialog.feedback, name) {
                f.team_name.update(cx, |i, cx| i.set_value(name, w, cx))
            }
            self.dialog.content["team"] = json!(id);
        }
        self.dialog.content["teamConfirm"] = Value::Null;
        cx.notify()
    }

    fn rename_report_team(&mut self, cx: &mut Context<Self>) {
        let (Some(f), Some(id)) = (&self.dialog.feedback, self.dialog.content["team"].as_str().map(str::to_owned)) else {
            return;
        };
        let name = f.team_name.read(cx).value().trim().to_string();
        let current = self.report_teams().iter().find(|t| t["id"] == id.as_str()).map(|t| s(t, "name"));
        if !name.is_empty() && current.is_some_and(|c| c != name) {
            self.update_report_team(&id, json!({"name":name}), cx)
        }
    }

    fn delete_report_team(&mut self, id: String, cx: &mut Context<Self>) {
        self.dialog.content["team"] = Value::Null;
        self.dialog.content["teamConfirm"] = Value::Null;
        if let Some(ts) = self.reports.teams.as_mut() {
            ts.retain(|t| t["id"] != id.as_str())
        }
        self.feedback_call("DELETE", format!("/api/v1/reports/teams/{id}"), Value::Null, cx, |a, r, cx| {
            if let Err(e) = r {
                a.dialog.error = Some(format!("{e:#}"))
            }
            a.load_reports(true, cx)
        })
    }

    fn set_project_team(&mut self, id: String, team_id: Option<String>, cx: &mut Context<Self>) {
        if let Some(p) = self.reports.data["projects"]
            .as_array_mut()
            .and_then(|ps| ps.iter_mut().find(|p| p["id"] == id.as_str()))
        {
            p["teamId"] = team_id.as_ref().map_or(Value::Null, |t| json!(t));
        }
        self.feedback_call(
            "PATCH",
            format!("/api/v1/reports/projects/{id}"),
            json!({"teamId": team_id}),
            cx,
            |a, r, cx| {
                if let Err(e) = r {
                    a.dialog.error = Some(format!("{e:#}"))
                }
                a.load_reports(true, cx)
            },
        )
    }

    fn set_project_public(&mut self, id: String, on: bool, cx: &mut Context<Self>) {
        if let Some(p) = self.reports.data["projects"]
            .as_array_mut()
            .and_then(|ps| ps.iter_mut().find(|p| p["id"] == id.as_str()))
        {
            p["isPublic"] = json!(on)
        }
        self.feedback_call(
            "PATCH",
            format!("/api/v1/reports/projects/{id}"),
            json!({"isPublic":on}),
            cx,
            |a, r, cx| {
                if let Err(e) = r {
                    a.dialog.error = Some(format!("{e:#}"))
                }
                a.load_reports(true, cx)
            },
        )
    }

    fn make_report_key(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(f) = &self.dialog.feedback else { return };
        let input = f.key.clone();
        let name = input.read(cx).value().trim().to_string();
        if name.is_empty() {
            return;
        }
        input.update(cx, |i, cx| i.set_value("", w, cx));
        self.feedback_call(
            "POST",
            "/api/v1/tokens".into(),
            json!({"name":name,"scopes":"reports:read reports:write"}),
            cx,
            |a, r, _| match r {
                Ok(v) => a.dialog.secret = v["plaintext"].as_str().map(str::to_owned),
                Err(e) => a.dialog.error = Some(format!("{e:#}")),
            },
        )
    }

    fn save_webhook(&mut self, rotate: bool, cx: &mut Context<Self>) {
        let Some(f) = &self.dialog.feedback else { return };
        let url = f.webhook.read(cx).value().trim().to_string();
        let body = json!({"webhookUrl": (!url.is_empty()).then_some(url), "rotateSecret": rotate});
        self.dialog.content["status"] = Value::Null;
        self.feedback_call("PATCH", "/api/v1/reports/settings".into(), body, cx, move |a, r, _| {
            match r {
                Ok(settings) => {
                    a.dialog.content["settings"] = settings;
                    a.dialog.content["status"] =
                        json!(if rotate { "New secret made. Update your service." } else { "Saved." });
                }
                Err(e) => a.dialog.content["status"] = json!(format!("{e:#}")),
            }
        })
    }

    fn rename_passkey(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let (Some(f), Some(id)) = (&self.dialog.feedback, self.dialog.content["renaming"].as_str().map(str::to_owned)) else {
            return;
        };
        let name: String = f.rename.read(cx).value().trim().chars().take(60).collect();
        self.dialog.content["renaming"] = Value::Null;
        if name.is_empty() {
            return;
        }
        if let Some(row) = self.dialog.content["passkeys"]
            .as_array_mut()
            .and_then(|ps| ps.iter_mut().find(|p| p["id"] == id.as_str()))
        {
            row["name"] = json!(name)
        }
        self.feedback_call("PATCH", format!("/api/v1/passkeys/{id}"), json!({"name":name}), cx, |a, r, cx| {
            if r.is_err() {
                a.load_passkeys(cx)
            }
        })
    }

    fn remove_passkey(&mut self, id: String, cx: &mut Context<Self>) {
        self.dialog.content["confirm"] = Value::Null;
        if let Some(ps) = self.dialog.content["passkeys"].as_array_mut() {
            ps.retain(|p| p["id"] != id.as_str())
        }
        self.feedback_call("DELETE", format!("/api/v1/passkeys/{id}"), Value::Null, cx, |a, r, cx| {
            if r.is_err() {
                a.load_passkeys(cx)
            }
        })
    }

    fn copy_button(&self, id: impl Into<ElementId>, text: String, label: &'static str, p: Palette, cx: &Context<Self>) -> Stateful<Div> {
        button(id, p)
            .bg(p.hover)
            .child(icon("Copy", 14., p.secondary))
            .tooltip(move |w, cx| gpui_component::tooltip::Tooltip::new(label).build(w, cx))
            .on_click(cx.listener(move |a, _, _, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string(text.clone()));
                a.toast("Copied", cx)
            }))
    }

    /// Settings > Reports > Teams: who handles a request. Only the owner edits.
    fn teams_settings(&self, owner: bool, f: &Fields, p: Palette, cx: &Context<Self>) -> Div {
        let mut out = col().gap(px(8.)).child(section(
            "Teams",
            Some(if owner {
                "Who handles a request. Anyone can tag reports with a team, and members find them under My teams."
            } else {
                "Who handles a request. Anyone can tag reports with a team. Only the Orbit owner can change teams."
            }),
            p,
        ));
        let reports = self.reports();
        let users = items(&self.reports.data, "users");
        let open = s(&self.dialog.content, "team");
        let confirm = s(&self.dialog.content, "teamConfirm");
        for team in self.report_teams() {
            let id = s(team, "id");
            let count = reports.iter().filter(|r| crate::reports::team_ids(r).contains(&id)).count();
            let members = items(team, "members");
            let editing = owner && open == id;
            let tid = id.clone();
            let mut card = col()
                .rounded(px(8.))
                .border_1()
                .border_color(p.border)
                .text_size(px(12.5))
                .child(
                    row()
                        .id(SharedString::from(format!("team-{id}")))
                        .gap(px(8.))
                        .px(px(12.))
                        .py(px(8.))
                        .when(owner, |d| d.cursor_pointer())
                        .child(div().size(px(8.)).rounded_full().bg(p.tint(&s(team, "color"))))
                        .child(div().flex_1().min_w_0().truncate().font_weight(FontWeight::MEDIUM).child(s(team, "name")))
                        .child(if members.is_empty() {
                            meta("No members", p).text_color(p.tertiary)
                        } else {
                            crate::reports::owner_stack(members, users, 18., p)
                        })
                        .child(meta(count.to_string(), p).text_color(p.tertiary))
                        .when(owner, |d| {
                            d.child(icon(if editing { "ChevronDown" } else { "ChevronRight" }, 12., p.tertiary))
                        })
                        .on_click(cx.listener(move |a, _, w, cx| {
                            if owner {
                                a.toggle_report_team(tid.clone(), w, cx)
                            }
                        })),
                );
            if editing {
                // Name, colour, members and delete, under the row.
                let swatches = row().gap(px(7.)).flex_wrap().children(COLORS.iter().enumerate().map(|(i, c)| {
                    let on = s(team, "color").eq_ignore_ascii_case(c);
                    let tid = id.clone();
                    row()
                        .id(SharedString::from(format!("team-color-{i}")))
                        .justify_center()
                        .size(px(24.))
                        .rounded_full()
                        .cursor_pointer()
                        .bg(p.tint(c))
                        .when(on, |d| d.child(icon("Check", 15., white())))
                        .on_click(cx.listener(move |a, _, _, cx| {
                            if !on {
                                a.update_report_team(&tid, json!({"color":COLORS[i]}), cx)
                            }
                        }))
                }));
                let mut people = col();
                // Members who are no longer Orbit users still show, so they can be removed.
                let gone: Vec<Value> = members
                    .iter()
                    .filter(|m| {
                        m.as_str()
                            .is_some_and(|m| !users.iter().any(|u| s(u, "email").eq_ignore_ascii_case(m)))
                    })
                    .map(|m| json!({"email": m}))
                    .collect();
                for user in users.iter().chain(&gone) {
                    let email = s(user, "email");
                    let name = s(user, "name");
                    let on = members.iter().any(|m| m.as_str().is_some_and(|m| m.eq_ignore_ascii_case(&email)));
                    let next: Vec<Value> = if on {
                        members.iter().filter(|m| m.as_str().is_none_or(|m| !m.eq_ignore_ascii_case(&email))).cloned().collect()
                    } else {
                        members.iter().cloned().chain([json!(email)]).collect()
                    };
                    let tid = id.clone();
                    people = people.child(
                        row()
                            .id(SharedString::from(format!("team-member-{email}")))
                            .gap(px(8.))
                            .px(px(6.))
                            .py(px(4.))
                            .rounded(px(7.))
                            .cursor_pointer()
                            .hover(move |d| d.bg(p.hover))
                            .child(crate::reports::owner_stack(&[json!(email)], users, 22., p))
                            .child(div().truncate().child(if name.is_empty() {
                                email.split('@').next().unwrap_or_default().to_string()
                            } else {
                                name
                            }))
                            .child(meta(email.clone(), p).flex_1().min_w_0().text_color(p.tertiary).truncate())
                            .when(on, |d| d.child(icon("Check", 14., p.text)))
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.update_report_team(&tid, json!({"members":next.clone()}), cx)
                            })),
                    )
                }
                let tid = id.clone();
                let delete: AnyElement = if confirm == id {
                    row()
                        .gap(px(4.))
                        .child(meta("Delete for everyone? Reports keep their projects.", p).text_color(p.tertiary))
                        .child(div().flex_1())
                        .child(
                            button(SharedString::from(format!("team-keep-{id}")), p)
                                .child("Keep")
                                .on_click(cx.listener(|a, _, _, cx| {
                                    a.dialog.content["teamConfirm"] = Value::Null;
                                    cx.notify()
                                })),
                        )
                        .child(
                            button(SharedString::from(format!("team-delete-{id}")), p)
                                .bg(p.red)
                                .text_color(white())
                                .child("Delete")
                                .on_click(cx.listener(move |a, _, _, cx| a.delete_report_team(tid.clone(), cx))),
                        )
                        .into_any_element()
                } else {
                    row()
                        .child(div().flex_1())
                        .child(
                            button(SharedString::from(format!("team-trash-{id}")), p)
                                .child(icon("Trash2", 14., p.red))
                                .tooltip(|w, cx| gpui_component::tooltip::Tooltip::new("Delete team").build(w, cx))
                                .on_click(cx.listener(move |a, _, _, cx| {
                                    a.dialog.content["teamConfirm"] = json!(tid);
                                    cx.notify()
                                })),
                        )
                        .into_any_element()
                };
                let mode = s(team, "boardMode");
                let current_mode = if mode.is_empty() { "general" } else { mode.as_str() };
                let team_public = team["isPublic"] == true;
                let slug_display = s(team, "slug");
                let mut mode_row = row().gap(px(6.)).items_center();
                for (m_val, m_lbl) in [("engineering", "Engineering"), ("general", "General"), ("all", "All")] {
                    let on = current_mode == m_val;
                    let tid = id.clone();
                    mode_row = mode_row.child(
                        row()
                            .id(SharedString::from(format!("team-mode-{id}-{m_val}")))
                            .px(px(9.))
                            .h(px(24.))
                            .rounded_full()
                            .text_size(px(12.))
                            .font_weight(FontWeight::MEDIUM)
                            .cursor_pointer()
                            .map(|d| {
                                if on {
                                    d.bg(p.text).text_color(p.surface)
                                } else {
                                    d.bg(p.hover).text_color(p.secondary)
                                }
                            })
                            .child(m_lbl)
                            .on_click(cx.listener(move |a, _, _, cx| {
                                if !on {
                                    a.update_report_team(&tid, json!({"boardMode": m_val}), cx)
                                }
                            })),
                    );
                }
                let tid_pub = id.clone();
                let public_row = row()
                    .justify_between()
                    .items_center()
                    .gap(px(8.))
                    .child(
                        col()
                            .child(
                                row()
                                    .gap(px(6.))
                                    .text_size(px(12.5))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(icon("Globe", 13., p.secondary))
                                    .child("Public team"),
                            )
                            .child(
                                meta(
                                    format!(
                                        "Allow cross-team read & comment and show on /board?team={slug_display}"
                                    ),
                                    p,
                                )
                                .text_color(p.tertiary),
                            ),
                    )
                    .child(
                        switch(SharedString::from(format!("team-public-{id}")), team_public, p)
                            .on_click(cx.listener(move |a, _, _, cx| {
                                a.update_report_team(&tid_pub, json!({"isPublic": !team_public}), cx)
                            })),
                    );
                card = card.child(
                    col()
                        .gap(px(10.))
                        .px(px(12.))
                        .pt(px(4.))
                        .pb(px(10.))
                        .border_t_1()
                        .border_color(p.border)
                        .child(div().pt(px(6.)).child(field(&f.team_name, p)))
                        .child(swatches)
                        .child(meta("Board mode", p).text_color(p.tertiary))
                        .child(mode_row)
                        .child(public_row)
                        .child(meta("Members", p).text_color(p.tertiary))
                        .child(people)
                        .child(delete),
                )
            }
            out = out.child(card)
        }
        if owner {
            let can_add = !f.team.read(cx).value().trim().is_empty();
            out = out.child(
                row().gap(px(8.)).child(field(&f.team, p)).child(
                    primary("add-report-team", p)
                        .when(!can_add, |d| d.opacity(0.4))
                        .child("Add")
                        .on_click(cx.listener(|a, _, w, cx| a.add_report_team(w, cx))),
                ),
            )
        } else if self.report_teams().is_empty() {
            out = out.child(meta("No teams yet.", p).text_color(p.tertiary))
        }
        out
    }

    pub(crate) fn reports_settings(&self, p: Palette, cx: &Context<Self>) -> Div {
        let Some(f) = &self.dialog.feedback else { return div() };
        let origin = self.api.origin().to_string();
        let owner = self.viewer_is_super_admin() || self.dialog.content["owner"] == true;
        let mut out = col().gap(px(18.));

        // Projects.
        let mut projects = col().gap(px(8.)).child(section(
            "Projects",
            Some("What items can belong to. Optionally link a project to a team; public ones show on /board."),
            p,
        ));
        let reports = self.reports();
        let all_teams = self.report_teams().to_vec();
        for project in self.report_projects() {
            let id = s(project, "id");
            let count = reports.iter().filter(|r| crate::reports::project_ids(r).contains(&id)).count();
            let on = project["isPublic"] == true;
            let current_team_id = project["teamId"].as_str().map(str::to_owned);
            let current_team_name = current_team_id
                .as_deref()
                .and_then(|tid| all_teams.iter().find(|t| t["id"] == tid))
                .map(|t| s(t, "name"))
                .unwrap_or_else(|| "Shared".into());
            // Cycle through Shared -> Team 1 -> Team 2 -> ... on click
            let next_team_id: Option<String> = if all_teams.is_empty() {
                None
            } else {
                match current_team_id
                    .as_deref()
                    .and_then(|tid| all_teams.iter().position(|t| t["id"] == tid))
                {
                    None => Some(s(&all_teams[0], "id")),
                    Some(idx) if idx + 1 < all_teams.len() => Some(s(&all_teams[idx + 1], "id")),
                    Some(_) => None,
                }
            };
            let pid_team = id.clone();
            projects = projects.child(
                row()
                    .gap(px(8.))
                    .px(px(12.))
                    .py(px(8.))
                    .rounded(px(8.))
                    .border_1()
                    .border_color(p.border)
                    .text_size(px(12.5))
                    .child(div().size(px(8.)).rounded_full().bg(p.tint(&s(project, "color"))))
                    .child(div().flex_1().min_w_0().truncate().font_weight(FontWeight::MEDIUM).child(s(project, "name")))
                    .when(!all_teams.is_empty(), |d| {
                        d.child(
                            row()
                                .id(SharedString::from(format!("proj-team-{id}")))
                                .px(px(8.))
                                .h(px(22.))
                                .rounded_full()
                                .bg(p.hover)
                                .text_size(px(11.5))
                                .text_color(p.secondary)
                                .cursor_pointer()
                                .child(current_team_name)
                                .tooltip(|w, cx| {
                                    gpui_component::tooltip::Tooltip::new("Click to switch owning team")
                                        .build(w, cx)
                                })
                                .on_click(cx.listener(move |a, _, _, cx| {
                                    a.set_project_team(pid_team.clone(), next_team_id.clone(), cx)
                                })),
                        )
                    })
                    .child(meta(count.to_string(), p).text_color(p.tertiary))
                    .child(
                        row()
                            .gap(px(6.))
                            .text_size(px(12.))
                            .text_color(if owner { p.secondary } else { p.tertiary })
                            .child(icon("Globe", 14., p.secondary))
                            .child("Public")
                            .child(
                                switch(SharedString::from(format!("public-{id}")), on, p)
                                    .when(!owner, |d| d.opacity(0.4).cursor_default())
                                    .tooltip(move |w, cx| {
                                        gpui_component::tooltip::Tooltip::new(if owner {
                                            "Show this project's reports on In the Works, your public board"
                                        } else {
                                            "Only the Orbit owner can change this"
                                        })
                                        .build(w, cx)
                                    })
                                    .on_click(cx.listener(move |a, _, _, cx| {
                                        if owner {
                                            a.set_project_public(id.clone(), !on, cx)
                                        }
                                    })),
                            ),
                    ),
            )
        }
        let can_add = !f.project.read(cx).value().trim().is_empty();
        projects = projects.child(
            row().gap(px(8.)).child(field(&f.project, p)).child(
                primary("add-report-project", p)
                    .when(!can_add, |d| d.opacity(0.4))
                    .child("Add")
                    .on_click(cx.listener(|a, _, w, cx| a.add_report_project(w, cx))),
            ),
        );
        if let Some(error) = &self.dialog.error {
            projects = projects.child(meta(error.clone(), p).text_color(p.red))
        }
        out = out.child(projects);

        // Teams, on servers that have them.
        if self.reports.teams.is_some() {
            out = out.child(self.teams_settings(owner, f, p, cx))
        }

        // In the Works.
        let board = format!("{origin}/board");
        let open = board.clone();
        out = out.child(
            col()
                .gap(px(8.))
                .child(section("In the Works (public board)", None, p))
                .child(
                    row()
                        .gap(px(8.))
                        .px(px(12.))
                        .py(px(6.))
                        .rounded(px(8.))
                        .bg(p.hover)
                        .child(mono(board.clone(), p).flex_1().truncate())
                        .child(self.copy_button("copy-board", board, "Copy link", p, cx))
                        .child(
                            button("open-board", p)
                                .bg(p.hover)
                                .child(icon("ExternalLink", 14., p.secondary))
                                .on_click(move |_, _, cx| cx.open_url(&open)),
                        ),
                )
                .child(meta("Read-only, anyone with the link. Shows public projects only. Owners, reporters and email addresses are never shown, and any report can be hidden from its panel.", p).text_color(p.tertiary)),
        );

        // API key.
        let docs = format!("{origin}/docs/reports-api.md");
        let can_key = !f.key.read(cx).value().trim().is_empty();
        let mut key = col()
            .gap(px(8.))
            .child(
                row()
                    .items_start()
                    .justify_between()
                    .gap(px(8.))
                    .child(section("API key for your service", Some("Can read and file reports only, not your tasks. Send it as a Bearer token."), p))
                    .child(
                        button("api-docs", p)
                            .flex_none()
                            .child("API docs")
                            .child(icon("ExternalLink", 14., p.secondary))
                            .on_click(move |_, _, cx| cx.open_url(&docs)),
                    ),
            )
            .child(
                row().gap(px(8.)).child(field(&f.key, p)).child(
                    primary("make-report-key", p)
                        .when(!can_key, |d| d.opacity(0.4))
                        .child("Generate")
                        .on_click(cx.listener(|a, _, w, cx| a.make_report_key(w, cx))),
                ),
            );
        if let Some(secret) = self.dialog.secret.clone() {
            key = key.child(
                col()
                    .gap(px(6.))
                    .p(px(12.))
                    .rounded(px(9.))
                    .bg(p.blue.opacity(0.12))
                    .text_size(px(12.))
                    .child(div().font_weight(FontWeight::MEDIUM).text_color(p.blue).child("Copy this key now. It won't be shown again:"))
                    .child(
                        row()
                            .gap(px(8.))
                            .child(mono(secret.clone(), p).flex_1().min_w_0().truncate())
                            .child(self.copy_button("copy-key", secret, "Copy key", p, cx)),
                    ),
            )
        }
        key = key.child(
            col()
                .gap(px(2.))
                .p(px(10.))
                .rounded(px(8.))
                .bg(p.hover)
                .child(mono(format!("Base URL: {origin}/api/v1/reports"), p))
                .child(mono(format!("MCP: {origin}/mcp (submit_bug_report, submit_feature_request…)"), p)),
        );
        out = out.child(key);

        // Webhook, owner only.
        let settings = &self.dialog.content["settings"];
        if owner && settings.is_object() {
            let mut hook = col()
                .gap(px(8.))
                .child(section("Webhook", Some("Orbit posts here when a report is created, changes stage or owners, is edited or deleted."), p))
                .child(
                    row().gap(px(8.)).child(field(&f.webhook, p)).child(
                        primary("save-webhook", p)
                            .child("Save")
                            .on_click(cx.listener(|a, _, _, cx| a.save_webhook(false, cx))),
                    ),
                );
            let secret = s(settings, "webhookSecret");
            if !secret.is_empty() {
                hook = hook.child(
                    row()
                        .gap(px(8.))
                        .px(px(12.))
                        .py(px(6.))
                        .rounded(px(8.))
                        .bg(p.hover)
                        .child(
                            div()
                                .px(px(6.))
                                .py(px(1.))
                                .rounded(px(4.))
                                .bg(p.active)
                                .text_size(px(11.))
                                .font_weight(FontWeight::MEDIUM)
                                .child("Secret"),
                        )
                        .child(mono(format!("{}••••••••", secret.chars().take(6).collect::<String>()), p).flex_1())
                        .child(self.copy_button("copy-secret", secret.clone(), "Copy secret", p, cx))
                        .child(
                            button("rotate-secret", p)
                                .bg(p.hover)
                                .child(icon("RotateCcw", 14., p.secondary))
                                .tooltip(|w, cx| gpui_component::tooltip::Tooltip::new("Make a new secret").build(w, cx))
                                .on_click(cx.listener(|a, _, _, cx| a.save_webhook(true, cx))),
                        ),
                )
            }
            hook = hook.child(meta("Each call is signed: header X-Orbit-Signature is sha256= plus the HMAC-SHA256 of the raw body with the secret.", p).text_color(p.tertiary));
            if let Some(status) = self.dialog.content["status"].as_str() {
                hook = hook.child(meta(status.to_string(), p))
            }
            out = out.child(hook)
        }
        div().child(
            col()
                .id("reports-settings")
                .max_h(px(460.))
                .overflow_y_scroll()
                .child(out),
        )
    }

    pub(crate) fn passkey_settings(&self, p: Palette, cx: &Context<Self>) -> Div {
        let content = &self.dialog.content;
        if content.is_null() {
            return div();
        }
        if content["enabled"] != true {
            return col().child(meta("Passkeys turn on once Orbit moves to orbit.liwip.com.", p).text_color(p.tertiary));
        }
        let origin = self.api.origin().to_string();
        let mut out = col().gap(px(14.)).child(
            row()
                .items_start()
                .justify_between()
                .gap(px(12.))
                .child(
                    meta("Sign in with Face ID, Touch ID or your device PIN. Each passkey works only for this account.", p)
                        .max_w(px(420.)),
                )
                .child(
                    primary("add-passkey", p)
                        .flex_none()
                        .child(icon("Fingerprint", 16., p.surface))
                        .child("Add passkey")
                        .on_click(cx.listener(move |a, _, _, cx| {
                            // Passkeys are made by the browser: Settings > Passkeys there.
                            cx.open_url(&origin);
                            a.toast("Opened Orbit in your browser. Add the passkey in Settings > Passkeys.", cx)
                        })),
                ),
        );
        if let Some(error) = &self.dialog.error {
            out = out.child(meta(error.clone(), p).text_color(p.red))
        }
        let passkeys = items(content, "passkeys");
        if content["loaded"] == true && passkeys.is_empty() {
            return out.child(meta("No passkeys yet.", p).text_color(p.tertiary));
        }
        let renaming = s(content, "renaming");
        let confirm = s(content, "confirm");
        let f = self.dialog.feedback.as_ref();
        for key in passkeys {
            let id = s(key, "id");
            let mut line = format!("Added {}", ist(&s(key, "createdAt")));
            line += &match key["lastUsedAt"].as_str() {
                Some(at) => format!(" · Last used {}", ist(at)),
                None => " · Not used yet".into(),
            };
            if key["backedUp"] == true {
                line += " · Synced"
            }
            let name = s(key, "name");
            let title: AnyElement = if renaming == id && let Some(f) = f {
                field(&f.rename, p).h(px(28.)).into_any_element()
            } else {
                let rid = id.clone();
                let current = name.clone();
                div()
                    .id(SharedString::from(format!("passkey-name-{id}")))
                    .truncate()
                    .text_size(px(13.5))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor(CursorStyle::IBeam)
                    .child(name.clone())
                    .tooltip(|w, cx| gpui_component::tooltip::Tooltip::new("Rename").build(w, cx))
                    .on_click(cx.listener(move |a, _, w, cx| {
                        a.dialog.content["renaming"] = json!(rid);
                        if let Some(f) = &a.dialog.feedback {
                            f.rename.update(cx, |i, cx| {
                                i.set_value(current.clone(), w, cx);
                                i.focus(w, cx)
                            })
                        }
                        cx.notify()
                    }))
                    .into_any_element()
            };
            let actions: AnyElement = if confirm == id {
                let rid = id.clone();
                row()
                    .flex_none()
                    .gap(px(4.))
                    .child(
                        button(SharedString::from(format!("keep-{id}")), p)
                            .child("Keep")
                            .on_click(cx.listener(|a, _, _, cx| {
                                a.dialog.content["confirm"] = Value::Null;
                                cx.notify()
                            })),
                    )
                    .child(
                        button(SharedString::from(format!("remove-{id}")), p)
                            .bg(p.red)
                            .text_color(white())
                            .child("Remove")
                            .on_click(cx.listener(move |a, _, _, cx| a.remove_passkey(rid.clone(), cx))),
                    )
                    .into_any_element()
            } else {
                let rid = id.clone();
                button(SharedString::from(format!("trash-{id}")), p)
                    .flex_none()
                    .child(icon("Trash2", 14., p.red))
                    .tooltip(|w, cx| gpui_component::tooltip::Tooltip::new("Remove").build(w, cx))
                    .on_click(cx.listener(move |a, _, _, cx| {
                        a.dialog.content["confirm"] = json!(rid);
                        cx.notify()
                    }))
                    .into_any_element()
            };
            out = out.child(
                row()
                    .justify_between()
                    .gap(px(12.))
                    .px(px(12.))
                    .py(px(10.))
                    .rounded(px(9.))
                    .border_1()
                    .border_color(p.border)
                    .child(
                        row()
                            .min_w_0()
                            .gap(px(10.))
                            .child(icon("Fingerprint", 16., p.tertiary))
                            .child(col().min_w_0().child(title).child(meta(line, p).text_color(p.tertiary).truncate())),
                    )
                    .child(actions),
            )
        }
        out
    }
}
