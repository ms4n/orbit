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
pub(crate) use board::owner_stack;
pub(crate) use sheet::ist;

pub const STATUSES: [(&str, &str); 3] = [
    ("new", "New"),
    ("in_progress", "In progress"),
    ("done", "Done"),
];
/// Days a report can sit untouched in New before it shows a quiet stale cue.
pub const STALE_DAYS: i64 = 7;
const NO_PROJECT: &str = "none";
const NO_TEAM: &str = "none";

/// The singular and plural names of a report type.
pub fn type_label(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "feature" => ("Feature request", "Feature Requests"),
        "task" => ("Work item", "Work"),
        _ => ("Bug report", "Bug Reports"),
    }
}

/// Every team a report effectively belongs to: direct `teamIds` plus the owning
/// `teamId` of any linked project. Deduplicated, direct teams first.
pub fn effective_team_ids(report: &Value, projects: &[Value]) -> Vec<String> {
    let mut out = team_ids(report);
    for pid in project_ids(report) {
        if let Some(tid) = projects
            .iter()
            .find(|p| p["id"] == pid.as_str())
            .and_then(|p| p["teamId"].as_str())
            .filter(|t| !t.is_empty())
        {
            if !out.iter().any(|existing| existing == tid) {
                out.push(tid.to_owned());
            }
        }
    }
    out
}

/// Whether the signed-in user may mutate a report (mirrors backend `canViewerMutateReport`):
/// - Super admins can edit everything.
/// - Own team's items, owned items, or items created by the user can be edited.
/// - Cross-team public items are read-only for non-super-admins.
pub fn can_edit_report_data(
    report: &Value,
    projects: &[Value],
    teams: &[Value],
    viewer_email: &str,
    is_super_admin: bool,
) -> bool {
    if is_super_admin {
        return true;
    }
    let me = viewer_email.trim();
    if !me.is_empty() {
        if items(report, "owners")
            .iter()
            .any(|o| o.as_str().is_some_and(|e| e.eq_ignore_ascii_case(me)))
        {
            return true;
        }
        if s(report, "createdBy").eq_ignore_ascii_case(me) {
            return true;
        }
    }
    let eff = effective_team_ids(report, projects);
    let mine = my_teams(teams, me);
    if eff.iter().any(|tid| mine.contains(tid)) {
        return true;
    }
    teams.is_empty() && eff.is_empty()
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
    public_team: Option<String>,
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
    /// Teams from GET /api/v1/reports/teams; None while unknown or when the
    /// server has no teams yet, which hides every team control.
    pub teams: Option<Vec<Value>>,
    /// Whole-list writes in flight, by report or team and field, with the
    /// latest list still to send once the one in flight is done.
    serial: std::collections::HashMap<String, Option<(String, Value)>>,
}

/// Applies a PATCH body to the board's copy of a report, as the server will.
pub fn apply_patch(report: &mut Value, patch: &Value) {
    let Some(map) = patch.as_object() else { return };
    for (key, value) in map {
        match key.as_str() {
            // The legacy single project replaces only the main one and keeps the others.
            "project" => {
                let mut ids = project_ids(report);
                if !ids.is_empty() {
                    ids.remove(0);
                }
                if let Some(id) = value.as_str() {
                    ids.retain(|k| k != id);
                    ids.insert(0, id.to_owned())
                }
                report["projectId"] = ids.first().map_or(Value::Null, |id| json!(id));
                report["projectIds"] = json!(ids);
            }
            "projects" => {
                report["projectId"] = value.get(0).cloned().unwrap_or(Value::Null);
                report["projectIds"] = value.clone();
            }
            "teams" => report["teamIds"] = value.clone(),
            key => report[key] = value.clone(),
        }
    }
}

