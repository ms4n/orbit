//! Filing a report by hand, laid out like Quick Capture (the web app's
//! NewReportDialog). Type or dictate; on save the AI tidies the text into a
//! report (Undo in the sheet). Reports start private; in a public project the
//! Public chip shows it on In the Works, after the person has read the text.
//! Voice and tidy-up hide quietly while the server doesn't offer them.
use super::*;
use gpui::FutureExt;
use gpui_component::input::{Textarea, TextareaState};
use std::collections::HashMap;

/// Longer text than this is saved as written: past what the tidy-up takes.
const COMPOSE_MAX_CHARS: usize = 20_000;
/// Dictation stops itself here (well under the server's 10 MB audio limit).
const MAX_DICTATION_SECONDS: usize = 180;
/// A little longer than the server's own 20 s limit.
const COMPOSE_TIMEOUT: Duration = Duration::from_secs(25);

pub(crate) type Draft = (String, String);

/// What the AI did to a report this session, for the quiet line under it.
#[derive(Clone)]
pub(crate) enum TidyNote {
    Tidied { raw: Draft, tidied: Draft },
    Raw,
}

/// A public report's tidied text, waiting in the fields to be published.
pub(crate) struct Review {
    raw: Option<Draft>,
    failed: bool,
}

#[derive(Default)]
pub(crate) struct Writing {
    /// Whether the server offers tidy-up and voice; None until asked.
    compose: Option<bool>,
    transcribe: Option<bool>,
    probed_for: Option<String>,
    dictation: Option<(audio::Session, Instant)>,
    transcribing: bool,
    voice_error: Option<String>,
    tidying: bool,
    review: Option<Review>,
    pub notes: HashMap<String, TidyNote>,
}

impl Writing {
    /// A fresh dialog: stops any dictation and forgets the review.
    pub(crate) fn reset(&mut self) {
        self.dictation = None;
        self.transcribing = false;
        self.voice_error = None;
        self.tidying = false;
        self.review = None;
    }
}

/// A title from the first line that has words in it, with Markdown marks
/// taken off, cut to fit; `fallback` when the text is only markup.
pub(crate) fn first_line(text: &str, max: usize, fallback: &str) -> String {
    for line in text.lines() {
        let mut rest = line.trim_start();
        loop {
            let before = rest;
            for mark in ["[ ]", "[x]", "[X]"] {
                rest = rest.strip_prefix(mark).unwrap_or(rest)
            }
            if let Some(fence) = rest.strip_prefix("```") {
                rest = fence.trim_start_matches(|c: char| !c.is_whitespace())
            }
            rest = rest.trim_start_matches(['-', '*', '+', '>', '#']);
            let digits = rest.trim_start_matches(|c: char| c.is_ascii_digit());
            if digits.len() < rest.len()
                && let Some(after) = digits.strip_prefix(['.', ')'])
            {
                rest = after
            }
            rest = rest.trim_start();
            if rest == before {
                break;
            }
        }
        let clean: String = rest
            .chars()
            .filter(|c| !matches!(c, '*' | '_' | '`' | '~'))
            .collect::<String>()
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        if clean.chars().any(char::is_alphanumeric) {
            return clean.chars().take(max).collect::<String>().trim_end().to_string();
        }
    }
    fallback.to_string()
}

/// Same text apart from whitespace (the editor re-spaces Markdown).
pub(crate) fn same_text(a: &str, b: &str) -> bool {
    a.chars().filter(|c| !c.is_whitespace()).eq(b.chars().filter(|c| !c.is_whitespace()))
}

/// Off for this server: the route is missing or not set up.
fn unavailable(e: &anyhow::Error) -> bool {
    matches!(crate::data::status(e), Some(404 | 501 | 503))
}

fn clock(secs: u64) -> String {
    format!("{}:{:02}", secs / 60, secs % 60)
}

