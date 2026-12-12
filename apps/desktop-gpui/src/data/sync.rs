//! Task writes go to disk before the network. Replaying after restart uses
//! the same idempotency key. Keep conflicts at the front until the user decides.
use super::{Api, Store, status, store::hash, transient};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::VecDeque;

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
    fn replace_id(&mut self, local: &str, assigned: &str) {
        if self.task_id() == local {
            self.path = self.path.replacen(local, assigned, 1);
        }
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
            let mut draft = json!({
                "id":self.local_id(), "title":"", "priority":3, "status":"open",
                "sortOrder":self.key, "version":1, "labels":[], "source":"manual"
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
}

impl Queue {
    fn name(email: &str) -> String {
        format!("outbox-{}", hash(email))
    }

    fn render(&self, mut data: Value, offline: bool) -> Value {
        for mutation in &self.pending {
            mutation.project(&mut data, &Value::Null);
        }
        data["_queued"] = json!(self.pending.len());
        data["_offline"] = json!(offline);
        if let (Some(message), Some(m)) = (&self.blocked, self.pending.front()) {
            data["_conflict"] = json!({
                "path":m.path, "body":m.body, "message":message, "canOverwrite":m.method=="PATCH"
            });
        }
        data
    }
}

impl Api {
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
        queue.pending.push_back(Mutation {
            method: method.to_owned(),
            path: path.to_owned(),
            body,
            key: key.clone(),
        });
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
                Err(e) if matches!(status(&e), Some(401 | 403 | 412)) => return Err(e),
                Err(e) if direct == Some(&m.key) && status(&e) != Some(409) => {
                    queue.pending.pop_front();
                    store.save(&name, queue)?;
                    return Err(e);
                }
                Err(e) => {
                    queue.blocked = Some(e.to_string());
                    store.save(&name, queue)?;
                    return Ok(json!({"conflict":true,"queued":true}));
                }
            };
            let done = queue.pending.pop_front().unwrap();
            if done.path == "/api/v1/tasks"
                && let Some(assigned) = response["task"]["id"].as_str()
            {
                let local = done.local_id();
                for next in &mut queue.pending {
                    next.replace_id(&local, assigned);
                }
            }
            store.save(&name, queue)?;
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
                    mutation.method == "PATCH",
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