/// Whether a card dropped in a lane may move there: anywhere when the board
/// isn't grouped, else only within a lane of its own projects.
pub fn drop_allowed(report: &Value, lane: Option<&str>, known: &[String]) -> bool {
    lane.is_none_or(|lane| project_keys(report, known).iter().any(|k| k == lane))
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

/// A report's projects in order, the first being its main one. Servers that
/// predate projectIds send only projectId.
pub fn project_ids(report: &Value) -> Vec<String> {
    let ids = strings(&report["projectIds"]);
    if !ids.is_empty() {
        return ids;
    }
    report["projectId"].as_str().map(|id| vec![id.to_owned()]).unwrap_or_default()
}

/// A report's teams; none from servers that predate teams.
pub fn team_ids(report: &Value) -> Vec<String> {
    strings(&report["teamIds"])
}

/// The ids of the teams this email belongs to.
pub fn my_teams(teams: &[Value], email: &str) -> Vec<String> {
    teams
        .iter()
        .filter(|t| items(t, "members").iter().any(|m| m.as_str().is_some_and(|m| m.eq_ignore_ascii_case(email))))
        .map(|t| s(t, "id"))
        .collect()
}

/// The keys a report files under among `known` ids, or `none` when it has none of them.
fn keys(ids: Vec<String>, known: &[String], none: &str) -> Vec<String> {
    let out: Vec<String> = ids.into_iter().filter(|id| known.contains(id)).collect();
    if out.is_empty() { vec![none.to_owned()] } else { out }
}
/// The project lanes a report shows in: each of its projects, or No project.
pub fn project_keys(report: &Value, known: &[String]) -> Vec<String> {
    keys(project_ids(report), known, NO_PROJECT)
}
/// The team keys a report filters under: each of its teams, or No team.
pub fn team_keys(report: &Value, known: &[String]) -> Vec<String> {
    keys(team_ids(report), known, NO_TEAM)
}

/// What a board shows, from its saved filter.
#[derive(Clone, Copy)]
pub(crate) struct BoardFilter<'a> {
    pub me: &'a str,
    pub mine: bool,
    /// The signed-in person's teams, when My teams is on.
    pub my_teams: Option<&'a [String]>,
    pub needs_info: bool,
    pub projects: &'a [String],
    pub teams: &'a [String],
    pub known_projects: &'a [String],
    pub known_teams: &'a [String],
}

impl BoardFilter<'_> {
    pub fn shows(&self, r: &Value) -> bool {
        let any = |picked: &[String], keys: Vec<String>| picked.is_empty() || keys.iter().any(|k| picked.contains(k));
        (!self.mine || items(r, "owners").iter().any(|o| *o == self.me))
            && self
                .my_teams
                .is_none_or(|mine| team_ids(r).iter().any(|t| mine.contains(t)))
            && (!self.needs_info || r["needsInfo"] == true)
            && any(self.projects, project_keys(r, self.known_projects))
            && any(self.teams, team_keys(r, self.known_teams))
    }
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