impl Orbit {
    /// Asks once per account whether tidy-up and voice are on: a body the
    /// routes reject (400) means they exist; 404 or 503 means not here.
    pub(crate) fn probe_report_writing(&mut self, cx: &mut Context<Self>) {
        let account = s(&self.data["user"], "email");
        if self.reports.writing.probed_for.as_deref() == Some(account.as_str()) {
            return;
        }
        self.reports.writing.probed_for = Some(account);
        self.reports.writing.compose = None;
        self.reports.writing.transcribe = None;
        let api = self.account_api();
        let task = cx.background_executor().spawn(async move {
            let ask = |path: &str| match api.request("POST", path, json!({})) {
                Ok(_) => true,
                Err(e) => crate::data::status(&e) == Some(400),
            };
            (ask("/api/v1/reports/compose"), ask("/api/v1/reports/transcribe"))
        });
        cx.spawn(async move |this, cx| {
            let (compose, transcribe) = task.await;
            let _ = this.update(cx, |a, cx| {
                a.reports.writing.compose = Some(compose);
                a.reports.writing.transcribe = Some(transcribe);
                cx.notify()
            });
        })
        .detach()
    }

    fn report_fields(&self, cx: &App) -> Draft {
        let title = self.value(cx).trim().to_string();
        let body = self
            .dialog
            .details
            .as_ref()
            .map(|d| d.read(cx).value().trim().to_string())
            .unwrap_or_default();
        (title, body)
    }

    fn set_report_fields(&self, draft: &Draft, w: &mut Window, cx: &mut Context<Self>) {
        if let Some(input) = &self.dialog.input {
            input.update(cx, |i, cx| i.set_value(draft.0.clone(), w, cx))
        }
        if let Some(details) = &self.dialog.details {
            details.update(cx, |i, cx| i.set_value(draft.1.clone(), w, cx))
        }
    }

    fn new_report_project(&self) -> Option<&Value> {
        self.dialog
            .project
            .as_ref()
            .and_then(|id| self.report_projects().iter().find(|p| p["id"] == *id))
    }

    fn active_team_for_create(&self) -> Option<&Value> {
        self.active_team_slug().and_then(|slug| self.team_by_ref(slug))
    }

    fn publishing(&self) -> bool {
        let project_public = self.new_report_project().is_some_and(|p| p["isPublic"] == true);
        let team_public = self.active_team_for_create().is_some_and(|t| t["isPublic"] == true);
        self.dialog.confirm && (project_public || team_public)
    }

    /// Tap to record, tap to stop; the words go into the description.
    fn toggle_dictation(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let writing = &mut self.reports.writing;
        if writing.transcribing || self.dialog.saving {
            return;
        }
        writing.voice_error = None;
        if let Some((session, _)) = &writing.dictation {
            session.finish();
            cx.notify();
            return;
        }
        let (send, receive) = async_channel::bounded(1);
        writing.dictation = Some((audio::dictate(MAX_DICTATION_SECONDS, send), Instant::now()));
        cx.notify();
        let dialog = self.dialog.opened;
        // The clock ticks while it listens.
        cx.spawn(async move |this, cx| {
            loop {
                Timer::after(Duration::from_millis(500)).await;
                let going = this
                    .update(cx, |a, cx| {
                        cx.notify();
                        a.reports.writing.dictation.is_some()
                    })
                    .unwrap_or(false);
                if !going {
                    break;
                }
            }
        })
        .detach();
        let api = self.account_api();
        cx.spawn_in(w, async move |this, cx| {
            let Ok(clip) = receive.recv().await else {
                return;
            };
            let current = this
                .update(cx, |a, cx| {
                    let current = a.dialog.opened == dialog;
                    a.reports.writing.dictation = None;
                    match &clip {
                        Err(e) if current => a.reports.writing.voice_error = Some(format!("{e:#}")),
                        Ok(_) if current => a.reports.writing.transcribing = true,
                        _ => {}
                    }
                    cx.notify();
                    current
                })
                .unwrap_or(false);
            let Ok(clip) = clip else {
                return;
            };
            if !current {
                return;
            }
            let text = cx
                .background_executor()
                .spawn(async move { api.transcribe_report(clip) })
                .await;
            let _ = this.update_in(cx, |a, w, cx| {
                if a.dialog.opened != dialog {
                    return;
                }
                a.reports.writing.transcribing = false;
                match text {
                    Ok(text) if text.is_empty() => {
                        a.reports.writing.voice_error = Some("Didn't catch that. Try again.".into())
                    }
                    Ok(text) => {
                        if let Some(details) = &a.dialog.details {
                            details.update(cx, |d, cx| {
                                let current = d.value().trim_end().to_string();
                                let next = if current.trim().is_empty() {
                                    text
                                } else {
                                    format!("{current}\n\n{text}")
                                };
                                d.set_value(next, w, cx);
                                d.focus(w, cx)
                            })
                        }
                    }
                    Err(e) if unavailable(&e) => a.reports.writing.transcribe = Some(false),
                    Err(e) => a.reports.writing.voice_error = Some(format!("{e:#}")),
                }
                cx.notify()
            });
        })
        .detach()
    }

