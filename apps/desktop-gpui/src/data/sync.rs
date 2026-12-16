//! Task writes go to disk before the network. Replaying after restart uses
//! the same idempotency key. Keep conflicts at the front until the user decides.
use super::{Api, Store, status, store::hash, transient};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};

#[derive(Serialize, Deserialize)]
struct Mutation {
    method: String,
    path: String,
    body: Value,
    key: String,
}

impl Mutation {
    fn task_id(&self) -> &str {
        self.path
            .trim_start_matches("/api/v1/tasks/")
            .split('/')
            .next()
            .unwrap_or_default()
    }

    fn local_id(&self) -> String {
        format!("local-{}", self.key)
    }

    // Offline task creation can be followed by edits, subtasks and bulk actions.
    // Rewrite only structural references, never note text or task titles.
    // Tabs created offline are rewritten the same way in their own paths.
    fn replace_id(&mut self, local: &str, assigned: &str) {
        let (route, query) = self.path.split_once('?').unwrap_or((&self.path, ""));
        let route = route
            .split('/')
            .map(|part| if part == local { assigned } else { part })
            .collect::<Vec<_>>()
            .join("/");
        self.path = if query.is_empty() { route } else { format!("{route}?{query}") };
        if self.body["parentTaskId"] == local {
            self.body["parentTaskId"] = json!(assigned);
        }
        if let Some(ids) = self.body["taskIds"].as_array_mut() {
            for id in ids.iter_mut().filter(|id| **id == local) {
                *id = json!(assigned);
            }
        }
    }

    // Apply the pending intent over the last known server snapshot. The actual
    // row returned by the Worker takes precedence once a mutation has landed.
    fn project(&self, data: &mut Value, response: &Value) {
        // A tab write changes the task's tab list only: never the task row.
        if page_target(&self.path).is_some() {
            let local = (self.method == "POST").then(|| self.local_id());
            project_page(data, &self.method, &self.path, &self.body, response, local);
            return;
        }
        let labels = data["labels"].as_array().cloned().unwrap_or_default();
        let Some(tasks) = data["tasks"].as_array_mut() else {
            return;
        };
        if let Some(id) = response["task"]["id"].as_str() {
            tasks.retain(|t| t["id"] != id);
            let task = &response["task"];
            if task["deletedAt"].is_null()
                && matches!(task["status"].as_str(), Some("open" | "waiting"))
            {
                tasks.push(task.clone());
            }
            if response["nextOccurrence"].is_object() {
                tasks.push(response["nextOccurrence"].clone());
            }
            return;
        }
        if self.path == "/api/v1/tasks" {
            let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let mut draft = json!({
                "id":self.local_id(), "title":"", "priority":3, "status":"open",
                "sortOrder":next_sort_order(&self.key), "version":1, "labels":[], "source":"manual",
                "createdAt":now, "updatedAt":now,
            });
            patch(&mut draft, &self.body, &labels);
            tasks.push(draft);
            return;
        }
        let bulk = self.path == "/api/v1/tasks/bulk";
        let body = if bulk {
            &self.body["patch"]
        } else {
            &self.body
        };
        tasks.retain_mut(|task| {
            let applies = if bulk {
                self.body["taskIds"]
                    .as_array()
                    .is_some_and(|ids| ids.contains(&task["id"]))
            } else {
                task["id"] == self.task_id()
            };
            if !applies {
                return true;
            }
            if self.method == "DELETE"
                || self
                    .path
                    .split('?')
                    .next()
                    .is_some_and(|p| p.ends_with("/complete"))
                || body["delete"] == true
            {
                return false;
            }
            patch(task, body, &labels);
            task["version"] = json!(task["version"].as_u64().unwrap_or(0) + 1);
            task["status"] != "completed" && task["status"] != "cancelled"
        });
    }
}

