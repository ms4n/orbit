use super::*;
mod feedback;
pub(crate) use feedback::Fields as FeedbackFields;
use feedback::{PASSKEYS_TAB, REPORTS_TAB};
impl Orbit {
    pub fn tab(&mut self, index: usize, cx: &mut Context<Self>) {
        self.dialog.tab = index;
        self.dialog.content = Value::Null;
        self.dialog.confirm = false;
        cx.notify();
        let path = match index {
            0 => "/api/v1/tokens",
            2 => "/api/v1/activity",
            _ => return,
        };
        self.settings_request("GET", path.into(), Value::Null, cx);
    }
    fn settings_request(
        &mut self,
        method: &'static str,
        path: String,
        body: Value,
        cx: &mut Context<Self>,
    ) {
        let api = self.account_api();
        let session = self.dialog.opened;
        let tab = self.dialog.tab;
        let task = cx
            .background_executor()
            .spawn(async move { api.request(method, &path, body) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |a, cx| {
                if a.dialog.opened != session {
                    return;
                }
                match result {
                    Ok(v) if method == "GET" => {
                        if a.dialog.tab == tab {
                            a.dialog.content = v
                        }
                    }
                    Ok(v) => {
                        if let Some(secret) = v["plaintext"].as_str() {
                            a.dialog.secret = Some(secret.into())
                        }
                        if a.dialog.tab == tab {
                            a.tab(tab, cx)
                        }
                    }
                    Err(e) => a.toast(e.to_string(), cx),
                }
                cx.notify()
            });
        })
        .detach();
    }
    pub fn generate(&mut self, name: String, w: &mut Window, cx: &mut Context<Self>) {
        self.dialog
            .input
            .as_ref()
            .unwrap()
            .update(cx, |i, cx| i.set_value("", w, cx));
        self.settings_request("POST", "/api/v1/tokens".into(), json!({"name":name}), cx);
    }
    fn export(&self, ext: &'static str, cx: &Context<Self>) {
        let api = self.account_api();
        let dirs = directories::UserDirs::new();
        let dir = dirs
            .as_ref()
            .map(|d| d.download_dir().unwrap_or_else(|| d.home_dir()))
            .unwrap_or_else(|| std::path::Path::new("."));
        let chooser = cx.prompt_for_new_path(dir, Some(&format!("orbit-export.{ext}")));
        cx.spawn(async move |this, cx| {
            let Ok(Ok(Some(path))) = chooser.await else {
                return;
            };
            let result = cx
                .background_executor()
                .spawn(async move {
                    let bytes = api.download(&format!("/api/v1/export?format={ext}"))?;
                    std::fs::write(path, bytes)?;
                    Ok::<_, anyhow::Error>(())
                })
                .await;
            let _ = this.update(cx, |a, cx| {
                a.toast(
                    match result {
                        Ok(()) => "Export saved".into(),
                        Err(e) => e.to_string(),
                    },
                    cx,
                )
            });
        })
        .detach()
    }
    fn import(&self, cx: &Context<Self>) {
        let api = self.account_api();
        let session = self.dialog.opened;
        let chooser = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("Open Orbit JSON".into()),
        });
        cx.spawn(async move |this, cx| {
            let Ok(Ok(Some(mut paths))) = chooser.await else {
                return;
            };
            let Some(path) = paths.pop() else { return };
            let result = cx
                .background_executor()
                .spawn(async move {
                    let v: Value = serde_json::from_reader(std::fs::File::open(path)?)?;
                    anyhow::ensure!(
                        v["tasks"].is_array() || v["projects"].is_array(),
                        "Select an Orbit JSON export."
                    );
                    let tasks = items(&v, "tasks")
                        .iter()
                        .map(|t| {
                            let mut task = t.clone();
                            if !matches!(task["status"].as_str(), Some("waiting" | "open")) {
                                task["status"] = json!("open")
                            }
                            task["labelNames"] = json!(
                                items(t, "labels")
                                    .iter()
                                    .map(|l| s(l, "name"))
                                    .collect::<Vec<_>>()
                            );
                            task
                        })
                        .collect::<Vec<_>>();
                    let body = json!({"tasks":tasks,"projects":items(&v,"projects"),"dryRun":true});
                    api.request("POST", "/api/v1/import", body.clone())?;
                    Ok::<_, anyhow::Error>(body)
                })
                .await;
            let _ = this.update(cx, |a, cx| {
                if a.dialog.opened != session || a.dialog.tab != 1 {
                    return;
                }
                match result {
                    Ok(body) => {
                        a.dialog.content = body;
                        a.dialog.confirm = true;
                        cx.notify()
                    }
                    Err(e) => a.toast(e.to_string(), cx),
                }
            });
        })
        .detach()
    }
    pub fn remind(&mut self, cx: &mut Context<Self>) {
        if self.prefs["reminders"] != true {
            return;
        }
        let now = chrono::Utc::now();
        for reminder in items(&self.data, "reminders") {
            if let Ok(date) = chrono::DateTime::parse_from_rfc3339(&s(reminder, "remindAt"))
                && date <= now
                && now.signed_duration_since(date).num_minutes() < 10
                && self.reminded.insert(s(reminder, "id"))
                && let Some(t) = self.task(&s(reminder, "taskId"))
            {
                cx.show_system_notification(SystemNotification {
                    tag: s(reminder, "id").into(),
                    title: "Orbit".into(),
                    body: s(t, "title").into(),
                    actions: vec![],
                });
            }
        }
    }
    pub fn settings(&self, p: Palette, cx: &Context<Self>) -> Div {
        let tab = self.dialog.tab;
        let mut tabs = row().flex_wrap().gap_1().pb_3().border_b_1().border_color(p.border);
        // In the web app's order; the numbers are the tabs' own.
        for (i, title, name) in [
            (0, "MCP & Tokens", "KeyRound"),
            (PASSKEYS_TAB, "Passkeys", "Fingerprint"),
            (REPORTS_TAB, "Reports", "Bug"),
            (1, "Export / Import", "Download"),
            (2, "Activity Log", "Activity"),
            (3, "Reminders", "Bell"),
            (4, "General", "Monitor"),
        ] {
            tabs = tabs.child(
                button(title, p)
                    .when(i == tab, |d| d.bg(p.active))
                    .child(icon(name, 14., p.secondary))
                    .child(title)
                    .on_click(cx.listener(move |a, _, w, cx| {
                        a.tab(i, cx);
                        a.load_feedback_tab(i, w, cx)
                    })),
            )
        }
        let mut d = col().p_5().gap_4().child(
            tabs.child(div().flex_1()).child(
                button("done", p)
                    .child("Done")
                    .on_click(cx.listener(|a, _, w, cx| a.close(w, cx))),
            ),
        );
        match tab {
            0 => {
                d = d.child(
                    row()
                        .gap_2()
                        .child(div().flex_1().child(self.field()))
                        .child(
                            primary("generate", p)
                                .child("Generate")
                                .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
                        ),
                );
                if let Some(token) = self.dialog.secret.clone() {
                    d = d.child(
                        col()
                            .gap_1()
                            .bg(p.active)
                            .rounded(px(8.))
                            .p_3()
                            .child("Copy this token now. It won’t be shown again.")
                            .child(
                                row()
                                    .gap_2()
                                    .child(div().flex_1().truncate().child(token.clone()))
                                    .child(
                                        button("copy", p)
                                            .child(icon("Copy", 14., p.secondary))
                                            .on_click(cx.listener(move |a, _, _, cx| {
                                                cx.write_to_clipboard(ClipboardItem::new_string(
                                                    token.clone(),
                                                ));
                                                a.toast("Copied", cx)
                                            })),
                                    ),
                            ),
                    )
                }
                let tokens = items(&self.dialog.content, "tokens");
                if tokens.is_empty() {
                    d = d.child(meta("No active API tokens yet.", p))
                }
                for token in tokens {
                    let id = s(token, "id");
                    d = d.child(
                        row()
                            .gap_2()
                            .child(s(token, "name"))
                            .child(meta(format!("{}…", s(token, "tokenPrefix")), p))
                            .child(div().flex_1())
                            .child(
                                button(SharedString::from(id.clone()), p)
                                    .child(icon("Trash2", 14., p.red))
                                    .on_click(cx.listener(move |a, _, _, cx| {
                                        a.dialog.secret = None;
                                        a.settings_request(
                                            "DELETE",
                                            format!("/api/v1/tokens/{id}"),
                                            Value::Null,
                                            cx,
                                        )
                                    })),
                            ),
                    )
                }
                d = d.child(
                    meta(format!("MCP endpoint   {}/mcp", self.api.origin()), p)
                        .p_2()
                        .rounded(px(8.))
                        .bg(p.hover),
                )
            }
            1 => {
                let mut buttons = row().gap_2();
                for (label, ext) in [("Export JSON", "json"), ("Export CSV", "csv")] {
                    buttons = buttons.child(
                        button(label, p)
                            .bg(p.hover)
                            .child(icon("Download", 14., p.secondary))
                            .child(label)
                            .on_click(cx.listener(move |a, _, _, cx| a.export(ext, cx))),
                    )
                }
                d = d.child(
                    buttons.child(
                        button("import", p)
                            .bg(p.hover)
                            .child(icon("Upload", 14., p.secondary))
                            .child("Import JSON")
                            .on_click(cx.listener(|a, _, _, cx| a.import(cx))),
                    ),
                );
                if self.dialog.confirm {
                    d = d
                        .child(meta(
                            format!(
                                "{} projects and {} tasks. Completed tasks will import as open.",
                                items(&self.dialog.content, "projects").len(),
                                items(&self.dialog.content, "tasks").len()
                            ),
                            p,
                        ))
                        .child(
                            primary("confirm", p)
                                .child("Import into this account")
                                .on_click(cx.listener(|a, _, w, cx| {
                                    let mut v = a.dialog.content.take();
                                    v["dryRun"] = json!(false);
                                    a.close(w, cx);
                                    a.mutate("POST", "/api/v1/import", v, cx)
                                })),
                        )
                }
            }
            2 => {
                let entries = items(&self.dialog.content, "entries");
                if entries.is_empty() {
                    d = d.child(meta("No activity recorded yet.", p))
                }
                for e in entries {
                    let time = chrono::DateTime::parse_from_rfc3339(&s(e, "createdAt"))
                        .map(|d| {
                            d.with_timezone(&chrono::Local)
                                .format("%b %d  %H:%M")
                                .to_string()
                        })
                        .unwrap_or_default();
                    d = d.child(
                        row()
                            .gap_2()
                            .text_size(px(12.5))
                            .child(div().flex_1().truncate().child(s(e, "summary")))
                            .child(meta(s(e, "source"), p))
                            .child(meta(time, p)),
                    )
                }
            }
            REPORTS_TAB => d = d.child(self.reports_settings(p, cx)),
            PASSKEYS_TAB => d = d.child(self.passkey_settings(p, cx)),
            4 => {
                let on = self.glass();
                d = d.child(
                    row()
                        .gap_3()
                        .child(
                            col()
                                .flex_1()
                                .gap(px(2.))
                                .child("Translucent window")
                                .child(meta(
                                    "Let the desktop show through the sidebar, task list and inspector.",
                                    p,
                                )),
                        )
                        .when(cfg!(target_os = "macos"), |r| {
                            r.child(switch("translucent", on, p).on_click(cx.listener(
                                move |a, _, _, cx| {
                                    a.prefs["translucent"] = json!(!on);
                                    a.save_prefs();
                                    cx.notify()
                                },
                            )))
                        }),
                );
                #[cfg(target_os = "macos")]
                {
                    let login = background::login::enabled();
                    let hint = if background::login::installed() {
                        "Start Orbit in the menu bar when you log in, ready for ⌥O and ⌥P."
                    } else {
                        "Start Orbit in the menu bar when you log in. Works once Orbit is in Applications."
                    };
                    d = d.child(
                        row()
                            .gap_3()
                            .child(
                                col()
                                    .flex_1()
                                    .gap(px(2.))
                                    .child("Open at login")
                                    .child(meta(hint, p)),
                            )
                            .child(switch("login", login, p).on_click(cx.listener(
                                move |_, _, _, cx| {
                                    background::login::set(!login);
                                    cx.notify()
                                },
                            ))),
                    )
                }
            }
            _ => {
                let active = self.prefs["reminders"] == true;
                d=d.child(meta("Show desktop reminders while Orbit is running. You can change notification permissions in System Settings.",p))
                    .child(primary("notify",p).child(if active{"Disable desktop reminders"}else{"Enable desktop reminders"}).on_click(cx.listener(move|a,_,_,cx|{
                        a.prefs["reminders"]=json!(!active);a.save_prefs();a.remind(cx);cx.notify()
                    })))
            }
        }
        d
    }
}