    pub(crate) fn create_report(&mut self, kind: &str, w: &mut Window, cx: &mut Context<Self>) {
        let writing = &self.reports.writing;
        let (title, body) = self.report_fields(cx);
        if (title.is_empty() && body.is_empty())
            || self.dialog.saving
            || writing.dictation.is_some()
            || writing.transcribing
        {
            return;
        }
        // Untitled: the description's first line stands in until the AI names it.
        let written: Draft = (
            if title.is_empty() { first_line(&body, 120, "Untitled report") } else { title.clone() },
            body.clone(),
        );
        self.dialog.saving = true;
        self.dialog.error = None;
        cx.notify();
        // Already tidied and read by the person: save the fields as they are.
        let tidy = writing.review.is_none()
            && writing.compose == Some(true)
            && !body.is_empty()
            && body.chars().count() <= COMPOSE_MAX_CHARS;
        if !tidy {
            return self.save_new_report(kind, written, None, w, cx);
        }
        self.reports.writing.tidying = true;
        let api = self.account_api();
        let dialog = self.dialog.opened;
        let mut input = json!({"kind":"report","type":kind,"text":body});
        if !title.is_empty() {
            input["title"] = json!(title)
        }
        let task = cx.background_executor().spawn(async move {
            api.request("POST", "/api/v1/reports/compose", input)
        });
        let task = task.with_timeout(COMPOSE_TIMEOUT, cx.background_executor());
        let kind = kind.to_string();
        cx.spawn_in(w, async move |this, cx| {
            let result = task.await;
            let _ = this.update_in(cx, |a, w, cx| {
                // Closed meanwhile: create nothing, touch nothing.
                if a.dialog.opened != dialog {
                    return;
                }
                a.reports.writing.tidying = false;
                let mut draft = written.clone();
                let mut note = None;
                match result {
                    Ok(Ok(v)) if !s(&v, "title").trim().is_empty() => {
                        draft = (s(&v, "title").trim().chars().take(300).collect(), s(&v, "body"));
                        if v["changed"] == true {
                            note = Some(TidyNote::Tidied { raw: written.clone(), tidied: draft.clone() })
                        }
                    }
                    Ok(Err(e)) if unavailable(&e) => {
                        a.reports.writing.compose = Some(false)
                    }
                    _ => note = Some(TidyNote::Raw),
                }
                // Only people publish, after seeing the text.
                if a.publishing() {
                    a.set_report_fields(&draft, w, cx);
                    a.reports.writing.review = Some(Review {
                        raw: matches!(note, Some(TidyNote::Tidied { .. })).then(|| written.clone()),
                        failed: matches!(note, Some(TidyNote::Raw)),
                    });
                    a.dialog.saving = false;
                    cx.notify();
                    return;
                }
                a.save_new_report(&kind, draft, note, w, cx)
            });
        })
        .detach()
    }