/// Where the server will put a new task: its own clock-based order, read
/// from the write's time-ordered key so the draft keeps its place on every
/// render and after a restart. Older random keys sort by the key itself.
pub(crate) fn next_sort_order(key: &str) -> String {
    let Some(ms) = uuid::Uuid::parse_str(key)
        .ok()
        .and_then(|id| id.get_timestamp())
        .map(|t| { let (s, n) = t.to_unix(); s * 1000 + u64::from(n) / 1_000_000 })
    else {
        return key.to_string();
    };
    let mut digits = Vec::new();
    let mut n = ms;
    loop {
        digits.push(std::char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
        if n == 0 {
            break;
        }
    }
    let base: String = digits.iter().rev().collect();
    format!("{base:0>10}-{}", &key[key.len() - 4..])
}

/// A write shown before the server has it, as the outbox shows it offline:
/// a new task appears as `local-<key>`, a new tab likewise.
pub(crate) fn project_write(data: &mut Value, method: &str, path: &str, body: &Value, key: &str) {
    Mutation { method: method.into(), path: path.into(), body: body.clone(), key: key.into() }
        .project(data, &Value::Null)
}

/// The task and tab of a tab write: Some((task, None)) for a new tab,
/// Some((task, Some(tab))) for one tab, None for anything else.
pub(crate) fn page_target(path: &str) -> Option<(&str, Option<&str>)> {
    let rest = path.split('?').next()?.strip_prefix("/api/v1/tasks/")?;
    let mut parts = rest.split('/');
    let task = parts.next()?;
    (parts.next()? == "pages").then_some(())?;
    match (parts.next(), parts.next()) {
        (None, _) => Some((task, None)),
        (Some(page), None) if !page.is_empty() => Some((task, Some(page))),
        _ => None,
    }
}

/// Applies a tab write to the task's tab titles (lists carry no tab text).
/// `local` is the id a new tab goes by until the server gives it one.
pub(crate) fn project_page(
    data: &mut Value,
    method: &str,
    path: &str,
    body: &Value,
    response: &Value,
    local: Option<String>,
) {
    let Some((task_id, page)) = page_target(path) else {
        return;
    };
    let Some(task) = data["tasks"]
        .as_array_mut()
        .and_then(|ts| ts.iter_mut().find(|t| t["id"] == task_id))
    else {
        return;
    };
    if !task["pages"].is_array() {
        task["pages"] = json!([]);
    }
    let pages = task["pages"].as_array_mut().unwrap();
    let summary = |page: &Value| {
        let mut page = page.clone();
        if let Some(map) = page.as_object_mut() {
            map.remove("body");
        }
        page
    };
    match (method, page) {
        ("POST", None) => {
            let row = if response["page"].is_object() {
                summary(&response["page"])
            } else {
                let next = pages.iter().filter_map(|p| p["sortOrder"].as_i64()).max().map_or(0, |n| n + 1);
                json!({
                    "id": local.unwrap_or_default(), "title": body["title"], "sortOrder": next,
                    "createdAt": "", "updatedAt": "",
                })
            };
            pages.retain(|p| p["id"] != row["id"]);
            pages.push(row);
        }
        ("PATCH", Some(id)) => {
            if let Some(row) = pages.iter_mut().find(|p| p["id"] == id) {
                if response["page"].is_object() {
                    *row = summary(&response["page"]);
                } else {
                    for key in ["title", "sortOrder"] {
                        if !body[key].is_null() {
                            row[key] = body[key].clone()
                        }
                    }
                }
            }
        }
        ("DELETE", Some(id)) => pages.retain(|p| p["id"] != id),
        _ => {}
    }
    pages.sort_by(|a, b| {
        (a["sortOrder"].as_i64(), s_of(a, "createdAt")).cmp(&(b["sortOrder"].as_i64(), s_of(b, "createdAt")))
    });
}

/// A tab write still waiting to go out, over a task's full tabs.
fn overlay_page(task: &mut Value, m: &Mutation) {
    let Some((task_id, page)) = page_target(&m.path) else {
        return;
    };
    if task["id"] != task_id {
        return;
    }
    let mut data = json!({"tasks":[task.take()]});
    project_page(&mut data, &m.method, &m.path, &m.body, &Value::Null, Some(m.local_id()));
    *task = data["tasks"][0].take();
    let id = page.map(str::to_owned).unwrap_or_else(|| m.local_id());
    if let Some(row) = task["pages"]
        .as_array_mut()
        .and_then(|ps| ps.iter_mut().find(|p| p["id"] == id.as_str()))
    {
        if m.body["body"].is_string() {
            row["body"] = m.body["body"].clone()
        } else if row["body"].is_null() {
            row["body"] = json!("")
        }
    }
}

fn s_of<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn patch(task: &mut Value, body: &Value, labels: &[Value]) {
    if let Some(changes) = body.as_object() {
        for (field, value) in changes {
            match field.as_str() {
                "labelIds" | "labelNames" => {
                    let prop = if field == "labelIds" { "id" } else { "name" };
                    if let Some(selected) = value.as_array() {
                        task["labels"] = Value::Array(
                            labels
                                .iter()
                                .filter(|l| selected.contains(&l[prop]))
                                .cloned()
                                .collect(),
                        );
                    }
                }
                "version" | "force" => {}
                _ => task[field] = value.clone(),
            }
        }
    }
}

#[derive(Serialize, Deserialize, Default)]
struct Queue {
    pending: VecDeque<Mutation>,
    blocked: Option<String>,
    #[serde(default)]
    can_overwrite: bool,
    // Background jobs can arrive with a temporary id after a refresh assigned
    // the real id. Keep recent mappings across refreshes and app restarts.
    #[serde(default)]
    assigned: VecDeque<(String, String)>,
}

impl Queue {
    fn name(email: &str) -> String {
        format!("outbox-{}", hash(email))
    }

    fn render(&self, mut data: Value, offline: bool) -> Value {
        // A completion or deletion hides its row. An offline Undo still
        // needs the row, including changes queued before it was hidden.
        // Capture the server copy before applying the optimistic changes.
        // Include only the relevant task and only in the in-memory snapshot.
        if let (Some(message), Some(m)) = (&self.blocked, self.pending.front()) {
            let remote = data["tasks"]
                .as_array()
                .and_then(|rows| rows.iter().find(|t| t["id"] == m.task_id()));
            data["_conflict"] = json!({
                "path":m.path, "body":m.body, "message":message,
                "canOverwrite":self.can_overwrite, "remote":remote
            });
        }
        let mut hidden = HashMap::new();
        for mutation in &self.pending {
            let id = mutation.task_id();
            let path = mutation.path.split('?').next().unwrap_or_default();
            if page_target(path).is_none()
                && let Some(tasks) = data["tasks"].as_array_mut()
            {
                if (mutation.method == "DELETE" || path.ends_with("/complete"))
                    && let Some(row) = tasks.iter().find(|row| row["id"] == id)
                {
                    let mut previous = row.clone();
                    if path.ends_with("/complete") {
                        previous["version"] =
                            json!(row["version"].as_u64().unwrap_or_default() + 1);
                        previous["status"] = json!("open");
                    }
                    hidden.insert(id, previous);
                }
                if (path.ends_with("/restore") || path.ends_with("/reopen"))
                    && let Some(row) = hidden.remove(id)
                {
                    tasks.push(row);
                }
            }
            mutation.project(&mut data, &Value::Null);
        }
        if !self.assigned.is_empty() {
            data["_assigned"] = Value::Object(
                self.assigned
                    .iter()
                    .map(|(temp, id)| (temp.clone(), json!(id)))
                    .collect(),
            );
        }
        data["_queued"] = json!(self.pending.len());
        data["_offline"] = json!(offline);
        data
    }
}

impl Api {
    pub(super) fn assigned_task(&self, email: &str, temporary: &str) -> Result<Option<String>> {
        let queue: Queue = self.shared.store.read(&Queue::name(email))?;
        Ok(queue
            .assigned
            .into_iter()
            .find(|(temp, _)| temp == temporary)
            .map(|(_, id)| id))
    }

    pub(super) fn mutate(
        &self,
        email: &str,
        method: &str,
        path: &str,
        body: Value,
        key: String,
    ) -> Result<Value> {
        let name = Queue::name(email);
        let mut queue: Queue = self.shared.store.read(&name)?;
        let mut mutation = Mutation {
            method: method.to_owned(),
            path: path.to_owned(),
            body,
            key: key.clone(),
        };
        for (temporary, assigned) in &queue.assigned {
            mutation.replace_id(temporary, assigned);
        }
        queue.pending.push_back(mutation);
        self.shared.store.save(&name, &queue)?;
        self.replay(email, &mut queue, Some(&key))
    }

    // Caller holds the changes lock, which serializes login, switch and logout.
    // On a retryable failure leave the entry untouched. A permanent failure of
    // a background replay needs user action rather than silently losing data.
    fn replay(&self, email: &str, queue: &mut Queue, direct: Option<&str>) -> Result<Value> {
        let store = &self.shared.store;
        let name = Queue::name(email);
        let mut last = Value::Null;
        while queue.blocked.is_none() && !queue.pending.is_empty() {
            ensure!(self.active()? == email, "The active account changed");
            let m = queue.pending.front().unwrap();
            let response = match self.json(&m.method, &m.path, &m.body, &m.key) {
                Ok(data) => data,
                Err(e) if transient(&e) => return Ok(json!({"queued":true})),
                // Don't consume the log after ambiguous responses (e.g.
                // the server committed but its response was truncated).
                Err(e) if matches!(status(&e), None | Some(401 | 403 | 412)) => return Err(e),
                Err(e) if direct == Some(&m.key) && status(&e) != Some(409) => {
                    queue.pending.pop_front();
                    store.save(&name, queue)?;
                    return Err(e);
                }
                Err(e) => {
                    queue.can_overwrite = status(&e) == Some(409) && m.method == "PATCH";
                    queue.blocked = Some(e.to_string());
                    store.save(&name, queue)?;
                    return Ok(json!({"conflict":true,"queued":true}));
                }
            };
            let done = queue.pending.pop_front().unwrap();
            // The editor can still be debouncing a draft on the UI thread.
            // Move it and publish its new id together, outside all network I/O.
            // The app shows a new task as local-<key> at once, online too, so
            // every create maps its draft id to the one the server gave it.
            let assigning = done.path == "/api/v1/tasks";
            // A tab made offline: later edits to it go to the id it was given.
            if done.method == "POST"
                && matches!(page_target(&done.path), Some((_, None)))
                && let Some(assigned) = response["page"]["id"].as_str()
            {
                let local = done.local_id();
                for next in &mut queue.pending {
                    next.replace_id(&local, assigned);
                }
                queue.assigned.push_front((local, assigned.to_owned()));
                queue.assigned.truncate(256);
            }
            let draft_lock = assigning.then(|| self.shared.drafts.lock().unwrap());
            if assigning && let Some(assigned) = response["task"]["id"].as_str() {
                let local = done.local_id();
                for next in &mut queue.pending {
                    next.replace_id(&local, assigned);
                }
                store.move_draft(email, &local, assigned)?;
                queue.assigned.push_front((local, assigned.to_owned()));
                queue.assigned.truncate(256);
            }
            store.save(&name, queue)?;
            drop(draft_lock);
            let snapshot = Store::snapshot(email);
            let mut cached: Value = store.read(&snapshot)?;
            if cached["user"]["email"] == email {
                done.project(&mut cached, &response);
                store.save(&snapshot, &cached)?;
            }
            last = response;
        }
        if queue.blocked.is_some() {
            return Ok(json!({"conflict":true,"queued":true}));
        }
        Ok(last)
    }

    /// One task with its tabs' text (GET /api/v1/tasks/:id), kept on this
    /// device for offline use, with tab writes still in the outbox applied
    /// over it. Offline with no saved copy: Ok(Null).
    pub fn task_detail(&self, id: &str) -> Result<Value> {
        let email = self.active()?;
        ensure!(!email.is_empty(), "No active account");
        let name = format!("detail-{}-{}", hash(&email), hash(id));
        let store = &self.shared.store;
        let mut task = match self.json("GET", &format!("/api/v1/tasks/{id}"), &Value::Null, "") {
            Ok(data) => {
                store.save(&name, &data["task"])?;
                data["task"].clone()
            }
            Err(e) if transient(&e) => store.read(&name)?,
            Err(e) => return Err(e),
        };
        if task.is_null() {
            return Ok(task);
        }
        let queue: Queue = store.read(&Queue::name(&email))?;
        for m in &queue.pending {
            overlay_page(&mut task, m);
        }
        Ok(task)
    }

    pub fn bootstrap(&self) -> Result<Value> {
        let _guard = self.shared.changes.lock().unwrap();
        self.refresh()
    }

    fn refresh(&self) -> Result<Value> {
        let mut email = self.active()?;
        let store = &self.shared.store;
        // Always let the server authenticate the user before reading offline
        // data. Only a transport outage is allowed to fall back to a snapshot.
        let fetch = || self.json("GET", "/api/v1/bootstrap", &Value::Null, "");
        let mut data = match fetch() {
            Ok(data) => data,
            Err(e) if status(&e) == Some(401) => return Ok(Value::Null),
            Err(e) if matches!(status(&e), Some(403 | 412)) && self.account.is_none() => {
                // Retry once without the removed account's header. The server
                // may already have switched to another signed-in account.
                if self.cookie().is_empty() {
                    return Ok(Value::Null);
                }
                match fetch() {
                    Ok(data) => data,
                    Err(e) if matches!(status(&e), Some(401 | 403 | 412)) => {
                        return Ok(Value::Null);
                    }
                    Err(e) => return Err(e),
                }
            }
            Err(e) if transient(&e) && !email.is_empty() => {
                let cached: Value = store.read(&Store::snapshot(&email))?;
                if cached["user"]["email"] != email {
                    return Err(e);
                }
                let queue: Queue = store.read(&Queue::name(&email))?;
                return Ok(queue.render(cached, true));
            }
            Err(e) => return Err(e),
        };
        email = data["user"]["email"]
            .as_str()
            .context("Missing Orbit account")?
            .to_lowercase();
        let snapshot = Store::snapshot(&email);
        store.save(&snapshot, &data)?;
        let mut queue: Queue = store.read(&Queue::name(&email))?;
        let mut offline = false;
        if !queue.pending.is_empty() && queue.blocked.is_none() {
            let replayed = self.replay(&email, &mut queue, None)?;
            offline = replayed["queued"] == true && queue.blocked.is_none();
            if !offline {
                match fetch() {
                    Ok(updated) => {
                        data = updated;
                        store.save(&snapshot, &data)?;
                    }
                    Err(e) if transient(&e) => offline = true,
                    Err(e) if status(&e) == Some(401) => return Ok(Value::Null),
                    Err(e) => return Err(e),
                }
            }
            if offline {
                data = store.read(&snapshot)?;
            }
        }
        Ok(queue.render(data, offline))
    }

    pub fn resolve(&self, overwrite: bool) -> Result<Value> {
        let _guard = self.shared.changes.lock().unwrap();
        let name = Queue::name(&self.active()?);
        let mut queue: Queue = self.shared.store.read(&name)?;
        if queue.blocked.take().is_some() {
            if overwrite {
                let mutation = queue.pending.front_mut().context("No pending change")?;
                ensure!(
                    queue.can_overwrite && mutation.method == "PATCH",
                    "Only task edits can overwrite conflicts"
                );
                mutation.body["force"] = json!(true);
            } else {
                queue.pending.pop_front();
            }
            self.shared.store.save(&name, &queue)?;
        }
        self.refresh()
    }
}
