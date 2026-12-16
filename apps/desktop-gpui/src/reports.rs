//! Bug reports and feature requests: the team's shared feedback boards, as in
//! the web app's ReportBoardView. Reports live outside the task bootstrap, so
//! they load on their own from /api/v1/reports and write straight through
//! (they are shared by every Orbit user, so there is no offline queue).
use super::*;
mod board;
mod new;
mod panel;
mod roadmap;
mod sheet;
pub(crate) use sheet::ist;

pub const STATUSES: [(&str, &str); 3] = [
    ("new", "New"),
    ("in_progress", "In progress"),
    ("done", "Done"),
];
/// Days a report can sit untouched in New before it shows a quiet stale cue.
pub const STALE_DAYS: i64 = 7;
const NO_PROJECT: &str = "none";

/// The singular and plural names of a report type.
pub fn type_label(kind: &str) -> (&'static str, &'static str) {
    if kind == "feature" {
        ("Feature request", "Feature Requests")
    } else {
        ("Bug report", "Bug Reports")
    }
}

#[derive(Default)]
pub(crate) struct ReportsState {
    /// { reports, projects, users } from GET /api/v1/reports.
    pub data: Value,
    account: String,
    loading: bool,
    loaded: Option<Instant>,
    pub error: Option<String>,
    /// The report open in the sheet.
    pub open: Option<String>,
    /// In the Works, as visitors see it: { reports, projects }.
    pub public: Value,
    public_loading: bool,
    public_loaded: Option<Instant>,
    public_error: bool,
    public_kind: String,
    public_project: Option<String>,
    /// The public report open in the sheet, by number, and its tab.
    pub public_open: Option<i64>,
    pub public_tab: Option<String>,
    /// The read-only Markdown view in the sheet: key, text, view.
    reader: Option<(String, String, Entity<markdown_editor::BlockEditorState>)>,
    /// The new report dialog's voice and tidy-up, and this session's tidy notes.
    pub writing: new::Writing,
    /// The editors of the open team report.
    editor: Option<panel::ReportEditor>,
}

fn parse_time(iso: &str) -> Option<chrono::DateTime<chrono::Utc>> {
    chrono::DateTime::parse_from_rfc3339(iso)
        .ok()
        .map(|t| t.with_timezone(&chrono::Utc))
}

/// "3d", "5h", "now": how long ago, kept short for cards.
pub fn ago(iso: &str, now: chrono::DateTime<chrono::Utc>) -> String {
    let Some(then) = parse_time(iso) else {
        return String::new();
    };
    let mins = ((now - then).num_seconds() as f64 / 60.).round().max(0.) as i64;
    if mins < 1 {
        return "now".into();
    }
    if mins < 60 {
        return format!("{mins}m");
    }
    let hours = (mins as f64 / 60.).round() as i64;
    if hours < 24 {
        return format!("{hours}h");
    }
    let days = (hours as f64 / 24.).round() as i64;
    if days < 30 {
        return format!("{days}d");
    }
    format!("{}mo", (days as f64 / 30.).round() as i64)
}

/// Whole days a report has sat in New untouched, when it counts as stale.
pub fn stale_days(report: &Value, now: chrono::DateTime<chrono::Utc>) -> Option<i64> {
    if report["status"] != "new" || report["needsInfo"] == true {
        return None;
    }
    let days = (now - parse_time(report["updatedAt"].as_str()?)?).num_days();
    (days >= STALE_DAYS).then_some(days)
}

/// Done and total of the Markdown checklist items, if there are any.
pub fn checklist(body: &str) -> Option<(usize, usize)> {
    let mut done = 0;
    let mut total = 0;
    for line in body.lines() {
        let line = line.trim_start();
        let Some(rest) = line
            .strip_prefix("- ")
            .or_else(|| line.strip_prefix("* "))
            .or_else(|| line.strip_prefix("+ "))
        else {
            continue;
        };
        if rest.starts_with("[ ]") {
            total += 1
        } else if rest.starts_with("[x]") || rest.starts_with("[X]") {
            total += 1;
            done += 1
        }
    }
    (total > 0).then_some((done, total))
}

