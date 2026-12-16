// Keep writes in typing order. An old bootstrap never replaces a newer local edit.
use super::*;
use std::sync::mpsc;
pub enum Job {
    Refresh,
    Login,
    Resolve(bool),
    /// Method, path, body, and the key a write the app already shows goes by.
    Write(String, String, Value, Option<String>),
}
pub struct Queue {
    tx: mpsc::Sender<(data::Api, Job)>,
    pub pending: usize,
    done: async_channel::Receiver<()>,
}
impl Queue {
    pub fn new(cx: &mut Context<Orbit>) -> Self {
        let (tx, rx) = mpsc::channel::<(data::Api, Job)>();
        let (send, receive) = async_channel::unbounded::<(anyhow::Result<Value>, bool)>();
        let (finished, done) = async_channel::unbounded();
        std::thread::spawn(move || {
            for (api, job) in rx {
                let auth = matches!(job, Job::Login)
                    || matches!(&job,Job::Write(_,path,..) if path.starts_with("/auth/"));
                let result = (|| match job {
                    Job::Login => api.login(),
                    Job::Refresh => api.bootstrap(),
                    Job::Resolve(force) => api.resolve(force),
                    Job::Write(method, path, body, key) => {
                        let reply = api.request_keyed(&method, &path, body, key)?;
                        if path == "/auth/logout" && reply["user"].is_null() {
                            return Ok(Value::Null);
                        }
                        if auth {
                            api.for_account("").bootstrap()
                        } else {
                            api.bootstrap()
                        }
                    }
                })();
                let _ = finished.send_blocking(());
                let _ = send.send_blocking((result, auth));
            }
        });
        cx.spawn(async move |this, cx| {
            while let Ok((result, auth)) = receive.recv().await {
                if this
                    .update(cx, |app, cx| {
                        app.queue.pending -= 1;
                        app.queue.done.try_recv().ok();
                        app.ready = true;
                        if auth {
                            app.logging_in = false;
                            app.auth_pending = false
                        }
                        match result {
                            Ok(value) if app.queue.pending == 0 || auth => app.adopt(value, cx),
                            Err(err) => {
                                if !auth {
                                    app.closing = false;
                                }
                                app.toast(format!("{err:#}"), cx);
                                if app.queue.pending == 0 && !app.data.is_null() && !app.retrying {
                                    app.retrying = true;
                                    app.refresh(cx);
                                }
                            }
                            _ => {}
                        }
                        if app.closing && app.queue.pending == 0 {
                            cx.quit()
                        }
                        cx.notify();
                    })
                    .is_err()
                {
                    break;
                }
            }
        })
        .detach();
        Self {
            tx,
            pending: 0,
            done,
        }
    }
    pub fn drain(&self) -> impl Future<Output = ()> + use<> {
        let pending = self.pending;
        let done = self.done.clone();
        async move {
            for _ in 0..pending {
                if done.recv().await.is_err() {
                    break;
                }
            }
        }
    }
}
impl Orbit {
    pub fn enqueue(&mut self, job: Job, cx: &mut Context<Self>) {
        let api = if matches!(job, Job::Refresh | Job::Login) {
            self.api.clone()
        } else {
            self.account_api()
        };
        if self.queue.tx.send((api, job)).is_ok() {
            self.queue.pending += 1
        } else {
            self.toast("Could not reach the sync worker", cx)
        }
        cx.notify();
    }
    pub fn account_api(&self) -> data::Api {
        self.api.for_account(&s(&self.data["user"], "email"))
    }
    pub fn refresh(&mut self, cx: &mut Context<Self>) {
        if self.queue.pending == 0 {
            self.enqueue(Job::Refresh, cx)
        }
    }
    fn adopt(&mut self, value: Value, cx: &mut Context<Self>) {
        self.retrying = false;
        if self.data["user"]["email"] != value["user"]["email"] {
            self.selected = None;
            self.focused = None;
            self.multi.clear();
            self.undo = None;
            self.route = "today".into();
            self.inspector_state = Default::default();
            self.views_state = Default::default();
            self.voice.reset();
            self.dialog = Default::default();
            self.notice = None;
        }
        // Replay assigns permanent ids to locally created tasks. A task may
        // still be open, focused or selected for a bulk operation at that point.
        if let Some(ids) = value["_assigned"].as_object() {
            let replace = |id: &mut String| {
                if let Some(to) = ids.get(id.as_str()).and_then(Value::as_str) {
                    *id = to.into()
                }
            };
            if let Some(id) = self.selected.as_ref()
                && ids.contains_key(id)
            {
                self.flush_inspector(cx)
            }
            if let Some(id) = &mut self.selected {
                replace(id)
            }
            if let Some(id) = &mut self.focused {
                replace(id)
            }
            self.multi = self
                .multi
                .drain()
                .map(|mut id| {
                    replace(&mut id);
                    id
                })
                .collect();
        }
        self.data = value;
        self.profile_images(cx);
        self.voice_pending();
        self.views_state.invalidate();
        if self
            .selected
            .as_deref()
            .is_some_and(|id| self.task(id).is_none())
        {
            self.selected = None
        }
        self.multi
            .retain(|id| items(&self.data, "tasks").iter().any(|t| t["id"] == *id));
        self.remind(cx);
        self.load_reports(false, cx);
        cx.notify()
    }
    pub fn login(&mut self, cx: &mut Context<Self>) {
        if !self.auth_pending {
            self.flush_inspector(cx);
            self.auth_pending = true;
            self.logging_in = true;
            self.enqueue(Job::Login, cx)
        }
    }
    pub fn mutate(&mut self, method: &str, path: &str, body: Value, cx: &mut Context<Self>) {
        if path.starts_with("/auth/") {
            self.flush_inspector(cx);
            self.auth_pending = true;
        }
        // A new task or tab shows at once as local-<key>, the id the outbox
        // gives it offline too; the server's id replaces it on the next sync.
        let key = (method == "POST"
            && (path == "/api/v1/tasks"
                || matches!(crate::data::page_target(path), Some((_, None)))))
        .then(|| uuid::Uuid::now_v7().to_string());
        if let Some(key) = &key {
            crate::data::project_write(&mut self.data, method, path, &body, key);
            self.views_state.invalidate();
        } else if crate::data::page_target(path).is_some() {
            // A tab write: the task's tab list changes, never the task row.
            crate::data::project_page(&mut self.data, method, path, &body, &Value::Null, None);
        } else if let Some(id) = path.strip_prefix("/api/v1/tasks/") {
            if method == "PATCH" {
                if let Some(t) = self.data["tasks"]
                    .as_array_mut()
                    .and_then(|ts| ts.iter_mut().find(|t| t["id"] == id))
                {
                    let version = t["version"].as_i64().unwrap_or(0);
                    if let Some(map) = body.as_object() {
                        for (k, v) in map {
                            t[k] = v.clone()
                        }
                    }
                    t["version"] = json!(version + 1);
                }
            } else if method == "DELETE" || id.contains("/complete?") {
                let target = id.split('/').next().unwrap_or_default();
                if let Some(ts) = self.data["tasks"].as_array_mut() {
                    ts.retain(|t| t["id"] != target)
                }
            }
        }
        self.enqueue(Job::Write(method.into(), path.into(), body, key), cx);
    }
    pub fn patch(&mut self, id: &str, mut patch: Value, cx: &mut Context<Self>) {
        if patch["version"].is_null()
            && let Some(t) = self.task(id)
            && t["version"].is_number()
        {
            patch["version"] = t["version"].clone()
        }
        self.mutate("PATCH", &format!("/api/v1/tasks/{id}"), patch, cx);
    }
    pub fn complete(&mut self, id: &str, cx: &mut Context<Self>) {
        self.finish_task(id, true, cx)
    }
    pub fn delete_task(&mut self, id: &str, cx: &mut Context<Self>) {
        self.finish_task(id, false, cx)
    }
    fn finish_task(&mut self, id: &str, complete: bool, cx: &mut Context<Self>) {
        let title = self.task(id).map(|t| s(t, "title")).unwrap_or_default();
        if self.selected.as_deref() == Some(id) {
            self.select(None, cx)
        }
        let ids = self.visible_ids();
        if self.focused.as_deref() == Some(id)
            && let Some(index) = ids.iter().position(|t| t == id)
        {
            self.focused = ids
                .get(index + 1)
                .or_else(|| index.checked_sub(1).and_then(|i| ids.get(i)))
                .cloned();
        }
        self.multi.remove(id);
        let path = format!("/api/v1/tasks/{id}");
        if complete {
            if self.route == "today" {
                self.views_state.completed_today += 1
            }
            self.mutate(
                "POST",
                &format!("{path}/complete?today={}", today()),
                Value::Null,
                cx,
            );
        } else {
            self.mutate("DELETE", &path, Value::Null, cx)
        }
        let (verb, undo) = if complete {
            ("Completed", "reopen")
        } else {
            ("Deleted", "restore")
        };
        self.toast(format!("{verb} “{title}”"), cx);
        self.undo = Some(format!("{path}/{undo}"));
    }
    pub fn undo(&mut self, cx: &mut Context<Self>) {
        if let Some(path) = self.undo.take() {
            self.mutate("POST", &path, Value::Null, cx);
            self.notice = None
        }
    }
    pub fn toast(&mut self, msg: impl Into<String>, cx: &mut Context<Self>) {
        self.notice = Some(msg.into());
        self.undo = None;
        self.notice_id += 1;
        let id = self.notice_id;
        cx.spawn(async move |this, cx| {
            Timer::after(Duration::from_secs(7)).await;
            let _ = this.update(cx, |app, cx| {
                if app.notice_id == id {
                    app.notice = None;
                    app.undo = None;
                    cx.notify()
                }
            });
        })
        .detach();
        cx.notify();
    }
    pub fn task(&self, id: &str) -> Option<&Value> {
        items(&self.data, "tasks").iter().find(|t| t["id"] == id)
    }
    pub fn select(&mut self, id: Option<String>, cx: &mut Context<Self>) {
        if self.selected != id {
            self.flush_inspector(cx);
            if let Some(t) = &id {
                self.focused = Some(t.clone());
            }
            if self.selected.is_none() {
                self.inspector_opened = Instant::now()
            }
            self.selected = id;
            cx.notify()
        }
    }
    pub fn navigate(&mut self, route: String, cx: &mut Context<Self>) {
        self.select(None, cx);
        self.reports.open = None;
        self.reports.public_open = None;
        if route.starts_with("reports:") {
            self.load_reports(true, cx)
        }
        self.route = route;
        self.focused = None;
        self.multi.clear();
        cx.notify()
    }
    pub fn title(&self) -> String {
        if let Some(kind) = self.route.strip_prefix("reports:") {
            return reports::type_label(kind).1.into();
        }
        if self.route == "roadmap" {
            return "Roadmap".into();
        }
        if let Some((kind, id)) = self.route.split_once(':') {
            items(
                &self.data,
                if kind == "project" {
                    "projects"
                } else {
                    "savedViews"
                },
            )
            .iter()
            .find(|t| t["id"] == id)
            .map(|t| s(t, "name"))
            .unwrap_or_default()
        } else {
            let mut label = self.route.clone();
            label[..1].make_ascii_uppercase();
            label
        }
    }
}