/// Takes the server's copy of a written report, or says the write failed.
fn take_report(app: &mut Orbit, result: anyhow::Result<Value>, cx: &mut Context<Orbit>) {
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
    /// A report's projects that still exist, main one first.
    pub fn projects_of(&self, report: &Value) -> Vec<&Value> {
        project_ids(report)
            .iter()
            .filter_map(|id| self.report_projects().iter().find(|p| p["id"] == id.as_str()))
            .collect()
    }
    /// The teams, or none when the server has no teams.
    pub fn report_teams(&self) -> &[Value] {
        self.reports.teams.as_deref().unwrap_or_default()
    }

    /// True when the signed-in user is the owner or a configured super admin.
    pub fn viewer_is_super_admin(&self) -> bool {
        self.reports.data["viewer"]["isSuperAdmin"] == true
    }

    /// True when the signed-in user may edit/drag/delete this report.
    pub fn can_edit_report(&self, report: &Value) -> bool {
        let me = s(&self.data["user"], "email");
        can_edit_report_data(
            report,
            self.report_projects(),
            self.report_teams(),
            &me,
            self.viewer_is_super_admin(),
        )
    }

    /// Active team slug when viewing a team board (`team:<slug>`).
    pub fn active_team_slug(&self) -> Option<&str> {
        self.route.strip_prefix("team:")
    }

    /// Look up a team by id, slug, or name (case-insensitive).
    pub fn team_by_ref(&self, r: &str) -> Option<&Value> {
        self.report_teams().iter().find(|t| {
            t["id"] == r
                || s(t, "slug").eq_ignore_ascii_case(r)
                || s(t, "name").eq_ignore_ascii_case(r)
        })
    }

    /// Active item count (New + In progress) for a team (including project-inherited items).
    pub fn active_team_count(&self, team_id: &str) -> usize {
        let projects = self.report_projects();
        self.reports()
            .iter()
            .filter(|r| {
                r["status"] != "done"
                    && effective_team_ids(r, projects)
                        .iter()
                        .any(|tid| tid == team_id)
            })
            .count()
    }

    /// Active items assigned to the current user across all teams.
    pub fn my_work_count(&self) -> usize {
        let me = s(&self.data["user"], "email");
        if me.is_empty() {
            return 0;
        }
        self.reports()
            .iter()
            .filter(|r| {
                r["status"] != "done"
                    && items(r, "owners")
                        .iter()
                        .any(|o| o.as_str().is_some_and(|e| e.eq_ignore_ascii_case(&me)))
            })
            .count()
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
        let task = cx.background_executor().spawn(async move {
            let reports = api.request("GET", "/api/v1/reports", Value::Null);
            let teams = api.request("GET", "/api/v1/reports/teams", Value::Null);
            (reports, teams)
        });
        cx.spawn(async move |this, cx| {
            let (result, teams) = task.await;
            let _ = this.update(cx, |app, cx| {
                if app.reports.account != account {
                    return;
                }
                app.reports.loading = false;
                app.reports.loaded = Some(Instant::now());
                match teams {
                    Ok(v) => app.reports.teams = Some(items(&v, "teams").to_vec()),
                    // An older server: no teams, so no team controls.
                    Err(e) if crate::data::status(&e) == Some(404) => app.reports.teams = None,
                    Err(_) => {}
                }
                match result {
                    Ok(mut data) => {
                        if let Some(embedded) = data.get("teams").and_then(|v| v.as_array()) {
                            app.reports.teams = Some(embedded.clone());
                        }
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
        {
            apply_patch(report, &patch);
            if patch.get("status").is_some() {
                report["statusChangedAt"] = json!(chrono::Utc::now().to_rfc3339());
            }
            report["updatedAt"] = json!(chrono::Utc::now().to_rfc3339());
        }
        cx.notify();
        let path = format!("/api/v1/reports/{id}");
        // Whole lists go one at a time, so the last click wins.
        let list = ["projects", "teams"].into_iter().find(|k| patch.get(*k).is_some());
        match list {
            Some(field) if patch.as_object().is_some_and(|m| m.len() == 1) => {
                self.serial_patch(format!("report:{id}:{field}"), path, patch, take_report, cx)
            }
            _ => self.report_request("PATCH", path, patch, cx),
        }
    }

    /// A PATCH that waits for the previous one with the same key; while one is
    /// in flight only the latest body waits, and `done` sees the last answer.
    pub(crate) fn serial_patch(
        &mut self,
        key: String,
        path: String,
        body: Value,
        done: fn(&mut Orbit, anyhow::Result<Value>, &mut Context<Orbit>),
        cx: &mut Context<Self>,
    ) {
        if let Some(waiting) = self.reports.serial.get_mut(&key) {
            *waiting = Some((path, body));
            return;
        }
        self.reports.serial.insert(key.clone(), None);
        let api = self.account_api();
        let account = self.reports.account.clone();
        let task = cx
            .background_executor()
            .spawn(async move { api.request("PATCH", &path, body) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            let _ = this.update(cx, |app, cx| {
                if app.reports.account != account {
                    return;
                }
                match app.reports.serial.remove(&key).flatten() {
                    Some((path, body)) if result.is_ok() => app.serial_patch(key, path, body, done, cx),
                    _ => done(app, result, cx),
                }
            });
        })
        .detach()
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
                if app.reports.account == account {
                    take_report(app, result, cx)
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
            json!({"projects":[],"teams":[],"mine":false,"myTeams":false,"grouped":false,"needsInfo":false})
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
        // An older server sends only projectId and no teams.
        assert_eq!(project_ids(&reports[0]), vec!["p1"]);
        assert!(team_ids(&reports[0]).is_empty());
        assert_eq!(items(&reports[0], "pages")[0]["title"], "Fix notes");
        assert_eq!(type_label(&s(&reports[0], "type")).1, "Bug Reports");
    }

    #[::core::prelude::v1::test]
    fn reads_projects_and_teams() {
        let r = json!({"projectId":"p2","projectIds":["p2","p1"],"teamIds":["t1"]});
        assert_eq!(project_ids(&r), vec!["p2", "p1"]);
        assert_eq!(team_ids(&r), vec!["t1"]);
        // An empty list falls back to projectId; nothing at all is no project.
        assert_eq!(project_ids(&json!({"projectId":"p1","projectIds":[]})), vec!["p1"]);
        assert!(project_ids(&json!({"projectId":null})).is_empty());
        assert!(team_ids(&json!({"teamIds":null})).is_empty());
        let teams = json!([
            {"id":"t1","name":"Web","members":["Ada@x.io","bo@x.io"]},
            {"id":"t2","name":"Mobile","members":["bo@x.io"]}
        ]);
        let teams = teams.as_array().unwrap();
        assert_eq!(my_teams(teams, "ada@x.io"), vec!["t1"]);
        assert_eq!(my_teams(teams, "bo@x.io"), vec!["t1", "t2"]);
        assert!(my_teams(teams, "cy@x.io").is_empty());
    }

    #[::core::prelude::v1::test]
    fn drops_only_into_own_lanes() {
        let known: Vec<String> = vec!["p1".into(), "p2".into()];
        let r = json!({"projectIds":["p1"]});
        assert!(drop_allowed(&r, None, &known));
        assert!(drop_allowed(&r, Some("p1"), &known));
        assert!(!drop_allowed(&r, Some("p2"), &known));
        assert!(!drop_allowed(&r, Some(NO_PROJECT), &known));
        assert!(drop_allowed(&json!({"projectIds":[]}), Some(NO_PROJECT), &known));
    }

    #[::core::prelude::v1::test]
    fn legacy_project_replaces_only_the_main_one() {
        let mut r = json!({"projectId":"p1","projectIds":["p1","p2","p3"]});
        apply_patch(&mut r, &json!({"project":"p4"}));
        assert_eq!(r["projectIds"], json!(["p4","p2","p3"]));
        assert_eq!(r["projectId"], "p4");
        // Already listed: it moves first.
        apply_patch(&mut r, &json!({"project":"p3"}));
        assert_eq!(r["projectIds"], json!(["p3","p2"]));
        // null drops only the main one.
        apply_patch(&mut r, &json!({"project":null}));
        assert_eq!(r["projectIds"], json!(["p2"]));
        assert_eq!(r["projectId"], "p2");
        apply_patch(&mut r, &json!({"project":null}));
        assert_eq!(r["projectIds"], json!([]));
        assert!(r["projectId"].is_null());
        // An older server's report with only projectId.
        let mut old = json!({"projectId":"p1"});
        apply_patch(&mut old, &json!({"project":"p2"}));
        assert_eq!(old["projectIds"], json!(["p2"]));
        apply_patch(&mut old, &json!({"projects":["p1","p2"],"teams":["t1"]}));
        assert_eq!(old["projectId"], "p1");
        assert_eq!(old["teamIds"], json!(["t1"]));
    }

    #[::core::prelude::v1::test]
    fn filters_by_projects_and_teams() {
        let known: Vec<String> = vec!["p1".into(), "p2".into()];
        let known_teams: Vec<String> = vec!["t1".into(), "t2".into()];
        let both = json!({"projectIds":["p1","p2"],"teamIds":["t1"],"owners":["ada@x.io"]});
        let loose = json!({"projectId":null,"teamIds":[],"owners":[]});
        let gone = json!({"projectIds":["deleted"],"teamIds":["deleted"],"owners":[]});
        let other = json!({"projectIds":["p2"],"teamIds":["t2"],"owners":[]});
        // A report shows in every lane it is tagged with; unknown ids count as none.
        assert_eq!(project_keys(&both, &known), vec!["p1", "p2"]);
        assert_eq!(project_keys(&loose, &known), vec![NO_PROJECT]);
        assert_eq!(project_keys(&gone, &known), vec![NO_PROJECT]);
        assert_eq!(team_keys(&gone, &known_teams), vec![NO_TEAM]);
        let none: Vec<String> = vec![];
        let base = BoardFilter {
            me: "ada@x.io",
            mine: false,
            my_teams: None,
            needs_info: false,
            projects: &none,
            teams: &none,
            known_projects: &known,
            known_teams: &known_teams,
        };
        let shown = |f: &BoardFilter| {
            [&both, &loose, &gone, &other].iter().map(|r| f.shows(r)).collect::<Vec<_>>()
        };
        assert_eq!(shown(&base), [true, true, true, true]);
        // My teams: only reports tagged with one of my teams.
        let mine: Vec<String> = vec!["t1".into()];
        assert_eq!(shown(&BoardFilter { my_teams: Some(&mine), ..base }), [true, false, false, false]);
        // No team, alone and with a team.
        let no_team: Vec<String> = vec![NO_TEAM.into()];
        assert_eq!(shown(&BoardFilter { teams: &no_team, ..base }), [false, true, true, false]);
        let t2_or_none: Vec<String> = vec!["t2".into(), NO_TEAM.into()];
        assert_eq!(shown(&BoardFilter { teams: &t2_or_none, ..base }), [false, true, true, true]);
        // Any of a report's projects matches.
        let p1: Vec<String> = vec!["p1".into()];
        let p2: Vec<String> = vec!["p2".into()];
        assert_eq!(shown(&BoardFilter { projects: &p1, ..base }), [true, false, false, false]);
        assert_eq!(shown(&BoardFilter { projects: &p2, ..base }), [true, false, false, true]);
        assert_eq!(shown(&BoardFilter { mine: true, ..base }), [true, false, false, false]);
    }

    #[::core::prelude::v1::test]
    fn multiteam_work_item_and_edit_permissions() {
        assert_eq!(type_label("task"), ("Work item", "Work"));
        let teams = vec![
            json!({"id":"t-eng","name":"Engineering","slug":"engineering","boardMode":"engineering","isPublic":true,"members":["dev@x.io"]}),
            json!({"id":"t-mkt","name":"Marketing","slug":"marketing","boardMode":"general","isPublic":false,"members":["mkt@x.io"]}),
        ];
        let projects = vec![
            json!({"id":"p-b2b","name":"B2B Portal","teamId":"t-eng","isPublic":false}),
        ];
        let eng_bug = json!({
            "id":"r1","type":"bug","projectIds":["p-b2b"],"teamIds":[],"owners":[],"createdBy":"dev@x.io"
        });
        // Project teamId inheritance resolves Engineering
        assert_eq!(effective_team_ids(&eng_bug, &projects), vec!["t-eng"]);
        // Super admin can always edit
        assert!(can_edit_report_data(&eng_bug, &projects, &teams, "boss@x.io", true));
        // Own team member can edit
        assert!(can_edit_report_data(&eng_bug, &projects, &teams, "dev@x.io", false));
        // Other team member cannot edit cross-team public item
        assert!(!can_edit_report_data(&eng_bug, &projects, &teams, "mkt@x.io", false));
    }
}