/// How many images the Markdown body holds.
pub fn shots(body: &str) -> usize {
    body.match_indices("![")
        .filter(|(i, _)| body[*i..].find("](").is_some_and(|end| !body[*i..*i + end].contains('\n')))
        .count()
}

/// Two letters for an owner: from the name, else the email's local part.
pub fn initials(name: &str, email: &str) -> String {
    let source = if name.is_empty() {
        email.split('@').next().unwrap_or(email)
    } else {
        name
    };
    let parts: Vec<String> = source
        .split(|c: char| c.is_whitespace() || matches!(c, '.' | '_' | '-'))
        .map(|w| w.chars().filter(|c| c.is_alphanumeric()).collect::<String>())
        .filter(|w| !w.is_empty())
        .collect();
    let mut out: String = parts
        .iter()
        .take(2)
        .filter_map(|w| w.chars().next())
        .collect();
    out = out.to_uppercase();
    if out.is_empty() { "?".into() } else { out }
}

impl Orbit {
    pub fn reports(&self) -> &[Value] {
        items(&self.reports.data, "reports")
    }
    pub fn report(&self, id: &str) -> Option<&Value> {
        self.reports().iter().find(|r| r["id"] == id)
    }
    pub fn report_projects(&self) -> &[Value] {
        items(&self.reports.data, "projects")
    }
    pub fn report_project(&self, id: &Value) -> Option<&Value> {
        let id = id.as_str()?;
        self.report_projects().iter().find(|p| p["id"] == id)
    }

    /// How many reports of a type are still New, for the sidebar.
    pub fn new_reports(&self, kind: &str) -> usize {
        self.reports()
            .iter()
            .filter(|r| r["type"] == kind && r["status"] == "new")
            .count()
    }

