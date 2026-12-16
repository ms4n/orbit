//! Settings > Reports and Settings > Passkeys, as in the web app's
//! ReportsSettings and PasskeySettings.
use super::*;
use gpui_component::input::{Input, InputEvent, InputState};

pub const REPORTS_TAB: usize = 5;
pub const PASSKEYS_TAB: usize = 6;

/// The fields these tabs type into.
pub(crate) struct Fields {
    project: Entity<InputState>,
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
        let key = make("Key name (e.g. Team bot)", |a, w, cx| a.make_report_key(w, cx));
        let webhook = make("https://your-service.example.com/orbit", |a, _, cx| a.save_webhook(false, cx));
        let rename = make("Passkey name", |a, w, cx| a.rename_passkey(w, cx));
        self.dialog.feedback = Some(Fields { project, key, webhook, rename });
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

    pub(crate) fn reports_settings(&self, p: Palette, cx: &Context<Self>) -> Div {
        let Some(f) = &self.dialog.feedback else { return div() };
        let origin = self.api.origin().to_string();
        let owner = self.dialog.content["owner"] == true;
        let mut out = col().gap(px(18.));

        // Projects.
        let mut projects = col().gap(px(8.)).child(section(
            "Projects",
            Some("What reports can belong to. Separate from your own task projects. Public ones show on In the Works, your public board."),
            p,
        ));
        let reports = self.reports();
        for project in self.report_projects() {
            let id = s(project, "id");
            let count = reports.iter().filter(|r| r["projectId"] == id.as_str()).count();
            let on = project["isPublic"] == true;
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