    /// Files the report. It shows on the board at once, as the server will
    /// place it; the server's copy replaces it, or it goes with a toast.
    fn save_new_report(
        &mut self,
        kind: &str,
        draft: Draft,
        note: Option<TidyNote>,
        w: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let hidden = !self.publishing();
        let project = self.dialog.project.clone();
        let active_team_id = self.active_team_for_create().map(|t| s(t, "id"));
        let teams_vec: Vec<String> = active_team_id.into_iter().collect();
        let input = json!({
            "type": kind, "title": draft.0, "body": draft.1, "project": project,
            "teams": teams_vec,
            "hiddenFromPublic": hidden,
        });
        let key = uuid::Uuid::now_v7().to_string();
        let local = format!("local-{key}");
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let shown = json!({
            "id": local, "number": null, "type": kind, "title": draft.0, "body": draft.1,
            "status": "new", "priority": null, "projectId": project,
            "projectIds": project.iter().collect::<Vec<_>>(), "teamIds": teams_vec, "owners": [],
            "reporter": null, "source": "orbit", "hiddenFromPublic": hidden, "needsInfo": false,
            "target": null, "sortOrder": crate::data::next_sort_order(&key),
            "createdBy": s(&self.data["user"], "email"), "createdAt": now, "updatedAt": now,
            "statusChangedAt": now, "pages": [], "pinnedPageId": null, "timeline": [],
        });
        match self.reports.data["reports"].as_array_mut() {
            Some(rs) => rs.push(shown),
            None => self.reports.data["reports"] = json!([shown]),
        }
        self.reports.open = Some(local.clone());
        self.close(w, cx);
        let api = self.account_api();
        let task = cx
            .background_executor()
            .spawn(async move { api.request("POST", "/api/v1/reports", input) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |app, cx| {
                let rows = app.reports.data["reports"].as_array_mut();
                match result {
                    Ok(value) if value["report"].is_object() => {
                        let report = value["report"].clone();
                        let id = s(&report, "id");
                        if let Some(rs) = rows {
                            rs.retain(|r| r["id"] != id.as_str());
                            match rs.iter_mut().find(|r| r["id"] == local.as_str()) {
                                Some(slot) => *slot = report,
                                None => rs.push(report),
                            }
                        }
                        if let Some(note) = note {
                            app.reports.writing.notes.insert(id.clone(), note);
                        }
                        if app.reports.open.as_deref() == Some(local.as_str()) {
                            app.reports.open = Some(id)
                        }
                    }
                    other => {
                        if let Some(rs) = rows {
                            rs.retain(|r| r["id"] != local.as_str())
                        }
                        if app.reports.open.as_deref() == Some(local.as_str()) {
                            app.reports.open = None
                        }
                        let reason = match other {
                            Err(e) => format!("{e:#}"),
                            Ok(_) => "No report came back".into(),
                        };
                        app.toast(format!("Couldn’t save the report · {reason}"), cx)
                    }
                }
                cx.notify()
            });
        })
        .detach()
    }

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

    /// Puts the text as written back in the fields, still to be published by hand.
    fn restore_written(&mut self, w: &mut Window, cx: &mut Context<Self>) {
        let Some(raw) = self.reports.writing.review.as_mut().and_then(|r| r.raw.take()) else {
            return;
        };
        self.set_report_fields(&raw, w, cx);
        cx.notify()
    }

    pub(crate) fn new_report_panel(&self, kind: &str, p: Palette, cx: &Context<Self>) -> Div {
        let (one, _) = type_label(kind);
        let project = self
            .dialog
            .project
            .as_ref()
            .and_then(|id| self.report_projects().iter().find(|p| p["id"] == *id));
        let active_team = self.active_team_for_create();
        let public = project.is_some_and(|p| p["isPublic"] == true)
            || active_team.is_some_and(|t| t["isPublic"] == true);
        let board_mode = active_team.map(|t| s(t, "boardMode")).unwrap_or_default();
        let type_choices: Vec<(&str, &str)> = match board_mode.as_str() {
            "general" => vec![],
            "engineering" => vec![("bug", "Bug"), ("feature", "Feature")],
            _ => vec![("bug", "Bug"), ("feature", "Feature"), ("task", "Work")],
        };
        let on = self.dialog.confirm;
        let writing = &self.reports.writing;
        let (title, body) = self.report_fields(cx);
        let recording = writing.dictation.as_ref().map(|(_, at)| at.elapsed().as_secs());
        let can_save = !(title.is_empty() && body.is_empty())
            && !self.dialog.saving
            && recording.is_none()
            && !writing.transcribing;
        let mut top = col().gap_2().px_4().pt_4().pb_3();
        if !type_choices.is_empty() || active_team.is_some() {
            let mut bar = row().gap(px(6.)).items_center();
            if let Some(team) = active_team {
                bar = bar.child(
                    row()
                        .gap(px(5.))
                        .px(px(8.))
                        .h(px(24.))
                        .rounded_full()
                        .bg(p.hover)
                        .text_size(px(12.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(p.secondary)
                        .child(div().size(px(7.)).rounded_full().bg(p.tint(&s(team, "color"))))
                        .child(s(team, "name")),
                );
            }
            for (t_val, t_lbl) in type_choices {
                let on_type = kind == t_val;
                let t_next = t_val.to_string();
                bar = bar.child(
                    row()
                        .id(SharedString::from(format!("new-type-{t_val}")))
                        .px(px(9.))
                        .h(px(24.))
                        .rounded_full()
                        .text_size(px(12.))
                        .font_weight(FontWeight::MEDIUM)
                        .cursor_pointer()
                        .map(|d| {
                            if on_type {
                                d.bg(p.text).text_color(p.surface)
                            } else {
                                d.bg(p.hover).text_color(p.secondary)
                            }
                        })
                        .child(t_lbl)
                        .on_click(cx.listener(move |a, _, _, cx| {
                            a.dialog.panel = Panel::NewReport(t_next.clone());
                            cx.notify()
                        })),
                );
            }
            top = top.child(bar);
        }
        top = top.child(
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
        if let Some(review) = &writing.review {
            let line = if review.failed {
                "AI tidy-up isn't available right now. Check the text, then publish."
            } else if review.raw.is_some() {
                "Tidied by AI. Check it, then publish."
            } else {
                "Check the text, then publish."
            };
            top = top.child(
                row()
                    .gap(px(4.))
                    .child(meta(line, p).text_color(p.tertiary))
                    .when(review.raw.is_some(), |d| {
                        d.child(meta("·", p).text_color(p.tertiary)).child(
                            div()
                                .id("tidy-undo-new")
                                .text_size(px(12.))
                                .text_color(p.secondary)
                                .cursor_pointer()
                                .hover(move |d| d.text_color(p.text))
                                .child("Undo")
                                .on_click(cx.listener(|a, _, w, cx| a.restore_written(w, cx))),
                        )
                    }),
            )
        }
        if recording.is_some() || writing.transcribing {
            top = top.child(meta(
                match recording {
                    Some(secs) => format!("Listening {}. Tap stop when you're done.", clock(secs)),
                    None => "Transcribing...".into(),
                },
                p,
            )
            .text_color(p.tertiary))
        }
        if let Some(error) = &writing.voice_error {
            top = top.child(meta(error.clone(), p).text_color(p.red))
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
                row()
                    .flex_none()
                    .gap(px(6.))
                    .when(writing.transcribe == Some(true), |d| {
                        let busy = writing.transcribing || self.dialog.saving;
                        d.child(
                            div()
                                .id("dictate-report")
                                .size(px(28.))
                                .flex()
                                .items_center()
                                .justify_center()
                                .rounded(px(7.))
                                .cursor_pointer()
                                .when(recording.is_some(), |d| d.bg(p.active))
                                .hover(move |d| d.bg(p.hover))
                                .child(if writing.transcribing {
                                    icon("Loader2", 14., p.secondary)
                                } else if recording.is_some() {
                                    icon("Square", 14., p.red)
                                } else {
                                    icon("Mic", 14., p.secondary)
                                })
                                .tooltip(move |w, cx| {
                                    gpui_component::tooltip::Tooltip::new(if recording.is_some() {
                                        "Stop dictating"
                                    } else {
                                        "Dictate the description"
                                    })
                                    .build(w, cx)
                                })
                                .when(!busy, |d| {
                                    d.on_click(cx.listener(|a, _, w, cx| a.toggle_dictation(w, cx)))
                                }),
                        )
                    })
                    .child(
                        primary("add-report", p)
                            .when(!can_save, |d| d.opacity(0.4))
                            .child(if writing.tidying {
                                "Tidying up...".to_string()
                            } else if writing.review.is_some() && self.publishing() {
                                "Publish".to_string()
                            } else {
                                format!("Add {one}")
                            })
                            .on_click(cx.listener(|a, _, w, cx| a.submit(false, w, cx))),
                    ),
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

#[cfg(test)]
mod tests {
    use super::{first_line, same_text};

    #[::core::prelude::v1::test]
    fn first_line_strips_markdown() {
        assert_eq!(first_line("\n- [ ] **Export** fails\nmore", 120, "x"), "Export fails");
        assert_eq!(first_line("## 1. Crash on   save", 120, "x"), "Crash on save");
        assert_eq!(first_line("```rust\nlet a = 1;", 120, "x"), "let a = 1;");
        assert_eq!(first_line("---\n> ***", 120, "Untitled report"), "Untitled report");
        assert_eq!(first_line("abcdef", 3, "x"), "abc");
    }

    #[::core::prelude::v1::test]
    fn same_text_ignores_spacing() {
        assert!(same_text("a\n\n- b", "a\n- b "));
        assert!(!same_text("a b", "a c"));
    }
}