    /// Loads the boards, at most every 20 s unless forced.
    pub fn load_reports(&mut self, force: bool, cx: &mut Context<Self>) {
        let account = s(&self.data["user"], "email");
        if account.is_empty() || self.reports.loading {
            return;
        }
        if account != self.reports.account {
            self.reports = ReportsState {
                account: account.clone(),
                ..Default::default()
            };
        } else if !force
            && self
                .reports
                .loaded
                .is_some_and(|t| t.elapsed() < Duration::from_secs(20))
        {
            return;
        }
        self.reports.loading = true;
        let api = self.account_api();
        let task = cx
            .background_executor()
            .spawn(async move { api.request("GET", "/api/v1/reports", Value::Null) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |app, cx| {
                if app.reports.account != account {
                    return;
                }
                app.reports.loading = false;
                app.reports.loaded = Some(Instant::now());
                match result {
                    Ok(mut data) => {
                        // Reports still on their way to the server stay on the board.
                        let sending: Vec<Value> = items(&app.reports.data, "reports")
                            .iter()
                            .filter(|r| s(r, "id").starts_with("local-"))
                            .cloned()
                            .collect();
                        if let Some(rs) = data["reports"].as_array_mut() {
                            rs.extend(sending)
                        }
                        app.reports.data = data;
                        app.reports.error = None;
                    }
                    Err(e) => app.reports.error = Some(format!("{e:#}")),
                }
                cx.notify()
            });
        })
        .detach()
    }

    /// Changes a report here at once, then on the server; a failure says so
    /// and reloads the board.
    pub fn update_report(&mut self, id: &str, patch: Value, cx: &mut Context<Self>) {
        if let Some(report) = self.reports.data["reports"]
            .as_array_mut()
            .and_then(|rs| rs.iter_mut().find(|r| r["id"] == id))
            && let Some(map) = patch.as_object()
        {
            for (key, value) in map {
                match key.as_str() {
                    "project" => report["projectId"] = value.clone(),
                    key => report[key] = value.clone(),
                }
            }
            if patch.get("status").is_some() {
                report["statusChangedAt"] = json!(chrono::Utc::now().to_rfc3339());
            }
            report["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
        }
        cx.notify();
        self.report_request("PATCH", format!("/api/v1/reports/{id}"), patch, cx)
    }

    /// Writes a report change and takes the server's copy back.
    pub fn report_request(
        &mut self,
        method: &'static str,
        path: String,
        body: Value,
        cx: &mut Context<Self>,
    ) {
        let api = self.account_api();
        let account = self.reports.account.clone();
        let task = cx
            .background_executor()
            .spawn(async move { api.request(method, &path, body) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |app, cx| {
                if app.reports.account != account {
                    return;
                }
                match result {
                    Ok(value) => {
                        if let Some(report) = value.get("report").filter(|r| r.is_object())
                            && let Some(rs) = app.reports.data["reports"].as_array_mut()
                        {
                            match rs.iter_mut().find(|r| r["id"] == report["id"]) {
                                Some(slot) => *slot = report.clone(),
                                None => rs.push(report.clone()),
                            }
                            cx.notify()
                        }
                    }
                    Err(e) => {
                        app.toast(format!("Couldn’t save the report · {e:#}"), cx);
                        app.load_reports(true, cx)
                    }
                }
            });
        })
        .detach()
    }

    /// The remembered filter of a board, per account and type.
    fn report_filter(&self, kind: &str) -> Value {
        let account = s(&self.data["user"], "email");
        let saved = &self.prefs["reportFilter"][account.as_str()][kind];
        if saved.is_object() {
            saved.clone()
        } else {
            json!({"projects":[],"mine":false,"grouped":false,"needsInfo":false})
        }
    }
    fn save_report_filter(&mut self, kind: &str, filter: Value, cx: &mut Context<Self>) {
        let account = s(&self.data["user"], "email");
        if !self.prefs["reportFilter"].is_object() {
            self.prefs["reportFilter"] = json!({});
        }
        if !self.prefs["reportFilter"][account.as_str()].is_object() {
            self.prefs["reportFilter"][account.as_str()] = json!({});
        }
        self.prefs["reportFilter"][account.as_str()][kind] = filter;
        self.save_prefs();
        cx.notify()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[::core::prelude::v1::test]
    fn reads_report_signals() {
        let now = chrono::Utc::now();
        let old = (now - chrono::Duration::days(9)).to_rfc3339();
        let report = json!({"status":"new","needsInfo":false,"updatedAt":old});
        assert_eq!(stale_days(&report, now), Some(9));
        assert_eq!(
            stale_days(&json!({"status":"new","needsInfo":true,"updatedAt":old}), now),
            None
        );
        assert_eq!(
            stale_days(&json!({"status":"done","updatedAt":old}), now),
            None
        );
        assert_eq!(ago(&old, now), "9d");
        assert_eq!(ago(&now.to_rfc3339(), now), "now");
        assert_eq!(
            checklist("- [x] one\n- [ ] two\n* [X] three\ntext"),
            Some((2, 3))
        );
        assert_eq!(checklist("no list"), None);
        assert_eq!(shots("![a](/x.png) and ![b](/y.png)"), 2);
        assert_eq!(initials("Ada Lovelace", "ada@x.io"), "AL");
        assert_eq!(initials("", "sam.jones@x.io"), "SJ");
        assert_eq!(initials("", "@"), "?");
    }

    #[::core::prelude::v1::test]
    fn parses_reports_payload() {
        let payload: Value = serde_json::from_str(
            r##"{
            "reports":[{"id":"r1","number":12,"type":"bug","title":"Export fails","body":"",
                "status":"in_progress","priority":"high","projectId":"p1","owners":["a@x.io"],
                "hiddenFromPublic":true,"needsInfo":false,"target":"This week","sortOrder":"m",
                "createdAt":"2026-12-01T10:00:00.000Z","updatedAt":"2026-12-02T10:00:00.000Z",
                "pages":[{"id":"g1","title":"Fix notes","body":"","sortOrder":"a","isPublic":false}],
                "pinnedPageId":null,"timeline":[{"status":"new","at":"2026-12-01T10:00:00.000Z"}]}],
            "projects":[{"id":"p1","name":"Web","color":"#007AFF","isPublic":true}],
            "users":[{"email":"a@x.io","name":"Ada"}]
        }"##,
        )
        .unwrap();
        let reports = items(&payload, "reports");
        assert_eq!(reports[0]["number"], 12);
        assert_eq!(items(&reports[0], "pages")[0]["title"], "Fix notes");
        assert_eq!(type_label(&s(&reports[0], "type")).1, "Bug Reports");
    }
}
